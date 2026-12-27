// `screenText`、`shapesAt` 从头到尾：现成的先给、只补变了的、到点先交差、被叫停、流断了。
// 画面源、认字的、桌面都是假的：画在哪儿、写着什么都在这里，不采真实屏幕。
import CoreGraphics
import CoreVideo
import Foundation
import Testing
@testable import HammockDriver

private let main = LookDisplay(id: 1, frame: CGRect(x: 0, y: 0, width: 600, height: 400), scale: 2, main: true, builtin: true)
private let side = LookDisplay(id: 2, frame: CGRect(x: 600, y: -100, width: 500, height: 300), scale: 1)

/// 一块写着几行字的假屏幕。字画成一排小方块，认字的照着 `words` 念。
private final class PageBench: @unchecked Sendable {
    private let lock = NSLock()
    private var sources: [StillSource] = []
    private var notes: [String] = []
    private var active = 0
    /// 写着什么、在哪儿（像素）。
    private var words: [String: CGRect] = [:]
    var slowMs: UInt32 = 0
    var failing = false
    var windows: [DeskWindow] = []
    var bundles: [Int32: String] = [:]
    private(set) var looks: ScreenLooks!
    private(set) var pages: ScreenPages!

    init(_ words: [String: CGRect] = [:]) {
        self.words = words
        // 测试结束时后台可能还在认：让它们拿着这张桌子，不能先收走。
        let desktop = ScreenDesktop(displays: { [main, side] }, cursor: { CGPoint(x: 5, y: 5) }, frontPID: { nil }, windows: { [self] in windows },
                                    application: { [self] in DeskApplication(bundleID: bundles[$0]) }, owner: { _ in nil }, running: { _ in [] })
        looks = ScreenLooks(desktop: desktop, open: { [self] display, excluded in
            let source = StillSource(try paint(display), excluded: excluded)
            lock.withLock { sources.append(source) }
            return source
        }, locked: { false })
        pages = ScreenPages(looks: looks, recognise: { [self] in try recognise($0) })
    }

    private func paint(_ display: LookDisplay) throws -> CVPixelBuffer {
        let words = lock.withLock { self.words }
        return try lookPixels(width: Int(display.frame.width * display.scale), height: Int(display.frame.height * display.scale)) { canvas in
            for (text, box) in words where Int(box.maxX) < canvas.width && Int(box.maxY) < canvas.height {
                // 每个字的样子由它自己定，换了字画面就变。
                for (index, scalar) in text.unicodeScalars.enumerated() { canvas.fill(Int(box.minX) + index * 24, Int(box.minY), 18, 4 + Int(scalar.value % 16), (30, 30, UInt8(scalar.value % 90))) }
            }
        }
    }

    /// 屏幕上换成这些字。
    func show(_ words: [String: CGRect]) throws {
        lock.withLock { self.words = words }
        lock.withLock { sources.last! }.push(try paint(main))
    }

    private func recognise(_ crop: ReadCrop) throws -> [ReadLine] {
        #expect(lock.withLock { active += 1; return active } == 1) // 同时只认一块
        defer { lock.withLock { active -= 1 } }
        usleep(slowMs * 1000)
        if failing { throw NativeFailure(code: "TEXT_FAILED", message: "坏了") }
        let seen = lock.withLock { words }.filter { crop.tile.crop.contains(PixelRect(covering: $0.value)) }
        lock.withLock { notes.append(seen.keys.sorted().joined(separator: "+")) }
        return seen.map { text, box in
            var at = 0
            let letters = text.enumerated().map { index, letter -> ReadLine.Letter in
                defer { at += letter.utf16.count }
                return .init(at: at, length: letter.utf16.count, minX: box.minX + Double(index) * 24, maxX: box.minX + Double(index) * 24 + 24)
            }
            return ReadLine(text: text, bounds: box, confidence: 1, letters: letters)
        }
    }

    /// 认过哪几块，每一块里有什么。
    var log: [String] { lock.withLock { defer { notes = [] }; return notes } }
    var opens: Int { lock.withLock { sources.count } }
    func breakStream() { lock.withLock { sources.last! }.fail() }

