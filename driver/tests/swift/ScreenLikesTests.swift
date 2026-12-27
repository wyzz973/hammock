// `findLike` 从头到尾：从交出去过的那张画面里学、按编号再找、画面换了还认得、不认得的说清是哪一样、断线就忘。
// 画面源、桌面都是假的，不采真实屏幕。
import CoreGraphics
import CoreVideo
import Foundation
import Testing
@testable import HammockDriver

private let main = LookDisplay(id: 1, frame: CGRect(x: 0, y: 0, width: 600, height: 400), scale: 2, main: true, builtin: true)
private let side = LookDisplay(id: 2, frame: CGRect(x: 600, y: -100, width: 500, height: 300), scale: 1)

/// 一块摆着几盏灯的假屏幕：亮的橙，灭的灰蓝。副屏上固定有两盏。
private final class LampBench: @unchecked Sendable {
    private let lock = NSLock()
    private var sources: [UInt32: StillSource] = [:]
    private var on: Set<Int>
    private(set) var looks: ScreenLooks!
    private(set) var likes: ScreenLikes!
    let ticket = ScreenTicket()

    static func box(_ index: Int) -> CGRect { CGRect(x: 40 + Double(index % 5) * 100, y: 50 + Double(index / 5) * 120, width: 24, height: 24) }

    init(on: Set<Int>) {
        self.on = on
        let desktop = ScreenDesktop(displays: { [main, side] }, cursor: { CGPoint(x: 5, y: 5) }, frontPID: { nil }, windows: { [] }, application: { _ in DeskApplication() }, owner: { _ in nil }, running: { _ in [] })
        looks = ScreenLooks(desktop: desktop, open: { [self] display, excluded in
            let source = StillSource(try paint(display), excluded: excluded)
            lock.withLock { sources[display.id] = source }
            return source
        }, locked: { false })
        likes = ScreenLikes(looks: looks)
    }

    private func paint(_ display: LookDisplay) throws -> CVPixelBuffer {
        let canvas = EyeCanvas(display.frame.width, display.frame.height, scale: display.scale, 0xF3F5F9), on = lock.withLock { self.on }
        guard display.id == main.id else {
            for x in [60.0, 260] { canvas.fill(x, 80, 24, 24, 0xFF9F0A, corner: 6) }
            return try canvas.pixels()
        }
        for index in 0..<15 { let box = Self.box(index); canvas.fill(box.minX, box.minY, 24, 24, on.contains(index) ? 0xFF9F0A : 0xB4C4D6, corner: 6) }
        return try canvas.pixels()
    }

    /// 换几盏亮着。
    func light(_ on: Set<Int>) throws {
        lock.withLock { self.on = on }
        let source = lock.withLock { sources[main.id]! }
        source.push(try paint(main))
    }

