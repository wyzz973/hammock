import AppKit
import ShellCore

/// 把排好的内容画出来（翻转坐标，原点是胶囊左上角）。运行时画成图片，快照直接画。
@MainActor struct GlassBarPainter {
    var theme: Theme
    /// 快照里光珠、音量弧和细环按这份音量画（运行时它们是单独的图层，跟着真实的音量动）。
    var levels: (input: Double, output: Double) = (0, 0)
    private var g: GlassStyle { theme.glass }

    enum Part { case all, chrome }

    /// `bead` 为 false 时不画光珠（运行时光珠是单独会转的图层）；麦克风钮、对话条上你说的那一行、细环也一样，运行时是单独的图层。
    func draw(_ l: GlassBarLayout, part: Part = .all, in ctx: CGContext, scale: CGFloat, time: Double, bead: Bool, focused: BarAction? = nil, ticked: Bool = false) {
        if part == .all {
            if let icon = l.cursorIcon, !ticked {
                GlassPaint.drawCursor(ctx, origin: icon.origin, size: icon.width, style: g, scale: scale, glow: false)
            }
            // 运行时小喇叭和它咬出来的缝都是单独的图层。
            let quiet = bead ? l.quietBadge(g) : nil
            bitten(ctx, by: quiet) {
                if bead, !ticked, let r = l.bead { drawVoiceBead(ctx, rect: r, layout: l, scale: scale, time: time) }
                if ticked, let r = l.checkSpot { GlassPaint.drawCheckDisc(ctx, rect: r, caution: false, style: g, scale: scale) }
                if let r = l.caution { GlassPaint.drawCheckDisc(ctx, rect: r, caution: true, style: g, scale: scale) }
            }
            if let quiet { GlassPaint.drawQuietBadge(ctx, rect: quiet, style: g, scale: scale) }
            for t in l.texts { PaintKit.draw(t.line, at: t.origin, lineHeight: t.height, in: ctx) }
            if let box = l.facts {
                PaintKit.fill(ShapePath.roundedRect(box, radius: g.factsRadius), RGBA(1, 1, 1, 0.52), in: ctx)
                PaintKit.stroke(ShapePath.roundedRect(box.insetBy(dx: 0.5, dy: 0.5), radius: g.factsRadius - 0.5), RGBA(1, 1, 1, 0.75), width: 1, in: ctx)
                for f in l.factLines {
                    if let label = f.label { PaintKit.draw(label, at: f.origin, lineHeight: f.height, in: ctx) }
                    PaintKit.draw(f.value, at: CGPoint(x: f.origin.x + (f.label == nil ? 0 : g.factsLabelWidth), y: f.origin.y), lineHeight: f.height, in: ctx)
                }
            }
            if bead, let t = l.talk, let image = TalkLineArt.still(t.talk, width: t.rect.width, style: g, scale: scale) {
                PaintKit.draw(image, in: t.rect.insetBy(dx: -TalkLineArt.pad, dy: -TalkLineArt.pad), in: ctx)
            }
            if let drain = l.drain, bead {
                drawDrain(ctx, rect: drain, fraction: l.drainFraction)
            }
        }
        if part == .all, let t = l.statusText {
            PaintKit.draw(t.line, at: t.origin, lineHeight: t.height, in: ctx)
        }
        let buttonsHere = part == .all || l.form == .status ? l.buttons : []
        for b in buttonsHere {
            let isFocused = focused?.button == b.action.button
            switch b.kind {
            case .mic(let look):
                // 运行时麦克风钮是单独的图层（这里只画键盘焦点环）；快照里静态地画，带上音量弧或转圈。
                if bead { drawMic(ctx, rect: b.rect, look: look, scale: scale, time: time) }
                if isFocused { drawFocusRing(ctx, b.rect) }
            case .screen(let look):
                GlassPaint.drawScreenButton(ctx, rect: b.rect, look: look, style: g, scale: scale)
                if isFocused { drawFocusRing(ctx, b.rect) }
            case .end(_, let icon):
                // 运行时停止、“⋯”、结束对话也是单独的图层。
                if bead { GlassPaint.drawRoundButton(ctx, rect: b.rect, icon: icon, style: g, scale: scale) }
                if isFocused { drawFocusRing(ctx, b.rect) }
            case .surface:
                break
            case .bead:
                // 运行时光珠的焦点环跟光珠在一层。
                if isFocused, bead, let spot = l.bead { drawFocusRing(ctx, spot) }
            case .round, .pill:
                drawButton(ctx, b, scale: scale, focused: isFocused)
            }
        }
    }

    /// 画 `body`，再把小喇叭和它外面那圈缝的位置擦掉：像是从光珠上咬下来的，不是盖在光珠边上。
    private func bitten(_ ctx: CGContext, by badge: CGRect?, body: () -> Void) {
        guard let badge else { return body() }
        ctx.saveGState()
        ctx.beginTransparencyLayer(auxiliaryInfo: nil)
        body()
        ctx.setBlendMode(.clear)
        ctx.fillEllipse(in: badge.insetBy(dx: -g.quietGap, dy: -g.quietGap))
        ctx.endTransparencyLayer()
        ctx.restoreGState()
    }

