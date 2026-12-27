import AppKit
import CoreImage
import ShellCore

// 玻璃外观的 Core Graphics 画法：箭头、光珠、玻璃按钮、图标、conic 流光、快照里模拟的玻璃。
// 运行时用它把静态内容画成图片交给图层；快照直接用它画整张图。所有数值来自 GlassStyle（docs/ux/v4）。

enum GlassPaint {

    static func gradient(_ stops: [GradientStop]) -> CGGradient? {
        CGGradient(colorsSpace: CGColorSpace(name: CGColorSpace.sRGB), colors: stops.map(\.color.cgColor) as CFArray,
                   locations: stops.map { CGFloat($0.location) })
    }

    /// 在 path 里填一个 conic 渐变。`angle` 是起始角（弧度，0 指向右边，翻转坐标下顺时针）。
    static func conic(_ ctx: CGContext, path: CGPath, center: CGPoint, stops: [GradientStop], angle: Double) {
        guard let g = gradient(stops) else { return }
        ctx.saveGState()
        ctx.addPath(path)
        ctx.clip()
        CGContextDrawConicGradient(ctx, g, center, CGFloat(angle))
        ctx.restoreGState()
    }

    /// CSS 的 conic-gradient(from a) 从 12 点方向开始顺时针；换成 Core Graphics 的起始角（翻转坐标）。
    static func cssAngle(_ degrees: Double) -> Double {
        (degrees - 90) * .pi / 180
    }

    // MARK: 箭头

    /// 圆润无尾箭头（34pt 的框里，尖端在 (6, 5)）。
    static func arrowPath() -> CGPath {
        let p = CGMutablePath()
        p.move(to: CGPoint(x: 6, y: 5))
        p.addLine(to: CGPoint(x: 28.5, y: 14.2))
        p.addLine(to: CGPoint(x: 17.6, y: 17.6))
        p.addLine(to: CGPoint(x: 14.2, y: 28.5))
        p.closeSubpath()
        return p
    }

