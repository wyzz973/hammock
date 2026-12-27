import AppKit
import ShellCore

// 屏幕上的几组截图：圈画、真鼠标的光、只听不说的小胶囊、整屏全貌。全部离屏画，不开窗口。
// 底图是假的网页和桌面，字和控件的位置是已知的，好让墨圈在真的东西上。

/// 一张假的网页，浅色或者深色。
@MainActor struct SamplePage {
    var dark: Bool
    var size = CGSize(width: 1200, height: 760)

    let title = CGRect(x: 72, y: 96, width: 420, height: 40)
    let line = CGRect(x: 72, y: 168, width: 392, height: 22)
    let paragraph = CGRect(x: 72, y: 214, width: 520, height: 78)
    let button = CGRect(x: 72, y: 326, width: 104, height: 34)
    let link = CGRect(x: 204, y: 333, width: 86, height: 20)
    let card = CGRect(x: 700, y: 120, width: 380, height: 236)
    let figure = CGRect(x: 72, y: 430, width: 500, height: 230)
    let row = CGRect(x: 700, y: 506, width: 380, height: 30)
    let total = CGRect(x: 1006, y: 594, width: 74, height: 26)

    private var paper: RGBA { dark ? RGBA(hex: 0x14181D) : RGBA(hex: 0xFFFFFF) }
    private var text: RGBA { dark ? RGBA(hex: 0xE9EEF2) : RGBA(hex: 0x1D2529) }
    private var soft: RGBA { dark ? RGBA(hex: 0x9AA6AE) : RGBA(hex: 0x5E6B72) }
    private var line1: RGBA { dark ? RGBA(hex: 0x2A3138) : RGBA(hex: 0xE4E9EC) }

    func draw(in ctx: CGContext) {
        ctx.setFillColor(paper.cgColor)
        ctx.fill(CGRect(origin: .zero, size: size))
        ctx.setFillColor((dark ? RGBA(hex: 0x1B2026) : RGBA(hex: 0xF6F8F9)).cgColor)
        ctx.fill(CGRect(x: 0, y: 0, width: size.width, height: 52))
        put("产品周报", 15, .semibold, text, CGPoint(x: 72, y: 0), 52, ctx)
        for (i, item) in ["概览", "数据", "反馈", "计划"].enumerated() { put(item, 13, .regular, soft, CGPoint(x: 190 + CGFloat(i) * 62, y: 0), 52, ctx) }
        put("十二月第三周：留存回来了", 30, .bold, text, title.origin, 40, ctx)
        put("新版引导上线之后，次日留存从 31% 回到了 38%。", 16.5, .regular, text, line.origin, 22, ctx)
        for (i, s) in ["这周主要改了两处：第一次打开时只问一个问题，其余的放到用过", "三次之后再问；空白页换成了三个可以直接点的例子。两处改动各自", "做了对照，样本都超过了四千人，结论比较稳。"].enumerated() {
            put(s, 15.5, .regular, soft, CGPoint(x: paragraph.minX, y: paragraph.minY + CGFloat(i) * 26), 26, ctx)
        }
        PaintKit.fill(ShapePath.roundedRect(button, radius: 8), dark ? RGBA(hex: 0x2F6FED) : RGBA(hex: 0x2563EB), in: ctx)
        center("导出 PDF", 14, .semibold, RGBA(1, 1, 1), button, ctx)
        put("查看原始数据", 14, .regular, dark ? RGBA(hex: 0x7FB0FF) : RGBA(hex: 0x2563EB), link.origin, 20, ctx)

        // 右上的卡片：一张柱状图。
        PaintKit.fill(ShapePath.roundedRect(card, radius: 12), dark ? RGBA(hex: 0x1C2229) : RGBA(hex: 0xF7F9FA), in: ctx)
        PaintKit.stroke(ShapePath.roundedRect(card.insetBy(dx: 0.5, dy: 0.5), radius: 12), line1, width: 1, in: ctx)
        put("每日新增", 13, .semibold, soft, CGPoint(x: card.minX + 20, y: card.minY + 14), 20, ctx)
        for (i, h) in [70.0, 84, 62, 96, 122, 134, 128].enumerated() {
            let bar = CGRect(x: card.minX + 24 + CGFloat(i) * 49, y: card.maxY - 24 - h, width: 30, height: h)
            PaintKit.fill(ShapePath.roundedRect(bar, radius: 5), dark ? RGBA(hex: 0x3A6E8F) : RGBA(hex: 0xBFDDF0), in: ctx)
        }
        // 左下的折线图。
        PaintKit.stroke(ShapePath.roundedRect(figure.insetBy(dx: 0.5, dy: 0.5), radius: 12), line1, width: 1, in: ctx)
        put("次日留存", 13, .semibold, soft, CGPoint(x: figure.minX + 20, y: figure.minY + 14), 20, ctx)
        let curve = CGMutablePath()
        for (i, p) in curvePoints.enumerated() { if i == 0 { curve.move(to: p) } else { curve.addLine(to: p) } }
        PaintKit.stroke(curve, dark ? RGBA(hex: 0x8FA3B0) : RGBA(hex: 0x7C8D98), width: 2, in: ctx)
        // 右下的表。
        for (i, r) in [("渠道", "人数", "留存"), ("应用商店", "2,140", "36%"), ("朋友推荐", "1,312", "44%"), ("搜索", "964", "29%")].enumerated() {
            let y = row.minY - 60 + CGFloat(i) * 30
            let color = i == 0 ? soft : text
            put(r.0, 14, i == 0 ? .semibold : .regular, color, CGPoint(x: row.minX + 12, y: y), 30, ctx)
            put(r.1, 14, i == 0 ? .semibold : .regular, color, CGPoint(x: row.minX + 180, y: y), 30, ctx)
            put(r.2, 14, i == 0 ? .semibold : .regular, color, CGPoint(x: row.minX + 306, y: y), 30, ctx)
            ctx.setFillColor(line1.cgColor)
            ctx.fill(CGRect(x: row.minX, y: y + 30, width: row.width, height: 1))
        }
        put("合计", 14, .semibold, text, CGPoint(x: row.minX + 12, y: total.minY), 26, ctx)
        center("4,416", 19, .bold, text, total, ctx)
    }

