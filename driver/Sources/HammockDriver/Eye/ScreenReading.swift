// 把一片画面里的字认出来：怎么切块、切口怎么收拾、一行怎么分段、切断的行怎么接上。只算，不排队、不记账：哪儿认过了在 ScreenLedger.swift。
//
// 都是量出来的（苹果的 Vision，2304×1296 点、两倍像素的整屏）：
// - 整张一次认，两个字的短词漏两成：它先把图缩小了找字在哪儿。一块不超过一千来点宽，字才够大。
// - 上下切口把一行字拦腰切断，半截的字看着像倒过来的，它就当整块都是倒着的，一块里一个字也认不对。所以切口尽量选在行与行之间，切着的那半行先抹掉；还是倒了，就换个切法再认一次。
// - 同时发两个并不更快，发到六个以上会崩。一次一个。
import CoreGraphics
import Foundation
import Vision

/// 认出来的一行。位置是画面上的像素。
struct ReadLine: Sendable, Equatable {
    /// 一个字：在文字里从哪儿起、占几个 UTF-16，左右边在哪儿。空白不算。
    struct Letter: Sendable, Equatable { var at: Int, length: Int, minX: Double, maxX: Double }

    var text: String
    var bounds: CGRect
    var confidence: Double
    var letters: [Letter] = []
    /// 从第几个字起是新的一段：两段之间有空白隔着。
    var breaks: [Int] = []

    /// 一行里有空白隔开的几段时，每一段；只有一段的是空的。
    var words: [(text: String, bounds: CGRect)] {
        guard !breaks.isEmpty else { return [] }
        return zip([0] + breaks, breaks + [letters.count]).map { from, to in
            let first = letters[from], last = letters[to - 1]
            return ((text as NSString).substring(with: NSRange(location: first.at, length: last.at + last.length - first.at)),
                    CGRect(x: first.minX, y: bounds.minY, width: last.maxX - first.minX, height: bounds.height))
        }
    }

    /// 其中几个字（UTF-16）占的地方。
    func part(_ range: NSRange) -> CGRect? {
        let own = letters.filter { $0.at < range.location + range.length && $0.at + $0.length > range.location }
        guard let first = own.first, let last = own.last else { return nil }
        return CGRect(x: first.minX, y: bounds.minY, width: last.maxX - first.minX, height: bounds.height)
    }

    /// 真是字的那几段占的地方。图标常被念成一个字（“★”“亩”“×”）、或者没把握的两个字母，那些不算。
    var solid: [CGRect] {
        func kind(_ letter: Letter) -> (real: Bool, wide: Bool) {
            guard let scalar = (text as NSString).substring(with: NSRange(location: letter.at, length: letter.length)).unicodeScalars.first else { return (false, false) }
            let wide = (0x3040...0x30FF).contains(scalar.value) || (0x3400...0x9FFF).contains(scalar.value) || (0xAC00...0xD7AF).contains(scalar.value) || (0x20000...0x3FFFF).contains(scalar.value)
            return (wide || scalar.properties.isAlphabetic || (0x30...0x39).contains(scalar.value), wide)
        }
        return zip([0] + breaks, breaks + [letters.count]).flatMap { from, to -> [CGRect] in
            var runs: [Range<Int>] = [], start: Int?
            for index in from..<to {
                // 夹在字中间的标点跟着字走；连着两个不是字的，就断开。
                if kind(letters[index]).real { start = start ?? index } else if let begin = start, index + 1 >= to || !kind(letters[index + 1]).real { runs.append(begin..<index); start = nil }
            }
            if let start { runs.append(start..<to) }
            return runs.compactMap { run in
                let real = letters[run].map(kind).filter(\.real)
                guard real.count >= 2, run.count > 2 || confidence >= 0.5 || real.contains(where: \.wide) else { return nil }
                return CGRect(x: letters[run.lowerBound].minX, y: bounds.minY, width: letters[run.upperBound - 1].maxX - letters[run.lowerBound].minX, height: bounds.height)
            }
        }
    }

