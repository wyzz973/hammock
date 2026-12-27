import Foundation
import Testing
@testable import AudioCore

private func voiced(_ s: [Int16], speaking: Bool) -> [Bool] {
    var d = PauseDetector(sampleRate: 16_000)
    return Sound.frames(s).map { d.push($0, speaking: speaking) }
}

/// 一整段声音切成几段话，返回每段的开头和结尾（毫秒，结尾是最后一帧有声音的）。
private func spans(_ s: [Int16], endMs: Int = 200) -> [ClosedRange<Int>] {
    var d = PauseDetector(sampleRate: 16_000)
    var sp = SpeechSpans(endMs: endMs)
    var out: [ClosedRange<Int>] = []
    var from = 0
    for (i, f) in Sound.frames(s).enumerated() {
        switch sp.push(voiced: d.push(f, speaking: sp.speaking)) {
        case .began(let ago): from = (i - ago) * 20
        case .ended: out.append(from...((i + 1 - sp.quietFrames) * 20))
        case .none: break
        }
    }
    return out
}

@Suite("停顿判断")
struct PauseTests {
    @Test func silenceIsNeverSpeech() {
        #expect(!voiced(Sound.quiet(3000), speaking: false).contains(true))
        #expect(!voiced(Sound.quiet(3000), speaking: true).contains(true))
    }

    @Test func quietRoomFindsBothEndsExactly() {
        #expect(spans(Sound.quiet(500) + Sound.voice(600) + Sound.quiet(500)) == [500...1100])
    }

    @Test func steadyNoiseIsNotSpeechFromTheFirstFrame() {
        for db in [-45.0, -35, -30] {
            for pink in [false, true] {
                let s = Sound.mix(Sound.quiet(4000), Sound.noise(4000, db: db, pink: pink))
                #expect(!voiced(s, speaking: false).contains(true), "\(db) 分贝\(pink ? "粉" : "白")噪声")
            }
        }
    }

    @Test func pausesAreFoundUnderNoise() throws {
        for db in [-45.0, -35] {
            for pink in [false, true] {
                let clean = Sound.quiet(1000) + Sound.voice(600) + Sound.quiet(260) + Sound.voice(500) + Sound.quiet(800)
                let got = spans(Sound.mix(clean, Sound.noise(3160, db: db, pink: pink)))
                #expect(got == [1000...1600, 1860...2360], "\(db) 分贝\(pink ? "粉" : "白")噪声：\(got)")
            }
        }
    }

    /// 风扇突然开了：先当成有声音，两秒多一点之后就知道它是底噪，不会一直“还在说”。
    @Test func suddenNoiseStopsCountingAsSpeechAfterTheWindow() throws {
        let s = Sound.quiet(1000).map(Double.init) + Sound.noise(5000, db: -35).map { $0 * 32768 }
        let got = spans(s.map { Int16($0) })
        let only = try #require(got.first)
        #expect(got.count == 1)
        #expect(only.lowerBound == 1000)
        #expect((2800...3400).contains(only.upperBound), "\(only)")
    }

    /// 房间里的余音不算在说：RT60 约 0.4 秒的尾巴，掉下去 20 分贝就算停了。
    @Test func reverbTailIsNotSpeech() throws {
        let tail = Sound.noise(500, db: -26).enumerated().map { $1 * pow(10, -3 * Double($0) / (0.4 * 16_000)) }
        let s = Sound.quiet(500) + Sound.voice(500, db: -15) + tail.map { Int16($0 * 32768) } + Sound.quiet(500)
        let got = try #require(spans(s).first)
        #expect((1000...1100).contains(got.upperBound), "\(got)")
    }

    /// 越说越轻不是余音：每秒轻 9 分贝，一直算在说。
    @Test func fadingVoiceIsStillSpeech() throws {
        let s = Sound.talk(15, db: -15).enumerated().map { i, v in Int16(Double(v) * pow(10, -9 * Double(i) / 16_000 / 20)) }
        #expect(spans(Sound.quiet(500) + s + Sound.quiet(500)) == [500...3460])
    }

    @Test func aClickIsNeitherSpeechNorABreakInThePause() {
        let click = Sound.voice(20, db: -15)
        #expect(spans(Sound.quiet(400) + click + Sound.quiet(800)).isEmpty)
        // 说完 100 毫秒时鼠标咔哒一声：还是从话的结尾算停顿。
        #expect(spans(Sound.quiet(400) + Sound.voice(400) + Sound.quiet(100) + click + Sound.quiet(400)) == [400...800])
    }

