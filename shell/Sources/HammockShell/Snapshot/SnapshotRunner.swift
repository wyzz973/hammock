import AppKit
import ShellCore

/// --snapshot：把胶囊的每个状态、屏幕上的墨和标签、真鼠标的光、屏幕边缘的流光各渲染成一张 2 倍 PNG。
/// 不开窗口，不依赖屏幕是否解锁：场景由真实的状态机产生，再交给当前的绘制层画进位图。
/// 模糊材质在快照里用背景图模拟（运行时由窗口服务器做）。
@MainActor struct SnapshotRunner {
    let directory: URL
    let theme: Theme
    /// 背后垫一块深色的桌面。胶囊只有浅色一种样子，看的是它放在深色上面认不认得清。
    var dark = false
    let scale: CGFloat = 2

    struct Entry: Encodable {
        var file: String
        var title: String
        var kind: String
        var width: Int
        var height: Int
    }

    func run() throws -> [Entry] {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        // 顺手检查内置演示脚本：消息形态改了以后，演示脚本得跟着能解析。
        if case .failure(let error) = ScriptParser.parse(DemoScript.text(windowOrigin: CGPoint(x: 400, y: 200))) {
            throw CocoaError(.featureUnsupported, userInfo: [NSLocalizedDescriptionKey: "内置演示脚本解析不了：\(error)"])
        }
        let backdrop = SampleArt.backdrop(size: CGSize(width: 900, height: 420), scale: scale, dark: dark)
        var entries: [Entry] = []
        let renderer = Appearance.makeBarRenderer(theme: theme)
        let samples = SnapshotScenes.bar() + SnapshotScenes.ears() + SnapshotScenes.flow()

        entries += try renderEach(samples, prefix: "bar", renderer: renderer, backdrop: backdrop)
        renderer.setVoiceLevel(input: 0, output: 0)
        let voiceOverview = try renderOverview(renderer: renderer, backdrop: backdrop, samples: SnapshotScenes.voice(), name: "voice-overview.png")
        entries.append(Entry(file: "voice-overview.png", title: "对话的各个画面一览", kind: "overview", width: Int(voiceOverview.width * scale), height: Int(voiceOverview.height * scale)))
        let flow = try renderOverview(renderer: renderer, backdrop: backdrop, samples: SnapshotScenes.flow(), name: "flow-overview.png")
        entries.append(Entry(file: "flow-overview.png", title: "边说边做的各个画面一览（对照 docs/ux/v4/voice/flow.jpg）", kind: "overview",
                             width: Int(flow.width * scale), height: Int(flow.height * scale)))
        let strip = FlowStrip(theme: theme, scale: scale)
        for (name, title, picture) in [
            ("flow-strip.png", "连环图：标点怎么变成勾，每 50 毫秒一格", strip.render(FlowStrip.closeUps(), frames: 8, cell: CGSize(width: 150, height: 44), columns: 8)),
            ("flow-strip-bar.png", "连环图：整行往左走、换句，每 50 毫秒一格", strip.render(FlowStrip.wholeBars(), frames: 6, cell: OffscreenBar.size, columns: 2)),
            ("flow-reduced-motion.png", "连环图：系统开了“减少动态效果”时，每 50 毫秒一格", strip.render(FlowStrip.reduced(), frames: 6, cell: OffscreenBar.size, columns: 2)),
        ] {
            guard let picture else { throw CocoaError(.fileWriteUnknown) }
            try PaintKit.writePNG(picture.image, to: directory.appendingPathComponent(name))
            entries.append(Entry(file: name, title: title, kind: "strip", width: Int(picture.size.width * scale), height: Int(picture.size.height * scale)))
        }
        let edge = try renderWatchingEdge(renderer: renderer)
        entries.append(Entry(file: "voice-screen-edge.png", title: "正在读取屏幕时屏幕四边很淡的静止流光（0.18），胶囊是带屏幕钮的对话条", kind: "ambient",
                             width: Int(edge.width * scale), height: Int(edge.height * scale)))

        entries += try renderEdges()
        entries += try ScreenSnapshotRunner(directory: directory, theme: theme).run()

        let overview = try renderOverview(renderer: renderer, backdrop: backdrop, samples: samples, name: "overview.png")
        entries.append(Entry(file: "overview.png", title: "全部状态一览", kind: "overview", width: Int(overview.width * scale), height: Int(overview.height * scale)))

        entries += try renderEach(SnapshotScenes.settings(), prefix: "settings", renderer: renderer, backdrop: backdrop)
        let settings = try renderOverview(renderer: renderer, backdrop: backdrop, samples: SnapshotScenes.settings(), name: "settings-overview.png")
        entries.append(Entry(file: "settings-overview.png", title: "要去设置里补一样的卡片一览", kind: "overview", width: Int(settings.width * scale), height: Int(settings.height * scale)))

        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
        try encoder.encode(entries).write(to: directory.appendingPathComponent("manifest.json"))
        return entries
    }

