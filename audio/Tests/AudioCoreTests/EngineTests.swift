import Foundation
import Testing
@testable import AudioCore

private func ramp(_ count: Int, from start: Int = 0) -> [Float] {
    (start..<(start + count)).map { Float(($0 % 20_000) - 10_000) / 32768 }
}

@Suite("一次对话的声音逻辑")
struct EngineTests {
    @Test func framesAreExactCopiesWhenRatesMatch() {
        let e = Engine(params: StartParams(inputRate: 16000, outputRate: 24000), deviceInputRate: 16000, deviceOutputRate: 24000)
        let x = ramp(1000)
        e.capture(x)
        let frames = e.takeOutbox().compactMap(\.audioFrame)
        #expect(frames.map(\.seq) == [0, 1, 2])
        #expect(frames.flatMap(\.pcm) == PCM.int16s(Array(x[0..<960])))
        e.capture(ramp(280, from: 1000))
        let next = e.takeOutbox().compactMap(\.audioFrame)
        #expect(next.map(\.seq) == [3])
        #expect(next[0].pcm == PCM.int16s(Array(ramp(1280)[960..<1280])))
    }

    @Test func framesFromA48kDevice() {
        let e = Engine(params: StartParams(inputRate: 24000, outputRate: 24000), deviceInputRate: 48000, deviceOutputRate: 48000)
        let x = Signal.sine(frequency: 1000, rate: 48000, count: 48000)
        for i in stride(from: 0, to: x.count, by: 512) { e.capture(Array(x[i..<min(i + 512, x.count)])) }
        let frames = e.takeOutbox().compactMap(\.audioFrame)
        #expect(frames.count == 49, "1 秒减去换算器的半个滤波器，最后一帧还没满")
        #expect(frames.allSatisfy { $0.pcm.count == 480 })
        let joined = PCM.floats(frames.flatMap(\.pcm))
        #expect(abs(Signal.magnitude(joined[2400..<21600], frequency: 1000, rate: 24000) - 0.5) < 0.01)
    }

    @Test func muteAndGateHoldFramesWithoutBurningSequenceNumbers() {
        let e = Engine(params: StartParams(inputRate: 16000, outputRate: 16000), deviceInputRate: 16000, deviceOutputRate: 16000)
        e.capture(ramp(640))
        e.muted = true
        e.capture(ramp(640, from: 640))
        e.muted = false
        e.gated = true
        e.capture(ramp(1920, from: 1280))
        e.gated = false
        e.capture(ramp(640, from: 3200))
        let frames = e.takeOutbox().compactMap(\.audioFrame)
        #expect(frames.map(\.seq) == [0, 1, 2, 3])
        #expect(frames[2].pcm == PCM.int16s(Array(ramp(3840)[3200..<3520])), "静音和暂时不听期间的声音丢掉，不是攒着")
        #expect(e.framesHeld == 8)
        #expect(e.framesSent == 4)
    }

    private func engine() -> Engine {
        Engine(params: StartParams(inputRate: 16000, outputRate: 16000), deviceInputRate: 16000, deviceOutputRate: 16000)
    }

    /// 暂时不听放开时用户说了一半：剩下的不送，报一次 clipped，停顿之后接着送。音量一直照报。
    @Test func theRestOfASentenceIsNotSentAfterTheGateOpens() {
        let e = engine()
        e.capture(PCM.floats(Sound.quiet(500)))
        e.gated = true
        e.capture(PCM.floats(Sound.talk(3)))
        let before = e.takeOutbox().compactMap(\.audioFrame).count
        e.gated = false
        e.capture(PCM.floats(Sound.quiet(40) + Sound.talk(4) + Sound.quiet(180)))
        let waiting = e.takeOutbox()
        #expect(waiting.filter { $0 == .clipped }.count == 1)
        #expect(waiting.compactMap(\.audioFrame).isEmpty)
        let levels = waiting.compactMap(\.levelValue)
        #expect(levels.count >= 27, "声圈不能停")
        #expect(levels.map(\.input).max()! > 0.5)

        let next = Sound.quiet(20) + Sound.talk(3)
        e.capture(PCM.floats(next))
        let after = e.takeOutbox()
        let frames = after.compactMap(\.audioFrame)
        #expect(frames.flatMap(\.pcm) == Sound.quiet(80) + next)
        #expect(frames.map(\.seq) == Array(before..<(before + frames.count)), "编号只给真正送出去的，不跳")
        #expect(!after.contains(.clipped))
        #expect(e.framesHeld + e.framesSent == (500 + 560 + 980 + 580) / 20)
    }

    /// 静音放开：用户自己点的，马上就送。暂时不听在静音的时候放开也一样。
    @Test func unmutingListensAtOnce() {
        for gatedToo in [false, true] {
            let e = engine()
            e.capture(PCM.floats(Sound.quiet(500)))
            e.gated = gatedToo
            e.capture(PCM.floats(Sound.talk(3)))
            e.muted = true
            e.gated = false
            e.capture(PCM.floats(Sound.talk(1)))
            _ = e.takeOutbox()
            e.muted = false
            let rest = Sound.talk(2)
            e.capture(PCM.floats(rest))
            let out = e.takeOutbox()
            #expect(out.compactMap(\.audioFrame).flatMap(\.pcm) == rest)
            #expect(!out.contains(.clipped))
        }
    }

