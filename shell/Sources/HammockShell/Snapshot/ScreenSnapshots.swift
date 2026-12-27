import AppKit
import ShellCore

/// 屏幕上的几组画面：落笔的过程、只听不说的小胶囊、全貌、胶囊让路、做完了。
/// 胶囊的场景都由真实的消息走出来；会动的几格是 OffscreenBar 在那一刻的真图层。
@MainActor struct ScreenSnapshots {
    let theme: Theme
    let scale: CGFloat

    private var g: GlassStyle { theme.glass }
    private var ink: InkSnapshots { InkSnapshots(theme: theme, scale: scale) }

    // MARK: 零件

    private func canvas(_ size: CGSize, _ body: @MainActor (CGContext) -> Void) -> CGImage? {
        guard let ctx = PaintKit.bitmap(size: size, scale: scale) else { return nil }
        ctx.setFillColor(CGColor(gray: 1, alpha: 1))
        ctx.fill(CGRect(origin: .zero, size: size))
        body(ctx)
        return ctx.makeImage()
    }

    private func note(_ s: String, _ at: CGPoint, size: CGFloat = 13, weight: NSFont.Weight = .medium, color: RGBA = RGBA(hex: 0x33525C), centered: Bool = false, in ctx: CGContext) {
        let t = PaintKit.line(s, font: .systemFont(ofSize: size, weight: weight), color: color.cgColor)
        PaintKit.draw(t, at: CGPoint(x: centered ? at.x - t.width / 2 : at.x, y: at.y), lineHeight: 20, in: ctx)
    }

    private func scene(_ events: [ShellEvent], at t: Double) -> BarScene {
        var model = ShellModel()
        let reducer = ShellReducer()
        for e in events { _ = reducer.reduce(&model, e) }
        return BarSceneBuilder.build(model, now: t)
    }

    private func voice(_ state: VoiceState, muted: Bool = false, at t: Double = 0) -> ShellEvent {
        .inbound(.voice(VoiceMessage(available: true, state: state, muted: muted, local: true)), at: t)
    }

    private func state(_ s: SessionState, at t: Double) -> ShellEvent { .inbound(.state(StateMessage(state: s, display: 1)), at: t) }

    /// 一颗胶囊，中心在 `center`。
    @discardableResult private func capsule(_ scene: BarScene, center: CGPoint, level: Double = 0, time: Double = 1.1, backdrop: CGImage?, in ctx: CGContext) -> CGRect {
        let renderer = GlassBarRenderer(theme: theme)
        renderer.setVoiceLevel(input: level, output: 0)
        let size = renderer.capsuleSize(for: scene)
        let rect = CGRect(x: center.x - size.width / 2, y: center.y - size.height / 2, width: size.width, height: size.height)
        renderer.drawSnapshot(scene, in: ctx, capsule: rect, time: time, backdrop: backdrop, scale: scale)
        return rect
    }

    // MARK: 03 落笔

    /// 每一行是一笔从起笔到化掉。
    func strokesInTime() -> CGImage? {
        let page = SamplePage(dark: false)
        let circle = page.strokes[0], arrow = page.strokes[4]
        let marks = InkMessage(id: "ink-7", shape: .mark, rect: page.paragraph)
        let rows: [(InkMessage, CGRect)] = [(circle, CGRect(x: 44, y: 297, width: 268, height: 100)), (arrow, CGRect(x: 270, y: 486, width: 350, height: 148)),
                                            (marks, CGRect(x: 52, y: 198, width: 560, height: 112))]
        let cell = CGSize(width: 290, height: 124), left: CGFloat = 20, top: CGFloat = 40
        let drawn = [0.15, 0.4, 0.7, 1.0]
        return canvas(CGSize(width: left * 2 + cell.width * 6, height: top + (cell.height + 14) * CGFloat(rows.count) + 10)) { ctx in
            for (i, title) in ["起笔", "落到四成", "七成：标签出来", "画完", "化掉一半", "快化完"].enumerated() {
                note(title, CGPoint(x: left + cell.width * (CGFloat(i) + 0.5), y: 12), centered: true, in: ctx)
            }
            for (r, (message, region)) in rows.enumerated() {
                let drawing = InkDrawing(message, style: g.screenInk)
                for c in 0..<6 {
                    let box = CGRect(x: left + cell.width * CGFloat(c) + 5, y: top + (cell.height + 14) * CGFloat(r), width: cell.width - 10, height: cell.height)
                    // 时间按这一笔落完要多久算；七成那一格多走一点，看得到标签正冒出来。
                    let elapsed = c < 4 ? drawing.duration * drawn[c] + (c == 2 ? 0.07 : c == 3 ? 0.4 : 0) : .infinity
                    // 先照原大小画好整页再缩：小段的图是对齐像素的，直接缩着画，段和段之间会露出一道细缝。
                    guard let image = ink.page(page, strokes: [message], elapsed: elapsed, fading: c == 4 ? 0.5 : c == 5 ? 0.85 : 0) else { continue }
                    let k = min(box.width / region.width, box.height / region.height)
                    ctx.saveGState()
                    ctx.addPath(ShapePath.roundedRect(box, radius: 10))
                    ctx.clip()
                    ctx.setFillColor(CGColor(gray: 1, alpha: 1))
                    ctx.fill(box)
                    ctx.translateBy(x: box.midX - region.midX * k, y: box.midY - region.midY * k)
                    ctx.scaleBy(x: k, y: k)
                    PaintKit.draw(image, in: CGRect(origin: .zero, size: page.size), in: ctx)
                    ctx.restoreGState()
                    PaintKit.stroke(ShapePath.roundedRect(box.insetBy(dx: 0.5, dy: 0.5), radius: 10), RGBA(hex: 0xE2E9EC), width: 1, in: ctx)
                }
            }
        }
    }

