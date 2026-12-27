// 离线量准头：读一张 PNG，把 screenText、shapesAt、findLike 会给的东西用 JSON 说出来。和驱动编的是同一份源码。不碰屏幕，不要权限。
//
//   tools/eye/build.sh <输出目录>                          编出 <输出目录>/eye
//   eye 图.png                                            整张认字
//   eye 图.png --at 812,40 --at 300.5,221                 再加上这几个点附近的图形
//   eye 图.png --no-text --at 812,40 --radius 60          只看图形
//   eye --batch < 一行一个 {"png":"图.png","points":[[812,40]],"radius":40,"region":[x,y,w,h],"text":true}
//
// 照样子找，写在 --batch 的一行里：
//   {"png":"现在.png","text":false,"like":{"png":"样子.png","rect":[x,y,w,h]},"region":[x,y,w,h]}
//     → "like": {"id":"s1","tookMs":9.1,"found":[{"bounds":[x,y,w,h],"score":0.98}]}
//   样子记在这个进程里，之后写 {"like":{"id":"s1"}} 就行。like 里还可以带 near:[x,y]、radius、max。
//   没学出来（框在空白处）、不认得编号的，给 "like": {"error":"…"}。
//
// 位置都是屏幕点；`--scale` 是一点几个像素，缺省 2。字段和驱动的协议一样，见 docs/dev/screen.md。
import CoreGraphics
import Foundation
import ImageIO

struct Job {
    var png: String
    var points: [(x: Double, y: Double)] = []
    var radius = 40.0
    var region: CGRect?
    var text = true
    var scale = 2.0
    var like: [String: Any]?
}

/// 学会的样子，照编号记着。
var known: [String: Likeness] = [:]

func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(2)
}

func numbers(_ text: String, _ count: Int) -> [Double] {
    let parts = text.split(separator: ",").compactMap { Double($0) }
    guard parts.count == count else { fail("要 \(count) 个用逗号隔开的数：\(text)") }
    return parts
}

func load(_ path: String) -> (memory: UnsafeMutablePointer<UInt8>, view: PixelView)? {
    guard let source = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil), let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else { return nil }
    let width = image.width, height = image.height, memory = UnsafeMutablePointer<UInt8>.allocate(capacity: width * height * 4)
    guard let context = CGContext(data: memory, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!,
                                  bitmapInfo: CGImageAlphaInfo.noneSkipFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue) else { return nil }
    context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
    return (memory, PixelView(base: memory, width: width, height: height, stride: width * 4))
}

/// 两位小数。照 Double 写出去会变成 5.9000000000000004。
func tidy(_ value: Double) -> NSDecimalNumber { NSDecimalNumber(string: String(format: "%.2f", value)) }

func milliseconds(_ start: ContinuousClock.Instant) -> NSDecimalNumber {
    let passed = start.duration(to: .now).components
    return tidy(Double(passed.seconds) * 1000 + Double(passed.attoseconds) / 1e15)
}

/// 照样子找。没给编号的先从那张图里学。
@MainActor func alike(_ wish: [String: Any], _ job: Job, _ view: PixelView) -> [String: Any] {
    var start = ContinuousClock.now
    func pixels(_ box: [Double], _ scale: Double) -> CGRect { CGRect(x: box[0] * scale, y: box[1] * scale, width: box[2] * scale, height: box[3] * scale) }
    var id = wish["id"] as? String ?? ""
    if let rect = wish["rect"] as? [Double], rect.count == 4 {
        let png = wish["png"] as? String ?? job.png, scale = wish["scale"] as? Double ?? job.scale, other = png == job.png ? nil : load(png)
        defer { other?.memory.deallocate() }
        guard png == job.png || other != nil else { return ["error": "读不出样子那张图：\(png)"] }
        start = .now
        guard let like = ScreenAlike.learn(pixels(rect, scale), in: other?.view ?? view, scale: scale) else { return ["error": "那一块里没有成形的东西"] }
        id = "s\(known.count + 1)"
        known[id] = like
    }
    guard let like = known[id] else { return ["error": "不认得这个样子：\(id)"] }
    let near = (wish["near"] as? [Double]).map { CGPoint(x: $0[0] * job.scale, y: $0[1] * job.scale) }
    let search = ScreenAlike.Search(region: job.region.map { pixels([$0.minX, $0.minY, $0.width, $0.height], job.scale) }, near: near, radius: (wish["radius"] as? Double).map { $0 * job.scale }, limit: wish["max"] as? Int ?? 40)
    let found = ScreenAlike.find(like, search, in: view, ShapeCatalog(view, search.area(in: view.bounds, scale: job.scale), scale: job.scale), scale: job.scale)
    return ["id": id, "tookMs": milliseconds(start), "found": found.map { match, distance -> [String: Any] in
        var own: [String: Any] = ["bounds": [match.bounds.minX, match.bounds.minY, match.bounds.width, match.bounds.height].map { tidy($0 / job.scale) }, "score": tidy(match.score)]
        if let distance { own["distance"] = tidy(distance / job.scale) }
        return own
    }]
}

