import AppKit
import ShellCore

// 边说边做的画面（docs/UX.md 第 6 节“边说边做”）：静稿 docs/ux/v4/voice/flow.html 的那几行，加上放不下、英文、没有标点、
// 减少动态效果；它出声和不出声时的光珠；以及逗号怎么变成勾的连环图。都由真实的消息走出来，不手写场景。

extension SnapshotScenes {
    /// 一句话的几种消息。`turn` 是这句话的编号。
    struct Sentence {
        var turn = "v1"

        func heard(_ text: String, final: Bool = false, at t: Double) -> ShellEvent {
            .inbound(.voiceText(text: text, final: final, turnId: turn), at: t)
        }

        /// 已经说完的几段（`final` 时是整句）交给会话。
        func given(_ text: String, final: Bool = false, at t: Double) -> ShellEvent {
            .inbound(.voiceIntent(text: text, mode: .act, turnId: turn, final: final), at: t)
        }

        /// 说到 `text` 停了一下，这就交出去、做完了：末尾打一个勾。同一句话接着往下说，勾留在那儿。
        func done(_ text: String, at t: Double) -> [ShellEvent] {
            [heard(text, at: t), heard(text, final: true, at: t), given(text, final: true, at: t), SnapshotScenes.acting(at: t),
             .inbound(.done(DoneMessage(summary: "好了", quiet: true)), at: t)]
        }
    }

    /// 接通了，还没开口。
    static let talking: [ShellEvent] = [
        voiceStatus(0, state: .off), .summon(at: 0.2), .action(.startVoice, origin: .physical, at: 0.5), voiceStatus(0.9),
    ]

    static func acting(at t: Double) -> ShellEvent { .inbound(.state(StateMessage(state: .acting)), at: t) }

    static let flowSentence = "把状态筛选切到待审批，勾选赵桂英和郭明，点批量通过，再把冯洋的金额改成128.5，最后点导出。"