    // MARK: 05 小胶囊

    func ears() -> CGImage? {
        let size = CGSize(width: 1000, height: 300)
        let looks: [(String, BarScene, Double)] = [
            ("未聆听", scene([], at: 1), 0), ("正在聆听", scene([voice(.live)], at: 1), 0), ("听到声音", scene([voice(.live)], at: 1), 0.7),
            ("已静音", scene([voice(.live, muted: true)], at: 1), 0), ("正在连接", scene([voice(.connecting)], at: 1), 0),
        ]
        guard let base = PaintKit.bitmap(size: size, scale: scale) else { return nil }
        SampleArt.wall(size: size, in: base)
        base.setFillColor(RGBA(hex: 0x14181D).cgColor)
        base.fill(CGRect(x: 0, y: 150, width: size.width, height: 150))
        let backdrop = base.makeImage()
        return canvas(size) { ctx in
            if let backdrop { PaintKit.draw(backdrop, in: CGRect(origin: .zero, size: size), in: ctx) }
            for (i, (title, scene, level)) in looks.enumerated() {
                let x = size.width * (CGFloat(i) + 0.5) / CGFloat(looks.count)
                for (row, dark) in [false, true].enumerated() {
                    capsule(scene, center: CGPoint(x: x, y: 62 + 150 * CGFloat(row)), level: level, backdrop: backdrop, in: ctx)
                    note(title, CGPoint(x: x, y: 104 + 150 * CGFloat(row)), color: dark ? RGBA(hex: 0xB8C4CB) : RGBA(hex: 0x33525C), centered: true, in: ctx)
                }
            }
        }
    }

    /// 连环图：开口后和说完后的几格，都是真图层。
    func earToTalk() -> CGImage? {
        let growing = [0.0, 0.08, 0.16, 0.26, 0.42, 0.9], shrinking = [0.06, 0.14, 0.24, 0.6]
        let cell = CGSize(width: 680, height: 84), left: CGFloat = 96
        let size = CGSize(width: left + cell.width, height: 20 + cell.height * CGFloat(growing.count + shrinking.count))
        guard let base = PaintKit.bitmap(size: size, scale: scale) else { return nil }
        SampleArt.wall(size: size, in: base)
        let backdrop = base.makeImage(), bar = OffscreenBar(theme: theme)
        bar.send(voice(.live))
        bar.advance(to: 1.99)
        return canvas(size) { ctx in
            if let backdrop { PaintKit.draw(backdrop, in: CGRect(origin: .zero, size: size), in: ctx) }
            @MainActor func frame(_ row: Int, _ t: Double, _ title: String) {
                let y = 10 + cell.height * CGFloat(row), origin = CGPoint(x: left + (cell.width - OffscreenBar.size.width) / 2, y: y + 12)
                note(title, CGPoint(x: 20, y: y + 32), in: ctx)
                // 走到正好这一刻，玻璃和里面的东西才对得上。
                bar.advance(to: t)
                bar.renderer.advance(to: t)
                let r = bar.renderer.shownRect.offsetBy(dx: origin.x, dy: origin.y)
                GlassPaint.simulateGlass(ctx, rect: r, radius: min(r.height / 2, g.radiusCap), backdrop: backdrop, backdropRect: CGRect(origin: .zero, size: size),
                                         scale: scale, shine: r.height < 46 ? 0.5 : 1)
                ctx.saveGState()
                ctx.translateBy(x: origin.x, y: origin.y)
                bar.draw(at: t, in: ctx)
                ctx.restoreGState()
            }
            let said = "把这份周报导出来", s = SnapshotScenes.Sentence()
            for (i, t) in growing.enumerated() {
                if i == 1 { bar.send(s.heard(said, at: 2)) }
                frame(i, 2 + t, i == 0 ? "正在聆听" : "\(Int(t * 1000)) 毫秒")
            }
            bar.send(s.heard(said, final: true, at: 3))
            bar.send(.timer(.talkHold, at: 5.5))
            for (i, t) in shrinking.enumerated() { frame(growing.count + i, 5.5 + t, i == 0 ? "说完 2.5 秒后" : "+\(Int(t * 1000)) 毫秒") }
        }
    }

