import AppKit
import ShellCore
import Testing

@testable import HammockShell

/// 你说的那一行怎么画（docs/UX.md 第 6 节“边说边做”、第 9 节）。给定时刻，离屏画出来，按像素核对。
@MainActor
@Suite("边说边做：那一行怎么画", .serialized)
struct FlowDrawingTests {
    /// 对话条上那一行最多这么宽。
    static let width: CGFloat = 446

    /// 真的消息走状态机，场景里的那一行喂给绘制。
    @MainActor private final class Line {
        var model = ShellModel()
        let reducer = ShellReducer()
        let art: TalkLineArt
        let reducedMotion: Bool

        init(reducedMotion: Bool = false) {
            self.reducedMotion = reducedMotion
            art = TalkLineArt(style: Theme.standard.glass, scale: 2)
            for event in SnapshotScenes.talking { send(event) }
        }

        func send(_ event: ShellEvent) {
            _ = reducer.reduce(&model, event)
            let now = event.time ?? 0
            guard let talk = BarSceneBuilder.build(model, now: now).talk else { return }
            art.update(talk, width: FlowDrawingTests.width, now: now, reducedMotion: reducedMotion)
        }

        func picture(at t: Double) throws -> Pixels { try Pixels(#require(art.image(at: t))) }
    }

    private let s = SnapshotScenes.Sentence()
    private let style = Theme.standard.glass

    /// 说了 `text`，前面的 `given` 已经交出去在做。
    private func said(_ text: String, given: String, reducedMotion: Bool = false) -> Line {
        let line = Line(reducedMotion: reducedMotion)
        line.send(s.heard(text, at: 1))
        line.send(s.given(given, at: 1))
        line.send(SnapshotScenes.acting(at: 1))
        return line
    }

    /// 说到 `head` 停了一下，第 2 秒做完了：勾从那一刻开始画。`text` 是同一刻又接着往下说到的地方。
    private func done(_ head: String, then text: String? = nil, reducedMotion: Bool = false) -> Line {
        let line = Line(reducedMotion: reducedMotion)
        line.send(s.heard(head, at: 1))
        line.send(s.heard(head, final: true, at: 1))
        line.send(s.given(head, final: true, at: 1))
        line.send(SnapshotScenes.acting(at: 1))
        line.send(Self.finished(at: 2))
        if let text { line.send(s.heard(text, at: 2)) }
        return line
    }

    private static func finished(at t: Double) -> ShellEvent { .inbound(.done(DoneMessage(summary: "好了", quiet: true)), at: t) }

    /// 同一行，主机换了编号：做到哪儿从头算，打过的勾撤掉。
    private func startOver(_ line: Line, _ text: String, at t: Double) { line.send(SnapshotScenes.Sentence(turn: "v2").heard(text, at: t)) }

    /// 整张图里，从左边 `from` 到 `to`（点，按那一行算）。
    private func band(_ from: CGFloat, _ to: CGFloat) -> CGRect {
        CGRect(x: from + TalkLineArt.pad, y: 0, width: to - from, height: 38)
    }

    private func advance(_ text: String) -> CGFloat {
        PaintKit.line(text, font: style.askFont.nsFont, color: style.ink.cgColor).width
    }

    /// `text` 排成一行时，`head` 后面那个字从哪儿开始。
    private func start(after head: String, in text: String) -> CGFloat {
        let line = CTLineCreateWithAttributedString(NSAttributedString(string: text, attributes: [.font: style.askFont.nsFont]))
        return CTLineGetOffsetForStringIndex(line, head.utf16.count, nil)
    }

    /// 这块地方的墨左右居中在哪儿（字的粗细会随颜色变一点，中心不会）。
    private func center(_ p: Pixels, _ rect: CGRect) -> CGFloat {
        let dots = p.dots(rect)
        return CGFloat(dots.map { Double($0.x) * $0.dot.a }.reduce(0, +) / dots.map(\.dot.a).reduce(0, +)) / p.scale
    }

    // MARK: 逗号变成勾

    @Test("勾 0.3 秒从左往右画出来；画好以后不再变")
    func tickIsDrawnFromLeftToRight() throws {
        let line = done("切到待审批，")
        #expect(try line.picture(at: 2).tickSpan() == nil, "刚做完的那一刻还没有勾")
        let spans = try [2.05, 2.1, 2.15, 2.2, 2.25, 2.3].map { try #require(try line.picture(at: $0).tickSpan()) }
        for (a, b) in zip(spans, spans.dropFirst()) {
            #expect(b.upperBound > a.upperBound || (b.upperBound == a.upperBound && b == spans.last), "一直往右长")
            #expect(abs(b.lowerBound - a.lowerBound) <= 0.5, "左边那头不动")
        }
        let end = try line.picture(at: 2.3), later = try line.picture(at: 9)
        #expect(end.same(as: later, in: end.bounds), "0.3 秒画完，以后一模一样")
        #expect(!line.art.isAnimating(at: 2.3))
        #expect(line.art.isAnimating(at: 2.29))
        // 20×20 的格子里 4.2 到 15.1，加上圆头。
        let span = try #require(end.tickSpan())
        #expect(abs((span.upperBound - span.lowerBound) - (15.1 - 4.2 + 2.4)) < 1.1)
    }

    @Test("标点 0.12 秒淡出，和勾同时开始")
    func punctuationFadesOut() throws {
        let line = done("切到待审批，")
        let cell = band(advance("切到待审批") + 0.5, advance("切到待审批") + 18)
        func comma(_ t: Double) throws -> Double { try line.picture(at: t).dots(cell).map(\.dot).filter { !$0.isTick && $0.a > 0.02 }.map(\.a).reduce(0, +) }
        let whole = try comma(2)
        #expect(whole > 10, "逗号还在")
        #expect(try comma(2.06) < whole * 0.75)
        // 勾的边缘也有几个很淡的像素分不清颜色，不算。
        #expect(try comma(2.12) < whole * 0.12, "0.12 秒后没有了")
    }

    @Test("做完的字 0.25 秒退浅，和它的勾同时开始；还没做完的不变")
    func finishedWordsTurnLight() throws {
        let text = "切到待审批，勾选赵桂英，点通过"
        let line = done("切到待审批，", then: text)
        let first = band(0, advance("切到待审批") - 1)
        let second = band(advance("切到待审批，国") - advance("国"), advance("切到待审批，勾选赵桂英") - 1)
        #expect(try #require(line.picture(at: 2).textColor(in: first)).isClose(to: style.ink))
        let half = try #require(line.picture(at: 2.125).textColor(in: first))
        #expect(half.r > style.ink.r + 0.05 && half.r < style.ink2.r - 0.05, "走到一半")
        #expect(try #require(line.picture(at: 2.25).textColor(in: first)).isClose(to: style.ink2))
        for t in [2.15, 2.2, 2.25, 3] { #expect(try #require(line.picture(at: t).textColor(in: second)).isClose(to: style.ink), "接着说的那一段是深色") }
    }

    @Test("退浅的过程一帧比一帧浅，没有哪一帧突然变粗变深", arguments: [false, true])
    func fadingIsSmooth(back: Bool) throws {
        let text = "切到待审批，勾选赵桂英"
        let line = done("切到待审批，", then: text)
        if back { startOver(line, text, at: 3) }
        let words = band(0, advance("切到待审批") - 1)
        // 看上去有多深：墨越多、颜色越暗越深。
        let depth = try stride(from: back ? 3.0 : 2.0, through: back ? 3.25 : 2.25, by: 0.01).map { t in
            try line.picture(at: t).dots(words).map { $0.dot.a * (1 - ($0.dot.r + $0.dot.g + $0.dot.b) / 3) }.reduce(0, +)
        }
        let steps = zip(depth, depth.dropFirst()).map { back ? $1 - $0 : $0 - $1 }
        let average = abs(depth[0] - depth[depth.count - 1]) / Double(steps.count)
        #expect(steps.allSatisfy { $0 > -0.05 * average }, "不回头")
        #expect(steps.allSatisfy { $0 < 1.6 * average }, "每一步差不多大：\(steps.map { Int($0 / average * 100) })")
    }

    @Test("三种深浅分得开：做完的、听清了还没做的、还在听的")
    func threeShades() throws {
        let text = "切到待审批，勾选赵桂英，点通过"
        let p = try done("切到待审批，", then: text).picture(at: 3)
        let a = advance("切到待审批"), b = advance("切到待审批，国") - advance("国"), c = advance("切到待审批，勾选赵桂英"), d = advance("切到待审批，勾选赵桂英，国") - advance("国")
        #expect(try #require(p.textColor(in: band(0, a - 1))).isClose(to: style.ink2))
        #expect(try #require(p.textColor(in: band(b, c - 1))).isClose(to: style.ink))
        #expect(try #require(p.textColor(in: band(d, d + 50))).isClose(to: style.ink3))
    }

    // MARK: 勾占多宽

    @Test("顶替全角标点：后面的字一点不挪", arguments: ["勾选赵桂英", "then approve", "128.5 元", "“通过”按钮"])
    func fullWidthPunctuationKeepsTheRestInPlace(rest: String) throws {
        let text = "切到待审批，" + rest
        let without = try said(text, given: "切到待审批，").picture(at: 1.9), line = done("切到待审批，", then: text)
        let behind = band(start(after: "切到待审批，", in: text) - 0.5, Self.width)
        #expect(without.ink(in: behind) > 100, "后面有字")
        // 接着说的字 0.12 秒淡入；从那以后和逗号没变成勾时一模一样。
        for t in [2.13, 2.2, 2.3, 4] { #expect(try line.picture(at: t).same(as: without, in: behind), "\(t) 秒") }
    }

    @Test("没有标点：插一个勾，后面的字让出一格；撤掉以后 0.2 秒收回来，一直往左、不回头")
    func wordsMakeRoomForAnInsertedTick() throws {
        let text = "切到待审批然后勾选"
        let line = done("切到待审批", then: text)
        let edge = advance("切到待审批")
        // “然”的左边沿：勾和前面的字都不算。
        func next(_ p: Pixels) throws -> CGFloat { try #require(p.textSpan(in: band(edge + 0.5, Self.width))).lowerBound }
        let without = try next(said(text, given: "切到待审批").picture(at: 1.9)), with = try next(line.picture(at: 2.5))
        let cell = advance("国，国") - 2 * advance("国")
        #expect(abs(with - without - cell) < 0.8, "让出 \(with - without)，一格是 \(cell)")
        startOver(line, text, at: 3)
        let path = try stride(from: 3.0, through: 3.2, by: 0.02).map { try next(line.picture(at: $0)) }
        #expect(abs(path[0] - with) <= 0.5 && abs(path[path.count - 1] - without) <= 0.5)
        #expect(zip(path, path.dropFirst()).allSatisfy { $1 <= $0 + 0.01 })
    }

    @Test("顶替半角标点：补足一格")
    func halfWidthPunctuationIsPaddedToAFullCell() throws {
        let text = "Go to pending, then approve"
        let edge = advance("Go to pending,")
        func next(_ p: Pixels) throws -> CGFloat { try #require(p.textSpan(in: band(edge + 1, Self.width))).lowerBound }
        let before = try next(said(text, given: "Go to pending,").picture(at: 1.9))
        let after = try next(done("Go to pending,", then: text).picture(at: 3))
        let cell = advance("国，国") - 2 * advance("国")
        let own = advance("Go to pending, t") - advance("Go to pending") - advance("t")
        #expect(abs(after - before - (cell - own)) < 0.8, "挪了 \(after - before)，该补 \(cell - own)")
    }

    @Test("放不下时，行尾的句号变成勾：整行一点不动")
    func trailingFullStopDoesNotShiftTheLine() throws {
        let text = "把状态筛选切到待审批，勾选赵桂英和郭明，点批量通过，最后点导出。"
        let line = Line()
        line.send(s.heard(text, final: true, at: 1))
        line.send(s.given(text, final: true, at: 1))
        line.send(SnapshotScenes.acting(at: 1))
        let before = try line.picture(at: 1.9)
        line.send(Self.finished(at: 2))
        // 最后几个字：“导出”，后面那一格是句号变勾。
        let words = band(Self.width - 20 - 2 * 19.154, Self.width - 20)
        #expect(before.ink(in: words) > 100)
        for t in [2.0, 2.05, 2.1, 2.2, 2.3] {
            #expect(abs(center(try line.picture(at: t), words) - center(before, words)) < 0.05, "\(t) 秒")
        }
    }

    @Test("勾在字的正中：上下差不到 1 点")
    func tickSitsOnTheMiddleOfTheWords() throws {
        let p = try done("切到国，", then: "切到国，勾选").picture(at: 3)
        let han = p.dots(band(advance("切到") + 0.5, advance("切到国") - 0.5)).filter { $0.dot.a > 0.5 && !$0.dot.isTick }.map(\.y)
        let tick = p.dots(p.bounds).filter { $0.dot.isTick && $0.dot.a > 0.5 }.map(\.y)
        let (a, b) = (CGFloat(try #require(han.min()) + #require(han.max()) + 1) / 4, CGFloat(try #require(tick.min()) + #require(tick.max()) + 1) / 4)
        #expect(abs(a - b) < 1, "字的中线 \(a)，勾的中线 \(b)")
    }

    // MARK: 撤掉、改字

    @Test("换了编号、从头算：勾淡掉，标点回来，字变回主文字色")
    func takenBackTickGivesTheWordsBack() throws {
        let text = "切到待审批，勾选赵桂英"
        let before = try said(text, given: "切到待审批，").picture(at: 1.9)
        let line = done("切到待审批，", then: text)
        startOver(line, text, at: 3)
        #expect(try line.picture(at: 3).tickSpan() != nil, "从此刻的样子开始变，不是一下子没了")
        #expect(try line.picture(at: 3.12).tickSpan() == nil)
        #expect(try line.picture(at: 3.25).same(as: before, in: before.bounds), "0.25 秒后和没做过一样")
    }

    @Test("来了新字、改了字：已经画好的勾不重画，没变的字不闪")
    func finishedTickStaysWhenWordsArrive() throws {
        let line = done("切到待审批，", then: "切到待审批，勾选赵桂英")
        let done = try line.picture(at: 2.5)
        line.send(s.heard("切到待审批，勾选赵桂英和郭明", at: 2.5))
        let head = band(0, advance("切到待审批，勾选赵桂英") - 1)
        for t in [2.5, 2.52, 2.6] { #expect(try line.picture(at: t).same(as: done, in: head), "前面的一动不动") }
        // “赵桂英”改成“赵贵英”：只有那一个字在淡变。
        line.send(s.heard("切到待审批，勾选赵贵英和郭明", at: 3))
        #expect(try line.picture(at: 3.01).same(as: done, in: band(0, advance("切到待审批，勾选赵") - 1)))
    }

    // MARK: 放不下

    @Test("放得下：靠左，没有渐隐")
    func shortLineStartsAtTheLeft() throws {
        let line = said("把状态筛选切到待审批", given: "")
        let p = try line.picture(at: 2)
        let span = try #require(p.textSpan())
        #expect(span.lowerBound < TalkLineArt.pad + 2.5, "从左边开始")
        let first = p.dots(band(0, 19)).map(\.dot.a).max() ?? 0
        #expect(first > 0.98, "第一个字是实的")
    }

    @Test("放不下：靠右，左边 28 宽渐隐，越靠边越淡")
    func longLineEndsAtTheRightAndFadesOnTheLeft() throws {
        let line = said("把状态筛选切到待审批勾选赵桂英和郭明点批量通过再把冯洋的金额改掉", given: "")
        let p = try line.picture(at: 2)
        #expect(try #require(p.textSpan()).upperBound > TalkLineArt.pad + Self.width - 2.5, "最后一个字顶着右边")
        func strongest(_ from: CGFloat, _ to: CGFloat) -> Double { p.dots(band(from, to)).map(\.dot.a).max() ?? 0 }
        #expect(p.ink(in: band(-4, 0)) == 0, "左边界外面什么都没有")
        #expect(strongest(0, 7) < 0.3)
        #expect(strongest(0, 7) < strongest(14, 21) && strongest(14, 21) < 0.85)
        #expect(strongest(29, 60) > 0.98, "28 以外是实的")
    }

    @Test("来了新字：整行 0.2 秒往左走，从原来的地方开始，不跳、不回头")
    func newWordsPushTheLineLeft() throws {
        let text = "把状态筛选切到待审批，勾选赵桂英和郭明，点批量通过，"
        let line = done("把状态筛选切到待审批，", then: text)
        let mark = try #require(line.picture(at: 3).tickSpan()).lowerBound
        line.send(s.heard(text + "再把冯洋", at: 3))
        let path = try stride(from: 3.0, through: 3.2, by: 0.02).map { try #require(line.picture(at: $0).tickSpan()).lowerBound }
        #expect(abs(path[0] - mark) <= 0.5, "从原来的地方开始")
        #expect(zip(path, path.dropFirst()).allSatisfy { $1 <= $0 + 0.01 }, "一直往左")
        #expect(abs(path[0] - path[path.count - 1] - advance("再把冯洋")) < 1, "走了四个字那么远")
        #expect(path[0] - path[5] > (path[0] - path[10]) * 0.7, "缓出：前一半时间走了大半")
        #expect(!line.art.isAnimating(at: 3.21))
    }

    @Test("还没停稳又来了新字：接着走，不跳")
    func movingLineKeepsMoving() throws {
        let text = "把状态筛选切到待审批，勾选赵桂英和郭明，点批量通过，"
        let line = done("把状态筛选切到待审批，", then: text)
        line.send(s.heard(text + "再把", at: 3))
        let moving = try #require(line.picture(at: 3.05).tickSpan()).lowerBound
        line.send(s.heard(text + "再把冯洋", at: 3.05))
        #expect(abs(try #require(line.picture(at: 3.05).tickSpan()).lowerBound - moving) <= 0.5)
        #expect(try #require(line.picture(at: 3.07).tickSpan()).lowerBound < moving)
    }

    @Test("话再长，图也只有看得见的那么宽，末尾和短的画得一样")
    func veryLongSpeechDrawsOnlyWhatIsVisible() throws {
        let tail = "把剩下那三条也看一下，没问题的话都通过，然后回到第一页，把筛选清掉"
        let short = said("先看看，" + tail, given: "")
        let long = said(String(repeating: "把状态筛选切到待审批，勾选赵桂英和郭明，", count: 60) + tail, given: "")
        let (a, b) = try (short.picture(at: 2), long.picture(at: 2))
        #expect(b.width == Int((Self.width + 2 * TalkLineArt.pad) * 2) && a.width == b.width)
        #expect(a.same(as: b, in: a.bounds))
    }

    @Test("表情、英文、换行混在一起也对得上", arguments: ["👨‍👩‍👧 已读，", "é café，", "第一行\n第二行，", "𠮷野家，"])
    func oddCharactersKeepTheTickInPlace(head: String) throws {
        let text = head + "再点通过"
        let p = try done(head, then: text).picture(at: 3)
        let span = try #require(p.tickSpan())
        // 勾在前面那几个字的右边、后面那几个字的左边。
        let words = try #require(p.textSpan(in: CGRect(x: 0, y: 0, width: span.lowerBound, height: 38)))
        #expect(words.upperBound < span.lowerBound + 0.5)
        #expect(p.ink(in: CGRect(x: span.upperBound + 1, y: 0, width: 80, height: 38)) > 100)
    }

    // MARK: 减少动态效果

    @Test("减少动态效果：勾整个淡入、不描画，字直接到位、不平移")
    func reducedMotionOnlyFades() throws {
        let line = done("切到待审批", then: "切到待审批然后勾选", reducedMotion: true)
        let behind = band(advance("切到待审批") + 19, Self.width)
        let end = try line.picture(at: 3)
        let whole = try #require(end.tickSpan())
        for t in [2.06, 2.13, 2.2] {
            let p = try line.picture(at: t)
            #expect(abs(center(p, behind) - center(end, behind)) < 0.05, "后面的字一开始就在最后的地方")
            let span = try #require(p.tickSpan())
            #expect(abs(span.upperBound - whole.upperBound) <= 1 && abs(span.lowerBound - whole.lowerBound) <= 1, "整个勾一起出来")
        }
        let cell = CGRect(x: whole.lowerBound, y: 0, width: whole.upperBound - whole.lowerBound, height: 38)
        #expect(try line.picture(at: 2.06).ink(in: cell) < line.picture(at: 2.15).ink(in: cell), "越来越实")
        #expect(try line.picture(at: 2.15).ink(in: cell) < end.ink(in: cell))
        // 放不下时来了新字也直接到位。
        let long = done("把状态筛选切到待审批，", then: "把状态筛选切到待审批，勾选赵桂英和郭明，点批量通过，", reducedMotion: true)
        long.send(s.heard("把状态筛选切到待审批，勾选赵桂英和郭明，点批量通过，再把冯洋", at: 3))
        #expect(try long.picture(at: 3).tickSpan() == long.picture(at: 4).tickSpan())
    }
}

/// 整条胶囊：图层怎么接、什么时候重画。
@MainActor
@Suite("边说边做：整条胶囊", .serialized)
struct FlowCapsuleTests {
    private let s = SnapshotScenes.Sentence()

    private func picture(_ bar: OffscreenBar, at t: Double) throws -> Pixels {
        let ctx = try #require(PaintKit.bitmap(size: OffscreenBar.size, scale: 2))
        bar.draw(at: t, in: ctx)
        return try Pixels(#require(ctx.makeImage()))
    }

    private func working() -> OffscreenBar {
        let bar = OffscreenBar(theme: .standard)
        for event in SnapshotScenes.talking + [s.heard("切到待审批，勾选赵桂英", at: 1), s.given("切到待审批，", at: 1), SnapshotScenes.acting(at: 1)] { bar.send(event) }
        return bar
    }

    @Test("勾画好以后是静态的：之后的每一帧都不重画，直到又有新东西")
    func nothingIsRedrawnOnceTheTickIsThere() throws {
        let bar = OffscreenBar(theme: .standard)
        for event in SnapshotScenes.talking + s.done("切到待审批，", at: 2) + [s.heard("切到待审批，勾选赵桂英", at: 2)] { bar.send(event) }
        bar.advance(to: 2.1)
        let drawing = bar.renderer.talkImage
        bar.advance(to: 2.15)
        #expect(bar.renderer.talkImage !== drawing, "还在画")
        bar.advance(to: 2.35)
        let finished = try #require(bar.renderer.talkImage)
        bar.advance(to: 6)
        #expect(bar.renderer.talkImage === finished, "三秒多里还是同一张图")
        bar.send(s.heard("切到待审批，勾选赵桂英和", at: 6))
        #expect(bar.renderer.talkImage !== finished)
    }

    @Test("停止和“⋯”互换：0.2 秒交叉淡变，圆一直不动")
    func iconsSwapInsideTheSameCircle() throws {
        let bar = working()
        let circle = try #require(bar.renderer.actionFrames().first { $0.action == .stop }?.frame)
        let stop = try picture(bar, at: 2)
        let text = "切到待审批，勾选赵桂英"
        bar.send(s.heard(text, final: true, at: 3))
        bar.send(s.given(text, final: true, at: 3))
        bar.send(.inbound(.done(DoneMessage(summary: "好了", quiet: true)), at: 4))
        #expect(bar.renderer.actionFrames().first { $0.action == .more }?.frame == circle)
        let middle = try picture(bar, at: 4.1), end = try picture(bar, at: 4.2), later = try picture(bar, at: 4.6)
        // 圆里面除了中间那块图标，每个像素都一样。
        let icon = CGRect(x: circle.midX - 8, y: circle.midY - 8, width: 16, height: 16)
        let ring = { (p: Pixels) in p.dots(circle.insetBy(dx: 1, dy: 1)).filter { !icon.contains(CGPoint(x: (CGFloat($0.x) + 0.5) / 2, y: (CGFloat($0.y) + 0.5) / 2)) }.map(\.dot) }
        #expect(ring(stop) == ring(middle) && ring(middle) == ring(end))
        #expect(!middle.same(as: stop, in: icon) && !middle.same(as: end, in: icon), "一半一半")
        #expect(end.same(as: later, in: icon), "0.2 秒换完")
        // 停止是实心的方块，“⋯”是横着的三个点：离中心 4 点的正上方只有方块有墨。
        let above = CGRect(x: circle.midX - 1, y: circle.midY - 4.5, width: 2, height: 1.5)
        func dark(_ p: Pixels) -> Double { p.dots(above).map { 1 - $0.dot.r }.reduce(0, +) / Double(p.dots(above).count) }
        #expect(dark(stop) > 0.8 && dark(end) < 0.2)
        #expect(dark(middle) > dark(end) + 0.1 && dark(middle) < dark(stop) - 0.1)
    }

    @Test("换成下一句：旧的淡掉以后拿走，只留新的一行")
    func nextSentenceReplacesTheOldOne() throws {
        let bar = working()
        let before = bar.renderer.talkImage
        bar.send(SnapshotScenes.Sentence(turn: "v2").heard("再往下", at: 3))
        #expect(bar.renderer.talkImage !== before)
        #expect(bar.renderer.talkRowCount == 2, "0.16 秒里两行交叉")
        bar.advance(to: 3.3)
        #expect(bar.renderer.talkRowCount == 1)
    }

    @Test("状态条变回对话条的路上又来了字：接着变，不从头弹")
    func wordsArrivingDuringTheMorphDoNotRestartIt() throws {
        func bar(_ extra: [ShellEvent]) -> OffscreenBar {
            let bar = working()
            for event in [s.heard("切到待审批，勾选赵桂英", final: true, at: 2), s.given("切到待审批，勾选赵桂英", final: true, at: 2), .timer(.talkHold, at: 4)] { bar.send(event) }
            bar.advance(to: 6)
            for event in [SnapshotScenes.Sentence(turn: "v2").heard("再", at: 6)] + extra { bar.send(event) }
            return bar
        }
        let v2 = SnapshotScenes.Sentence(turn: "v2")
        let calm = bar([]), busy = bar([v2.heard("再往下", at: 6.1), v2.heard("再往下翻", at: 6.2), v2.heard("再往下翻，然后", at: 6.35), v2.given("再往下翻，", at: 6.4)])
        #expect(calm.scene?.kind == .conversation && busy.scene?.kind == .conversation)
        for t in [6.45, 6.55, 6.71] {
            calm.advance(to: t)
            busy.advance(to: t)
            #expect(abs(calm.renderer.shownRect.width - busy.renderer.shownRect.width) < 1, "\(t) 秒时一样宽")
        }
        calm.advance(to: 6.8)
        busy.advance(to: 6.8)
        #expect(busy.renderer.shownRect.width == 600 && calm.renderer.shownRect.width == 600, "0.7 秒变完")
    }
}