    var curvePoints: [CGPoint] {
        [0.42, 0.45, 0.40, 0.62, 0.70, 0.66, 0.44, 0.33, 0.30].enumerated().map { i, v in
            CGPoint(x: figure.minX + 30 + CGFloat(i) * 55, y: figure.minY + 50 + CGFloat(v) * 200)
        }
    }

    /// 折线掉下去的那个地方。
    var dip: CGPoint { curvePoints[4] }

    func image(scale: CGFloat) -> CGImage? {
        guard let ctx = PaintKit.bitmap(size: size, scale: scale) else { return nil }
        draw(in: ctx)
        return ctx.makeImage()
    }

    private func put(_ s: String, _ size: CGFloat, _ weight: NSFont.Weight, _ color: RGBA, _ at: CGPoint, _ height: CGFloat, _ ctx: CGContext) {
        PaintKit.draw(PaintKit.line(s, font: .systemFont(ofSize: size, weight: weight), color: color.cgColor), at: at, lineHeight: height, in: ctx)
    }

    private func center(_ s: String, _ size: CGFloat, _ weight: NSFont.Weight, _ color: RGBA, _ r: CGRect, _ ctx: CGContext) {
        let t = PaintKit.line(s, font: .systemFont(ofSize: size, weight: weight), color: color.cgColor)
        PaintKit.draw(t, at: CGPoint(x: r.midX - t.width / 2, y: r.minY), lineHeight: r.height, in: ctx)
    }

    /// 在这张网页上画的一组：圈、线、荧光笔（一行和多行）、框、箭头、手绘的线，带标签的和不带的都有。
    var strokes: [InkMessage] {
        [InkMessage(id: "ink-1", shape: .circle, rect: button, text: "点这里导出"),
         InkMessage(id: "ink-2", shape: .underline, rect: CGRect(x: line.minX + 165, y: line.minY, width: 196, height: 22), text: "先看这一句", tone: .warm),
         InkMessage(id: "ink-3", shape: .mark, rect: CGRect(x: row.minX, y: row.minY - 1, width: row.width, height: 30)),
         InkMessage(id: "ink-4", shape: .box, rect: card.insetBy(dx: 4, dy: 4), text: "周四开始涨"),
         InkMessage(id: "ink-5", shape: .arrow, points: [CGPoint(x: dip.x + 150, y: dip.y - 92), CGPoint(x: dip.x + 8, y: dip.y - 6)], text: "这天引导改坏了", tone: .warm),
         InkMessage(id: "ink-6", shape: .circle, rect: total)]
    }

    /// 只有一张标签的：指着最高的那根柱子。
    var peak: LabelMessage { LabelMessage(id: "ink-8", point: CGPoint(x: card.minX + 284, y: card.maxY - 158), text: "这天最多") }
}

@MainActor struct InkSnapshots {
    let theme: Theme
    let scale: CGFloat

    private var g: GlassStyle { theme.glass }
    private var style: InkStyle { theme.glass.screenInk }