    /// 连环图：“⋯”和它旁边的钮在各种变形里怎么走。一列是一次变形，从上往下是时间，都是真图层。
    func morphs() -> CGImage? {
        let times = [0.0, 0.05, 0.1, 0.16, 0.24, 0.36, 0.8], s = SnapshotScenes.Sentence(), said = "把这份周报导出来"
        let talking = SnapshotScenes.talking, given = [s.heard(said, final: true, at: 1.2), s.given(said, final: true, at: 1.2), state(.acting, at: 1.3)]
        let cases: [(title: String, before: [ShellEvent], change: ShellEvent)] = [
            ("小胶囊 → 对话条", [voice(.live)], s.heard(said, at: 2)),
            ("对话条 → 小胶囊", [voice(.live), s.heard(said, final: true, at: 0.5)], .timer(.talkHold, at: 2)),
            ("待命 → 输入条", [], .summon(at: 2)),
            ("输入条 → 待命", [.summon(at: 0.5)], .cancel(at: 2)),
            ("小胶囊 → 状态条", [voice(.live)], state(.acting, at: 2)),
            ("状态条 → 小胶囊", [voice(.live), state(.acting, at: 0.5)], state(.idle, at: 2)),
            ("小胶囊 → 已隐藏", [voice(.live)], .command(.hide, origin: .physical, at: 2)),
            ("停止 → 结束对话和“⋯”", talking + given, .inbound(.done(DoneMessage(summary: "好了", quiet: true)), at: 2)),
        ]
        let cell = CGSize(width: 640, height: 72), top: CGFloat = 34, columns = 4
        let block = top + cell.height * CGFloat(times.count) + 16
        let size = CGSize(width: cell.width * CGFloat(columns), height: block * CGFloat((cases.count + columns - 1) / columns))
        guard let base = PaintKit.bitmap(size: size, scale: scale) else { return nil }
        SampleArt.wall(size: size, in: base)
        let backdrop = base.makeImage()
        return canvas(size) { ctx in
            if let backdrop { PaintKit.draw(backdrop, in: CGRect(origin: .zero, size: size), in: ctx) }
            for (n, item) in cases.enumerated() {
                let left = cell.width * CGFloat(n % columns), above = block * CGFloat(n / columns)
                note(item.title, CGPoint(x: left + 20, y: above + 10), weight: .semibold, in: ctx)
                let bar = OffscreenBar(theme: theme)
                bar.send(.inbound(.inkClear(ids: nil), at: 0))
                for event in item.before { bar.send(event) }
                bar.advance(to: 1.99)
                for (row, t) in times.enumerated() {
                    if row == 1 { bar.send(item.change) }
                    let origin = CGPoint(x: left + (cell.width - OffscreenBar.size.width) / 2, y: above + top + cell.height * CGFloat(row))
                    note(row == 0 ? "" : "\(Int(t * 1000)) 毫秒", CGPoint(x: left + 4, y: origin.y + 46), size: 10, in: ctx)
                    bar.advance(to: 2 + t)
                    bar.renderer.advance(to: 2 + t)
                    let r = bar.renderer.shownRect.offsetBy(dx: origin.x, dy: origin.y)
                    GlassPaint.simulateGlass(ctx, rect: r, radius: min(r.height / 2, g.radiusCap), backdrop: backdrop, backdropRect: CGRect(origin: .zero, size: size),
                                             scale: scale, shine: r.height < 46 ? 0.5 : 1)
                    ctx.saveGState()
                    ctx.translateBy(x: origin.x, y: origin.y)
                    bar.draw(at: 2 + t, in: ctx)
                    ctx.restoreGState()
                }
            }
        }
    }

