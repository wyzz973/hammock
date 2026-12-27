import Foundation
import Synchronization
import Testing
@testable import AudioCore

/// 假识别器：催定稿时按脚本吐字，也可以装作坏了、不理人、或者很慢。
private final class FakeRecognizer: EarRecognizer {
    struct State {
        var fed = 0
        var settles: [Int64] = []
        var closed = false
        var from: Int64 = 0
    }

    let state = Mutex(State())
    let report: @Sendable (RecognizerEvent) -> Void
    let text: @Sendable (Int) -> String
    let slowness: Double
    let silent: Bool

    init(report: @escaping @Sendable (RecognizerEvent) -> Void, silent: Bool = false, slowness: Double = 0, text: @escaping @Sendable (Int) -> String) {
        self.report = report
        self.silent = silent
        self.slowness = slowness
        self.text = text
    }

    func feed(_ samples: [Int16]) {
        if slowness > 0 { Thread.sleep(forTimeInterval: slowness) }
        state.withLock { $0.fed += samples.count }
    }

    func settle(through sample: Int64) {
        let (k, from) = state.withLock { s -> (Int, Int64) in
            defer { s.from = sample }
            s.settles.append(sample)
            return (s.settles.count - 1, s.from)
        }
        guard !silent else { return }
        report(.result(from: from + 4800, to: sample, text: text(k), final: true))
        report(.settled(through: sample))
    }

    func close() { state.withLock { $0.closed = true } }
}

/// 收信箱单独放：Ear 的处理任务可能比 Rig 活得久一点。
private final class Inbox: Sendable {
    let sent = Mutex<[HelperMessage]>([])
    let opened = Mutex<[FakeRecognizer]>([])
    let opens = Atomic<Int>(0)
}

/// 一个 Ear 加上收信箱。声音一口气喂进去，给的时刻是真的时钟。
private final class Rig {
    private let inbox: Inbox
    let ear: Ear
    var sent: [HelperMessage] { inbox.sent.withLock { $0 } }
    var opened: [FakeRecognizer] { inbox.opened.withLock { $0 } }

    static func now() -> Double { Double(DispatchTime.now().uptimeNanoseconds) / 1e6 }

    /// make：第几次打开（从 0 数）时给什么；抛错就是打不开。
    init(limits: Ear.Limits = Ear.Limits(), tuning: EarTuning = EarTuning(),
         make: @escaping @Sendable (Int, @escaping @Sendable (RecognizerEvent) -> Void) async throws -> FakeRecognizer) {
        let inbox = Inbox()
        self.inbox = inbox
        ear = Ear(clock: { Rig.now() }, open: { _, report in
            let r = try await make(inbox.opens.add(1, ordering: .relaxed).oldValue, report)
            inbox.opened.withLock { $0.append(r) }
            return r
        }, send: { m in inbox.sent.withLock { $0 += m } }, log: { _ in }, limits: limits, tuning: tuning)
    }

    func begin(endMs: Int = 200, speaking: Bool = false) { ear.begin(EarParams(endMs: endMs, speaking: speaking), inputRate: 16_000, frameMs: 20) }

    func play(_ s: [Int16]) {
        for i in stride(from: 0, to: s.count - 319, by: 320) { ear.hear(Array(s[i..<(i + 320)]), at: Rig.now()) }
    }

    static func tone(_ ms: Int) -> [Int16] { (0..<(ms * 16)).map { Int16(4000 * min(1, Double(ms * 16 - $0) / 160) * sin(Double($0) * 0.118)) } }
    static func quiet(_ ms: Int) -> [Int16] { [Int16](repeating: 0, count: ms * 16) }
    func utter() { play(Self.quiet(300) + Self.tone(300) + Self.quiet(260)) }

    func wait(_ seconds: Double = 5, _ done: () -> Bool) async -> Bool {
        let end = Date().addingTimeInterval(seconds)
        while Date() < end {
            if done() { return true }
            try? await Task.sleep(for: .milliseconds(2))
        }
        return done()
    }