    @Test func endMsDecidesWhichPausesCut() {
        let s = Sound.quiet(400) + Sound.voice(400) + Sound.quiet(180) + Sound.voice(400) + Sound.quiet(600)
        #expect(spans(s, endMs: 160).count == 2)
        #expect(spans(s, endMs: 200).count == 1)
        #expect(spans(s, endMs: 300).count == 1)
    }

    @Test func lengthsAreInMillisecondsWhateverTheFrame() {
        var a = SpeechSpans(endMs: 200, frameMs: 10)
        let events = (0..<60).map { a.push(voiced: $0 >= 10 && $0 < 30) }
        #expect(events.firstIndex(of: .began(framesAgo: 5)) == 15, "60 毫秒有声音才算开口")
        #expect(events.firstIndex(of: .ended) == 49, "最后一帧有声音的是第 29 帧，再过 20 帧")
    }
}

/// 把 EarCore 当黑盒用：按实时喂声音，记下它要识别器做什么、往外发什么。
private final class Bench {
    let core: EarCore
    let frame: Int
    private(set) var clock = 0.0
    private(set) var fed: [Int16] = []
    private(set) var settles: [Int64] = []
    private(set) var heard: [EarCore.Action] = []

    init(endMs: Int = 200, rate: Int = 16_000, tuning: EarTuning = EarTuning(), firstNumber: Int = 0, withdraws: Bool = false) {
        core = EarCore(endMs: endMs, inputRate: rate, frameMs: 20, firstNumber: firstNumber, withdraws: withdraws, tuning: tuning)
        frame = rate / 50
    }

    func take(_ actions: [EarCore.Action]) {
        for a in actions {
            switch a {
            case .feed(let s): fed += s
            case .settle(let t):
                #expect(t == Int64(fed.count), "催的就是刚送到的地方")
                settles.append(t)
            case .heard: heard.append(a)
            }
        }
    }

    func play(_ s: [Int16]) {
        for f in Sound.frames(s, size: frame) {
            clock += 20
            take(core.hear(f, at: clock, now: clock))
        }
    }

    /// 识别器过了 ms 毫秒给出一截字，管的是从 from 到 to 的声音。
    func result(_ text: String, from: Int64, to: Int64, final: Bool, after ms: Double = 0) {
        clock += ms
        take(core.result(from: from, to: to, text: text, final: final, now: clock))
    }

    func settled(after ms: Double = 0) {
        clock += ms
        take(core.settled(through: settles.last ?? 0, now: clock))
    }

    func wait(_ ms: Double) {
        clock += ms
        take(core.tick(now: clock))
    }

    /// 说一段、停到定稿、识别器给出 text 并定完。
    func utter(_ text: String, ms: Int = 500) {
        let from = settles.last ?? 0
        play(Sound.voice(ms) + Sound.quiet(200))
        result(text, from: from, to: settles.last ?? 0, final: true, after: 25)
        settled(after: 5)
    }

    var finals: [String] { heard.compactMap { if case .heard(_, let t, true, _) = $0 { t } else { nil } } }
    var numbers: [Int] { heard.compactMap { if case .heard(let n, _, _, _) = $0 { n } else { nil } } }
}

@Suite("听写的分段和往外发什么")
struct EarCoreTests {
    @Test func nothingIsFedUntilSomeoneSpeaks() {
        let b = Bench()
        b.play(Sound.quiet(5000))
        #expect(b.fed.isEmpty)
        #expect(b.settles.isEmpty)
    }

    @Test func oneUtterance() throws {
        let b = Bench()
        b.play(Sound.quiet(600))
        let voice = Sound.voice(500)
        b.play(voice)
        b.play(Sound.quiet(180))
        #expect(b.settles.isEmpty, "停顿还没满")
        b.play(Sound.quiet(20))
        let at = try #require(b.settles.first)
        #expect(at == Int64((300 + 500 + 200) * 16), "开口前 300 毫秒、话、停顿")
        #expect(b.fed.count == Int(at) + 40 * 16, "催完马上再补 40 毫秒静音")
        #expect(Array(b.fed[(300 * 16)..<(800 * 16)]) == voice, "话原样送到，开头那几帧没有丢")
        b.result("点下一也", from: 0, to: at, final: false, after: 10)
        b.result("点下一页", from: 4800, to: at, final: true, after: 15)
        #expect(b.heard == [.heard(n: 0, text: "点下一也", final: false, silenceMs: 210), .heard(n: 0, text: "点下一页", final: true, silenceMs: 225)])
        b.settled(after: 5)
        b.wait(100)
        #expect(b.heard.count == 2, "定稿只发一次")
        #expect(b.core.deadline == nil)
    }