    /// 一张网页上的全部笔画和标签，`elapsed` 秒之后的样子。
    func page(_ page: SamplePage, strokes: [InkMessage]? = nil, label: LabelMessage? = nil, elapsed: Double = .infinity, fading: Double = 0) -> CGImage? {
        guard let ctx = PaintKit.bitmap(size: page.size, scale: scale), let backdrop = page.image(scale: scale) else { return nil }
        PaintKit.draw(backdrop, in: CGRect(origin: .zero, size: page.size), in: ctx)
        let whole = CGRect(origin: .zero, size: page.size)
        draw(strokes ?? page.strokes, over: backdrop, bounds: whole, elapsed: elapsed, fading: fading, in: ctx)
        if let label {
            let words = InkLabelText(label.text, style: style, ink: g.ink)
            let place = InkPlacement.standalone(size: words.size, at: label.point, target: label.rect, in: whole.insetBy(dx: 8, dy: 8), avoiding: [], gap: style.labelGap)
            draw(words, at: place, backdrop: backdrop, bounds: whole, in: ctx)
        }
        return ctx.makeImage()
    }

    func draw(_ messages: [InkMessage], over backdrop: CGImage?, bounds: CGRect, elapsed: Double = .infinity, fading: Double = 0, avoiding: [CGRect] = [], in ctx: CGContext) {
        let drawings = messages.map { InkDrawing($0, style: style) }
        for d in drawings { InkPainter.draw(d, elapsed: elapsed, fading: fading, style: style, scale: scale, in: ctx) }
        var taken = avoiding
        for (message, d) in zip(messages, drawings) {
            guard let text = message.text else { continue }
            let label = InkLabelText(text, style: style, ink: g.ink)
            let rect = InkPlacement.label(size: label.size, for: d, in: bounds.insetBy(dx: 8, dy: 8), avoiding: taken, gap: style.labelGap)
            taken.append(rect)
            let look = InkLabelMotion.appear(elapsed - d.labelAt, style: style, reducedMotion: false)
            draw(label, at: rect, scale: look.scale, opacity: look.opacity * (1 - fading), backdrop: backdrop, bounds: bounds, in: ctx)
        }
    }

    func draw(_ label: InkLabelText, at rect: CGRect, scale k: CGFloat = 1, opacity: Double = 1, backdrop: CGImage?, bounds: CGRect, in ctx: CGContext) {
        guard opacity > 0 else { return }
        ctx.saveGState()
        ctx.setAlpha(opacity)
        ctx.beginTransparencyLayer(auxiliaryInfo: nil)
        let r = CGRect(x: rect.midX - rect.width * k / 2, y: rect.midY - rect.height * k / 2, width: rect.width * k, height: rect.height * k)
        GlassPaint.simulateGlass(ctx, rect: r, radius: CGFloat(style.labelRadius) * k, backdrop: backdrop, backdropRect: bounds, scale: scale, veil: style, shine: 0.4)
        ctx.translateBy(x: rect.midX, y: rect.midY)
        ctx.scaleBy(x: k, y: k)
        label.draw(at: CGPoint(x: -rect.width / 2, y: -rect.height / 2), in: ctx)
        ctx.endTransparencyLayer()
        ctx.restoreGState()
    }
}

/// 屏幕上的几组截图。
@MainActor struct ScreenSnapshotRunner {
    let directory: URL
    let theme: Theme
    let scale: CGFloat = 2

    func run() throws -> [SnapshotRunner.Entry] {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        var entries: [SnapshotRunner.Entry] = []
        func save(_ image: CGImage?, _ name: String, _ title: String) throws {
            guard let image else { throw CocoaError(.fileWriteUnknown) }
            try PaintKit.writePNG(image, to: directory.appendingPathComponent(name))
            entries.append(SnapshotRunner.Entry(file: name, title: title, kind: "screen", width: image.width, height: image.height))
        }
        let ink = InkSnapshots(theme: theme, scale: scale)
        let light = SamplePage(dark: false), dark = SamplePage(dark: true)
        try save(ink.page(light, label: light.peak), "screen-01-ink-light.png", "浅色网页上的圈、线、荧光笔、框、箭头和小标签")
        try save(ink.page(dark, label: dark.peak), "screen-02-ink-dark.png", "深色画面上同样一组")
        let screen = ScreenSnapshots(theme: theme, scale: scale)
        try save(screen.strokesInTime(), "screen-03-drawing.png", "落笔和化掉的过程")
        try save(GlowSnapshots(theme: theme, scale: scale).comparison(), "screen-04-real-pointer.png", "真鼠标的光，两种做法对比")
        try save(screen.ears(), "screen-05-ear.png", "待命和只听不说的小胶囊，在浅色和深色上")
        try save(screen.earToTalk(), "screen-05b-ear-to-talk.png", "一开口，小胶囊顺着变成对话条；说完缩回去")
        try save(screen.morphs(), "screen-05c-morphs.png", "“⋯”和它旁边的钮在各种变形里怎么走")
        try save(screen.overview(), "screen-06-overview.png", "整屏全貌：胶囊、字幕、墨、真鼠标的光")
        try save(screen.makingWay(), "screen-07-making-way.png", "胶囊给它自己要点的地方让路")
        try save(screen.finishing(), "screen-08-finishing.png", "做完了：光珠上打个勾，话写在字幕上")
        return entries
    }
}