    /// 快照里的光珠：对话开着时随你的声音鼓起（缩放 1 到 1.14）、它说话时外面有几圈细环（不出声时没有）。
    private func drawVoiceBead(_ ctx: CGContext, rect r: CGRect, layout l: GlassBarLayout, scale: CGFloat, time: Double) {
        let center = CGPoint(x: r.midX, y: r.midY)
        if let voice = l.voice, !voice.quiet, levels.output > VoiceRings.threshold {
            // 一帧静止的样子：最新的一圈刚出来，更早的按声音的密度往外排。
            let interval = VoiceRings.interval(level: levels.output, period: g.ringPeriod, maxRings: g.ringMax)
            for k in 0..<g.ringMax {
                let age = 0.12 + Double(k) * interval
                guard age < g.ringPeriod else { break }
                let ring = VoiceRings.ring(start: 0, now: age, period: g.ringPeriod, from: g.ringFrom, to: g.ringTo)
                GlassPaint.drawRing(ctx, center: center, radius: CGFloat(ring.radius), opacity: ring.opacity, style: g)
            }
        }
        let swell = l.voice?.mic == .live ? 1 + g.beadSwell * levels.input : 1
        ctx.saveGState()
        ctx.translateBy(x: center.x, y: center.y)
        ctx.scaleBy(x: CGFloat(swell), y: CGFloat(swell))
        ctx.translateBy(x: -center.x, y: -center.y)
        GlassPaint.drawBead(ctx, rect: r, style: g, angle: time * g.degreesPerSecond, muted: l.beadMuted, scale: scale)
        if l.voice?.mic == .live, levels.input > 0.01 {
            // 中心的高光跟着变亮。
            let inner = r.insetBy(dx: 4, dy: 4)
            let colors = [RGBA(1, 1, 1, 0.9 * levels.input).cgColor, RGBA(1, 1, 1, 0).cgColor] as CFArray
            if let radial = CGGradient(colorsSpace: CGColorSpace(name: CGColorSpace.sRGB), colors: colors, locations: [0, 1]) {
                ctx.saveGState()
                ctx.addPath(CGPath(ellipseIn: inner, transform: nil))
                ctx.clip()
                let c = CGPoint(x: inner.minX + inner.width * 0.4, y: inner.minY + inner.height * 0.36)
                ctx.drawRadialGradient(radial, startCenter: c, startRadius: 0, endCenter: c, endRadius: inner.width * 0.7, options: [])
                ctx.restoreGState()
            }
        }
        ctx.restoreGState()
    }

    /// 快照里的麦克风钮：在听时外缘按音量画音量弧，正在连接时画转圈的那一小段弧。
    func drawMic(_ ctx: CGContext, rect: CGRect, look: BarScene.Voice.Mic, scale: CGFloat, time: Double) {
        GlassPaint.drawMicButton(ctx, rect: rect, look: look, style: g, scale: scale)
        let c = CGPoint(x: rect.midX, y: rect.midY)
        switch look {
        case .live: GlassPaint.drawMicArc(ctx, center: c, buttonSize: rect.height, level: levels.input, style: g)
        case .connecting: GlassPaint.drawMicSpinner(ctx, center: c, buttonSize: rect.height, degrees: 360 * time / g.micSpinPeriod, style: g)
        default: break
        }
    }

    private func drawFocusRing(_ ctx: CGContext, _ rect: CGRect) {
        let ring = rect.insetBy(dx: -3, dy: -3)
        PaintKit.stroke(ShapePath.roundedRect(ring, radius: ring.height / 2), g.aquaDeep, width: 2, in: ctx)
    }

    func drawDrain(_ ctx: CGContext, rect: CGRect, fraction: Double) {
        PaintKit.fill(ShapePath.roundedRect(rect, radius: rect.height / 2), RGBA(23.0 / 255, 51.0 / 255, 60.0 / 255, 0.09), in: ctx)
        let fill = CGRect(x: rect.minX, y: rect.minY, width: rect.width * CGFloat(max(0, min(1, fraction))), height: rect.height)
        guard fill.width > 0, let grad = GlassPaint.gradient([GradientStop(0, g.peach), GradientStop(1, g.peachDeep)]) else { return }
        ctx.saveGState()
        ctx.addPath(ShapePath.roundedRect(fill, radius: rect.height / 2))
        ctx.clip()
        ctx.drawLinearGradient(grad, start: CGPoint(x: fill.minX, y: fill.midY), end: CGPoint(x: fill.maxX, y: fill.midY), options: [])
        ctx.restoreGState()
    }

    private func drawButton(_ ctx: CGContext, _ b: GlassBarLayout.Button, scale: CGFloat, focused: Bool) {
        switch b.kind {
        case .round(let icon, let tinted):
            GlassPaint.drawButton(ctx, rect: b.rect, tinted: tinted, style: g, scale: scale)
            GlassPaint.drawIcon(ctx, icon, center: CGPoint(x: b.rect.midX, y: b.rect.midY), color: tinted ? g.buttonInk : g.ink)
        case .pill(let label, let key, let tinted):
            GlassPaint.drawButton(ctx, rect: b.rect, tinted: tinted, style: g, scale: scale)
            let ink = tinted ? g.buttonInk : g.ink
            let size = b.rect.height >= 40 ? g.buttonFont : FontSpec(13, .semibold)
            let t = PaintKit.line(label, font: size.nsFont, color: ink.cgColor)
            let padding = b.rect.height >= 40 ? g.buttonPadding : 14
            PaintKit.draw(t, at: CGPoint(x: b.rect.minX + padding, y: b.rect.minY), lineHeight: b.rect.height, in: ctx)
            if let key {
                let k = PaintKit.line(key, font: NSFont.systemFont(ofSize: 12, weight: .medium), color: ink.withAlpha(0.5).cgColor)
                PaintKit.draw(k, at: CGPoint(x: b.rect.minX + padding + t.width + 9, y: b.rect.minY), lineHeight: b.rect.height, in: ctx)
            }
        case .mic, .screen, .end, .bead, .surface:
            // 几个圆钮和光珠另外画。
            break
        }
        if focused {
            let ring = b.rect.insetBy(dx: -3, dy: -3)
            PaintKit.stroke(ShapePath.roundedRect(ring, radius: ring.height / 2), g.aquaDeep, width: 2, in: ctx)
        }
    }
}