    var finals: [String] { sent.compactMap { if case .heard(_, let t, true, _) = $0 { t } else { nil } } }
    var numbers: [Int] { sent.compactMap { if case .heard(let n, _, true, _) = $0 { n } else { nil } } }
    var states: [HelperMessage] { sent.filter { $0.type == "ear" } }
    var speaking: [Bool] { sent.compactMap { if case .speaking(let on) = $0 { on } else { nil } } }
}

@Suite("听写的开关、出错和不拖累别人")
struct EarTests {
    @Test func reportsOkThenHears() async throws {
        let rig = Rig { _, report in FakeRecognizer(report: report) { "第\($0)句" } }
        rig.begin()
        #expect(await rig.wait { rig.states == [.ear(.ok, detail: nil)] })
        rig.utter()
        rig.utter()
        #expect(await rig.wait { rig.finals == ["第0句", "第1句"] })
        #expect(rig.numbers == [0, 1])
        #expect(rig.ear.stats.segments == 2)
    }

    /// 刚开始对话就说的那句：识别器还没开好，声音先攒着，开好了从头补上。
    @Test func soundBeforeTheRecognizerIsReadyIsNotLost() async throws {
        let rig = Rig { _, report in
            try await Task.sleep(for: .milliseconds(150))
            return FakeRecognizer(report: report) { _ in "下一页" }
        }
        rig.begin()
        rig.utter()
        #expect(rig.sent.isEmpty)
        #expect(await rig.wait { rig.finals == ["下一页"] })
        #expect(rig.states == [.ear(.ok, detail: nil)])
    }

    @Test func unavailableIsReportedOnceAndNothingElseHappens() async throws {
        let rig = Rig { _, _ in throw EarUnavailable("没有装模型") }
        rig.begin()
        #expect(await rig.wait { rig.states == [.ear(.unavailable, detail: "没有装模型")] })
        rig.utter()
        try await Task.sleep(for: .milliseconds(50))
        #expect(rig.sent.count == 1)
        #expect(rig.opened.isEmpty, "没装模型不再试第二次")
        rig.begin()
        #expect(await rig.wait { rig.states.count == 2 }, "参数一样的 start：把状态再报一次")
    }

    @Test func oneFailureReopensTheSecondGivesUp() async throws {
        let rig = Rig { k, report in FakeRecognizer(report: report) { _ in "第\(k)个识别器" } }
        rig.begin()
        #expect(await rig.wait { rig.states.count == 1 })
        rig.utter()
        #expect(await rig.wait { rig.finals.count == 1 })
        rig.opened[0].report(.failed("断了"))
        #expect(await rig.wait { rig.opened.count == 2 })
        rig.utter()
        #expect(await rig.wait { rig.finals == ["第0个识别器", "第1个识别器"] })
        #expect(rig.numbers == [0, 1], "重开之后编号接着数")
        #expect(rig.states.count == 1, "重开成功不另外报")
        #expect(rig.opened[0].state.withLock { $0.closed })

        rig.opened[0].report(.failed("旧的那个又说话了"))
        rig.opened[1].report(.failed("又断了"))
        #expect(await rig.wait { rig.states.last == .ear(.unavailable, detail: "又断了") })
        rig.utter()
        try await Task.sleep(for: .milliseconds(50))
        #expect(rig.finals.count == 2)
        #expect(rig.opened.count == 2)
        #expect(rig.ear.stats.restarts == 1)
    }

    @Test func aFailureLongAfterTheLastOneReopensAgain() async throws {
        var limits = Ear.Limits()
        limits.retryAfterMs = 30
        let rig = Rig(limits: limits) { _, report in FakeRecognizer(report: report) { _ in "好" } }
        rig.begin()
        for k in 0..<3 {
            #expect(await rig.wait { rig.opened.count == k + 1 })
            try await Task.sleep(for: .milliseconds(60))
            rig.opened[k].report(.failed("断了"))
        }
        #expect(await rig.wait { rig.opened.count == 4 })
        #expect(rig.states == [.ear(.ok, detail: nil)])
    }