    @Test func speechFromTheVeryFirstFrameGetsPaddedWithSilence() {
        let b = Bench()
        b.play(Sound.quiet(40) + Sound.voice(400) + Sound.quiet(200))
        #expect(b.settles == [Int64((300 + 400 + 200) * 16)], "前面只有 40 毫秒安静，补够 300")
        #expect(b.fed[..<(300 * 16)].allSatisfy { $0 == 0 })
    }

    @Test func unchangedAndEmptyTextIsNotSent() {
        let b = Bench()
        b.play(Sound.quiet(400) + Sound.voice(600))
        b.result("", from: 0, to: 8000, final: false)
        b.result(" 。", from: 0, to: 8000, final: false)
        b.result("往下", from: 0, to: 8000, final: false)
        b.result("往下", from: 0, to: 9600, final: false)
        b.result(" 往下 ", from: 0, to: 9600, final: false)
        #expect(b.heard == [.heard(n: 0, text: "往下", final: false, silenceMs: 0)])
    }

    /// 什么都没听出来的一段（咳嗽、关门）不发，也不占编号。
    @Test func nothingRecognizedMeansNoMessageAndNoNumber() {
        let b = Bench()
        b.play(Sound.quiet(400) + Sound.voice(300) + Sound.quiet(200))
        b.settled(after: 20)
        #expect(b.core.deadline != nil, "字可能还在路上，等一小会儿")
        b.wait(40)
        #expect(b.core.deadline == nil)
        b.utter("全选")
        #expect(b.heard == [.heard(n: 0, text: "全选", final: true, silenceMs: 225)])
    }

    /// 先给过字，定稿时又说什么也不是（把关门声听成了“嗯”）：要了 withdraws 就补一条空的定稿，主机好把那几个字收回去。
    /// 不补的话只看得出编号跳了，和漏听了一段分不开。没给过字的、作废的照旧什么都不发。
    @Test func wordsTakenBackEndWithAnEmptyFinal() {
        for withdraws in [true, false] {
            let b = Bench(withdraws: withdraws)
            b.play(Sound.quiet(400) + Sound.voice(300))
            b.result("嗯", from: 0, to: 8000, final: false)
            b.play(Sound.quiet(200))
            b.result("", from: 0, to: b.settles[0], final: true, after: 20)
            b.settled(after: 2)
            let said = EarCore.Action.heard(n: 0, text: "嗯", final: false, silenceMs: 0)
            #expect(b.heard == (withdraws ? [said, .heard(n: 0, text: "", final: true, silenceMs: 220)] : [said]))
            b.play(Sound.quiet(400) + Sound.voice(300) + Sound.quiet(200))
            b.settled(after: 20)
            b.wait(40)
            b.play(Sound.quiet(400) + Sound.voice(300))
            b.result("点", from: b.settles[1], to: b.settles[1] + 8000, final: false)
            b.take(b.core.discard(now: b.clock))
            b.settled(after: 20)
            b.wait(40)
            #expect(b.finals.count == (withdraws ? 1 : 0))
            #expect(b.numbers.last == 1)
        }
    }

    /// “定完了”比字先到一步：字还是要发出去。
    @Test func textThatArrivesJustAfterSettled() {
        let b = Bench()
        b.play(Sound.quiet(400) + Sound.voice(300) + Sound.quiet(200))
        b.settled(after: 20)
        b.result("撤销", from: 0, to: b.settles[0], final: true, after: 1)
        #expect(b.finals == ["撤销"])
    }