    func moved(_ x: Int, _ y: Int) -> ReadLine {
        var line = self
        line.bounds = bounds.offsetBy(dx: Double(x), dy: Double(y))
        line.letters = letters.map { Letter(at: $0.at, length: $0.length, minX: $0.minX + Double(x), maxX: $0.maxX + Double(x)) }
        return line
    }

    /// 其中连着的几个字自成一行，左右边收到 `minX`、`maxX`。
    func slice(_ range: Range<Int>, minX: Double, maxX: Double, breaks: [Int] = []) -> ReadLine {
        let own = letters[range], first = own.first!, last = own.last!
        return ReadLine(text: (text as NSString).substring(with: NSRange(location: first.at, length: last.at + last.length - first.at)),
                        bounds: CGRect(x: minX, y: bounds.minY, width: maxX - minX, height: bounds.height), confidence: confidence,
                        letters: own.map { Letter(at: $0.at - first.at, length: $0.length, minX: $0.minX, maxX: $0.maxX) }, breaks: breaks)
    }
}

/// 一次认的一块。
struct ReadTile: Hashable, Sendable {
    /// 归它管的地方：中心落在这里面的行才算它的。
    var home: PixelRect
    /// 真拿去认的：四周多带一些，骑在切口上的行两边都看得见整的。
    var crop: PixelRect
}

enum ReadPlan {
    /// 一块最大这么多点。再大字就太小了，再小就要多跑好几趟。
    static let limit = (width: 960.0, height: 760.0)
    /// 切口两边各多带这么多点：一行字的高矮。
    static let overlap = 30.0
    /// 认一次的底价抵得上多认这么多格的字：离得近的几块并起来一次认完。
    static let fixed = 250
    /// 小块太多就不一对一对地比了，合成一整片再切。
    static let many = 48

    /// `open` 是还没认的格子，把它们分成一趟一趟的。
    static func tiles(_ open: [Bool], _ cells: InkCells, in view: PixelView, scale: Double) -> [ReadTile] {
        var spots = clusters(open, cells)
        guard let first = spots.first else { return [] }
        let whole = spots.dropFirst().reduce(first) { $0.union($1) }, count = Tally(cells.busy, cells)
        func price(_ areas: [PixelRect]) -> Int { areas.reduce(0) { $0 + fixed * pieces($1, scale) + count.sum($1) } }
        if spots.count <= many { merge(&spots, count, scale) }
        let areas = spots.count <= many && price(spots) < price([whole]) ? spots : [whole]
        let side = InkCells.side, over = Int(overlap * scale)
        let tiles = areas.flatMap { area -> [ReadTile] in
            split(PixelRect(x: area.x * side, y: area.y * side, width: area.width * side, height: area.height * side).intersection(view.bounds), in: view, scale: scale).compactMap { block in
                // 归它管的凑成整格，挨着的两块可能共用一排格子：同一行两边都认出来的，拼的时候只留一份。
                let own = cells.covering(block)
                guard let need = box(open, cells, within: own), let inked = box(cells.busy, cells, within: own) else { return nil }
                let home = PixelRect(x: need.x * side, y: need.y * side, width: need.width * side, height: need.height * side)
                let seen = PixelRect(x: inked.x * side, y: inked.y * side, width: inked.width * side, height: inked.height * side).intersection(home.grown(over, over))
                return ReadTile(home: home, crop: home.union(seen).grown(over, over).intersection(block.grown(over, over)).intersection(view.bounds))
            }
        }
        // 只剩共用的那一排格子的，另一块会认。
        return tiles.filter { tile in !tiles.contains { $0 != tile && $0.home.contains(tile.home) } }
    }

    private static func pieces(_ cells: PixelRect, _ scale: Double) -> Int {
        let side = Double(InkCells.side) / scale
        return Int((Double(cells.width) * side / limit.width).rounded(.up)) * Int((Double(cells.height) * side / limit.height).rounded(.up))
    }