    static func flow() -> [BarSample] {
        let s = Sentence()
        let whole = flowSentence
        func prefix(_ last: String, of text: String = flowSentence) -> String { String(text[..<text.range(of: last)!.upperBound]) }
        let first = prefix("待审批，"), second = prefix("郭明，")
        // 第一段说完就开始做，第二段接着说。
        let begun = talking + [s.heard(prefix("状态筛选"), at: 1), s.heard(first + "勾选赵桂", at: 2), s.given(first, at: 2), acting(at: 2.1)]
        let firstDone = talking + s.done(first, at: 3.2) + [s.heard(second + "点批", at: 3.2), s.given(second, at: 3.2), acting(at: 3.2)]
        let secondDone = talking + s.done(first, at: 3.2) + s.done(second, at: 3.6) + [s.heard(second + "点批量通过", at: 4), acting(at: 4)]
        let saidAll = secondDone + [s.heard(whole, final: true, at: 5), s.given(whole, final: true, at: 5)]
        let allDone = talking + [first, second, prefix("通过，"), prefix("128.5，"), whole].enumerated().flatMap { s.done($1, at: 2 + Double($0)) }
        let short = "点下一页。"
        let fix = "把状态筛选切到待审批，勾选赵桂英，不对，应该是勾选郭明，然后点批量通过。"
        let long = "把状态筛选切到待审批，勾选赵桂英和郭明，点批量通过，再把冯洋的金额改成128.5，备注里写上已经和财务核对过，然后切到第二页，把剩下那三条也看一下，没问题的话"
        let english = "Set the status filter to pending, select Zhao and Guo, then approve them"
        let bare = "把状态筛选切到待审批然后勾选赵桂英"
        // 不出声：说着话的时候点了光珠。
        let speaking = talking + [s.heard("现在几点", final: true, at: 1), s.heard("那下午的会呢", at: 3)]
        let hush: [ShellEvent] = [.action(.quietOn, origin: .physical, at: 3.1), voiceStatus(3.2, quiet: true)]
        let lengthy = "下午有两场会。两点到三点是季度复盘，在四楼的大会议室，徐勇和谢静会先讲销售的数，你排在第三个，大概两点四十。三点半还有一场和供应商的电话会，要用到的报价单在昨天的邮件里，要不要我先帮你找出来？"
        let task = talking + [s.heard(short, final: true, at: 1), s.given(short, final: true, at: 1), acting(at: 1.1)] + hush
        let moved: [ShellEvent] = [.timer(.talkHold, at: 3.3), .inbound(.step(StepMessage(title: "正在翻到下一页")), at: 3.4)]
        return [
            BarSample(id: "flow-listening", title: "刚开口：都还在听", scene: scene(talking + [s.heard("把状态筛选", at: 1)], at: 1.1), levels: (0.6, 0)),
            BarSample(id: "flow-first-heard", title: "第一段说完，开始做；后面还在听", scene: scene(begun, at: 2.2), levels: (0.5, 0)),
            BarSample(id: "flow-first-done", title: "第一段做完：逗号变成勾，字退浅", scene: scene(firstDone, at: 3.3), levels: (0.5, 0)),
            BarSample(id: "flow-second-done", title: "接着说：两段做完了，后面还在听", scene: scene(secondDone, at: 4.1), levels: (0.5, 0)),
            BarSample(id: "flow-said-all", title: "说完了，还剩几件没做", scene: scene(saidAll, at: 5.1)),
            BarSample(id: "flow-all-done", title: "全部做完：没有深色的字了", scene: scene(allDone, at: 7)),
            BarSample(id: "flow-short", title: "短口令", scene: scene(talking + [
                s.heard(short, final: true, at: 1), s.given(short, final: true, at: 1), acting(at: 1.1),
                .inbound(.done(DoneMessage(summary: "翻到下一页了", quiet: true)), at: 1.5),
            ], at: 2)),
            BarSample(id: "flow-correction", title: "改口：前面打过的勾留着，改好以后再打一个", scene: scene(talking + s.done(prefix("待审批，", of: fix), at: 1) + s.done(prefix("赵桂英，", of: fix), at: 2)
                + s.done(prefix("郭明，", of: fix), at: 3) + [s.heard(fix, at: 4), s.heard(fix, final: true, at: 4), s.given(fix, final: true, at: 4), acting(at: 4)], at: 4.5)),
            BarSample(id: "flow-long", title: "放不下：整行靠右，左边渐隐", scene: scene(talking
                + ["待审批，", "郭明，", "通过，", "128.5，", "核对过，"].enumerated().flatMap { s.done(prefix($1, of: long), at: 1 + Double($0)) }
                + [s.heard(long, at: 6), acting(at: 6.1)], at: 7), levels: (0.5, 0)),
            BarSample(id: "flow-english", title: "英文：半角逗号补足一格", scene: scene(talking + s.done(prefix("pending,", of: english), at: 1) + [
                s.heard(english, at: 2), s.given(prefix("Guo,", of: english), at: 2), acting(at: 2.1),
            ], at: 3.5), levels: (0.5, 0)),
            BarSample(id: "flow-no-mark", title: "没有标点：插一个勾，字让出位置", scene: scene(talking + s.done(prefix("待审批", of: bare), at: 1) + [s.heard(bare, at: 2), acting(at: 2.1)], at: 3.5), levels: (0.5, 0)),
            BarSample(id: "flow-quiet-off", title: "它在说话：光珠放细环", scene: scene(speaking, at: 3.05), levels: (0.35, 0.8)),
            BarSample(id: "flow-quiet-on", title: "不出声：右下角一个小喇叭，不放细环，你说话时照样鼓起", scene: scene(speaking + hush, at: 3.3), levels: (0.35, 0.8)),
            BarSample(id: "flow-quiet-status", title: "不出声，状态条上", scene: scene(task + moved, at: 3.5)),
            BarSample(id: "flow-caption-rolling", title: "它念一段长的：最多三行，往上滚", scene: scene(speaking, at: 3.05), levels: (0.35, 0.8), caption: lengthy),
            BarSample(id: "flow-caption-reading", title: "不出声，写一段长的：放大到一次读得完", scene: scene(speaking + hush, at: 3.3), levels: (0.35, 0),
                      caption: lengthy, captionSpoken: false),
        ]
    }
}

