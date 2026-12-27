import Foundation
import Testing
@testable import AudioCore

/// 这里的采样率用 1000：一个采样就是一毫秒，期望值一眼能对上。
private func makeQueue(_ configure: (inout PlaybackTuning) -> Void = { _ in }) -> PlaybackQueue {
    var t = PlaybackTuning()
    configure(&t)
    return PlaybackQueue(sourceRate: 1000, deviceRate: 1000, tuning: t)
}

private let half: Int16 = 16384          // 0.5
private let quarter: Int16 = -8192       // -0.25

private func played(_ q: PlaybackQueue) -> [(String, Int, Bool)] {
    q.takeEvents().compactMap { $0.playedValue }.map { ($0.stream, $0.ms, $0.done) }
}

@Suite("播放队列")
struct PlaybackQueueTests {
    @Test func twoSentencesBackToBack() {
        let q = makeQueue()
        q.play(stream: "a", pcm: Signal.constant(half, count: 200))
        q.end(stream: "a")
        q.play(stream: "b", pcm: Signal.constant(quarter, count: 300))
        q.end(stream: "b")
        let out = q.render(600)
        #expect(out[0..<200].allSatisfy { $0 == 0.5 })
        #expect(out[200..<500].allSatisfy { $0 == -0.25 }, "紧接着放，中间不留空")
        #expect(out[500..<600].allSatisfy { $0 == 0 })
        q.acknowledge(playedUpTo: 199)
        #expect(played(q).isEmpty, "设备还没放完最后一个采样")
        q.acknowledge(playedUpTo: 200)
        #expect(played(q).map(\.0) == ["a"])
        q.acknowledge(playedUpTo: 600)
        let b = played(q)
        #expect(b.count == 1 && b[0] == ("b", 300, true))
    }

    /// 交给设备的声音放完了没有：按设备放到哪儿算，后面垫的静音不算。
    @Test func soundingUntilTheDeviceHasPlayedTheLastSample() {
        let q = makeQueue()
        #expect(!q.isSounding)
        q.play(stream: "a", pcm: Signal.constant(half, count: 200))
        q.end(stream: "a")
        #expect(!q.isSounding, "还没交给设备")
        _ = q.render(500)
        #expect(q.isSounding)
        q.acknowledge(playedUpTo: 199)
        #expect(q.isSounding)
        q.acknowledge(playedUpTo: 200)
        #expect(!q.isSounding)

        q.play(stream: "b", pcm: Signal.constant(half, count: 1000))
        _ = q.render(100)
        q.acknowledge(playedUpTo: 600)
        _ = q.clear(stream: nil)
        _ = q.render(200)
        q.acknowledge(playedUpTo: 659)
        #expect(q.isSounding, "淡出的 60 毫秒也是声音")
        q.acknowledge(playedUpTo: 660)
        #expect(!q.isSounding)
    }

    @Test func secondSentenceArrivingWhileFirstStillOpenEndsTheFirst() {
        let q = makeQueue()
        q.play(stream: "a", pcm: Signal.constant(half, count: 100))
        q.play(stream: "b", pcm: Signal.constant(quarter, count: 100))   // a 没收到 end：按结束处理
        q.end(stream: "b")
        let out = q.render(250)
        #expect(out[0..<100].allSatisfy { $0 == 0.5 })
        #expect(out[100..<200].allSatisfy { $0 == -0.25 })
        q.acknowledge(playedUpTo: 250)
        #expect(played(q).map { "\($0.0):\($0.1)" } == ["a:100", "b:100"])
        q.play(stream: "a", pcm: Signal.constant(half, count: 50))   // 迟到的声音丢掉
        #expect(q.render(100).allSatisfy { $0 == 0 })
        #expect(q.takeLogs().contains { $0.contains("a") })
    }