    /// 静音期间的声音看都不看；还在暂时不听的话，静音放开之后照样不送，等放开时再看。
    @Test func mutingWhileGatedKeepsTheGate() {
        let e = engine()
        e.capture(PCM.floats(Sound.quiet(500)))
        _ = e.takeOutbox()
        e.gated = true
        e.muted = true
        e.capture(PCM.floats(Sound.talk(3)))
        e.muted = false
        e.capture(PCM.floats(Sound.quiet(100)))
        #expect(e.takeOutbox().compactMap(\.audioFrame).isEmpty)
        e.gated = false
        e.capture(PCM.floats(Sound.quiet(100)))
        let out = e.takeOutbox()
        #expect(out.compactMap(\.audioFrame).count == 5)
        #expect(!out.contains(.clipped), "静音时说的不算")
    }

    /// 它自己的声音从麦克风里绕回来：说完放开，不能当成用户说了一半。还没放完就放开（用户点了麦克风钮）：马上听。
    @Test func itsOwnVoiceComingBackIsNotTheUser() {
        for finished in [true, false] {
            let e = engine()
            e.capture(PCM.floats(Sound.quiet(500)))
            e.gated = true
            let voice = Sound.talk(5, db: -12)
            e.play(stream: "a", pcm: voice)
            e.end(stream: "a")
            var at = 0
            let total = voice.count / 320 * 320
            while at < (finished ? total : total / 2) {
                let echo = e.render(320)
                e.capture(echo)
                at += 320
                e.acknowledge(playedUpTo: Int64(at))
            }
            _ = e.takeOutbox()
            if finished { e.capture(PCM.floats(Sound.tail(300, from: -12, seconds: 0.3))) } else { _ = e.render(320) }
            e.gated = false
            let next = Sound.quiet(100) + Sound.talk(2)
            e.capture(PCM.floats(next))
            let out = e.takeOutbox()
            #expect(!out.contains(.clipped))
            #expect(out.compactMap(\.audioFrame).flatMap(\.pcm) == next)
        }
    }

    @Test func levelsEveryThirtiethOfASecondAndZeroWhenMuted() {
        let e = Engine(params: StartParams(inputRate: 16000, outputRate: 16000), deviceInputRate: 16000, deviceOutputRate: 16000)
        let loud = [Float](repeating: 0.3, count: 16000)
        e.capture(loud)
        var levels = e.takeOutbox().compactMap(\.levelValue)
        #expect(levels.count == 30)
        #expect(levels.last!.input > 0.9)
        e.muted = true
        e.capture(Array(loud[0..<1600]))
        levels = e.takeOutbox().compactMap(\.levelValue)
        #expect(levels.count == 3)
        #expect(levels.allSatisfy { $0.input == 0 }, "静音时你的音量报 0")
        e.muted = false
        e.gated = true
        e.capture(Array(loud[0..<1600]))
        levels = e.takeOutbox().compactMap(\.levelValue)
        #expect(levels.last!.input > 0.3, "暂时不听时音量照常量（约定只说静音报 0）")
    }

    @Test func outputLevelFollowsWhatIsPlayed() {
        let e = Engine(params: StartParams(inputRate: 16000, outputRate: 16000), deviceInputRate: 16000, deviceOutputRate: 16000)
        e.play(stream: "a", pcm: Signal.constant(16384, count: 8000))
        e.end(stream: "a")
        _ = e.render(4000)
        e.capture([Float](repeating: 0, count: 1600))
        let level = e.takeOutbox().compactMap(\.levelValue).last!
        #expect(level.output > 0.9)
        #expect(level.input == 0)
    }

    @Test func clearAlwaysAnswersOnce() {
        let e = Engine(params: StartParams(inputRate: 16000, outputRate: 24000), deviceInputRate: 16000, deviceOutputRate: 24000)
        e.clear(stream: nil)
        let empty = e.takeOutbox().compactMap(\.playedValue)
        #expect(empty.count == 1 && empty[0].stream == "" && empty[0].ms == 0 && !empty[0].done)
        e.play(stream: "r1", pcm: Signal.constant(1000, count: 24000))
        _ = e.render(2400)
        e.clear(stream: "r1")
        let cut = e.takeOutbox().compactMap(\.playedValue)
        #expect(cut.count == 1 && cut[0].stream == "r1" && cut[0].ms == 160 && !cut[0].done)
    }

    @Test func deviceRateChange() {
        let e = Engine(params: StartParams(inputRate: 16000, outputRate: 24000), deviceInputRate: 44100, deviceOutputRate: 44100)
        e.changeDeviceRates(input: 48000, output: 48000)
        #expect(e.deviceInputRate == 48000 && e.deviceOutputRate == 48000)
        e.capture([Float](repeating: 0.1, count: 4800))
        #expect(e.takeOutbox().compactMap(\.audioFrame).count == 4)
    }
}