/// 连环图：每 50 毫秒一格，看标点怎么变成勾、整行怎么往左走。
/// 每一格都是 OffscreenBar 在那一刻的真图层，不是另画的示意。
@MainActor struct FlowStrip {
    let theme: Theme
    let scale: CGFloat

    static let step = 0.05

    struct Row {
        var title: String
        var events: [ShellEvent]
        /// 第一格是哪一刻。
        var start: Double
        /// 从胶囊左边算起，看哪一段。
        var left: CGFloat
        var reducedMotion = false
    }

    /// 特写：只看勾附近的一段。
    static func closeUps() -> [Row] {
        let s = SnapshotScenes.Sentence()
        let talking = SnapshotScenes.talking
        let first = "切到待审批，"
        let finish = ShellEvent.inbound(.done(DoneMessage(summary: "好了", quiet: true)), at: 2)
        func said(_ text: String) -> [ShellEvent] {
            talking + [s.heard(text, final: true, at: 1), s.given(text, final: true, at: 1), SnapshotScenes.acting(at: 1.1), finish]
        }
        return [
            Row(title: "句号变成勾：标点淡出，勾从左往右画出来，字退浅", events: said("切到待审批。"), start: 2, left: 92),
            Row(title: "没有标点：末尾接一个勾", events: said("切到待审批"), start: 2, left: 92),
            Row(title: "半角句号：补足一格", events: said("Go to pending."), start: 2, left: 92),
            Row(title: "做完了又接着往下说：勾留着，字接在后面", events: talking + s.done(first, at: 1.2) + [s.heard(first + "勾选赵桂英", at: 2)], start: 2, left: 92),
            Row(title: "做完了：停止变回结束，圆不动", events: said("点下一页。"), start: 2, left: 460),
            Row(title: "点一下光珠：小喇叭淡入，光珠让出一圈；再点一下（200 毫秒处）淡出", events: talking + [
                s.heard("那下午的会呢", at: 1), .action(.quietOn, origin: .physical, at: 2), .action(.quietOff, origin: .physical, at: 2.2),
            ], start: 2, left: 0),
        ]
    }

    /// 整条胶囊：放不下时来了新字，整行往左走；换成下一句。
    static func wholeBars() -> [Row] {
        let s = SnapshotScenes.Sentence()
        let talking = SnapshotScenes.talking
        let full = "把状态筛选切到待审批，勾选赵桂英和郭明，点批量通过，"
        let shorter = String(full.dropLast(7))
        return [
            Row(title: "来了新字、放不下：整行往左走，左边渐隐", events: talking + s.done("把状态筛选切到待审批，", at: 1) + [
                s.heard(shorter, at: 1), SnapshotScenes.acting(at: 1.1), s.heard(full, at: 2),
            ], start: 2, left: 0),
            Row(title: "换成下一句：旧的上浮淡出，新的从下方落下", events: talking + [
                s.heard("点下一页。", final: true, at: 1), s.given("点下一页。", final: true, at: 1), SnapshotScenes.acting(at: 1.1),
                .inbound(.done(DoneMessage(summary: "翻到下一页了", quiet: true)), at: 1.5), SnapshotScenes.Sentence(turn: "v2").heard("再往下", at: 2),
            ], start: 2, left: 0),
        ]
    }

