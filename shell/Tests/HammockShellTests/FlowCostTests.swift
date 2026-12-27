import AppKit
import ShellCore
import Testing

@testable import HammockShell

/// 边说边做时主线程要花多少时间。说话时每 0.5 秒来一次文字，规定一次更新不超过 2 毫秒。
///
/// 量的是真界面走的那条路：状态机、场景、排版、换图层内容，和动画里的每一帧。
/// 用主线程自己的 CPU 时间量：别的程序正忙时主线程会被打断，那段时间不算它的。只对中位数下断言，最慢的也打印出来。
@MainActor
@Suite("边说边做：耗时", .serialized)
struct FlowCostTests {
    /// 一段话边说边做的全部消息：每 0.5 秒多几个字，每说完一段交一次，说完以后定稿、做完。
    private func script(_ text: String, turn: String, from t0: Double) -> [ShellEvent] {
        let s = SnapshotScenes.Sentence(turn: turn)
        let all = Array(text)
        var events: [ShellEvent] = []
        var t = t0
        var given = 0
        var count = 0
        while count < all.count {
            count = min(all.count, count + 4)
            let heard = String(all[..<count])
            events.append(s.heard(heard, at: t))
            if let mark = heard.lastIndex(where: { "，。,".contains($0) }) {
                let end = heard.distance(from: heard.startIndex, to: mark) + 1
                if end > given {
                    given = end
                    events.append(s.given(String(all[..<end]), at: t + 0.01))
                    events.append(SnapshotScenes.acting(at: t + 0.02))
                }
            }
            t += 0.5
        }
        events.append(s.heard(text, final: true, at: t))
        events.append(s.given(text, final: true, at: t + 0.01))
        events.append(.inbound(.done(DoneMessage(summary: "都做好了", quiet: true)), at: t + 0.4))
        return events
    }

    private struct Times {
        var values: [Double] = []
        func at(_ p: Double) -> Double {
            let sorted = values.sorted()
            return sorted.isEmpty ? 0 : sorted[min(sorted.count - 1, Int(Double(sorted.count) * p))]
        }
        var line: String {
            String(format: "中位 %.3f，九成五以内 %.3f，最慢 %.3f 毫秒（%d 次）", at(0.5), at(0.95), values.max() ?? 0, values.count)
        }
    }

    private func milliseconds(_ body: () -> Void) -> Double {
        let began = clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID)
        body()
        return Double(clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID) - began) / 1_000_000
    }

    /// 走完一段，分别记下每次更新和每一帧。`size` 用真窗口那么大的地方，投影、光都照画。
    private func run(_ sentences: [String]) -> (updates: Times, busy: Times, still: Times) {
        let bar = OffscreenBar(theme: .standard)
        for event in SnapshotScenes.talking { bar.send(event) }
        var updates = Times(), busy = Times(), still = Times()
        var t = 2.0
        for (i, text) in sentences.enumerated() {
            for event in script(text, turn: "v\(i + 1)", from: t) {
                let at = event.time ?? t
                while bar.clock + 1.0 / 60 < at {
                    let next = bar.clock + 1.0 / 60
                    let before = bar.renderer.talkImage
                    let cost = milliseconds { bar.advance(to: next + 1e-6) }
                    if bar.renderer.talkImage === before { still.values.append(cost) } else { busy.values.append(cost) }
                }
                bar.advance(to: at)
                updates.values.append(milliseconds { bar.send(event) })
                t = at
            }
            t += 2.5
        }
        return (updates, busy, still)
    }

    private let short = "把状态筛选切到待审批，勾选赵桂英和郭明，点批量通过，再把冯洋的金额改成128.5，最后点导出。"
    private let long = String(repeating: "把状态筛选切到待审批，勾选赵桂英和郭明，点批量通过，再把冯洋的金额改成128.5，备注里写上已经和财务核对过，然后切到第二页，把剩下那三条也看一下，", count: 4) + "没问题的话都通过。"

    @Test func oneUpdateStaysUnderTwoMilliseconds() {
        _ = run([short])  // 第一遍要装字体、建图层，不算
        let normal = run([short, short, short])
        print("边说边做，一次更新：\(normal.updates.line)")
        print("边说边做，动画里的一帧：\(normal.busy.line)")
        print("边说边做，没东西在动的一帧：\(normal.still.line)")
        #expect(normal.updates.at(0.5) < 2, "一次更新不超过 2 毫秒")
        #expect(normal.busy.at(0.5) < 2, "动画里的一帧也不超过 2 毫秒")
    }

    @Test func longSpeechCostsTheSameAsAShortOne() {
        _ = run([short])
        let normal = run([short, short])
        let lengthy = run([long])
        print("说得很长（\(long.count) 字），一次更新：\(lengthy.updates.line)")
        print("说得很长，动画里的一帧：\(lengthy.busy.line)")
        #expect(lengthy.updates.at(0.5) < 2, "说得再长，一次更新也不超过 2 毫秒")
        #expect(lengthy.updates.at(0.5) < normal.updates.at(0.5) * 3 + 0.3, "只排末尾一截，不随长度变慢")
    }
}