    /// 一个画面一张图，按顺序编号。
    private func renderEach(_ samples: [SnapshotScenes.BarSample], prefix: String, renderer: BarRenderer, backdrop: CGImage?) throws -> [Entry] {
        var entries: [Entry] = []
        for (index, sample) in samples.enumerated() {
            let name = String(format: "%@-%02d-%@.png", prefix, index + 1, sample.id)
            let size = renderer.capsuleSize(for: sample.scene)
            // 带气泡的画面往下多留一块。
            let canvas = CGSize(width: max(size.width + 120, 420), height: size.height + 120 + hanging(sample))
            guard let ctx = PaintKit.bitmap(size: canvas, scale: scale) else { continue }
            drawBackdrop(backdrop, canvas: canvas, ctx: ctx)
            let capsule = CGRect(x: (canvas.width - size.width) / 2, y: 40, width: size.width, height: size.height)
            drawSample(sample, renderer: renderer, in: ctx, capsule: capsule, canvas: canvas, backdrop: backdrop)
            try save(ctx, name)
            entries.append(Entry(file: name, title: sample.title, kind: sample.scene.kind.rawValue, width: Int(canvas.width * scale), height: Int(canvas.height * scale)))
        }
        return entries
    }

    private func save(_ ctx: CGContext, _ name: String) throws {
        guard let image = ctx.makeImage() else { throw CocoaError(.fileWriteUnknown) }
        try PaintKit.writePNG(image, to: directory.appendingPathComponent(name))
    }

    private func drawBackdrop(_ backdrop: CGImage?, canvas: CGSize, ctx: CGContext) {
        guard let backdrop else { return }
        ctx.saveGState()
        ctx.translateBy(x: 0, y: canvas.height)
        ctx.scaleBy(x: 1, y: -1)
        ctx.draw(backdrop, in: CGRect(origin: .zero, size: canvas))
        ctx.restoreGState()
    }

    /// 气泡挂在胶囊下方要占多高；没有是 0。
    private func hanging(_ sample: SnapshotScenes.BarSample) -> CGFloat {
        guard let caption = sample.caption else { return 0 }
        let words = CaptionText(style: theme.glass)
        words.set(CaptionModel(id: 1, text: caption, final: true, spoken: sample.captionSpoken, startedAt: 0))
        return words.size.height + 34
    }

    /// 画一个场景：先按这个画面的音量设好光珠、细环和音量弧，再画胶囊；有气泡时挂在胶囊下方。
    private func drawSample(_ sample: SnapshotScenes.BarSample, renderer: BarRenderer, in ctx: CGContext, capsule: CGRect, canvas: CGSize, backdrop: CGImage?) {
        renderer.setVoiceLevel(input: sample.levels.input, output: sample.levels.output)
        renderer.drawSnapshot(sample.scene, in: ctx, capsule: capsule, time: 1.1, backdrop: backdrop, scale: scale)
        if let caption = sample.caption {
            let size = renderer.capsuleSize(for: sample.scene)
            _ = GlassSnapshot.drawCaption(caption, spoken: sample.captionSpoken, below: CGRect(origin: capsule.origin, size: size), style: theme.glass, scale: scale, backdrop: backdrop,
                                          backdropRect: CGRect(origin: .zero, size: canvas), in: ctx)
        }
    }