    @Test func aRecognizerThatStopsAnsweringIsReplaced() async throws {
        var tuning = EarTuning()
        tuning.stuckMs = 80
        let rig = Rig(tuning: tuning) { k, report in FakeRecognizer(report: report, silent: k == 0) { _ in "回来了" } }
        rig.begin()
        #expect(await rig.wait { rig.states.count == 1 })
        rig.utter()
        #expect(await rig.wait { rig.opened.count == 2 })
        rig.utter()
        #expect(await rig.wait { rig.finals == ["回来了"] })
    }

    @Test func openingThatNeverFinishesGivesUp() async throws {
        var limits = Ear.Limits()
        limits.openTimeoutMs = 60
        let rig = Rig(limits: limits) { _, report in
            try? await Task.sleep(for: .seconds(1))
            return FakeRecognizer(report: report) { _ in "太晚了" }
        }
        rig.begin()
        #expect(await rig.wait { rig.states.count == 1 })
        #expect(rig.states.first?.line.contains("unavailable") == true)
    }

    /// discard 返回之后，之前听到的一个字都不会再出去，哪怕识别器正好在这时给出定稿。
    @Test func nothingHeardBeforeDiscardComesOutAfterIt() async throws {
        for _ in 0..<40 {
            let rig = Rig { _, report in FakeRecognizer(report: report) { _ in "不该出来" } }
            rig.begin()
            #expect(await rig.wait { rig.states.count == 1 })
            rig.utter()
            rig.ear.discard()
            let before = rig.finals.count
            try await Task.sleep(for: .milliseconds(5))
            #expect(rig.finals.count == before)
        }
    }

    /// 接下来的声音从一句话的中间开始：这半句不听，停一下之后照常。编号跳一个。
    @Test func afterMissingSoundItWaitsForAPause() async throws {
        let rig = Rig { _, report in FakeRecognizer(report: report) { _ in "好" } }
        rig.begin()
        #expect(await rig.wait { rig.states.count == 1 })
        rig.ear.discard()
        rig.ear.missed()
        rig.play(Rig.tone(300) + Rig.quiet(260))
        rig.utter()
        #expect(await rig.wait { rig.finals.count == 1 })
        try await Task.sleep(for: .milliseconds(20))
        #expect(rig.numbers == [1])
        #expect(rig.opened[0].state.withLock { $0.settles.count } == 1, "那半句连识别器都没进")
    }

    @Test func stopThenStartKeepsCounting() async throws {
        let rig = Rig { _, report in FakeRecognizer(report: report) { _ in "好" } }
        rig.begin()
        rig.utter()
        #expect(await rig.wait { rig.finals.count == 1 })
        rig.ear.end()
        #expect(await rig.wait { rig.opened[0].state.withLock { $0.closed } })
        rig.utter()   // 停了之后的声音不要
        rig.begin(endMs: 160)
        rig.utter()
        #expect(await rig.wait { rig.finals.count == 2 })
        #expect(rig.numbers == [0, 1])
        #expect(rig.states.count == 2, "每次 start 都报一次开好了没有")
    }

    @Test func stoppingMidSentenceSkipsANumber() async throws {
        let rig = Rig { _, report in FakeRecognizer(report: report) { _ in "好" } }
        rig.begin()
        #expect(await rig.wait { rig.states.count == 1 })
        rig.play(Rig.quiet(300) + Rig.tone(300))   // 没说完
        rig.ear.end()
        rig.begin()
        #expect(await rig.wait { rig.states.count == 2 })
        rig.utter()
        #expect(await rig.wait { rig.finals.count == 1 })
        #expect(rig.numbers == [1], "说到一半停掉的那段占了 0 号")
    }