    // ───── 哪些格子算一处 ─────

    /// 挨得近的格子算一处：左右隔三格、上下隔两格以内。
    static func clusters(_ open: [Bool], _ cells: InkCells) -> [PixelRect] {
        struct Run { var from: Int, to: Int, group: Int }
        var parent: [Int] = [], boxes: [PixelRect] = [], recent: [[Run]] = []
        func root(_ index: Int) -> Int {
            var index = index
            while parent[index] != index { parent[index] = parent[parent[index]]; index = parent[index] }
            return index
        }
        for row in 0..<cells.rows {
            var runs: [Run] = []
            for column in 0..<cells.columns where open[row * cells.columns + column] {
                if let last = runs.last, column - last.to <= 3 { runs[runs.count - 1].to = column } else { runs.append(Run(from: column, to: column, group: -1)) }
            }
            for index in runs.indices {
                let run = runs[index], own = parent.count
                parent.append(own)
                boxes.append(PixelRect(from: run.from, row, to: run.to + 1, row + 1))
                for above in recent.joined() where above.from <= run.to + 3 && above.to >= run.from - 3 {
                    let a = root(above.group), b = root(own)
                    if a != b { parent[a] = b; boxes[b] = boxes[b].union(boxes[a]) }
                }
                runs[index].group = own
            }
            recent.append(runs)
            if recent.count > 2 { recent.removeFirst() }
        }
        return parent.indices.filter { parent[$0] == $0 }.map { boxes[$0] }
    }

    /// 并起来比分开认便宜的就并。
    private static func merge(_ spots: inout [PixelRect], _ count: Tally, _ scale: Double) {
        let side = Double(InkCells.side) / scale
        while true {
            var best: (gain: Int, a: Int, b: Int)?
            for a in spots.indices {
                for b in spots.indices where b > a {
                    let both = spots[a].union(spots[b])
                    guard Double(both.width) * side <= limit.width, Double(both.height) * side <= limit.height else { continue }
                    let gain = fixed - (count.sum(both) - count.sum(spots[a]) - count.sum(spots[b]))
                    if gain > (best?.gain ?? 0) { best = (gain, a, b) }
                }
            }
            guard let best else { return }
            spots[best.a] = spots[best.a].union(spots[best.b])
            spots.remove(at: best.b)
        }
    }

    /// 任意一块里有几格是真的，加减四个数就知道。
    private struct Tally {
        private let columns: Int
        private var sums: [Int]
        init(_ marks: [Bool], _ cells: InkCells) {
            columns = cells.columns + 1
            sums = [Int](repeating: 0, count: columns * (cells.rows + 1))
            for row in 0..<cells.rows {
                var line = 0
                for column in 0..<cells.columns {
                    if marks[row * cells.columns + column] { line += 1 }
                    sums[(row + 1) * columns + column + 1] = sums[row * columns + column + 1] + line
                }
            }
        }
        func sum(_ rect: PixelRect) -> Int { sums[rect.maxY * columns + rect.maxX] - sums[rect.y * columns + rect.maxX] - sums[rect.maxY * columns + rect.x] + sums[rect.y * columns + rect.x] }
    }

    private static func box(_ marks: [Bool], _ cells: InkCells, within: PixelRect) -> PixelRect? {
        var box = PixelRect(x: 0, y: 0, width: 0, height: 0)
        for row in within.y..<within.maxY { for column in within.x..<within.maxX where marks[row * cells.columns + column] { box = box.union(PixelRect(x: column, y: row, width: 1, height: 1)) } }
        return box.isEmpty ? nil : box
    }

    // ───── 切 ─────