    /// 它在看屏幕时的整块屏幕：四边那圈很淡的静止流光（和动手时的屏幕边缘流光同一个东西，不透明度 0.18），顶上是对话条。
    private func renderWatchingEdge(renderer: BarRenderer) throws -> CGSize {
        let size = CGSize(width: 900, height: 560)
        guard let ctx = PaintKit.bitmap(size: size, scale: scale), let base = PaintKit.bitmap(size: size, scale: scale) else { return size }
        SampleArt.wall(size: size, in: base)
        SampleArt.window(CGRect(x: 170, y: 150, width: 560, height: 330), title: "Q4 评审材料", controls: [], in: base)
        let backdrop = base.makeImage()
        drawBackdrop(backdrop, canvas: size, ctx: ctx)
        GlassSnapshot.drawEdge(ctx, size: size, angle: 120, warm: false, opacity: theme.glass.edgeWatchOpacity, style: theme.glass)
        let scene = SnapshotScenes.watchingConversation()
        let capsuleSize = renderer.capsuleSize(for: scene)
        renderer.setVoiceLevel(input: 0, output: 0)
        renderer.drawSnapshot(scene, in: ctx, capsule: CGRect(x: (size.width - capsuleSize.width) / 2, y: 18, width: capsuleSize.width, height: capsuleSize.height),
                              time: 1.1, backdrop: backdrop, scale: scale)
        try save(ctx, "voice-screen-edge.png")
        return size
    }

    /// 屏幕边缘的流光：执行时冷色，等你确认时暖色。
    private func renderEdges() throws -> [Entry] {
        let size = CGSize(width: 900, height: 560), g = theme.glass
        return try [("ambient-01-edge-cool.png", "屏幕边缘流光：执行期间（冷色，呼吸）", false), ("ambient-02-edge-warm.png", "屏幕边缘流光：等你确认（暖色）", true)].map { name, title, warm in
            guard let ctx = PaintKit.bitmap(size: size, scale: scale) else { throw CocoaError(.fileWriteUnknown) }
            SampleArt.wall(size: size, in: ctx)
            GlassSnapshot.drawEdge(ctx, size: size, angle: 120, warm: warm, opacity: g.edgeOpacity + g.edgeBreathe * 0.6, style: g)
            try save(ctx, name)
            return Entry(file: name, title: title, kind: "ambient", width: Int(size.width * scale), height: Int(size.height * scale))
        }
    }

    // MARK: 一览

    private func renderOverview(renderer: BarRenderer, backdrop: CGImage?, samples: [SnapshotScenes.BarSample], name: String) throws -> CGSize {
        let rowGap: CGFloat = 26
        let heights = samples.map { renderer.capsuleSize(for: $0.scene).height + max(0, hanging($0) - 12) }
        let size = CGSize(width: 900, height: 60 + heights.reduce(0, +) + rowGap * CGFloat(samples.count))
        guard let ctx = PaintKit.bitmap(size: size, scale: scale) else { return size }
        drawBackdrop(SampleArt.backdrop(size: size, scale: scale, dark: dark), canvas: size, ctx: ctx)
        var y: CGFloat = 40
        let labelFont = NSFont.systemFont(ofSize: 13, weight: .medium), g = theme.glass
        // 高对比那几张，旁边的说明也深一点。
        let labelInk = dark ? RGBA(hex: 0xB8C4CB) : theme.material.outline == nil ? g.ink2 : g.ink.withAlpha(0.35).composited(over: g.ink2)
        for (sample, height) in zip(samples, heights) {
            let capsuleSize = renderer.capsuleSize(for: sample.scene)
            for (i, line) in PaintKit.wrapped(sample.title, font: labelFont, color: labelInk.cgColor, maxWidth: 140, maxLines: 3).enumerated() {
                PaintKit.draw(line, at: CGPoint(x: 28, y: y + CGFloat(i) * 18), lineHeight: 18, in: ctx)
            }
            drawSample(sample, renderer: renderer, in: ctx, capsule: CGRect(x: 180, y: y, width: capsuleSize.width, height: capsuleSize.height), canvas: size, backdrop: backdrop)
            y += height + rowGap
        }
        renderer.setVoiceLevel(input: 0, output: 0)
        try save(ctx, name)
        return size
    }
}