    /// 要了才报：开口时一条，停顿满了一条，都在这一段的字定稿之前。
    @Test func reportsWhenSpeechStartsAndPauses() async throws {
        let rig = Rig { _, report in FakeRecognizer(report: report) { "第\($0)句" } }
        rig.begin(speaking: true)
        #expect(await rig.wait { rig.states.count == 1 })
        for k in 1...2 {
            rig.play(Rig.quiet(300) + Rig.tone(300))
            #expect(await rig.wait { rig.speaking.count == k * 2 - 1 })
            #expect(rig.finals.count == k - 1, "还没说完")
            rig.play(Rig.quiet(260))
            #expect(await rig.wait { rig.finals.count == k })
        }
        #expect(rig.sent.map(\.type) == ["ear", "speaking", "speaking", "heard", "speaking", "speaking", "heard"])
        #expect(rig.speaking == [true, false, true, false])
    }

    /// 要了 speaking 的主机靠空的定稿把先给的字收回；没要的不认识它，不发。
    @Test func wordsTakenBackAreReportedOnlyWithSpeaking() async throws {
        for speaking in [true, false] {
            let rig = Rig { _, report in FakeRecognizer(report: report) { $0 == 0 ? "" : "点导出" } }
            rig.begin(speaking: speaking)
            #expect(await rig.wait { rig.states.count == 1 })
            rig.play(Rig.quiet(300) + Rig.tone(300))
            #expect(await rig.wait { rig.opened[0].state.withLock { $0.fed } > 0 })
            rig.opened[0].report(.result(from: 0, to: 4800, text: "嗯", final: false))
            rig.play(Rig.quiet(260))
            rig.utter()
            #expect(await rig.wait { rig.finals.last == "点导出" })
            #expect(rig.finals == (speaking ? ["", "点导出"] : ["点导出"]))
            #expect(rig.numbers == (speaking ? [0, 1] : [1]))
        }
    }

    @Test func speakingIsNotReportedUnlessAsked() async throws {
        let rig = Rig { _, report in FakeRecognizer(report: report) { _ in "好" } }
        rig.begin()
        rig.utter()
        #expect(await rig.wait { rig.finals.count == 1 })
        #expect(rig.speaking.isEmpty)
    }

    /// 说到一半静音、停止、听写坏了：开了口的一定有一条收口，不让主机以为一直有人在说。
    @Test func speakingAlwaysEnds() async throws {
        let cuts: [(Rig) -> Void] = [{ $0.ear.discard() }, { $0.ear.missed() }, { $0.ear.end() }, { $0.opened[0].report(.failed("断了")) }]
        for (k, cut) in cuts.enumerated() {
            let rig = Rig { _, report in FakeRecognizer(report: report) { _ in "好" } }
            rig.begin(speaking: true)
            #expect(await rig.wait { rig.states.count == 1 })
            rig.play(Rig.quiet(300) + Rig.tone(300))
            #expect(await rig.wait { rig.speaking == [true] })
            cut(rig)
            #expect(await rig.wait { rig.speaking == [true, false] }, "第 \(k) 种")
        }
    }

    /// 识别器慢得离谱：hear 照样立刻返回，丢的只是听写的那份；缓过来之后接着听。
    @Test func aSlowRecognizerNeverBlocksTheCaller() async throws {
        var limits = Ear.Limits()
        limits.backlogFrames = 20
        let rig = Rig(limits: limits) { _, report in FakeRecognizer(report: report, slowness: 0.02) { "第\($0)句" } }
        rig.begin()
        #expect(await rig.wait { rig.states.count == 1 })
        let from = Rig.now()
        rig.play(Rig.quiet(300) + Rig.tone(3000))
        #expect(Rig.now() - from < 200, "165 帧，识别器要花 3 秒，喂的人不等")
        #expect(rig.ear.stats.droppedFrames > 100)
        try await Task.sleep(for: .milliseconds(600))
        for _ in 0..<4 {   // 慢慢来，别再挤满
            for f in [Rig.quiet(100), Rig.tone(100), Rig.quiet(100), Rig.quiet(120)] {
                rig.play(f)
                try await Task.sleep(for: .milliseconds(130))
            }
        }
        #expect(await rig.wait { !rig.finals.isEmpty })
    }
}