    // MARK: 06 全貌

    /// 假的桌面：菜单栏、一个开着网页的浏览器窗口。
    private func desktop(_ size: CGSize, page: SamplePage, at origin: CGPoint) -> CGImage? {
        canvas(size) { ctx in
            SampleArt.wall(size: size, in: ctx)
            let window = CGRect(x: origin.x, y: origin.y - 44, width: page.size.width, height: size.height - origin.y + 44 - 34)
            SampleArt.window(window, title: "", controls: [], in: ctx)
            PaintKit.fill(ShapePath.roundedRect(CGRect(x: window.midX - 210, y: window.minY + 9, width: 420, height: 26), radius: 8), RGBA(hex: 0xE4E9EA), in: ctx)
            note("weekly.example.com", CGPoint(x: window.midX, y: window.minY + 12), color: RGBA(hex: 0x5E6B72), centered: true, in: ctx)
            ctx.saveGState()
            ctx.addPath(ShapePath.roundedRect(window, radius: 12))
            ctx.clip()
            ctx.clip(to: CGRect(x: window.minX, y: origin.y, width: window.width, height: window.maxY - origin.y))
            ctx.translateBy(x: origin.x, y: origin.y)
            page.draw(in: ctx)
            ctx.restoreGState()
            ctx.setFillColor(CGColor(gray: 1, alpha: 0.55))
            ctx.fill(CGRect(x: 0, y: 0, width: size.width, height: 25))
            var x: CGFloat = 46
            for (i, item) in ["浏览器", "文件", "编辑", "显示", "历史记录", "窗口"].enumerated() {
                let t = PaintKit.line(item, font: .systemFont(ofSize: 13, weight: i == 0 ? .bold : .regular), color: RGBA(hex: 0x1B1F21).cgColor)
                PaintKit.draw(t, at: CGPoint(x: x, y: 0), lineHeight: 25, in: ctx)
                x += t.width + 20
            }
            let clock = PaintKit.line("12月23日 周三  21:46", font: .systemFont(ofSize: 13), color: RGBA(hex: 0x1B1F21).cgColor)
            PaintKit.draw(clock, at: CGPoint(x: size.width - 18 - clock.width, y: 0), lineHeight: 25, in: ctx)
        }
    }

    func overview() -> CGImage? {
        NSApplication.shared.setActivationPolicy(.prohibited)
        let size = CGSize(width: 1440, height: 900), origin = CGPoint(x: 120, y: 156), page = SamplePage(dark: false)
        guard let desk = desktop(size, page: page, at: origin) else { return nil }
        func global(_ r: CGRect) -> CGRect { r.offsetBy(dx: origin.x, dy: origin.y) }
        let working = scene([voice(.live), state(.acting, at: 1), .inbound(.step(StepMessage(title: "正在导出 PDF")), at: 1.1)], at: 1.2)
        return canvas(size) { ctx in
            let whole = CGRect(origin: .zero, size: size)
            PaintKit.draw(desk, in: whole, in: ctx)
            GlassSnapshot.drawEdge(ctx, size: size, angle: 120, warm: false, opacity: 0.5 * g.edgeOpacity, style: g)
            // 胶囊和字幕先占好地方，标签让开它们。
            let top = capsule(working, center: CGPoint(x: size.width / 2, y: 34 + g.statusHeight / 2), backdrop: desk, in: ctx)
            let words = GlassSnapshot.drawCaption("次日留存回到 38% 了，朋友推荐来的最高。我把这份导出来，存到桌面。", wide: true, below: top, style: g, scale: scale, backdrop: desk, backdropRect: whole, in: ctx)
            let strokes = [InkMessage(id: "ink-1", shape: .underline, rect: global(CGRect(x: page.line.minX + 165, y: page.line.minY, width: 196, height: 22)), text: "先看这一句"),
                           InkMessage(id: "ink-3", shape: .mark, rect: global(CGRect(x: page.row.minX, y: page.row.minY - 1, width: page.row.width, height: 30)), text: "留得最好"),
                           InkMessage(id: "ink-5", shape: .arrow, points: [CGPoint(x: page.dip.x + 150, y: page.dip.y - 92), CGPoint(x: page.dip.x + 8, y: page.dip.y - 6)].map { CGPoint(x: $0.x + origin.x, y: $0.y + origin.y) },
                                      text: "这天引导改坏了", tone: .warm)]
            ink.draw(strokes, over: desk, bounds: whole, avoiding: [top, words], in: ctx)
            // 真鼠标刚按在“导出 PDF”上。
            let tip = CGPoint(x: origin.x + page.button.midX + 14, y: origin.y + page.button.midY + 2)
            GlowPaint.draw(GlowFrame(center: tip, scale: 0.9, trail: (1...4).map { k in
                GlowFrame.Ghost(point: CGPoint(x: tip.x + CGFloat(k) * 13, y: tip.y - CGFloat(k) * 8), opacity: 0.3 - 0.06 * Double(k - 1))
            }, ripples: [GlowFrame.Ripple(center: tip, progress: 0.35)], degrees: 60), style: g, scale: scale, in: ctx)
            GlowSnapshots.drawCursor(.pointingHand, at: tip, scale: scale, in: ctx)
        }
    }