    /// 一片地方切成几块，切口挑没有字的地方。`least`：至少切成几块。
    static func split(_ area: PixelRect, in view: PixelView, scale: Double, least: (across: Int, down: Int) = (1, 1)) -> [PixelRect] {
        guard !area.isEmpty else { return [] }
        let over = Int(overlap * scale)
        return cuts(area.y, area.maxY, Int(limit.height * scale), over, least.down) { Ink.across(view, row: $0, from: area.x, to: area.maxX) }.flatMap { band in
            cuts(area.x, area.maxX, Int(limit.width * scale), over, least.across) { Ink.crossing(view, column: $0, from: band.lowerBound, to: band.upperBound, scale: scale) }.map { column in
                PixelRect(from: column.lowerBound, band.lowerBound, to: column.upperBound, band.upperBound)
            }
        }
    }

    /// 从头到尾分成几段，每段不超过 `limit`。`cost`：切在这儿要切断多少东西。
    private static func cuts(_ from: Int, _ to: Int, _ limit: Int, _ over: Int, _ least: Int, cost: (Int) -> Int) -> [Range<Int>] {
        let count = max(least, (to - from + limit - 1) / limit)
        guard count > 1, to - from > count * over * 2 else { return [from..<to] }
        let each = Double(to - from) / Double(count), slack = Int(each * 0.3)
        var cuts = [from]
        for index in 1..<count {
            let ideal = from + Int(each * Double(index))
            var best = (cut: ideal, cost: Int.max)
            // 差不多好的，挑离正中近的。
            for step in stride(from: 0, through: slack, by: 2) {
                for cut in step == 0 ? [ideal] : [ideal - step, ideal + step] where cut > cuts[index - 1] + over && cut < to - over {
                    let cost = cost(cut)
                    if cost < best.cost { best = (cut, cost) }
                }
                if best.cost == 0 { break }
            }
            cuts.append(best.cut)
        }
        return zip(cuts, cuts.dropFirst() + [to]).map { $0..<$1 }
    }
}

/// 抄出来准备拿去认的一块。抄完就不再碰原来的画面：认一块要一百来毫秒，不能一直攥着人家的帧。
struct ReadCrop: Sendable {
    let tile: ReadTile
    let scale: Double
    private var bytes: Data
    private var rect: PixelRect { tile.crop }

    init(_ tile: ReadTile, from view: PixelView, scale: Double) {
        self.tile = tile
        self.scale = scale
        bytes = view.copy(tile.crop)
        // 画面自己的边不用收拾：那儿的字本来就没有另外半截。
        if tile.crop.y > 0 { mend(top: true) }
        if tile.crop.maxY < view.height { mend(top: false) }
    }

    /// 上下切口：切着的半行字抹掉，用往里第一道空白去填。一小段一小段地看，别处的整行不受影响。
    private mutating func mend(top: Bool) {
        let width = rect.width, height = rect.height, block = max(8, Int(12 * scale)), depth = min(height / 2, Int(44 * scale))
        bytes.withUnsafeMutableBytes { memory in
            guard let base = memory.baseAddress?.assumingMemoryBound(to: UInt8.self) else { return }
            func line(_ step: Int) -> UnsafeMutablePointer<UInt8> { base + (top ? step : height - 1 - step) * width * 4 }
            /// 这一行在这一段里是不是空白：没有几条竖着的边，跟里面紧挨着的一行也一样。竖着的框线两样都不碍事。
            func blank(_ step: Int, _ xs: Range<Int>) -> Bool {
                guard step + 1 < height else { return false }
                let here = line(step), next = line(step + 1)
                var edges = 0
                for x in xs {
                    if Ink.apart(here + x * 4, next + x * 4) > 10 { return false }
                    if x + 1 < xs.upperBound, Ink.apart(here + x * 4, here + x * 4 + 4) > Ink.edge { edges += 1; if edges > 2 { return false } }
                }
                return true
            }
            for left in stride(from: 0, to: width, by: block) {
                let own = left..<min(width, left + block), wide = max(0, left - block)..<min(width, left + block * 2)
                if blank(0, wide), blank(1, wide) { continue }
                guard let gap = (1..<max(2, depth)).first(where: { blank($0, wide) && blank($0 + 1, wide) }) else { continue }
                let source = line(gap) + own.lowerBound * 4
                for step in 0..<gap { memcpy(line(step) + own.lowerBound * 4, source, own.count * 4) }
            }
        }
    }