/// 快照里的样例画面：桌面背景、样例窗口。它们不是外壳的外观，只是被画在下面的东西。
@MainActor enum SampleArt {
    static func backdrop(size: CGSize, scale: CGFloat, dark: Bool = false) -> CGImage? {
        guard let ctx = PaintKit.bitmap(size: size, scale: scale) else { return nil }
        if dark {
            ctx.setFillColor(RGBA(hex: 0x14181D).cgColor)
            ctx.fill(CGRect(origin: .zero, size: size))
        } else {
            wall(size: size, in: ctx)
        }
        return ctx.makeImage()
    }

    /// 一块有颜色起伏的“桌面”，好看出材质的模糊和着色：原型的壁纸（docs/ux/v4/index.html 的 #wall）。
    static func wall(size s: CGSize, in ctx: CGContext) {
        if let base = GlassPaint.gradient([GradientStop(0, RGBA(hex: 0xD4F6EA)), GradientStop(0.52, RGBA(hex: 0xDCEEFF)), GradientStop(1, RGBA(hex: 0xE6E9FF))]) {
            ctx.drawLinearGradient(base, start: .zero, end: CGPoint(x: s.width, y: s.height), options: [])
        }
        for (cx, cy, rx, color) in [(0.09, 0.10, 0.50, RGBA(hex: 0xB3F1DE)), (0.92, 0.06, 0.48, RGBA(hex: 0xB9DCFF)), (0.92, 0.98, 0.54, RGBA(hex: 0xCFEFFF)),
                                     (0.06, 0.98, 0.48, RGBA(hex: 0xD6D3FF)), (0.54, 0.50, 0.46, RGBA(hex: 0xF6FEFF))] {
            let center = CGPoint(x: s.width * cx, y: s.height * cy)
            if let g = CGGradient(colorsSpace: CGColorSpace(name: CGColorSpace.sRGB), colors: [color.cgColor, color.withAlpha(0).cgColor] as CFArray, locations: [0, 0.72]) {
                ctx.drawRadialGradient(g, startCenter: center, startRadius: 0, endCenter: center, endRadius: max(s.width, s.height) * rx, options: [])
            }
        }
    }

    static func window(_ frame: CGRect, title: String, controls: [(CGRect, String)], in ctx: CGContext) {
        ctx.saveGState()
        ctx.setShadow(offset: CGSize(width: 0, height: -20), blur: 50, color: CGColor(gray: 0, alpha: 0.3))
        PaintKit.fill(CGPath(roundedRect: frame, cornerWidth: 12, cornerHeight: 12, transform: nil), RGBA(hex: 0xFFFFFF), in: ctx)
        ctx.restoreGState()
        ctx.saveGState()
        ctx.addPath(CGPath(roundedRect: frame, cornerWidth: 12, cornerHeight: 12, transform: nil))
        ctx.clip()
        ctx.setFillColor(RGBA(hex: 0xF1F3F3).cgColor)
        ctx.fill(CGRect(x: frame.minX, y: frame.minY, width: frame.width, height: 44))
        for (i, c) in [0xFF5F57, 0xFEBC2E, 0x28C840].enumerated() {
            PaintKit.fill(CGPath(ellipseIn: CGRect(x: frame.minX + 14 + CGFloat(i) * 20, y: frame.minY + 16, width: 12, height: 12), transform: nil), RGBA(hex: UInt32(c)), in: ctx)
        }
        PaintKit.draw(PaintKit.line(title, font: .systemFont(ofSize: 13, weight: .semibold), color: RGBA(hex: 0x1B1F21).cgColor), at: CGPoint(x: frame.minX + 84, y: frame.minY), lineHeight: 44, in: ctx)
        ctx.restoreGState()
        for (rect, text) in controls {
            PaintKit.fill(CGPath(roundedRect: rect, cornerWidth: 7, cornerHeight: 7, transform: nil), RGBA(hex: 0xE9EEEC), in: ctx)
            let t = PaintKit.line(text, font: .systemFont(ofSize: 13), color: RGBA(hex: 0x1B1F21).cgColor)
            PaintKit.draw(t, at: CGPoint(x: rect.midX - t.width / 2, y: rect.minY), lineHeight: rect.height, in: ctx)
        }
    }
}