    // MARK: 07 让路

    func makingWay() -> CGImage? {
        NSApplication.shared.setActivationPolicy(.prohibited)
        let cell = CGSize(width: 900, height: 150)
        let size = CGSize(width: cell.width, height: cell.height * 3)
        let working = scene([voice(.live), state(.acting, at: 1), .inbound(.step(StepMessage(title: "正在打开“评论”")), at: 1.1)], at: 1.2)
        let target = CGRect(x: 412, y: 45, width: 76, height: 28)
        @MainActor func toolbar(_ y: CGFloat, _ width: CGFloat, _ ctx: CGContext) {
            SampleArt.window(CGRect(x: (cell.width - width) / 2 + 20, y: y + 22, width: width - 40, height: 200), title: "", controls: [], in: ctx)
            for (i, name) in ["分享", "历史", "评论", "导出"].enumerated() {
                let r = CGRect(x: target.minX + CGFloat(i - 2) * 88, y: y + target.minY, width: target.width, height: target.height)
                guard r.minX > (cell.width - width) / 2 + 90, r.maxX < (cell.width + width) / 2 - 30 else { continue }
                PaintKit.fill(ShapePath.roundedRect(r, radius: 7), RGBA(hex: 0xDCE6E8), in: ctx)
                note(name, CGPoint(x: r.midX, y: r.minY + 4), color: RGBA(hex: 0x1B1F21), centered: true, in: ctx)
            }
        }
        guard let base = PaintKit.bitmap(size: size, scale: scale) else { return nil }
        for row in 0..<3 {
            base.saveGState()
            base.clip(to: CGRect(x: 0, y: cell.height * CGFloat(row), width: cell.width, height: cell.height))
            SampleArt.wall(size: size, in: base)
            toolbar(cell.height * CGFloat(row), row == 2 ? 420 : cell.width, base)
            base.restoreGState()
        }
        let backdrop = base.makeImage(), capsuleSize = GlassBarRenderer(theme: theme).capsuleSize(for: working)
        let home = CGRect(x: (cell.width - capsuleSize.width) / 2, y: 34, width: capsuleSize.width, height: capsuleSize.height)
        var dodge = CapsuleDodge()
        dodge.aim(target, at: 0)
        let aside = dodge.update(parts: [home], screen: CGRect(origin: .zero, size: cell), at: 0)
        return canvas(size) { ctx in
            if let backdrop { PaintKit.draw(backdrop, in: CGRect(origin: .zero, size: size), in: ctx) }
            for (row, text) in ["它要点胶囊底下的“评论”：点击当场就穿过去", "胶囊横着滑开，1.2 秒没有新的再回来", "两边没地方：淡到 35%，点得穿"].enumerated() {
                let y = cell.height * CGFloat(row)
                ctx.saveGState()
                ctx.clip(to: CGRect(x: 0, y: y, width: cell.width, height: cell.height))
                let center = CGPoint(x: home.midX + (row == 1 ? aside.shift : 0), y: y + home.midY)
                ctx.saveGState()
                ctx.setAlpha(row == 2 ? BarStage.faint : 1)
                ctx.beginTransparencyLayer(auxiliaryInfo: nil)
                capsule(working, center: center, backdrop: backdrop, in: ctx)
                ctx.endTransparencyLayer()
                ctx.restoreGState()
                let tip = row == 0 ? CGPoint(x: target.midX + 176, y: y + 112) : CGPoint(x: target.midX + 8, y: y + target.midY + 2)
                GlowPaint.draw(row == 0 ? GlowFrame(center: tip, trail: (1...4).map { k in
                    GlowFrame.Ghost(point: CGPoint(x: tip.x + CGFloat(k) * 16, y: tip.y + CGFloat(k) * 5), opacity: 0.3 - 0.06 * Double(k - 1))
                }, degrees: 40) : GlowFrame(center: tip, scale: 0.86, ripples: [GlowFrame.Ripple(center: tip, progress: 0.3)], degrees: 150), style: g, scale: scale, in: ctx)
                GlowSnapshots.drawCursor(.arrow, at: tip, scale: scale, in: ctx)
                note(text, CGPoint(x: 28, y: y + 122), in: ctx)
                ctx.restoreGState()
            }
        }
    }