    /// 只留 `columns` 这几列（整张画面上的像素），两边用紧挨着的那一列去填。
    mutating func keep(_ columns: Range<Int>) {
        let width = rect.width, height = rect.height, from = min(max(0, columns.lowerBound - rect.x), width - 1), to = min(max(from + 1, columns.upperBound - rect.x), width)
        bytes.withUnsafeMutableBytes { memory in
            for row in 0..<height {
                let line = memory.baseAddress! + row * width * 4, first = line.loadUnaligned(fromByteOffset: from * 4, as: UInt32.self), last = line.loadUnaligned(fromByteOffset: (to - 1) * 4, as: UInt32.self)
                for x in 0..<from { line.storeBytes(of: first, toByteOffset: x * 4, as: UInt32.self) }
                for x in to..<max(to, width) { line.storeBytes(of: last, toByteOffset: x * 4, as: UInt32.self) }
            }
        }
    }

    /// 这一块当成一整张画面看，坐标从它自己的左上角算起。
    func withView<Result>(_ body: (PixelView) throws -> Result) rethrows -> Result {
        try bytes.withUnsafeBytes { try body(PixelView(base: $0.baseAddress!.assumingMemoryBound(to: UInt8.self), width: rect.width, height: rect.height, stride: rect.width * 4)) }
    }

    var image: CGImage? { Self.image(bytes, rect.width, rect.height) }

    /// 几块上下摞成一张，窄的右边用自己最后一列去填。`tops` 是每一块从第几行起。
    static func stack(_ pieces: [ReadCrop]) -> (image: CGImage, tops: [Int])? {
        let width = pieces.map(\.rect.width).max() ?? 0
        var bytes = Data(), tops: [Int] = [], height = 0
        bytes.reserveCapacity(pieces.reduce(0) { $0 + $1.rect.height } * width * 4)
        for piece in pieces {
            tops.append(height)
            height += piece.rect.height
            let line = piece.rect.width * 4
            for row in 0..<piece.rect.height {
                bytes.append(piece.bytes[row * line..<(row + 1) * line])
                for _ in piece.rect.width..<width { bytes.append(piece.bytes[(row + 1) * line - 4..<(row + 1) * line]) }
            }
        }
        return image(bytes, width, height).map { ($0, tops) }
    }

    private static func image(_ bytes: Data, _ width: Int, _ height: Int) -> CGImage? {
        guard width > 0, height > 0, let provider = CGDataProvider(data: bytes as CFData), let space = CGColorSpace(name: CGColorSpace.sRGB) else { return nil }
        return CGImage(width: width, height: height, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: width * 4, space: space,
                       bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue),
                       provider: provider, decode: nil, shouldInterpolate: false, intent: .defaultIntent)
    }
}

enum Reading {
    /// 认一块，分好段，位置是整张画面上的。认倒了的、圈歪了的收拾干净再认一次；多半都倒了、明明有东西却一行都没有的，整块切成两半重认。
    static func lines(_ crop: ReadCrop) throws -> [ReadLine] {
        try read(crop, retry: true).map { $0.moved(crop.tile.crop.x, crop.tile.crop.y) }
    }