    @Test func clearHalfwayFadesOutWithin60ms() {
        let q = makeQueue()
        q.play(stream: "a", pcm: Signal.constant(half, count: 1000))
        let before = q.render(100)
        #expect(before.allSatisfy { $0 == 0.5 })
        let reply = q.clear(stream: nil)
        #expect(reply.stream == "a")
        #expect(reply.ms == 160, "已经放的 100 毫秒加上 60 毫秒的淡出")
        let after = q.render(200)
        #expect(after[0] > 0.49)
        for i in 1..<60 { #expect(after[i] <= after[i - 1]) }
        #expect(after[59] == 0, "第 60 毫秒正好收声")
        #expect(after[60...].allSatisfy { $0 == 0 })
        q.play(stream: "a", pcm: Signal.constant(half, count: 100))   // 打断之后服务器补发的
        #expect(q.render(100).allSatisfy { $0 == 0 })
        q.acknowledge(playedUpTo: 10_000)
        #expect(played(q).isEmpty, "清掉的句子不报 done")
    }

    @Test func secondClearDuringTheFadeReportsNothingNew() {
        let q = makeQueue()
        q.play(stream: "a", pcm: Signal.constant(half, count: 1000))
        q.play(stream: "b", pcm: Signal.constant(quarter, count: 100))   // 让 a 按结束处理，b 排在后面
        _ = q.render(100)
        #expect(q.clear(stream: "a") == ("a", 160))
        _ = q.render(20)
        #expect(q.clear(stream: "a") == ("", 0), "a 已经在淡出：不再报一遍")
        #expect(q.clear(stream: nil) == ("b", 0), "排着的 b 被丢掉；回答说的是它")
        #expect(q.clear(stream: nil) == ("", 0))
        let rest = q.render(100)
        #expect(rest[0] > 0 && rest[0] < 0.5, "a 的淡出照常走完")
        #expect(rest[39] == 0)
        #expect(rest[40...].allSatisfy { $0 == 0 })
    }

    @Test func clearWithLessThan60msLeftFadesOverWhatIsThere() {
        let q = makeQueue()
        q.play(stream: "a", pcm: Signal.constant(half, count: 120))
        q.end(stream: "a")
        _ = q.render(100)
        let reply = q.clear(stream: "a")
        #expect(reply == ("a", 120))
        let out = q.render(40)
        #expect(out[19] == 0)
        #expect(out[0] > 0)
    }

    @Test func clearOnEmptyQueue() {
        let q = makeQueue()
        #expect(q.clear(stream: nil) == ("", 0))
        #expect(q.clear(stream: "nope") == ("", 0))
        q.play(stream: "nope", pcm: Signal.constant(half, count: 100))   // 清过的句子后来的声音也丢
        #expect(q.render(200).allSatisfy { $0 == 0 })
    }

    @Test func clearQueuedSentenceLeavesThePlayingOneAlone() {
        let q = makeQueue()
        q.play(stream: "a", pcm: Signal.constant(half, count: 200))
        q.end(stream: "a")
        q.play(stream: "b", pcm: Signal.constant(quarter, count: 200))
        q.end(stream: "b")
        _ = q.render(50)
        #expect(q.clear(stream: "b") == ("b", 0))
        let out = q.render(300)
        #expect(out[0..<150].allSatisfy { $0 == 0.5 })
        #expect(out[150...].allSatisfy { $0 == 0 })
        q.acknowledge(playedUpTo: 1000)
        #expect(played(q).map(\.0) == ["a"])
    }

    @Test func clearPlayingSentenceThenNextStartsAfterTheFade() {
        let q = makeQueue()
        q.play(stream: "a", pcm: Signal.constant(half, count: 500))
        q.end(stream: "a")
        q.play(stream: "b", pcm: Signal.constant(quarter, count: 100))
        q.end(stream: "b")
        _ = q.render(100)
        #expect(q.clear(stream: "a") == ("a", 160))
        let out = q.render(200)
        #expect(out[59] == 0)
        #expect(out[60..<160].allSatisfy { $0 == -0.25 })
    }

    @Test func clearAllWhileNothingStartedYetReportsZero() {
        let q = makeQueue()
        q.play(stream: "a", pcm: Signal.constant(half, count: 30))   // 不够 60 毫秒，还在攒
        #expect(q.clear(stream: nil) == ("a", 0))
        #expect(q.render(300).allSatisfy { $0 == 0 })
    }

    @Test func clearAfterFullyRenderedButBeforeDeviceFinished() {
        let q = makeQueue()
        q.play(stream: "a", pcm: Signal.constant(half, count: 100))
        q.end(stream: "a")
        _ = q.render(150)   // 全部交给了设备，设备还没放完
        #expect(q.clear(stream: nil) == ("a", 100))
        q.acknowledge(playedUpTo: 150)
        #expect(played(q).isEmpty)
    }

    @Test func doneOnlyAfterEndAndDrained() {
        let q = makeQueue()
        q.play(stream: "a", pcm: Signal.constant(half, count: 100))
        _ = q.render(200)
        q.acknowledge(playedUpTo: 200)
        #expect(played(q).isEmpty, "没收到 end：可能还有声音")
        q.end(stream: "a")
        _ = q.render(10)
        q.acknowledge(playedUpTo: 210)
        let p = played(q)
        #expect(p.count == 1 && p[0] == ("a", 100, true))
    }

    @Test func endForUnknownSentenceReportsZero() {
        let q = makeQueue()
        q.end(stream: "silent")
        _ = q.render(10)
        q.acknowledge(playedUpTo: 10)
        let p = played(q)
        #expect(p.count == 1 && p[0] == ("silent", 0, true))
    }

    @Test func prebufferWaitsThenTimesOut() {
        let q = makeQueue()
        q.play(stream: "a", pcm: Signal.constant(half, count: 30))
        let first = q.render(100)
        #expect(first.allSatisfy { $0 == 0 }, "不到 60 毫秒，也没到 120 毫秒的超时")
        let second = q.render(60)
        #expect(second[0..<20].allSatisfy { $0 == 0 })
        #expect(second[20..<50].allSatisfy { $0 == 0.5 }, "到第 120 毫秒超时，有多少放多少")
    }

    @Test func prebufferStartsAsSoonAsEnoughArrives() {
        let q = makeQueue()
        q.play(stream: "a", pcm: Signal.constant(half, count: 30))
        _ = q.render(10)
        q.play(stream: "a", pcm: Signal.constant(half, count: 30))
        let out = q.render(60)
        #expect(out.allSatisfy { $0 == 0.5 })
    }

    @Test func underrunRebuffers() {
        let q = makeQueue()
        q.play(stream: "a", pcm: Signal.constant(half, count: 100))
        #expect(q.render(100).allSatisfy { $0 == 0.5 })
        #expect(q.render(50).allSatisfy { $0 == 0 }, "断粮")
        q.play(stream: "a", pcm: Signal.constant(half, count: 30))
        #expect(q.render(10).allSatisfy { $0 == 0 }, "30 毫秒不够重新开始（要 40）")
        q.play(stream: "a", pcm: Signal.constant(half, count: 20))
        let out = q.render(60)
        #expect(out[0..<50].allSatisfy { $0 == 0.5 })
        q.end(stream: "a")
        _ = q.render(1)
        q.acknowledge(playedUpTo: q.written)
        let p = played(q)
        #expect(p.count == 1 && p[0] == ("a", 150, true), "中间的静音不算放出的时间")
    }

    @Test func startOnlyWhenEnded() {
        let q = makeQueue { $0.startOnlyWhenEnded = true }
        q.play(stream: "a", pcm: Signal.constant(half, count: 500))
        #expect(!q.hasRenderableAudio)
        #expect(q.render(1000).allSatisfy { $0 == 0 }, "没收到 end 不开始，也不超时")
        q.end(stream: "a")
        #expect(q.hasRenderableAudio)
        let out = q.render(600)
        #expect(out[0..<500].allSatisfy { $0 == 0.5 })
    }

    @Test func rampInOverFirst200msOfAudio() {
        let q = makeQueue()
        q.armRamp()
        _ = q.render(500)   // 中间的静音不算
        q.play(stream: "a", pcm: Signal.constant(32767, count: 300))
        q.end(stream: "a")
        let out = q.render(300)
        let full = PCM.float(32767)
        #expect(out[0] == 0)
        #expect(abs(out[100] - full * 0.5) < 0.001)
        #expect(out[150] < full && out[150] > out[100])
        #expect(out[200...].allSatisfy { $0 == full })
        #expect(q.rampRemaining == 0)
    }

    @Test func resampledSentenceReportsItsRealDuration() {
        let q = PlaybackQueue(sourceRate: 24000, deviceRate: 48000)
        let tone = Signal.pcm(Signal.sine(frequency: 440, rate: 24000, count: 2400))   // 100 毫秒
        for i in stride(from: 0, to: 2400, by: 480) { q.play(stream: "a", pcm: Array(tone[i..<(i + 480)])) }
        q.end(stream: "a")
        let out = q.render(6000)
        q.acknowledge(playedUpTo: q.written)
        let p = played(q)
        #expect(p.count == 1)
        #expect(p[0].0 == "a" && p[0].1 == 100 && p[0].2)
        let mid = out[1200..<3600]
        #expect(abs(Signal.magnitude(mid, frequency: 440, rate: 48000) - 0.5) < 0.01)
        #expect(out[4900...].allSatisfy { $0 == 0 })
    }

    @Test func hasRenderableAudio() {
        let q = makeQueue()
        #expect(!q.hasRenderableAudio)
        q.play(stream: "a", pcm: Signal.constant(half, count: 30))
        #expect(!q.hasRenderableAudio, "还在攒")
        q.play(stream: "a", pcm: Signal.constant(half, count: 40))
        #expect(q.hasRenderableAudio)
        _ = q.render(70)
        #expect(!q.hasRenderableAudio, "放空了、没结束：断粮")
        q.end(stream: "a")
        #expect(q.hasRenderableAudio, "要走一下才能报 done")
        _ = q.render(1)
        #expect(q.hasRenderableAudio, "等设备放完")
        q.acknowledge(playedUpTo: q.written)
        #expect(!q.hasRenderableAudio)
    }

    @Test func deviceRateChangeKeepsPlaying() {
        let q = PlaybackQueue(sourceRate: 1000, deviceRate: 1000)
        q.play(stream: "a", pcm: Signal.constant(half, count: 400))
        q.end(stream: "a")
        _ = q.render(100)
        q.changeDeviceRate(2000)
        let out = q.render(1000)
        let audible = out.filter { abs($0) > 0.25 }.count
        #expect(abs(audible - 600) <= 4, "剩下的 300 毫秒换成 2000 采样率是 600 个采样（\(audible)）")
        q.acknowledge(playedUpTo: q.written)
        let p = played(q)
        #expect(p.count == 1 && abs(p[0].1 - 400) <= 1)
    }

    @Test func queueLimit() {
        let q = makeQueue { $0.maxBufferedSeconds = 1 }
        q.play(stream: "a", pcm: Signal.constant(half, count: 900))
        q.play(stream: "a", pcm: Signal.constant(half, count: 200))   // 超过 1 秒：丢掉并报错
        #expect(q.bufferedFrames == 900)
        let errors = q.takeEvents().filter { if case .error(let code, _) = $0 { code == "queue_full" } else { false } }
        #expect(errors.count == 1)
    }
}
