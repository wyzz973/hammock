import AppKit
import ShellCore
import Testing

@testable import HammockShell

/// 气泡里的字怎么折行、怎么滚（docs/UX.md 第 6 节“气泡”）。只画图，不开窗口。
@MainActor
@Suite("气泡里的字")
struct CaptionTextTests {
    private let g = Theme.standard.glass
    private let sentence = "这一页一共有三十行，待审批的有十二行，金额加起来是三千五百二十四块五。"
    private var rowHeight: CGFloat { g.bubbleLineHeight }
    private var padding: CGFloat { g.bubblePadding.height }

    private func words(_ text: String, spoken: Bool, id: Int = 1) -> CaptionText {
        let w = CaptionText(style: g)
        w.set(CaptionModel(id: id, text: text, final: true, spoken: spoken, startedAt: 0))
        return w
    }

    /// 气泡有几行高。
    private func rows(_ w: CaptionText) -> Int { Int(((w.size.height - 2 * padding) / rowHeight).rounded()) }

    /// 第几行（看得到的，从 0 起）上有字。
    private func inked(_ w: CaptionText, visible: Int, at now: Double) throws -> [Bool] {
        let picture = try Pixels(try #require(w.image(visible: visible, at: now, scale: 2)))
        return (0..<rows(w)).map { picture.ink(in: CGRect(x: 0, y: padding + CGFloat($0) * rowHeight, width: w.size.width, height: rowHeight)) > 1 }
    }

    @Test("折行：一行一段，合起来还是原文，不会以标点开头")
    func piecesAddUp() {
        for text in [sentence, "第一行\n第二行", "Set the status filter to pending, then select Zhao and Guo.", ""] {
            let pieces = PaintKit.pieces(text, font: g.bubbleFont.nsFont, maxWidth: 200)
            #expect(pieces.joined() == text)
            #expect(pieces.allSatisfy { !"，。、；：".contains($0.first ?? "字") })
        }
        #expect(PaintKit.pieces(sentence, font: g.bubbleFont.nsFont, maxWidth: 100, limit: 2).joined() == sentence)
    }

    @Test("它在念的：最多三行；正在说的那几行总看得到，说完停住时一行不缺")
    func spokenRollsLikeLiveCaptions() throws {
        let text = String(repeating: sentence, count: 6), w = words(text, spoken: true)
        #expect(rows(w) == 3)
        let count = PaintKit.pieces(text, font: g.bubbleFont.nsFont, maxWidth: CGFloat(g.bubbleMaxWidth - 2 * g.bubblePadding.width)).count
        #expect(count >= 8)
        var now = 0.0, last = 0.0
        for visible in 1...text.count {
            now += 0.035
            w.follow(visible: visible, at: now, reducedMotion: false)
            let top = w.top(at: now)
            #expect(top >= last, "只往上滚")
            last = top
        }
        now += 1
        #expect(!w.isScrolling(at: now) && w.top(at: now) == Double(count - 3))
        #expect(try inked(w, visible: text.count, at: now) == [true, true, true])
        let still = try Pixels(try #require(w.image(visible: text.count, at: now, scale: 2)))
        #expect(still.ink(in: CGRect(x: 0, y: 0, width: w.size.width, height: padding - 1)) < 1, "停住之后，滚走的那行不留在上边")
    }

    @Test("一句话往后长（它边说边出字）：前面的行不变，不会跳回去")
    func growingKeepsEarlierRows() {
        let text = String(repeating: sentence, count: 4), font = g.bubbleFont.nsFont
        let w = CaptionText(style: g)
        var before: [String] = [], now = 0.0
        for n in stride(from: 5, through: text.count, by: 5) {
            let part = String(text.prefix(n))
            let pieces = PaintKit.pieces(part, font: font, maxWidth: 400)
            #expect(Array(pieces.prefix(max(0, before.count - 1))) == Array(before.prefix(max(0, before.count - 1))))
            before = pieces
            now += 0.2
            let top = w.top(at: now)
            w.set(CaptionModel(id: 7, text: part, final: false, spoken: true, startedAt: 0))
            #expect(w.top(at: now) == top)
            w.follow(visible: n, at: now, reducedMotion: false)
        }
        #expect(w.top(at: now + 1) > 0)
        w.set(CaptionModel(id: 8, text: "好了", final: true, spoken: true, startedAt: 0))
        #expect(w.top(at: now + 1) == 0 && rows(w) == 1, "换了一句，从头开始")
    }

    @Test("只写不念的：放大到放得下，最多八行，不用滚就能读完")
    func unspokenGrowsToFit() throws {
        let some = words(String(repeating: sentence, count: 3), spoken: false)
        #expect(rows(some) >= 4 && rows(some) <= 8)
        some.follow(visible: 500, at: 1, reducedMotion: false)
        #expect(some.top(at: 2) == 0)
        #expect(try inked(some, visible: 500, at: 2).allSatisfy { $0 })
        #expect(rows(words(String(repeating: sentence, count: 20), spoken: false)) == 8)
        #expect(rows(words("好了", spoken: false)) == 1)
    }

    @Test("真的胶囊上：边说边长，气泡跟着撑开，图不拉伸，最后停在最新的三行")
    func theLiveBarRolls() throws {
        let bar = OffscreenBar(theme: .standard), text = String(repeating: sentence, count: 5)
        for event in SnapshotScenes.talking { bar.send(event) }
        var t = 3.0
        for n in Array(stride(from: 4, to: text.count, by: 4)) + [text.count] {
            bar.send(.inbound(.caption(CaptionMessage(text: String(text.prefix(n)), final: n == text.count, spoken: true)), at: t))
            t += 0.15
            bar.advance(to: t)
            let image = try #require(bar.renderer.bubbleImage), sizes = bar.renderer.bubbleSizes
            #expect(abs(CGFloat(image.width) / 2 - sizes.words.width) <= 1 && abs(CGFloat(image.height) / 2 - sizes.words.height) <= 1, "图多大就画多大")
        }
        bar.advance(to: t + 1.5)
        let w = words(text, spoken: true)
        #expect(bar.renderer.bubbleSizes.glass == w.size && bar.renderer.bubbleSizes.words == w.size)
        w.follow(visible: text.count, at: 0, reducedMotion: true)
        let expected = try Pixels(try #require(w.image(visible: text.count, at: 0, scale: 2)))
        let shown = try Pixels(try #require(bar.renderer.bubbleImage))
        #expect(shown.same(as: expected, in: expected.bounds), "停下来的样子和排好的一模一样")
    }

    @Test("减弱动态效果：不滑，直接到位")
    func reducedMotionJumps() {
        let text = String(repeating: sentence, count: 6), w = words(text, spoken: true)
        w.follow(visible: text.count, at: 1, reducedMotion: true)
        #expect(w.top(at: 1) == w.top(at: 5) && w.top(at: 1) > 0)
    }
}