    private static func read(_ crop: ReadCrop, retry: Bool) throws -> [ReadLine] {
        guard let image = crop.image else { return [] }
        let seen = try vision(image)
        return try crop.withView { view in
            let mixed = seen.upright.isEmpty && seen.upsideDown.isEmpty ? isInked(view) : seen.upsideDown.count > seen.upright.count, over = Int(ReadPlan.overlap * crop.scale)
            if retry, mixed {
                return try ReadPlan.split(view.bounds, in: view, scale: crop.scale, least: view.height * 3 > view.width * 2 ? (1, 2) : (2, 1)).flatMap { home -> [ReadLine] in
                    let tile = ReadTile(home: home, crop: home.grown(over, over).intersection(view.bounds))
                    return try read(ReadCrop(tile, from: view, scale: crop.scale), retry: false).map { $0.moved(tile.crop.x, tile.crop.y) }.filter { home.contains(Int($0.bounds.midX), Int($0.bounds.midY)) }
                }
            }
            var good: [ReadLine] = [], odd: [(piece: ReadCrop, spare: [ReadLine])] = []
            func again(_ box: CGRect, margin: (across: Int, down: Int), keep: Range<Int>? = nil, spare: [ReadLine] = []) {
                let home = PixelRect(covering: box).intersection(view.bounds)
                var piece = ReadCrop(ReadTile(home: home, crop: home.grown(margin.across, margin.down).intersection(view.bounds)), from: view, scale: crop.scale)
                if let keep { piece.keep(keep) }
                odd.append((piece, spare))
            }
            for line in seen.upright {
                let blanks = Blanks(line, in: view), lines = segments(line, blanks)
                guard blanks.isOff else { good += lines; continue }
                again(CGRect(x: blanks.first, y: line.bounds.minY, width: blanks.last - blanks.first, height: line.bounds.height), margin: (over, Int(line.bounds.height * 0.6)),
                      keep: Int(blanks.before ?? 0)..<Int(blanks.after ?? Double(view.width)), spare: lines)
            }
            for box in seen.upsideDown { again(box.insetBy(dx: -8, dy: -8), margin: (over, over)) }
            return try good + reread(odd)
        }
    }

    /// 摞成一张再认：不管几行，底价只花一份。还是没认出来的，用原来那份。
    private static func reread(_ odd: [(piece: ReadCrop, spare: [ReadLine])]) throws -> [ReadLine] {
        guard !odd.isEmpty, let (image, tops) = ReadCrop.stack(odd.map(\.piece)) else { return [] }
        let lines = try vision(image).upright
        return zip(odd, tops).flatMap { odd, top -> [ReadLine] in
            let tile = odd.piece.tile, home = PixelRect(x: tile.home.x - tile.crop.x, y: tile.home.y - tile.crop.y, width: tile.home.width, height: tile.home.height)
            // 在收拾干净的那一块里分段：隔壁的东西已经不在了。
            let own = odd.piece.withView { view in
                lines.map { $0.moved(0, -top) }.filter { home.contains(Int($0.bounds.midX), Int($0.bounds.midY)) }.flatMap { segments($0, in: view) }
            }
            return own.isEmpty ? odd.spare : own.map { $0.moved(tile.crop.x, tile.crop.y) }
        }
    }

    private static func vision(_ image: CGImage) throws -> (upright: [ReadLine], upsideDown: [CGRect]) {
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.recognitionLanguages = ["zh-Hans", "en-US"]
        request.usesLanguageCorrection = false
        try VNImageRequestHandler(cgImage: image).perform([request])
        let results = request.results ?? [], across = Double(image.width), down = Double(image.height)
        func place(_ box: CGRect) -> CGRect { CGRect(x: box.minX * across, y: (1 - box.maxY) * down, width: box.width * across, height: box.height * down) }
        // 倒着的：上边的左角跑到了右边。
        let upright = results.filter { $0.topRight.x >= $0.topLeft.x }.compactMap { seen -> ReadLine? in
            guard let top = seen.topCandidates(1).first, !top.string.isEmpty else { return nil }
            let text = top.string
            var letters: [ReadLine.Letter] = [], at = 0
            for (index, letter) in zip(text.indices, text) {
                let length = letter.utf16.count
                defer { at += length }
                guard !letter.isWhitespace, let own = try? top.boundingBox(for: index..<text.index(after: index))?.boundingBox else { continue }
                letters.append(.init(at: at, length: length, minX: own.minX * across, maxX: own.maxX * across))
            }
            return ReadLine(text: text, bounds: place(seen.boundingBox), confidence: Double(top.confidence), letters: letters)
        }
        return (upright, results.filter { $0.topRight.x < $0.topLeft.x }.map { place($0.boundingBox) })
    }