@MainActor func run(_ job: Job) -> [String: Any] {
    guard let (memory, view) = load(job.png) else { return ["png": job.png, "error": "读不出这张图"] }
    defer { memory.deallocate() }
    let scale = job.scale
    func points(_ rect: CGRect) -> [NSDecimalNumber] { [rect.minX, rect.minY, rect.width, rect.height].map { tidy($0 / scale) } }
    var answer: [String: Any] = ["png": job.png, "width": Double(view.width) / scale, "height": Double(view.height) / scale], texts: [CGRect] = []
    if job.text {
        let start = ContinuousClock.now, cells = InkCells(view)
        let region = job.region.map { PixelRect(covering: CGRect(x: $0.minX * scale, y: $0.minY * scale, width: $0.width * scale, height: $0.height * scale)).intersection(view.bounds) }
        var ledger = ReadLedger(), rounds = 0
        ledger.look(cells, at: 0, now: 0)
        while let open = ledger.pending(in: region, now: 0), rounds < 4 {
            rounds += 1
            for tile in ReadPlan.tiles(open, cells, in: view, scale: scale) {
                do { ledger.file(try Reading.lines(ReadCrop(tile, from: view, scale: scale)), tile: tile, from: cells, turn: ledger.lookTurn, frame: view.bounds) } catch { fail("认不了：\(error)") }
            }
        }
        let lines = ledger.lines.filter { line in region.map { !$0.intersection(PixelRect(covering: line.bounds)).isEmpty } ?? true }
        texts = lines.flatMap(\.solid)
        answer["text"] = ["tookMs": milliseconds(start), "complete": true, "lines": lines.map { line -> [String: Any] in
            var own: [String: Any] = ["text": line.text, "bounds": points(line.bounds), "confidence": tidy(line.confidence)]
            if !line.breaks.isEmpty { own["words"] = line.words.map { ["text": $0.text, "bounds": points($0.bounds)] as [String: Any] } }
            return own
        }] as [String: Any]
    }
    if !job.points.isEmpty {
        answer["points"] = job.points.map { point -> [String: Any] in
            let start = ContinuousClock.now
            let shapes = ScreenShapes.near(x: point.x * scale, y: point.y * scale, radius: job.radius, scale: scale, in: view, texts: texts)
            return ["x": point.x, "y": point.y, "tookMs": milliseconds(start), "shapes": shapes.map { ["kind": $0.kind.rawValue, "bounds": points($0.bounds.rect), "distance": tidy($0.distance / scale)] as [String: Any] }]
        }
    }
    if let like = job.like { answer["like"] = alike(like, job, view) }
    return answer
}

func show(_ answer: [String: Any]) {
    let data = try! JSONSerialization.data(withJSONObject: answer, options: [.sortedKeys, .withoutEscapingSlashes])
    FileHandle.standardOutput.write(data + Data("\n".utf8))
}

var job = Job(png: ""), batch = false, rest = Array(CommandLine.arguments.dropFirst())
@MainActor func value(_ name: String) -> String {
    guard !rest.isEmpty else { fail("\(name) 后面少了东西") }
    return rest.removeFirst()
}
while !rest.isEmpty {
    let word = rest.removeFirst()
    switch word {
    case "--batch": batch = true
    case "--no-text": job.text = false
    case "--at": let point = numbers(value(word), 2); job.points.append((point[0], point[1]))
    case "--radius": job.radius = numbers(value(word), 1)[0]
    case "--scale": job.scale = numbers(value(word), 1)[0]
    case "--region": let box = numbers(value(word), 4); job.region = CGRect(x: box[0], y: box[1], width: box[2], height: box[3])
    default:
        guard !word.hasPrefix("--"), job.png.isEmpty else { fail("不认得 \(word)") }
        job.png = word
    }
}
if batch {
    while let line = readLine() {
        guard let wish = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any], let png = wish["png"] as? String else { fail("这一行不是 {\"png\":…}：\(line)") }
        var own = job
        own.png = png
        own.points = (wish["points"] as? [[Double]] ?? []).map { ($0[0], $0[1]) }
        own.radius = wish["radius"] as? Double ?? job.radius
        own.scale = wish["scale"] as? Double ?? job.scale
        own.text = wish["text"] as? Bool ?? job.text
        own.region = (wish["region"] as? [Double]).map { CGRect(x: $0[0], y: $0[1], width: $0[2], height: $0[3]) } ?? job.region
        own.like = wish["like"] as? [String: Any]
        show(run(own))
    }
} else {
    guard !job.png.isEmpty else { fail("用法：eye 图.png [--at x,y]… [--radius 40] [--region x,y,w,h] [--no-text] [--scale 2]，或者 eye --batch") }
    show(run(job))
}