    func read(_ params: String = "{}", ticket: ScreenTicket = ScreenTicket()) throws -> (reply: JSONValue, texts: [String], complete: Bool, took: Double) {
        let start = EventClock.uptimeNanoseconds()
        let reply = try pages.read(TextOptions(RequestParameters(NativeRequest(data: Data(#"{"id":"1","method":"screenText","params":\#(params)}"#.utf8)))), ticket: ticket)
        guard case .array(let lines) = reply["lines"] else { return (reply, [], false, 0) }
        return (reply, lines.compactMap { $0["text"].string }, reply["complete"] == .bool(true), Double(EventClock.uptimeNanoseconds() - start) / 1_000_000)
    }
}

private func at(_ x: Double, _ y: Double, _ letters: Int) -> CGRect { CGRect(x: x, y: y, width: Double(letters) * 24, height: 22) }
private let desk = ["采购清单": at(80, 80, 4), "聊天": at(1040, 90, 2), "第三季度预算": at(80, 700, 6)]

// ───── screenText ─────

@Test func theWholeScreenIsReadOnceAndThenOnlyWhatChanged() throws {
    let bench = PageBench(desk)
    let first = try bench.read(#"{"timeoutMs":5000}"#)
    #expect(first.complete && first.texts == ["采购清单", "聊天", "第三季度预算"])
    guard case .array(let lines) = first.reply["lines"] else { return }
    // 两倍像素，回的是屏幕点。
    #expect(lines[0]["bounds"] == .array([40, 40, 48, 11].map { .number($0) }) && lines[0]["confidence"].number == 1 && lines[0]["words"] == .null)
    #expect(first.reply["display"]["id"].number == 1 && first.reply["at"].number! > 0 && first.reply["tookMs"].number! >= 0)
    _ = bench.log
    #expect(try bench.read().texts.count == 3 && bench.log.isEmpty)
    var next = desk
    next["聊天"] = nil
    next["群聊"] = at(1040, 90, 2)
    try bench.show(next)
    let second = try bench.read(#"{"timeoutMs":5000}"#)
    #expect(second.complete && second.texts == ["采购清单", "群聊", "第三季度预算"] && second.reply["seq"].number! > first.reply["seq"].number!)
    #expect(bench.log == ["群聊"] && bench.opens == 1)
}

@Test func aRegionReadsOnlyItsOwnWords() throws {
    let bench = PageBench(desk)
    let part = try bench.read(#"{"region":[30,340,60,40],"timeoutMs":5000}"#)
    // 只圈住了前几个字，给的是整行。
    #expect(part.complete && part.texts == ["第三季度预算"] && bench.log == ["第三季度预算"])
    #expect { try bench.read(#"{"region":[5000,0,10,10]}"#) } throws: { ($0 as? NativeFailure)?.code == "INVALID_PARAMS" }
    // 另一块屏：一倍像素，原点不在零。
    let other = try bench.read(#"{"display":2,"timeoutMs":5000}"#)
    guard case .array(let lines) = other.reply["lines"], let first = lines.first else { Issue.record("副屏没认出字"); return }
    #expect(other.texts == ["采购清单"] && first["bounds"] == .array([680, -20, 96, 22].map { .number($0) }))
}

@Test func whatIsReadInTimeIsGivenAndTheRestFollows() throws {
    let bench = PageBench(desk)
    bench.slowMs = 400
    let ready = try bench.read(#"{"timeoutMs":0}"#)
    // 比认一行还快就回了：没有等
    #expect(!ready.complete && ready.texts.isEmpty && ready.took < 400 * slack)
    var last = ready
    let start = EventClock.uptimeNanoseconds()
    // 没人等也在后台接着认。
    while !last.complete, EventClock.uptimeNanoseconds() - start < 10_000_000_000 { usleep(20_000); last = try bench.read(#"{"timeoutMs":0}"#) }
    #expect(last.complete && last.texts.count == 3)
    let known = bench.log, again = try bench.read(#"{"timeoutMs":0}"#)
    #expect(Set(known).count == known.count && again.complete && bench.log.isEmpty)
}

@Test func aLookWithTextPreparesTheWords() throws {
    let bench = PageBench(desk)
    let request = try NativeRequest(data: Data(#"{"id":"1","method":"lookScreen","params":{"image":false,"text":true}}"#.utf8))
    let options = try LookOptions(RequestParameters(request))
    #expect(options.text && !LookOptions().text)
    _ = try bench.looks.look(options, ticket: ScreenTicket()) { bench.pages.prepare($0) }
    let start = EventClock.uptimeNanoseconds()
    while try !bench.read(#"{"timeoutMs":0}"#).complete, EventClock.uptimeNanoseconds() - start < 4_000_000_000 { usleep(5000) }
    #expect(try bench.read().complete)
}

@Test func stoppingTheScreenThrowsTheWordsAway() throws {
    let bench = PageBench(desk), ticket = ScreenTicket()
    _ = try bench.read(#"{"timeoutMs":5000}"#, ticket: ticket)
    let feed = try bench.looks.sight(on: main, ticket: ticket).feed
    #expect(!feed.page.isBlank && bench.looks.hasText(main))
    bench.looks.stop()
    #expect(feed.page.isBlank && feed.page.lines(in: nil).isEmpty && !bench.looks.hasText(main))
}

@Test func aStoppedReaderReturnsAtOnce() throws {
    let bench = PageBench(desk), ticket = ScreenTicket()
    bench.slowMs = 700
    DispatchQueue.global(qos: .userInteractive).asyncAfter(deadline: .now() + 0.08) { ticket.cancel(CancellationLatch.stopped) }
    let start = EventClock.uptimeNanoseconds()
    #expect { try bench.read(#"{"timeoutMs":5000}"#, ticket: ticket) } throws: { ($0 as? NativeFailure)?.code == "NATIVE_STOPPED" }
    #expect(Double(EventClock.uptimeNanoseconds() - start) / 1_000_000 < 500 * slack)
}

@Test func aFailedReadingIsReportedAndTheNextOneStartsOver() throws {
    let bench = PageBench(desk)
    bench.failing = true
    #expect { try bench.read(#"{"timeoutMs":5000}"#) } throws: { ($0 as? NativeFailure)?.code == "TEXT_FAILED" }
    bench.failing = false
    #expect(try bench.read(#"{"timeoutMs":5000}"#).complete)
}

/// 流断了重开，认过的还算数：画面没变，不用再认。
@Test func aBrokenStreamKeepsWhatWasRead() throws {
    let bench = PageBench(desk)
    _ = try bench.read(#"{"timeoutMs":5000}"#)
    _ = bench.log
    bench.breakStream()
    let again = try bench.read(#"{"timeoutMs":5000}"#)
    #expect(again.complete && again.texts.count == 3 && bench.opens == 2 && bench.log.isEmpty)
}

/// 不许看的应用，自己拿画面来认字时照样不看它。
@Test func hiddenApplicationsStayOutOfTheReading() throws {
    let bench = PageBench(desk)
    (bench.windows, bench.bundles) = ([DeskWindow(id: 9, pid: 200, owner: "密码", frame: CGRect(x: 0, y: 0, width: 100, height: 100))], [200: "com.example.secrets"])
    let request = try NativeRequest(data: Data(#"{"id":"1","method":"lookScreen","params":{"image":false,"excludeBundleIds":["com.example.secrets"]}}"#.utf8))
    _ = try bench.looks.look(LookOptions(RequestParameters(request)), ticket: ScreenTicket())
    #expect(try bench.looks.sight(on: side, ticket: ScreenTicket()).glance.withView { $0.width } == 500)
    #expect(try bench.read(#"{"timeoutMs":5000}"#).complete && bench.opens == 2)
}

// ───── 给 locateText ─────

@Test func locatingUsesWhatIsAlreadyRead() throws {
    let bench = PageBench(desk), snapshot = DeskSnapshot(displays: [main, side], cursor: .zero, frontPID: nil, windows: []), whole = main.frame
    // 还没有人要过整屏的字：不为了问一句去开流、去对账。
    #expect(bench.pages.ready(whole, on: main, snapshot, ticket: ScreenTicket()) == nil && bench.opens == 0)
    _ = try bench.read(#"{"timeoutMs":5000}"#)
    let page = try #require(bench.pages.ready(whole, on: main, snapshot, ticket: ScreenTicket()))
    #expect(page.map(\.text) == ["采购清单", "聊天", "第三季度预算"])
    let budget = try #require(TextPage.find(TextFold("预算"), in: page, near: nil)?.first)
    #expect(budget == CGRect(x: 88, y: 350, width: 24, height: 11))
    // 画面变了、还没认：不给旧的。
    var next = desk
    next["聊天"] = at(1040, 120, 2)
    try bench.show(next)
    #expect(bench.pages.ready(whole, on: main, snapshot, ticket: ScreenTicket()) == nil)
    #expect(bench.pages.ready(CGRect(x: 0, y: 330, width: 300, height: 60), on: main, snapshot, ticket: ScreenTicket())?.map(\.text) == ["第三季度预算"])
}

// ───── shapesAt ─────

@Test func shapesLeaveOutTheLettersOnceTheyAreRead() throws {
    let bench = PageBench(desk)
    func shapes(_ params: String) throws -> JSONValue {
        try bench.pages.shapes(ShapeOptions(RequestParameters(NativeRequest(data: Data(#"{"id":"1","method":"shapesAt","params":\#(params)}"#.utf8)))), ticket: ScreenTicket())
    }
    bench.slowMs = 150
    // 字还没认全：照样马上给，只是说一声里面可能混着字。
    let early = try shapes(#"{"x":46,"y":44,"radius":20,"timeoutMs":0}"#)
    #expect(early["textKnown"] == .bool(false))
    guard case .array(let mixed) = early["shapes"] else { return }
    #expect(!mixed.isEmpty)
    bench.slowMs = 0
    _ = try bench.read(#"{"timeoutMs":5000}"#)
    let late = try shapes(#"{"x":46,"y":44,"radius":20}"#)
    #expect(late["textKnown"] == .bool(true) && late["shapes"] == .array([]) && late["seq"].number! > 0)
    #expect { try shapes(#"{"x":-50,"y":44}"#) } throws: { ($0 as? NativeFailure)?.code == "INVALID_PARAMS" }
}

// ───── 参数 ─────

@Test func textAndShapeRequestsAreChecked() throws {
    func text(_ json: String) throws -> TextOptions { try TextOptions(RequestParameters(NativeRequest(data: Data(#"{"id":"1","method":"screenText","params":\#(json)}"#.utf8)))) }
    func shape(_ json: String) throws -> ShapeOptions { try ShapeOptions(RequestParameters(NativeRequest(data: Data(#"{"id":"1","method":"shapesAt","params":\#(json)}"#.utf8)))) }
    #expect(try text("{}") == TextOptions())
    let page = try text(#"{"display":"main","region":[1,2,3,4],"timeoutMs":0}"#)
    #expect(page.display == .main && page.region == CGRect(x: 1, y: 2, width: 3, height: 4) && page.timeoutMs == 0)
    let spot = try shape(#"{"x":1,"y":2,"radius":80,"timeoutMs":10}"#)
    #expect(spot.point == CGPoint(x: 1, y: 2) && spot.radius == 80 && spot.timeoutMs == 10 && ShapeOptions(.zero).radius == 40)
    for bad in [#"{"display":"left"}"#, #"{"region":[1,2,3]}"#, #"{"region":[1,2,0,4]}"#, #"{"timeoutMs":9000}"#, #"{"radius":40}"#] {
        #expect { try text(bad) } throws: { ($0 as? NativeFailure)?.code == "INVALID_ARGUMENT" }
    }
    for bad in ["{}", #"{"x":1}"#, #"{"x":1,"y":2,"radius":4}"#, #"{"x":1,"y":2,"radius":300}"#] {
        #expect { try shape(bad) } throws: { ($0 as? NativeFailure)?.code == "INVALID_ARGUMENT" }
    }
}