    /// 里面是不是真有不少东西：到处都有笔画，不该一行也没有。
    private static func isInked(_ view: PixelView) -> Bool {
        var inked = 0
        for y in stride(from: 0, to: view.height, by: 24) { inked += Ink.across(view, row: y, from: 0, to: view.width) }
        return inked > 60
    }

    // ───── 分段 ─────

    /// 空白有字高的这么多倍宽，就不是同一段：两个挨着的菜单项，它会当成一行字念出来。
    static let apart = 0.42
    private static let closing = Set("，。、；：！？）】》」』”’…,.;:!?)]}".map(String.init)), opening = Set("（【《「『“‘([{".map(String.init))

    /// 一行按空白分段。隔得比字高还宽的拆成两行；没拆的记在 `breaks` 里。左右边都收到笔画上。
    static func segments(_ line: ReadLine, in view: PixelView) -> [ReadLine] { segments(line, Blanks(line, in: view)) }

    private static func segments(_ line: ReadLine, _ blanks: Blanks) -> [ReadLine] {
        guard !line.letters.isEmpty else { return [line] }
        let height = line.bounds.height, text = line.text as NSString
        func string(_ letter: ReadLine.Letter) -> String { text.substring(with: NSRange(location: letter.at, length: letter.length)) }
        var line = line, lines: [ReadLine] = [], from = 0, breaks: [Int] = []
        line.letters[0].minX = blanks.first
        line.letters[line.letters.count - 1].maxX = blanks.last
        func close(_ to: Int) {
            lines.append(line.slice(from..<to, minX: line.letters[from].minX, maxX: max(line.letters[from].minX, line.letters[to - 1].maxX), breaks: breaks.map { $0 - from }))
            (from, breaks) = (to, [])
        }
        for index in line.letters.indices.dropFirst() {
            let here = line.letters[index - 1], next = line.letters[index], spaced = next.at > here.at + here.length
            let gap = blanks.gap(between: here, and: next, height: height), width = gap.map { $0.upperBound - $0.lowerBound } ?? 0
            // 全角的标点自己就带着半个字的空。
            guard spaced || width > height * (closing.contains(string(here)) || opening.contains(string(next)) ? 1.1 : apart) else { continue }
            if let gap { (line.letters[index - 1].maxX, line.letters[index].minX) = (max(here.minX, gap.lowerBound), min(gap.upperBound, next.maxX)) }
            if width > height { close(index) } else { breaks.append(index) }
        }
        close(line.letters.count)
        return lines
    }

    /// 一行字里哪些列是空的，这行字从哪儿起、到哪儿完。
    private struct Blanks {
        /// 头一笔、末一笔在哪儿。
        private(set) var first: Double
        private(set) var last: Double
        /// 和左边、右边的隔壁之间，空白的正中间；那边没有别的东西就是 nil。
        private(set) var before: Double?
        private(set) var after: Double?
        /// 它把这行字圈歪了：带进来隔壁的半个字，或者把自己的字切掉一截。那样多半有一个字认错。
        private(set) var isOff = false
        private var gaps: [Range<Double>] = []