    /// 只有会变的字、没有等到定稿的字：等一小会儿之后照样当定稿发。
    @Test func volatileTextBecomesFinalWhenNothingElseComes() {
        let b = Bench()
        b.play(Sound.quiet(400) + Sound.voice(300) + Sound.quiet(200))
        b.result("撤销", from: 0, to: b.settles[0], final: false, after: 10)
        b.settled(after: 10)
        #expect(b.finals.isEmpty)
        b.wait(40)
        #expect(b.finals == ["撤销"])
        #expect(b.numbers == [0, 0])
    }

    @Test func aLongSegmentMaySettleInPieces() {
        let b = Bench()
        b.play(Sound.quiet(400) + Sound.voice(2000) + Sound.quiet(200))
        let end = b.settles[0]
        b.result("把部门切到", from: 0, to: end / 2, final: true, after: 10)
        #expect(b.finals.isEmpty, "只定到一半")
        b.result("设计组", from: end / 2, to: end - 320, final: true, after: 10)
        #expect(b.finals == ["把部门切到设计组"])
    }

    @Test func pauseInTheMiddleMakesTwoSegments() throws {
        let b = Bench()
        b.play(Sound.quiet(500) + Sound.voice(600) + Sound.quiet(240) + Sound.voice(400) + Sound.quiet(200))
        #expect(b.settles.count == 2)
        let (one, two) = (b.settles[0], b.settles[1])
        // 第二段前面：补的 40 毫秒，再加 300 毫秒安静（停顿里真正安静的那些，不够的补零）。
        #expect(two - one == Int64((40 + 300 + 400 + 200) * 16))
        b.result("把冯洋的金额", from: 4800, to: one, final: true, after: 10)
        b.result("改成 99", from: one + 5440, to: two, final: true, after: 10)
        #expect(b.finals == ["把冯洋的金额", "改成 99"])
        #expect(b.numbers == [0, 1])
    }

    /// 前一段还没定稿，后一段的字已经来了：留着，等前一段发完再发，编号和次序不乱。
    @Test func laterSegmentWaitsForTheEarlierOne() {
        let b = Bench()
        b.play(Sound.quiet(500) + Sound.voice(600) + Sound.quiet(220) + Sound.voice(300))
        let one = b.settles[0]
        b.result("改成", from: one, to: one + 8000, final: false)
        #expect(b.heard.isEmpty)
        b.result("把金额", from: 4800, to: one, final: true)
        #expect(b.heard.count == 2)
        #expect(b.numbers == [0, 1])
        #expect(b.finals == ["把金额"])
    }

    /// 静音、暂时不听：听到一半的不发，编号照常往下走，识别器里的也清干净。
    @Test func discardDropsWhatWasHalfHeard() throws {
        let b = Bench()
        b.play(Sound.quiet(500) + Sound.voice(600))
        b.result("把冯", from: 0, to: 9000, final: false)
        b.take(b.core.discard(now: b.clock))
        let at = try #require(b.settles.first, "作废也要催定稿：不然这半句会混进下一段")
        #expect(b.fed.count == Int(at) + 640)
        b.result("把冯洋", from: 4800, to: at, final: true, after: 20)
        b.settled(after: 5)
        b.wait(100)
        #expect(b.heard.count == 1, "作废之后不再发")
        b.play(Sound.quiet(300))
        b.utter("全选")
        #expect(b.finals == ["全选"])
        #expect(b.numbers == [0, 1], "作废的那段用掉了 0")
    }

    @Test func discardAlsoDropsASegmentThatIsStillSettling() {
        let b = Bench()
        b.play(Sound.quiet(500) + Sound.voice(600) + Sound.quiet(200))
        b.take(b.core.discard(now: b.clock))
        b.result("全选", from: 4800, to: b.settles[0], final: true, after: 20)
        b.settled()
        b.wait(100)
        #expect(b.heard.isEmpty)
        #expect(b.settles.count == 1, "已经催过了，不用再催")
        b.play(Sound.quiet(60))
        b.utter("撤销")
        #expect(b.numbers == [1], "一个字都没发出去的也占一个编号：主机看得出少了一段")
    }

    /// 静音、暂时不听之后送来的声音，该从哪儿开始已经看过了（ResumeGuard）：头一帧就有声音也直接听。
    @Test func listensAtOnceAfterDiscard() {
        let b = Bench()
        b.play(Sound.quiet(500))
        b.take(b.core.discard(now: b.clock))
        b.play(Sound.talk(2) + Sound.quiet(200))
        #expect(b.settles.count == 1)
        b.result("撤销", from: 4800, to: b.settles[0], final: true)
        b.settled()
        #expect(b.finals == ["撤销"])
        #expect(b.numbers == [0])
    }