    /// 看一眼，返回编号。
    func look(_ params: String = #"{"image":{"maxLongSide":600}}"#) throws -> Int {
        let reply = try looks.look(LookOptions(RequestParameters(NativeRequest(data: Data(#"{"id":"1","method":"lookScreen","params":\#(params)}"#.utf8)))), ticket: ticket)
        return Int(reply["seq"].number ?? 0)
    }

    func find(_ params: String, ticket: ScreenTicket? = nil) throws -> (id: String, found: [CGRect], reply: JSONValue) {
        let reply = try likes.find(LikeOptions(RequestParameters(NativeRequest(data: Data(#"{"id":"1","method":"findLike","params":\#(params)}"#.utf8)))), ticket: ticket ?? self.ticket)
        guard case .array(let items) = reply["found"] else { return ("", [], reply) }
        return (reply["sample"].string ?? "", items.compactMap { item in
            guard case .array(let box) = item["bounds"] else { return nil }
            let numbers = box.compactMap(\.number)
            return numbers.count == 4 ? CGRect(x: numbers[0], y: numbers[1], width: numbers[2], height: numbers[3]) : nil
        }, reply)
    }

    func learn(_ index: Int, seq: Int) throws -> String {
        let box = Self.box(index)
        return try find(#"{"sample":{"seq":\#(seq),"rect":[\#(box.minX),\#(box.minY),24,24]}}"#).id
    }
}

/// 找到的正好是这几盏。
private func lamps(_ found: [CGRect]) -> Set<Int> { Set(found.compactMap { box in (0..<15).first { let own = LampBench.box($0); return abs(own.midX - box.midX) <= 0.5 && abs(own.midY - box.midY) <= 0.5 } }) }

private func changed(_ what: String) -> (any Error) -> Bool {
    { error in guard let failure = error as? NativeFailure else { return false }; return failure.code == "LOOK_CHANGED" && failure.details?["what"] == .string(what) }
}

@Test func aSampleIsLearnedOnceAndFoundAgainAfterTheScreenChanged() throws {
    let bench = LampBench(on: [2, 7, 11]), seq = try bench.look(), box = LampBench.box(2)
    let first = try bench.find(#"{"sample":{"seq":\#(seq),"rect":[\#(box.minX),\#(box.minY),24,24]}}"#)
    #expect(lamps(first.found) == [2, 7, 11] && first.found.count == 3 && !first.id.isEmpty)
    #expect(first.reply["seq"].number == Double(seq) && first.reply["complete"] == .bool(true) && first.reply["tookMs"].number! >= 0 && first.reply["at"].number! > 0)
    guard case .array(let items) = first.reply["found"] else { return }
    #expect(items.allSatisfy { $0["score"].number! >= ScreenAlike.enough && $0["distance"] == .null })
    try bench.light([0, 14])
    let second = try bench.find(#"{"sample":{"id":"\#(first.id)"}}"#)
    #expect(lamps(second.found) == [0, 14] && second.id == first.id && second.reply["seq"].number! > Double(seq))
    // 一盏都没亮：没有就是没有。
    try bench.light([])
    #expect(try bench.find(#"{"sample":{"id":"\#(first.id)"}}"#).found.isEmpty)
}

@Test func theSampleComesFromThePictureItWasSeenIn() throws {
    // 点完才来要：现在那一处已经灭了，要从交出去的那一张里取。
    let bench = LampBench(on: [3]), seq = try bench.look()
    try bench.light([8])
    _ = try bench.look()
    let box = LampBench.box(3), found = try bench.find(#"{"sample":{"seq":\#(seq),"rect":[\#(box.minX),\#(box.minY),24,24]}}"#)
    #expect(lamps(found.found) == [8])
}

@Test func anOldPictureStillCountsWhereNothingChanged() throws {
    let bench = LampBench(on: [3, 10]), first = try bench.look()
    var last = first
    // 又交出去好几张，第一张的原样早不在了。
    for on in [[3, 11], [3, 12], [3, 13], [3, 14]] as [Set<Int>] { try bench.light(on); last = try bench.look() }
    #expect(last > first)
    let id = try bench.learn(3, seq: first)
    #expect(try lamps(bench.find(#"{"sample":{"id":"\#(id)"}}"#).found) == [3, 14])
    // 第 10 盏那儿变过了，不能拿现在的样子充数。
    #expect(performing: { try bench.learn(10, seq: first) }, throws: changed("seq"))
    #expect(performing: { try bench.learn(3, seq: 9_999) }, throws: changed("seq"))
}

@Test func eachConnectionKeepsItsOwnSamples() throws {
    let bench = LampBench(on: [1, 6]), seq = try bench.look(), other = ScreenTicket(connectionID: UUID()), id = try bench.learn(1, seq: seq)
    #expect(performing: { try bench.find(#"{"sample":{"id":"\#(id)"}}"#, ticket: other) }, throws: changed("id"))
    // 记得太多，最早的先丢。
    var ids = [id]
    for _ in 0..<ScreenLikes.limit { ids.append(try bench.learn(1, seq: seq)) }
    #expect(Set(ids).count == ids.count)
    #expect(performing: { try bench.find(#"{"sample":{"id":"\#(id)"}}"#) }, throws: changed("id"))
    #expect(try bench.find(#"{"sample":{"id":"\#(ids[1])"}}"#).found.count == 2)
    bench.likes.forget(bench.ticket.connectionID)
    #expect(performing: { try bench.find(#"{"sample":{"id":"\#(ids[1])"}}"#) }, throws: changed("id"))
}

@Test func whereToSearchIsGivenInScreenPoints() throws {
    let bench = LampBench(on: [0, 1, 5, 6, 12]), id = try bench.learn(0, seq: try bench.look())
    #expect(try lamps(bench.find(#"{"sample":{"id":"\#(id)"},"region":[0,0,600,150]}"#).found) == [0, 1])
    let near = try bench.find(#"{"sample":{"id":"\#(id)"},"near":[152,182],"max":2}"#)
    #expect(lamps(near.found) == [6, 5] && lamps([near.found[0]]) == [6])
    guard case .array(let items) = near.reply["found"] else { return }
    #expect(items[0]["distance"] == .number(0) && items[1]["distance"].number! > 80)
    #expect(try lamps(bench.find(#"{"sample":{"id":"\#(id)"},"near":[152,182],"radius":60}"#).found) == [6])
    // 副屏：一倍像素，原点不在零。
    let far = try bench.find(#"{"sample":{"id":"\#(id)"},"region":[600,-100,500,300]}"#)
    #expect(far.found.map(\.minX) == [660, 860] && far.found.allSatisfy { $0.minY == -20 && $0.width == 24 })
}

@Test func badRequestsAreRefused() throws {
    let bench = LampBench(on: [0]), seq = try bench.look()
    for params in [#"{}"#, #"{"sample":{}}"#, #"{"sample":{"seq":1}}"#, #"{"sample":{"seq":1.5,"rect":[0,0,5,5]}}"#, #"{"sample":{"id":"s1","seq":1,"rect":[0,0,5,5]}}"#, #"{"sample":{"id":"s1"},"near":[1]}"#,
                   #"{"sample":{"id":"s1"},"radius":20}"#, #"{"sample":{"id":"s1"},"max":0}"#, #"{"sample":{"id":"s1"},"timeoutMs":1}"#, #"{"sample":{"id":"s1"},"region":[0,0,0,5]}"#, #"{"sample":{"id":"s1"},"like":[0,0,5,5]}"#,
                   // 框在空白处，或者根本不在那块屏上。
                   #"{"sample":{"seq":\#(seq),"rect":[90,300,30,30]}}"#, #"{"sample":{"seq":\#(seq),"rect":[5000,10,30,30]}}"#] {
        #expect("\(params)") { try bench.find(params) } throws: { ($0 as? NativeFailure)?.code == "INVALID_ARGUMENT" }
    }
}