        init(_ line: ReadLine, in view: PixelView) {
            let box = line.bounds, height = box.height, pad = height * 0.8
            (first, last) = (max(line.letters.first?.minX ?? box.minX, box.minX), min(line.letters.last?.maxX ?? box.maxX, box.maxX))
            // 上下各让出一点：挨着的框线、上一行的尾巴不算。
            let area = PixelRect(covering: CGRect(x: box.minX - pad, y: box.minY + height * 0.1, width: box.width + pad * 2, height: height * 0.8)).intersection(PixelRect(from: 0, 0, to: view.width - 1, view.height - 1))
            guard !area.isEmpty else { return }
            var inked = [Bool](repeating: false, count: area.width + 1), full = [Int](repeating: 0, count: area.width + 1)
            for y in area.y..<area.maxY {
                let here = view.row(y) + area.x * 4, below = view.row(y + 1) + area.x * 4
                for x in 0..<area.width {
                    if Ink.apart(here + x * 4, here + x * 4 + 4) > Ink.edge { inked[x] = true; inked[x + 1] = true; full[x] += 1 } else if Ink.apart(here + x * 4, below + x * 4) > Ink.edge { inked[x] = true }
                }
            }
            // 从头顶一直通到脚底的竖线是格子线，不是笔画。
            let reach = Int(height * 0.4)
            for x in 0..<area.width where full[x] == area.height && Self.runs(view, area.x + x, max(0, area.y - reach)..<area.y) && Self.runs(view, area.x + x, area.maxY..<min(view.height, area.maxY + reach)) {
                inked[x] = false
                inked[x + 1] = false
            }
            guard let start = inked.firstIndex(of: true), let end = inked.lastIndex(of: true), end > start + 1 else { return }
            var from: Int?
            for x in start...end {
                if !inked[x] { from = from ?? x } else if let begin = from { gaps.append(Double(area.x + begin - 1)..<Double(area.x + x + 1)); from = nil }
            }
            settle(line, from: Double(area.x + start + 1), to: Double(area.x + end))
        }

        /// 从头一个字、末一个字往外走到头：碰上一道宽空白，那边就是别的东西了；那边的东西整个在它圈的框外面，窄一点的空白也算到头。`from`、`to` 是这一带最外面的两笔。
        private mutating func settle(_ line: ReadLine, from: Double, to: Double) {
            let box = line.bounds, height = box.height, letters = line.letters
            guard let head = letters.first, let tail = letters.last else { return }
            // 空白的另一边至少还得放得下一个窄字母，不然就是两个字之间的那道空白。
            let inside = letters.count > 1 ? (min(head.maxX, letters[1].minX) - height * 0.2, tail.minX + height * 0.2) : ((head.minX + head.maxX) / 2, (head.minX + head.maxX) / 2)
            func isWide(_ gap: Range<Double>, _ outside: Bool) -> Bool { gap.upperBound - gap.lowerBound > height * (outside ? 0.2 : Reading.apart) }
            let left = gaps.last { $0.upperBound <= inside.0 && isWide($0, $0.lowerBound <= box.minX + height * 0.1) }
            let right = gaps.first { $0.lowerBound >= inside.1 && isWide($0, $0.upperBound >= box.maxX - height * 0.1) }
            (first, last) = (left?.upperBound ?? from, right?.lowerBound ?? to)
            (before, after) = (left.map { ($0.lowerBound + $0.upperBound) / 2 }, right.map { ($0.lowerBound + $0.upperBound) / 2 })
            let much = height * 0.25
            isOff = first < box.minX - much || last > box.maxX + much || left.map { $0.lowerBound > box.minX + much } == true || right.map { $0.upperBound < box.maxX - much } == true
        }

        private static func runs(_ view: PixelView, _ x: Int, _ ys: Range<Int>) -> Bool {
            ys.allSatisfy { Ink.apart(view.row($0) + x * 4, view.row($0) + x * 4 + 4) > Ink.edge }
        }

        /// 两个字中间那道空白：它的右边就是后一个字起头的地方，差不出半个字。
        func gap(between here: ReadLine.Letter, and next: ReadLine.Letter, height: Double) -> Range<Double>? {
            let from = (here.minX + min(here.maxX, here.minX + height)) / 2, to = max(next.minX + 1, (next.minX + next.maxX) / 2)
            return gaps.filter { $0.upperBound > from && $0.lowerBound < to && abs($0.upperBound - next.minX) <= height * 0.6 }.max { $0.upperBound - $0.lowerBound < $1.upperBound - $1.lowerBound }
        }
    }
}