    @Test func discardingInSilenceSkipsNothing() {
        let b = Bench()
        b.play(Sound.quiet(500))
        b.utter("全选")
        b.play(Sound.quiet(500))
        b.take(b.core.discard(now: b.clock))
        b.play(Sound.quiet(300))
        b.utter("撤销")
        #expect(b.numbers == [0, 1])
        b.take(b.core.discard(now: b.clock, lost: true))
        b.play(Sound.quiet(500))
        b.utter("重做")
        #expect(b.numbers == [0, 1, 3], "丢过声音：不知道里面说了什么，算少了一段")
    }

    /// 丢过声音：正说着的那句掐了头，不能当成一句发；停一下之后照常。
    @Test func afterLosingSoundTheRestOfTheSentenceIsIgnored() {
        let b = Bench()
        b.play(Sound.quiet(500) + Sound.voice(400))
        b.take(b.core.discard(now: b.clock, lost: true))
        let fed = b.fed.count
        b.play(Sound.voice(800) + Sound.quiet(180))
        #expect(b.fed.count == fed)
        b.play(Sound.quiet(20))
        b.result("", from: 0, to: b.settles[0], final: true)
        b.utter("撤销")
        #expect(b.finals == ["撤销"])
    }

    @Test func aNewRecognizerStartsItsTimelineFromZero() {
        let b = Bench()
        b.play(Sound.quiet(500))
        b.utter("全选")
        b.play(Sound.quiet(300) + Sound.voice(300))
        b.core.restart()
        let before = b.fed.count
        b.play(Sound.voice(300) + Sound.quiet(400))
        #expect(b.fed.count == before, "换的时候正说着的半句不要")
        for f in Sound.frames(Sound.voice(400) + Sound.quiet(180)) { _ = b.core.hear(f, at: 0, now: 0) }
        let last = b.core.hear(Sound.quiet(20), at: 0, now: 0)
        #expect(last.contains(.settle(through: Int64((300 + 400 + 200) * 16))), "\(last.count)")
        #expect(b.core.upcomingNumber == 2, "编号接着数，断掉的那段占一个")
    }

    @Test func silenceMsCountsFromTheLastVoicedFrame() {
        let b = Bench(endMs: 300)
        b.play(Sound.quiet(500) + Sound.voice(400) + Sound.quiet(120))
        b.result("往下", from: 0, to: 8000, final: false, after: 7)
        #expect(b.heard.last == .heard(n: 0, text: "往下", final: false, silenceMs: 127))
        b.play(Sound.quiet(180))
        b.result("往下滚", from: 0, to: b.settles[0], final: true, after: 21)
        #expect(b.heard.last == .heard(n: 0, text: "往下滚", final: true, silenceMs: 328))
    }

    /// 主机要 24 kHz 时换算成 16 kHz 再送，停顿照样在满 200 毫秒的那一帧判出来。
    @Test func otherInputRatesAreConverted() throws {
        let b = Bench(rate: 24_000)
        b.play(Sound.quiet(600, rate: 24_000) + Sound.voice(500, rate: 24_000) + Sound.quiet(200, rate: 24_000))
        let at = try #require(b.settles.first)
        #expect(abs(at - Int64(1000 * 16)) < 48, "差的只是换算器压着的不到 3 毫秒：\(at)")
        #expect(b.clock == 1300)
    }

    @Test func aSegmentCannotGrowForever() {
        var t = EarTuning()
        t.maxSegmentMs = 2_000
        let b = Bench(tuning: t)
        b.play(Sound.quiet(400) + Sound.talk(25))
        #expect(b.settles.count == 2)
        #expect(b.core.speaking)
    }

    @Test func stuckAfterThreeSecondsWithoutAnswer() {
        let b = Bench()
        b.play(Sound.quiet(400) + Sound.voice(300) + Sound.quiet(200))
        #expect(b.core.deadline == b.clock + 3000)
        #expect(!b.core.isStuck(now: b.clock + 2999))
        #expect(b.core.isStuck(now: b.clock + 3000))
        b.settled()
        #expect(!b.core.isStuck(now: b.clock + 9000))
    }
}