    /// 在翻转坐标里画待命胶囊里的那支彩色箭头：白色描边、渐变填充、高光、投影和青色外发光。`origin` 是 34pt 框的左上角。
    static func drawCursor(_ ctx: CGContext, origin: CGPoint, size: CGFloat, style g: GlassStyle, scale: CGFloat, glow: Bool = true) {
        let k = size / 34
        ctx.saveGState()
        ctx.translateBy(x: origin.x, y: origin.y)
        ctx.scaleBy(x: k, y: k)
        let arrow = arrowPath()
        // 投影和外发光：用白色描边那一层投出来。
        ctx.saveGState()
        if glow {
            ctx.setShadow(offset: CGSize(width: 0, height: -g.cursorShadowOffsetY * scale * k), blur: g.cursorShadowBlur * scale * k, color: g.cursorShadow.cgColor)
        }
        ctx.beginTransparencyLayer(auxiliaryInfo: nil)
        if glow {
            ctx.setShadow(offset: .zero, blur: g.cursorGlowBlur * scale * k, color: g.cursorGlow.cgColor)
        }
        ctx.addPath(arrow)
        ctx.setLineJoin(.round)
        ctx.setLineWidth(g.cursorOutline)
        ctx.setStrokeColor(CGColor(gray: 1, alpha: 1))
        ctx.setFillColor(CGColor(gray: 1, alpha: 1))
        ctx.drawPath(using: .fillStroke)
        ctx.endTransparencyLayer()
        ctx.restoreGState()
        // 渐变填充，再用同一个渐变描一圈细边让角更圆。分两次裁剪：描边轮廓和填充合成一条路径时，
        // 非零环绕规则会把重叠处抵消，露出一道白线。
        if let grad = gradient(g.cursorStops) {
            for stroke in [false, true] {
                ctx.saveGState()
                ctx.addPath(arrow)
                if stroke {
                    ctx.setLineWidth(g.cursorInnerStroke)
                    ctx.setLineJoin(.round)
                    ctx.replacePathWithStrokedPath()
                }
                ctx.clip()
                ctx.drawLinearGradient(grad, start: CGPoint(x: 6, y: 5), end: CGPoint(x: 28.5, y: 28.5), options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
                ctx.restoreGState()
            }
        }
        // 一道高光。
        let shine = CGMutablePath()
        shine.move(to: CGPoint(x: 9.6, y: 9.3))
        shine.addLine(to: CGPoint(x: 19.8, y: 13.6))
        PaintKit.stroke(shine, RGBA(1, 1, 1, 0.6), width: 1.7, in: ctx)
        ctx.restoreGState()
    }

    /// 箭头的图片（带投影和外发光的余量；糊开的不带青色柔光）。返回图片和尖端在图片里的位置（点）。
    static func cursorImage(style g: GlassStyle, size: CGFloat, scale: CGFloat, blur: Double = 0) -> (image: CGImage, tip: CGPoint, size: CGSize)? {
        let pad: CGFloat = 18
        let box = CGSize(width: size + pad * 2, height: size + pad * 2)
        guard let ctx = PaintKit.bitmap(size: box, scale: scale) else { return nil }
        drawCursor(ctx, origin: CGPoint(x: pad, y: pad), size: size, style: g, scale: scale, glow: blur == 0)
        guard var image = ctx.makeImage() else { return nil }
        if blur > 0, let blurred = PaintKit.blur(image, radius: blur * Double(scale), saturation: 1) { image = blurred }
        let k = size / 34
        return (image, CGPoint(x: pad + g.cursorHotspot.x * k, y: pad + g.cursorHotspot.y * k), box)
    }

    // MARK: 光珠

    /// 光珠：conic 渐变的圆、白色细边、青色外发光、里面一颗偏左上的高光。
    static func drawBead(_ ctx: CGContext, rect: CGRect, style g: GlassStyle, angle: Double, muted: Bool, scale: CGFloat) {
        let circle = CGPath(ellipseIn: rect, transform: nil)
        ctx.saveGState()
        if !muted {
            ctx.setShadow(offset: .zero, blur: 12 * scale, color: RGBA(120.0 / 255, 225.0 / 255, 215.0 / 255, 0.9).cgColor)
        }
        ctx.addPath(CGPath(ellipseIn: rect.insetBy(dx: -1.5, dy: -1.5), transform: nil))
        ctx.setFillColor(CGColor(gray: 1, alpha: 0.95))
        ctx.fillPath()
        ctx.restoreGState()
        if muted {
            // 让出和停止：静止的灰蓝色（规格第 7 节）。
            PaintKit.fill(circle, g.greyBlue, in: ctx)
        } else {
            conic(ctx, path: circle, center: CGPoint(x: rect.midX, y: rect.midY), stops: g.beadStops, angle: cssAngle(angle))
        }
        let inner = rect.insetBy(dx: 3.5, dy: 3.5)
        let colors = [RGBA(1, 1, 1, 1).cgColor, RGBA(1, 1, 1, 0.82).cgColor, RGBA(1, 1, 1, 0.3).cgColor] as CFArray
        if let radial = CGGradient(colorsSpace: CGColorSpace(name: CGColorSpace.sRGB), colors: colors, locations: [0, 0.38, 1]) {
            ctx.saveGState()
            ctx.addPath(CGPath(ellipseIn: inner, transform: nil))
            ctx.clip()
            let c = CGPoint(x: inner.minX + inner.width * 0.36, y: inner.minY + inner.height * 0.30)
            ctx.drawRadialGradient(radial, startCenter: c, startRadius: 0, endCenter: c, endRadius: inner.width * 0.86, options: [.drawsAfterEndLocation])
            ctx.restoreGState()
        }
    }

    // MARK: 玻璃按钮

    enum Icon: Equatable { case stop, up, check, caution, close, more }

    /// 圆形或胶囊形的玻璃按钮。`tinted` 是薄荷到湖蓝的主按钮；`lift` 是投影按几倍算（光珠上的小圆片按比例缩小）。
    static func drawButton(_ ctx: CGContext, rect: CGRect, tinted: Bool, style g: GlassStyle, scale: CGFloat, lift: CGFloat = 1) {
        let r = rect.height / 2
        let path = ShapePath.roundedRect(rect, radius: r)
        ctx.saveGState()
        ctx.setShadow(offset: CGSize(width: 0, height: -4 * scale * lift), blur: 10 * scale * lift,
                      color: (tinted ? RGBA(47.0 / 255, 180.0 / 255, 200.0 / 255, 0.5) : RGBA(36.0 / 255, 110.0 / 255, 140.0 / 255, 0.22)).cgColor)
        ctx.addPath(path)
        ctx.setFillColor(CGColor(gray: 1, alpha: 1))
        ctx.fillPath()
        ctx.restoreGState()
        if tinted, let grad = gradient([GradientStop(0, g.tintTop), GradientStop(1, g.tintBottom)]) {
            ctx.saveGState()
            ctx.addPath(path)
            ctx.clip()
            ctx.drawLinearGradient(grad, start: CGPoint(x: rect.minX + rect.width * 0.3, y: rect.minY), end: CGPoint(x: rect.maxX - rect.width * 0.3, y: rect.maxY), options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
            ctx.restoreGState()
            // inset 0 1.5px 0 白：沿着上沿内侧的一道月牙，圆形和胶囊形都贴着形状走。
            let crescent = CGMutablePath()
            crescent.addPath(path)
            crescent.addPath(path, transform: CGAffineTransform(translationX: 0, y: 1.5))
            ctx.saveGState()
            ctx.addPath(path)
            ctx.clip()
            ctx.addPath(crescent)
            ctx.setFillColor(RGBA(1, 1, 1, 0.92).cgColor)
            ctx.fillPath(using: .evenOdd)
            ctx.restoreGState()
        } else if let grad = gradient([GradientStop(0, RGBA(1, 1, 1, 0.92)), GradientStop(1, RGBA(1, 1, 1, 0.55))]) {
            ctx.saveGState()
            ctx.addPath(path)
            ctx.clip()
            ctx.drawLinearGradient(grad, start: CGPoint(x: rect.midX, y: rect.minY), end: CGPoint(x: rect.midX, y: rect.maxY), options: [])
            ctx.restoreGState()
        }
        PaintKit.stroke(ShapePath.roundedRect(rect.insetBy(dx: 0.5, dy: 0.5), radius: r - 0.5), RGBA(1, 1, 1, tinted ? 0.7 : 0.9), width: 1, in: ctx)
    }

    /// 钮正中的图标。照 34 的钮画的，`k` 是缩放。
    static func drawIcon(_ ctx: CGContext, _ icon: Icon, center: CGPoint, color: RGBA, k: CGFloat = 1) {
        ctx.saveGState()
        defer { ctx.restoreGState() }
        ctx.translateBy(x: center.x, y: center.y)
        ctx.scaleBy(x: k, y: k)
        let c = CGPoint.zero
        switch icon {
        case .stop:
            PaintKit.fill(CGPath(roundedRect: CGRect(x: c.x - 5.5, y: c.y - 5.5, width: 11, height: 11), cornerWidth: 3, cornerHeight: 3, transform: nil), color, in: ctx)
        case .up:
            let p = CGMutablePath()
            p.move(to: CGPoint(x: c.x, y: c.y + 5.5))
            p.addLine(to: CGPoint(x: c.x, y: c.y - 5))
            p.move(to: CGPoint(x: c.x - 4.5, y: c.y - 0.8))
            p.addLine(to: CGPoint(x: c.x, y: c.y - 5.4))
            p.addLine(to: CGPoint(x: c.x + 4.5, y: c.y - 0.8))
            PaintKit.stroke(p, color, width: 2.2, in: ctx)
        case .check:
            let p = CGMutablePath()
            p.move(to: CGPoint(x: c.x - 4.4, y: c.y + 0.4))
            p.addLine(to: CGPoint(x: c.x - 1.4, y: c.y + 3.4))
            p.addLine(to: CGPoint(x: c.x + 4.4, y: c.y - 3))
            PaintKit.stroke(p, color, width: 2.2, in: ctx)
        case .caution:
            let p = CGMutablePath()
            p.move(to: CGPoint(x: c.x, y: c.y - 5))
            p.addLine(to: CGPoint(x: c.x, y: c.y + 1))
            PaintKit.stroke(p, color, width: 2.2, in: ctx)
            PaintKit.fill(CGPath(ellipseIn: CGRect(x: c.x - 1.3, y: c.y + 3, width: 2.6, height: 2.6), transform: nil), color, in: ctx)
        case .close:
            // 结束对话：一个 ×（不用电话的样子，规格第 11 节不说“通话”）。
            let p = CGMutablePath()
            p.move(to: CGPoint(x: c.x - 4.6, y: c.y - 4.6))
            p.addLine(to: CGPoint(x: c.x + 4.6, y: c.y + 4.6))
            p.move(to: CGPoint(x: c.x + 4.6, y: c.y - 4.6))
            p.addLine(to: CGPoint(x: c.x - 4.6, y: c.y + 4.6))
            PaintKit.stroke(p, color, width: 2.2, in: ctx)
        case .more:
            for x in [-5.8, 0, 5.8] {
                PaintKit.fill(CGPath(ellipseIn: CGRect(x: c.x + x - 1.9, y: c.y - 1.9, width: 3.8, height: 3.8), transform: nil), color, in: ctx)
            }
        }
    }

    /// 停止、“⋯”、结束对话的圆钮，连图标一起画（快照用；运行时圆和图标是两层，见 RoundButtonLayer）。
    static func drawRoundButton(_ ctx: CGContext, rect: CGRect, icon: Icon, style g: GlassStyle, scale: CGFloat) {
        drawButton(ctx, rect: rect, tinted: false, style: g, scale: scale)
        drawIcon(ctx, icon, center: CGPoint(x: rect.midX, y: rect.midY), color: g.ink, k: rect.height / g.talkButton)
    }

    // MARK: 麦克风钮

    /// 关掉的样子（麦克风静音、没给它看屏幕、不出声）都是一套：玻璃底上盖一层灰蓝，字形上画一道斜线。
    static func drawMutedTint(_ ctx: CGContext, path: CGPath, style g: GlassStyle) {
        PaintKit.fill(path, g.greyBlue.withAlpha(0.2), in: ctx)
    }

    /// 斜线：先垫一道底色把字形断开（宽 `cut`），再画灰线。
    static func drawSlash(_ ctx: CGContext, from a: CGPoint, to b: CGPoint, ink: RGBA, width: CGFloat, cut: CGFloat) {
        let slash = CGMutablePath()
        slash.move(to: a)
        slash.addLine(to: b)
        PaintKit.stroke(slash, RGBA(hex: 0xEEF4F5), width: cut, in: ctx)
        PaintKit.stroke(slash, ink, width: width, in: ctx)
    }

    /// 麦克风字形（翻转坐标），`k` 是缩放（34 的钮用 1，26 的小麦克风约 0.76）。
    static func micGlyph(center c: CGPoint, k: CGFloat) -> (body: CGPath, cup: CGPath) {
        let body = CGPath(roundedRect: CGRect(x: c.x - 3 * k, y: c.y - 9 * k, width: 6 * k, height: 11 * k), cornerWidth: 3 * k, cornerHeight: 3 * k, transform: nil)
        let cup = CGMutablePath()
        cup.addArc(center: CGPoint(x: c.x, y: c.y - 0.5 * k), radius: 6.5 * k, startAngle: 0, endAngle: .pi, clockwise: false)
        cup.move(to: CGPoint(x: c.x, y: c.y + 6 * k))
        cup.addLine(to: CGPoint(x: c.x, y: c.y + 9 * k))
        return (body, cup)
    }

    /// 麦克风钮本身（一层更亮的小玻璃，里面一个麦克风字形），不含外缘的音量弧和转圈（运行时它们是会动的单独图层）。
    /// 在听：染成薄荷色；静音：灰色加一道斜线；暂时不听：半透明的薄荷色；没开、正在接通：灰色。
    static func drawMicButton(_ ctx: CGContext, rect: CGRect, look: BarScene.Voice.Mic, style g: GlassStyle, scale: CGFloat) {
        let r = rect.height / 2
        let path = ShapePath.roundedRect(rect, radius: r)
        let k = rect.height / g.talkButton
        drawButton(ctx, rect: rect, tinted: false, style: g, scale: scale)
        switch look {
        case .live, .gated:
            if let grad = gradient([GradientStop(0, g.micLiveTop), GradientStop(1, g.micLiveBottom)]) {
                ctx.saveGState()
                ctx.addPath(path)
                ctx.clip()
                ctx.setAlpha(look == .gated ? g.micGatedOpacity : 1)
                ctx.drawLinearGradient(grad, start: CGPoint(x: rect.minX + rect.width * 0.3, y: rect.minY), end: CGPoint(x: rect.maxX - rect.width * 0.3, y: rect.maxY),
                                       options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
                ctx.restoreGState()
            }
            if look == .live {
                // 上沿内侧一道月牙高光，和主按钮一样。
                let crescent = CGMutablePath()
                crescent.addPath(path)
                crescent.addPath(path, transform: CGAffineTransform(translationX: 0, y: 1.5))
                ctx.saveGState()
                ctx.addPath(path)
                ctx.clip()
                ctx.addPath(crescent)
                ctx.setFillColor(RGBA(1, 1, 1, 0.9).cgColor)
                ctx.fillPath(using: .evenOdd)
                ctx.restoreGState()
                PaintKit.stroke(ShapePath.roundedRect(rect.insetBy(dx: 0.5, dy: 0.5), radius: r - 0.5), RGBA(1, 1, 1, 0.75), width: 1, in: ctx)
            }
        case .muted:
            drawMutedTint(ctx, path: path, style: g)
        case .off, .connecting:
            break
        }
        let ink: RGBA
        switch look {
        case .live: ink = g.micGlyphLive
        case .gated: ink = g.micGlyphLive.withAlpha(0.6)
        case .off, .connecting, .muted: ink = g.ink2
        }
        let glyph = micGlyph(center: CGPoint(x: rect.midX, y: rect.midY), k: k)
        PaintKit.stroke(glyph.body, ink, width: 1.9 * max(0.85, k), in: ctx)
        PaintKit.stroke(glyph.cup, ink, width: 1.9 * max(0.85, k), in: ctx)
        if look == .muted {
            drawSlash(ctx, from: CGPoint(x: rect.midX - 7 * k, y: rect.midY - 8 * k), to: CGPoint(x: rect.midX + 7 * k, y: rect.midY + 8 * k),
                      ink: ink, width: 1.9 * max(0.85, k), cut: 4.2 * k)
        }
    }

    /// 小屏幕字形（翻转坐标）：一块圆角的屏幕加一个底座。
    static func screenGlyph(center c: CGPoint, k: CGFloat) -> (screen: CGPath, stand: CGPath) {
        let screen = CGPath(roundedRect: CGRect(x: c.x - 7.5 * k, y: c.y - 7 * k, width: 15 * k, height: 10.5 * k), cornerWidth: 2.2 * k, cornerHeight: 2.2 * k, transform: nil)
        let stand = CGMutablePath()
        stand.move(to: CGPoint(x: c.x, y: c.y + 3.5 * k))
        stand.addLine(to: CGPoint(x: c.x, y: c.y + 6.6 * k))
        stand.move(to: CGPoint(x: c.x - 3.6 * k, y: c.y + 6.8 * k))
        stand.addLine(to: CGPoint(x: c.x + 3.6 * k, y: c.y + 6.8 * k))
        return (screen, stand)
    }

    /// 屏幕钮（它能看屏幕时，对话条上麦克风钮左边）：在看是薄荷色；没在看是灰色加一道斜线；暂时没在看是半亮。
    static func drawScreenButton(_ ctx: CGContext, rect: CGRect, look: BarScene.Voice.Screen, style g: GlassStyle, scale: CGFloat) {
        let r = rect.height / 2
        let path = ShapePath.roundedRect(rect, radius: r)
        let k = rect.height / g.talkButton
        drawButton(ctx, rect: rect, tinted: false, style: g, scale: scale)
        switch look {
        case .on, .paused:
            if let grad = gradient([GradientStop(0, g.micLiveTop), GradientStop(1, g.micLiveBottom)]) {
                ctx.saveGState()
                ctx.addPath(path)
                ctx.clip()
                ctx.setAlpha(look == .paused ? g.micGatedOpacity : 1)
                ctx.drawLinearGradient(grad, start: CGPoint(x: rect.minX + rect.width * 0.3, y: rect.minY), end: CGPoint(x: rect.maxX - rect.width * 0.3, y: rect.maxY),
                                       options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
                ctx.restoreGState()
            }
            if look == .on {
                let crescent = CGMutablePath()
                crescent.addPath(path)
                crescent.addPath(path, transform: CGAffineTransform(translationX: 0, y: 1.5))
                ctx.saveGState()
                ctx.addPath(path)
                ctx.clip()
                ctx.addPath(crescent)
                ctx.setFillColor(RGBA(1, 1, 1, 0.9).cgColor)
                ctx.fillPath(using: .evenOdd)
                ctx.restoreGState()
                PaintKit.stroke(ShapePath.roundedRect(rect.insetBy(dx: 0.5, dy: 0.5), radius: r - 0.5), RGBA(1, 1, 1, 0.75), width: 1, in: ctx)
            }
        case .off:
            drawMutedTint(ctx, path: path, style: g)
        }
        let ink: RGBA
        switch look {
        case .on: ink = g.micGlyphLive
        case .paused: ink = g.micGlyphLive.withAlpha(0.6)
        case .off: ink = g.ink2
        }
        let glyph = screenGlyph(center: CGPoint(x: rect.midX, y: rect.midY), k: k)
        PaintKit.stroke(glyph.screen, ink, width: 1.8 * max(0.85, k), in: ctx)
        PaintKit.stroke(glyph.stand, ink, width: 1.8 * max(0.85, k), in: ctx)
        if look == .off {
            drawSlash(ctx, from: CGPoint(x: rect.midX - 7.5 * k, y: rect.midY - 8 * k), to: CGPoint(x: rect.midX + 7.5 * k, y: rect.midY + 8 * k),
                      ink: ink, width: 1.9 * max(0.85, k), cut: 4.2 * k)
        }
    }

    /// 麦克风钮外缘那一圈的半径（音量弧和转圈都画在这里）。
    static func micRingRadius(buttonSize: CGFloat, style g: GlassStyle) -> CGFloat {
        let k = buttonSize / g.talkButton
        return buttonSize / 2 + g.micArcGap * k + g.micArcWidth / 2
    }

    /// 音量弧（翻转坐标）：从左下开始，经过上方，顺时针最多扫 270 度，`level` 是 0…1。
    static func drawMicArc(_ ctx: CGContext, center c: CGPoint, buttonSize: CGFloat, level: Double, style g: GlassStyle) {
        let sweep = min(1, max(0, level)) * g.micArcSweep
        guard sweep > 0.5 else { return }
        let start = 135.0 * .pi / 180
        let p = CGMutablePath()
        p.addArc(center: c, radius: micRingRadius(buttonSize: buttonSize, style: g), startAngle: start, endAngle: start + sweep * .pi / 180, clockwise: false)
        PaintKit.stroke(p, g.micArc, width: g.micArcWidth, in: ctx)
    }

    /// 正在接通时外缘转圈的那一小段弧（翻转坐标），`degrees` 是转到的角度。
    static func drawMicSpinner(_ ctx: CGContext, center c: CGPoint, buttonSize: CGFloat, degrees: Double, style g: GlassStyle) {
        let start = (degrees - 90) * .pi / 180
        let p = CGMutablePath()
        p.addArc(center: c, radius: micRingRadius(buttonSize: buttonSize, style: g), startAngle: start, endAngle: start + g.micSpinArc * .pi / 180, clockwise: false)
        PaintKit.stroke(p, g.aquaDeep.withAlpha(0.85), width: g.micArcWidth, in: ctx)
    }

    /// 麦克风钮的图（运行时交给图层），四周留出投影的余量 `pad`。
    static func micButtonImage(look: BarScene.Voice.Mic, size: CGFloat, style g: GlassStyle, scale: CGFloat, pad: CGFloat) -> CGImage? {
        let box = CGSize(width: size + 2 * pad, height: size + 2 * pad)
        guard let ctx = PaintKit.bitmap(size: box, scale: scale) else { return nil }
        drawMicButton(ctx, rect: CGRect(x: pad, y: pad, width: size, height: size), look: look, style: g, scale: scale)
        return ctx.makeImage()
    }

    // MARK: 不出声的标记

    /// 光珠右下角的小圆片（翻转坐标）：和麦克风钮静音时同一套灰，线宽也按那套公式算，里面一个带斜线的喇叭。
    /// 这个尺寸上描边的喇叭认不出来，所以是实心的，右边加一道声波；斜线从两者中间穿过，喇叭的主体留得完整。
    static func drawQuietBadge(_ ctx: CGContext, rect: CGRect, style g: GlassStyle, scale: CGFloat) {
        let k = rect.height / g.talkButton
        drawButton(ctx, rect: rect, tinted: false, style: g, scale: scale, lift: k)
        drawMutedTint(ctx, path: CGPath(ellipseIn: rect, transform: nil), style: g)
        let u = g.quietGlyph / 9
        // 斜线往右伸出去一点，整个字形往左下挪回来，看着才在正中。
        let c = CGPoint(x: rect.midX - 0.3 * u, y: rect.midY + 0.3 * u)
        func at(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: c.x + x * u, y: c.y + y * u) }
        let cone = CGMutablePath()
        cone.addLines(between: [at(-4.1, -1.6), at(-2.3, -1.6), at(1, -3.8), at(1, 3.8), at(-2.3, 1.6), at(-4.1, 1.6)])
        cone.closeSubpath()
        PaintKit.fill(cone, g.ink2, in: ctx)
        PaintKit.stroke(cone, g.ink2, width: 0.8 * u, in: ctx)
        let wave = CGMutablePath()
        wave.addArc(center: at(0.6, 0), radius: 3.2 * u, startAngle: -0.95, endAngle: 0.95, clockwise: false)
        PaintKit.stroke(wave, g.ink2, width: 1.4 * u, in: ctx)
        let width = 1.9 * max(0.85, k)
        drawSlash(ctx, from: at(-2.8, -4.7), to: at(4.4, 4), ink: g.ink2, width: width, cut: width + 1.6)
    }

    /// 小圆片的图（运行时交给图层），四周留出投影的余量 `pad`。
    static func quietBadgeImage(style g: GlassStyle, scale: CGFloat, pad: CGFloat) -> CGImage? {
        let side = g.quietBadge + 2 * pad
        guard let ctx = PaintKit.bitmap(size: CGSize(width: side, height: side), scale: scale) else { return nil }
        drawQuietBadge(ctx, rect: CGRect(x: pad, y: pad, width: g.quietBadge, height: g.quietBadge), style: g, scale: scale)
        return ctx.makeImage()
    }

    /// 它说话时从光珠放出的一圈细环（翻转坐标）。
    static func drawRing(_ ctx: CGContext, center c: CGPoint, radius: CGFloat, opacity: Double, style g: GlassStyle) {
        guard opacity > 0.01 else { return }
        PaintKit.stroke(CGPath(ellipseIn: CGRect(x: c.x - radius, y: c.y - radius, width: 2 * radius, height: 2 * radius), transform: nil),
                        g.ringColor.withAlpha(0.85 * opacity), width: g.ringWidth, in: ctx)
    }

    /// 完成的对勾圆，或者出错的卡片上写着感叹号的圆（caution）。
    static func drawCheckDisc(_ ctx: CGContext, rect: CGRect, caution: Bool, style g: GlassStyle, scale: CGFloat, tick: Bool = true) {
        let circle = CGPath(ellipseIn: rect, transform: nil)
        ctx.saveGState()
        if !caution { ctx.setShadow(offset: .zero, blur: 12 * scale, color: RGBA(120.0 / 255, 225.0 / 255, 215.0 / 255, 0.8).cgColor) }
        ctx.addPath(CGPath(ellipseIn: rect.insetBy(dx: -1.5, dy: -1.5), transform: nil))
        ctx.setFillColor(CGColor(gray: 1, alpha: 0.95))
        ctx.fillPath()
        ctx.restoreGState()
        if caution {
            PaintKit.fill(circle, RGBA(1, 1, 1, 0.9), in: ctx)
            if tick { drawIcon(ctx, .caution, center: CGPoint(x: rect.midX, y: rect.midY), color: g.ink2) }
        } else {
            if let grad = gradient([GradientStop(0, g.tintTop), GradientStop(1, g.tintBottom)]) {
                ctx.saveGState()
                ctx.addPath(circle)
                ctx.clip()
                ctx.drawLinearGradient(grad, start: CGPoint(x: rect.minX + rect.width * 0.3, y: rect.minY), end: CGPoint(x: rect.maxX - rect.width * 0.3, y: rect.maxY), options: [])
                ctx.restoreGState()
            }
            if tick { drawIcon(ctx, .check, center: CGPoint(x: rect.midX, y: rect.midY), color: g.buttonInk) }
        }
    }

    // MARK: 光

    /// 一块被高斯模糊（σ = `blur`，和 CSS 的 filter: blur 一样）的 conic 渐变（胶囊背后的光、窗口外发光的快照画法）。
    static func blurredConic(_ ctx: CGContext, path: CGPath, stops: [GradientStop], angle: Double, blur: Double, opacity: Double, scale: CGFloat) {
        guard opacity > 0 else { return }
        let box = path.boundingBoxOfPath.insetBy(dx: -blur * 3, dy: -blur * 3)
        guard let tmp = PaintKit.bitmap(size: box.size, scale: scale) else { return }
        tmp.translateBy(x: -box.minX, y: -box.minY)
        conic(tmp, path: path, center: CGPoint(x: path.boundingBoxOfPath.midX, y: path.boundingBoxOfPath.midY), stops: stops, angle: angle)
        guard let image = tmp.makeImage(), let blurred = PaintKit.blur(image, radius: blur * Double(scale), saturation: 1) else { return }
        ctx.saveGState()
        ctx.setAlpha(opacity)
        ctx.translateBy(x: box.minX, y: box.maxY)
        ctx.scaleBy(x: 1, y: -1)
        ctx.draw(blurred, in: CGRect(origin: .zero, size: box.size))
        ctx.restoreGState()
    }

    /// 快照里模拟原生玻璃：背后画面模糊、提饱和、提亮，白色由浓到淡的着色，上下两道内高光，一圈渐变亮边，外投影。
    /// 运行时用的是系统的 NSGlassEffectView，这里只是为了离线出图。
    /// `veil`：小标签贴着内容放，投影要小；背后多暗都得看清深色字，玻璃上再蒙一层这么浓的白。
    /// `shine`：内高光有多宽、多亮。三四十高的小玻璃照大块的画，深色背景上会像一根金属管，收一半。
    static func simulateGlass(_ ctx: CGContext, rect: CGRect, radius: CGFloat, backdrop: CGImage?, backdropRect: CGRect, scale: CGFloat, veil: InkStyle? = nil, shine: CGFloat = 1) {
        let path = ShapePath.roundedRect(rect, radius: radius)
        // 外投影。真界面照原型画三层（GlassBarRenderer.setUpLayers），后两层还往里收 8 和 22；这里的画法不会收，最外一层用 0.20。
        if let veil {
            for s in veil.labelShadows { PaintKit.outerShadow(path, color: s.color, offsetY: CGFloat(s.offset), blur: CGFloat(s.blur), scale: scale, in: ctx) }
        } else {
            PaintKit.outerShadow(path, color: RGBA(23.0 / 255, 80.0 / 255, 100.0 / 255, 0.13), offsetY: 1, blur: 1.5, scale: scale, in: ctx)
            PaintKit.outerShadow(path, color: RGBA(36.0 / 255, 110.0 / 255, 140.0 / 255, 0.30), offsetY: 12, blur: 30, scale: scale, in: ctx)
            PaintKit.outerShadow(path, color: RGBA(36.0 / 255, 110.0 / 255, 140.0 / 255, 0.20), offsetY: 28, blur: 56, scale: scale, in: ctx)
        }
        ctx.saveGState()
        ctx.addPath(path)
        ctx.clip()
        if let backdrop, let blurred = PaintKit.blur(backdrop, radius: 24 * Double(scale), saturation: 1.55) {
            ctx.saveGState()
            ctx.translateBy(x: backdropRect.minX, y: backdropRect.maxY)
            ctx.scaleBy(x: 1, y: -1)
            ctx.draw(blurred, in: CGRect(origin: .zero, size: backdropRect.size))
            ctx.restoreGState()
        }
        if let tint = gradient([GradientStop(0, RGBA(1, 1, 1, 0.5)), GradientStop(1, RGBA(1, 1, 1, 0.3))]) {
            ctx.drawLinearGradient(tint, start: CGPoint(x: rect.midX, y: rect.minY), end: CGPoint(x: rect.midX, y: rect.maxY), options: [])
        }
        if let veil {
            ctx.setFillColor(CGColor(gray: 1, alpha: veil.labelVeil))
            ctx.fill(rect)
        }
        // 内高光：上沿和下沿各一道。
        for (y, h, alpha) in [(rect.minY, 16 * shine, 0.8 * shine), (rect.maxY - 18 * shine, 18 * shine, 0.65 * shine)] {
            let band = CGRect(x: rect.minX, y: y, width: rect.width, height: h)
            let colors = y == rect.minY ? [RGBA(1, 1, 1, alpha).cgColor, RGBA(1, 1, 1, 0).cgColor] : [RGBA(1, 1, 1, 0).cgColor, RGBA(1, 1, 1, alpha).cgColor]
            if let g = CGGradient(colorsSpace: CGColorSpace(name: CGColorSpace.sRGB), colors: colors as CFArray, locations: [0, 1]) {
                ctx.drawLinearGradient(g, start: CGPoint(x: band.midX, y: band.minY), end: CGPoint(x: band.midX, y: band.maxY), options: [])
            }
        }
        ctx.restoreGState()
        // 1.25pt 的渐变亮边（135°：左上最亮，中间淡，右下又亮）。
        if let rim = gradient([GradientStop(0, RGBA(1, 1, 1, 1)), GradientStop(0.26, RGBA(1, 1, 1, 0.6)), GradientStop(0.52, RGBA(1, 1, 1, 0.28)),
                               GradientStop(0.78, RGBA(1, 1, 1, 0.62)), GradientStop(1, RGBA(1, 1, 1, 0.98))]) {
            ctx.saveGState()
            ctx.addPath(ShapePath.roundedRect(rect.insetBy(dx: 0.625, dy: 0.625), radius: radius - 0.625))
            ctx.setLineWidth(1.25)
            ctx.replacePathWithStrokedPath()
            ctx.clip()
            ctx.drawLinearGradient(rim, start: CGPoint(x: rect.minX, y: rect.minY), end: CGPoint(x: rect.maxX, y: rect.maxY), options: [])
            ctx.restoreGState()
        }
    }
}