    // MARK: 08 做完了

    func finishing() -> CGImage? {
        let size = CGSize(width: 1080, height: 400)
        guard let base = PaintKit.bitmap(size: size, scale: scale) else { return nil }
        SampleArt.wall(size: size, in: base)
        let backdrop = base.makeImage(), whole = CGRect(origin: .zero, size: size)
        let done = [voice(.live), state(.acting, at: 1), state(.idle, at: 2)]
        let quiet = scene(done + [.inbound(.done(DoneMessage(summary: "好了", quiet: true)), at: 2)], at: 3)
        let arrow = scene([state(.acting, at: 1), state(.idle, at: 2), .inbound(.done(DoneMessage(summary: "好了")), at: 2)], at: 3)
        return canvas(size) { ctx in
            if let backdrop { PaintKit.draw(backdrop, in: whole, in: ctx) }
            for (i, (title, scene, words)) in [("说明已经写在字幕上：只打勾", quiet, "PDF 存到桌面了，文件名是“十二月第三周”。"), ("“改好了”：同一块玻璃，3 秒", quiet, "改好了"),
                                               ("没话要说：只有勾", arrow, "")].enumerated() {
                let x = size.width * (CGFloat(i) + 0.5) / 3
                let top = capsule(scene, center: CGPoint(x: x, y: 58), backdrop: backdrop, in: ctx)
                if !words.isEmpty { GlassSnapshot.drawCaption(words, wide: true, below: top, style: narrow, scale: scale, backdrop: backdrop, backdropRect: whole, in: ctx) }
                note(title, CGPoint(x: x, y: 190), centered: true, in: ctx)
            }
            // 勾怎么出来的：真图层，每格 80 毫秒。
            let bar = OffscreenBar(theme: theme)
            for e in done { bar.send(e) }
            bar.advance(to: 2.9)
            bar.send(.inbound(.done(DoneMessage(summary: "好了", quiet: true)), at: 3))
            for i in 0..<8 {
                if i == 7 { bar.send(.timer(.tickDismiss, at: 4.6)) }
                let t = i == 7 ? 4.72 : 3.0 + Double(i) * 0.08, x = size.width * (CGFloat(i) + 0.5) / 8
                bar.advance(to: t)
                let r = CGRect(x: x - g.earSize.width / 2, y: 266, width: g.earSize.width, height: g.earSize.height)
                GlassPaint.simulateGlass(ctx, rect: r, radius: r.height / 2, backdrop: backdrop, backdropRect: whole, scale: scale, shine: 0.5)
                ctx.saveGState()
                ctx.translateBy(x: x - OffscreenBar.size.width / 2, y: r.minY)
                ctx.clip(to: CGRect(x: (OffscreenBar.size.width - g.earSize.width) / 2, y: 0, width: g.earSize.width, height: g.earSize.height))
                bar.draw(at: t, in: ctx)
                ctx.restoreGState()
                note(i == 7 ? "收掉" : "\(i * 80) 毫秒", CGPoint(x: x, y: 326), centered: true, in: ctx)
            }
        }
    }

    /// 一格只有 270 宽：气泡窄一点，好并排放。
    private var narrow: GlassStyle {
        var s = g
        s.bubbleWideWidth = 236
        return s
    }
}