    /// 系统开了“减少动态效果”：勾和颜色只淡入淡出，字直接到位，不描画、不平移。
    static func reduced() -> [Row] {
        let s = SnapshotScenes.Sentence()
        let talking = SnapshotScenes.talking
        let sentence = "把状态筛选切到待审批。", bars = wholeBars()
        return [
            Row(title: "减少动态效果：勾整个淡入", events: talking + [
                s.heard(sentence, final: true, at: 1), s.given(sentence, final: true, at: 1), SnapshotScenes.acting(at: 1.1),
                .inbound(.done(DoneMessage(summary: "好了", quiet: true)), at: 2),
            ], start: 2, left: 0, reducedMotion: true),
            Row(title: "减少动态效果：放不下时直接到位，新的字淡入", events: bars[0].events, start: 2, left: 0, reducedMotion: true),
            Row(title: "减少动态效果：换成下一句，只淡入淡出", events: bars[1].events, start: 2, left: 0, reducedMotion: true),
        ]
    }

    /// 一行一个画面，一格一个时刻。
    func render(_ rows: [Row], frames: Int, cell: CGSize, columns: Int) -> (image: CGImage, size: CGSize)? {
        let gap: CGFloat = 10, margin: CGFloat = 28, titleHeight: CGFloat = 26, timeHeight: CGFloat = 16
        let lines = (frames + columns - 1) / columns
        let rowHeight = titleHeight + CGFloat(lines) * (cell.height + timeHeight + gap)
        let size = CGSize(width: 2 * margin + CGFloat(columns) * (cell.width + gap) - gap, height: 2 * margin + CGFloat(rows.count) * (rowHeight + 12))
        guard let ctx = PaintKit.bitmap(size: size, scale: scale), let plate = glassPlate() else { return nil }
        SampleArt.wall(size: size, in: ctx)
        let g = theme.glass
        var y = margin
        for row in rows {
            PaintKit.draw(PaintKit.line(row.title, font: .systemFont(ofSize: 13, weight: .semibold), color: g.ink.cgColor), at: CGPoint(x: margin, y: y), lineHeight: 18, in: ctx)
            y += titleHeight
            let bar = OffscreenBar(theme: theme, reducedMotion: row.reducedMotion)
            var pending = row.events[...]
            for i in 0..<frames {
                let t = row.start + Double(i) * Self.step
                while let event = pending.first, (event.time ?? 0) <= t + 1e-9 {
                    bar.send(event)
                    pending.removeFirst()
                }
                let origin = CGPoint(x: margin + CGFloat(i % columns) * (cell.width + gap), y: y + CGFloat(i / columns) * (cell.height + timeHeight + gap))
                PaintKit.draw(PaintKit.line("\(Int((Double(i) * Self.step * 1000).rounded()))", font: .monospacedDigitSystemFont(ofSize: 11, weight: .regular), color: g.ink2.cgColor),
                              at: CGPoint(x: origin.x + 4, y: origin.y), lineHeight: 14, in: ctx)
                guard let frame = PaintKit.bitmap(size: OffscreenBar.size, scale: scale) else { continue }
                bar.draw(at: t, in: frame)
                ctx.saveGState()
                ctx.clip(to: CGRect(x: origin.x, y: origin.y + timeHeight, width: cell.width, height: cell.height))
                let whole = CGRect(x: origin.x - row.left, y: origin.y + timeHeight - (OffscreenBar.size.height - cell.height) / 2, width: OffscreenBar.size.width, height: OffscreenBar.size.height)
                ctx.addPath(ShapePath.roundedRect(whole, radius: whole.height / 2))
                ctx.clip()
                PaintKit.draw(plate, in: whole, in: ctx)
                if let image = frame.makeImage() { PaintKit.draw(image, in: whole, in: ctx) }
                ctx.restoreGState()
            }
            y += rowHeight - titleHeight + 12
        }
        return ctx.makeImage().map { ($0, size) }
    }

    /// 一块空的玻璃胶囊。
    private func glassPlate() -> CGImage? {
        guard let ctx = PaintKit.bitmap(size: OffscreenBar.size, scale: scale) else { return nil }
        let rect = CGRect(origin: .zero, size: OffscreenBar.size)
        GlassPaint.simulateGlass(ctx, rect: rect, radius: rect.height / 2, backdrop: SampleArt.backdrop(size: rect.size, scale: scale), backdropRect: rect, scale: scale)
        return ctx.makeImage()
    }
}
