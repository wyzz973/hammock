import AppKit
import QuartzCore
import ShellCore

// 胶囊里各块内容的图层：怎么摆、怎么动由 GlassBarRenderer 逐帧决定。

/// 一块内容的图：5 档虚化（0、1.25、2.5、3.75、5pt），过渡时按虚化程度挑一张。
/// 清晰的那张当场画；四档虚化在后台线程上算（召唤的关键路径上不做 Core Image）。新内容先停 0.1 秒才入场，
/// 那时虚化的几张早就算好了；万一还没好，就先用离要的那档最近的已有一张。
final class Sprite: @unchecked Sendable {
    let size: CGSize
    private let lock = NSLock()
    private var levels: [CGImage?]

    private static let queue = DispatchQueue(label: "hammock.shell.sprite-blur", qos: .userInitiated)

    private init(sharp: CGImage, size: CGSize) {
        self.size = size
        levels = [sharp, nil, nil, nil, nil]
    }

    @MainActor static func make(size: CGSize, scale: CGFloat, blurMax: Double, draw: (CGContext) -> Void) -> Sprite? {
        guard size.width > 0, size.height > 0, let ctx = PaintKit.bitmap(size: size, scale: scale) else { return nil }
        draw(ctx)
        guard let sharp = ctx.makeImage() else { return nil }
        let sprite = Sprite(sharp: sharp, size: size)
        let pixelsPerPoint = Double(scale)
        queue.async {
            for i in 1...4 {
                // CSS 的 blur(r) 是 σ；CIGaussianBlur 的 inputRadius 也是 σ（像素）。
                let image = PaintKit.blur(sharp, radius: blurMax * Double(i) / 4 * pixelsPerPoint, saturation: 1) ?? sharp
                sprite.lock.withLock { sprite.levels[i] = image }
            }
        }
        return sprite
    }

    func image(blur: Double, max: Double) -> CGImage {
        let want = Int((min(1, Swift.max(0, blur / max)) * 4).rounded())
        return lock.withLock {
            if let exact = levels[want] { return exact }
            for d in 1...4 {
                if want - d >= 0, let image = levels[want - d] { return image }
                if want + d <= 4, let image = levels[want + d] { return image }
            }
            return levels[0]!
        }
    }
}

/// 原型里的一个 layer（L-idle、L-ask、L-status、L-card），加上对话条。
@MainActor final class ContentLayer {
    var scene: BarScene
    var layout: GlassBarLayout
    let main = CALayer()
    let chrome = CALayer()
    var mainSprite: Sprite?
    var chromeSprite: Sprite?
    /// 对话条画成图的那部分（屏幕钮这类不会动的东西）用的是哪一版场景：只有它变了才重画。
    var staticKey: BarScene?
    /// 状态条的文字：换文字时旧的上浮、新的落下。
    var texts: [(layer: CALayer, sprite: Sprite, enter: Double, leave: Double?)] = []
    /// 对话条上你说的那一行：换成下一句时旧的上浮淡出、新的从下方落下；同一句往后长、做完一段时在原地变。
    var talkRows: [TalkRow] = []
    /// 麦克风钮（或小麦克风）：会动的单独图层。
    var mic: MicLayer?
    /// 停止或“⋯”，和它左边的结束对话。
    var rounds: [GlassBarLayout.RoundSlot: RoundButtonLayer] = [:]
    /// 不出声的小喇叭。
    var quiet: QuietBadge?
    var enter: Double
    var leave: Double?
    /// 淡出要多久；没写就照平时的。
    var out: Double?
    var instant: Bool
    /// 减少动态效果：只淡入淡出，不上浮落下、不虚化（规格第 9 节）。
    var fadeOnly = false

    init(scene: BarScene, layout: GlassBarLayout, enter: Double, instant: Bool) {
        self.scene = scene
        self.layout = layout
        self.enter = enter
        self.instant = instant
        for l in [main, chrome] {
            l.anchorPoint = .zero
            l.actions = ["position": NSNull(), "bounds": NSNull(), "contents": NSNull(), "opacity": NSNull()]
        }
    }

    var layers: [CALayer] {
        [main, chrome] + texts.map(\.layer) + talkRows.map(\.layer) + rounds.values.map(\.root) + [mic?.root, quiet?.layer].compactMap { $0 }
    }

    func remove() { layers.forEach { $0.removeFromSuperlayer() } }
}

/// 对话条上你说的一行。图层只管摆在哪、多透明；里面是什么样子由 TalkLineArt 决定，动画放完就不再重画。
@MainActor final class TalkRow {
    let layer = CALayer()
    let key: String
    let art: TalkLineArt
    let enter: Double
    var leave: Double?
    /// 图还不是最后的样子：文字或进度刚变，或者动画还没放完。
    private(set) var stale = true
    /// 上一次画的是哪一刻。显示器回调给的是下一帧的时间，消息来的时候可能比它早几毫秒，时间不往回走，字才不会往回跳。
    private var clock = -Double.infinity

    init(key: String, art: TalkLineArt, enter: Double) {
        self.key = key
        self.art = art
        self.enter = enter
        layer.anchorPoint = .zero
        layer.actions = ["position": NSNull(), "bounds": NSNull(), "contents": NSNull(), "opacity": NSNull()]
    }

    func update(_ talk: BarScene.Talk, width: CGFloat, now: Double, reducedMotion: Bool) {
        if art.update(talk, width: width, now: max(now, clock), reducedMotion: reducedMotion) { stale = true }
    }

    func redraw(at now: Double) {
        guard stale else { return }
        clock = max(now, clock)
        layer.contents = art.image(at: clock)
        stale = art.isAnimating(at: clock)
    }
}

/// 单独成层的圆钮。平时跟着内容淡入淡出；同一形态里新冒出来的自己淡入，不要了在原地淡出；
/// 小胶囊变成别的、别的变回小胶囊时，整张图跟着挪、跟着变大小，不重画。
@MainActor class RoundLayer {
    let root = CALayer()
    let size: CGFloat
    private let born: Double
    /// 不随内容一起入场时，自己淡入要多久（GlassStyle.miniIn）；跟着内容的是 0。
    private let appear: Double
    var retiredAt: Double?
    /// 上一帧钮在哪（淡出时留在原地）。
    private(set) var lastRect: CGRect = .zero
    static let pad: CGFloat = 14
    static let still: [String: any CAAction] = ["position": NSNull(), "bounds": NSNull(), "contents": NSNull(), "opacity": NSNull(), "transform": NSNull(),
                                                "path": NSNull(), "strokeEnd": NSNull(), "frame": NSNull()]

    init(size: CGFloat, now: Double, appear: Double) {
        self.size = size
        born = now
        self.appear = appear
        root.actions = Self.still
        root.anchorPoint = .zero
        root.bounds = CGRect(x: 0, y: 0, width: size + 2 * Self.pad, height: size + 2 * Self.pad)
    }

    /// 铺满整块（钮加上四周投影的余量）的一层。
    func add(_ layer: CALayer) {
        layer.actions = Self.still
        layer.bounds = root.bounds
        layer.position = CGPoint(x: root.bounds.midX, y: root.bounds.midY)
        root.addSublayer(layer)
    }

    /// 钮这一刻在哪（图层坐标，朝上）、内容多透明。
    func place(_ r: CGRect, opacity: Double, now: Double, style g: GlassStyle) {
        lastRect = r
        let k = r.width / size
        root.transform = k == 1 ? CATransform3DIdentity : CATransform3DMakeScale(k, k, 1)
        root.position = CGPoint(x: r.minX - Self.pad * k, y: r.minY - Self.pad * k)
        var o = opacity
        if appear > 0 { o *= min(1, max(0, (now - born) / appear)) }
        if let retired = retiredAt { o *= 1 - min(1, max(0, (now - retired) / g.miniOut)) }
        root.opacity = Float(o)
    }

    var isGone: Bool { retiredAt.map { _ in Float(root.opacity) <= 0.001 } ?? false }
    func isChanging(at now: Double) -> Bool { now - born < appear }
}

/// 停止、“⋯”、结束对话。圆一直是同一张，换图标时新旧两个在原地交叉淡变（规格第 9 节）。
@MainActor final class RoundButtonLayer: RoundLayer {
    private let previous = CALayer()
    private let current = CALayer()
    private(set) var icon: GlassPaint.Icon
    private var changedAt = -Double.infinity
    private let swap: Double

    init(icon: GlassPaint.Icon, size: CGFloat, circle: CGImage?, image: CGImage?, now: Double, appear: Double, swap: Double) {
        self.icon = icon
        self.swap = swap
        super.init(size: size, now: now, appear: appear)
        let base = CALayer()
        base.contents = circle
        current.contents = image
        previous.opacity = 0
        for l in [base, previous, current] { add(l) }
    }

    func setIcon(_ new: GlassPaint.Icon, image: CGImage?, now: Double) {
        guard new != icon else { return }
        icon = new
        previous.contents = current.contents
        current.contents = image
        // 还没换完又换回来：从现在这个深浅接着变，不闪。
        changedAt = now - max(0, swap - (now - changedAt))
    }

    override func place(_ r: CGRect, opacity: Double, now: Double, style g: GlassStyle) {
        super.place(r, opacity: opacity, now: now, style: g)
        let u = swap > 0 ? min(1, max(0, (now - changedAt) / swap)) : 1
        current.opacity = Float(u)
        previous.opacity = Float(1 - u)
    }

    override func isChanging(at now: Double) -> Bool { super.isChanging(at: now) || now - changedAt < swap }
}

/// 麦克风钮（34）或小麦克风（26）：钮本身是一张图（换样子时新旧两张交叉淡入淡出，连接时由灰变薄荷色用 0.5 秒），
/// 外缘的音量弧和转圈是形状图层，每帧按音量和时间改，不重画别的东西。
@MainActor final class MicLayer: RoundLayer {
    private let previous = CALayer()
    private let current = CALayer()
    private let arc = CAShapeLayer()
    private let spinner = CAShapeLayer()
    private(set) var look: BarScene.Voice.Mic
    private var changedAt: Double
    private var fade: Double = 0

    init(look: BarScene.Voice.Mic, size: CGFloat, image: CGImage?, now: Double, appear: Double, style g: GlassStyle) {
        self.look = look
        changedAt = now
        super.init(size: size, now: now, appear: appear)
        current.contents = image
        previous.opacity = 0
        for shape in [arc, spinner] {
            shape.fillColor = nil
            shape.lineCap = .round
            shape.lineWidth = CGFloat(g.micArcWidth)
        }
        arc.strokeColor = g.micArc.cgColor
        spinner.strokeColor = g.aquaDeep.withAlpha(0.85).cgColor
        for l in [previous, current, arc, spinner] as [CALayer] { add(l) }
        // 两条弧都画在钮外缘那一圈上（图层坐标朝上：左下是 225 度，顺时针扫过上方）。
        let radius = GlassPaint.micRingRadius(buttonSize: size, style: g)
        let center = CGPoint(x: root.bounds.midX, y: root.bounds.midY)
        let sweep = CGFloat(g.micArcSweep) * .pi / 180
        let arcPath = CGMutablePath()
        arcPath.addArc(center: center, radius: radius, startAngle: 1.25 * .pi, endAngle: 1.25 * .pi - sweep, clockwise: true)
        arc.path = arcPath
        arc.strokeEnd = 0
        let spin = CGMutablePath()
        spin.addArc(center: center, radius: radius, startAngle: .pi / 2, endAngle: .pi / 2 - CGFloat(g.micSpinArc) * .pi / 180, clockwise: true)
        spinner.path = spin
        spinner.opacity = 0
    }

    /// 换样子：新旧两张交叉淡入淡出。
    func setLook(_ new: BarScene.Voice.Mic, image: CGImage?, now: Double, style g: GlassStyle) {
        guard new != look else { return }
        // 连上了：由灰变薄荷色约 0.5 秒（规格第 9 节）；别的换法快一点。
        fade = look == .connecting && new == .live ? g.connectDuration : 0.2
        previous.contents = current.contents
        current.contents = image
        look = new
        changedAt = now
    }

    /// 每帧：钮在内容图层里的位置（图层坐标，朝上）、内容的不透明度、你的音量（包络之后的）、时间。
    func update(buttonRect r: CGRect, opacity: Double, level: Double, now: Double, reducedMotion: Bool, style g: GlassStyle) {
        place(r, opacity: opacity, now: now, style: g)
        let u = fade > 0 ? min(1, max(0, (now - changedAt) / fade)) : 1
        current.opacity = Float(u)
        previous.opacity = Float(1 - u)
        // 音量弧只在“在听”时有；暂时不听、静音、正在连接都没有。
        let arcOn = look == .live
        arc.strokeEnd = CGFloat(arcOn ? min(1, max(0, level)) : 0)
        arc.opacity = arcOn ? 1 : 0
        let spinning = look == .connecting
        spinner.opacity = spinning ? 1 : 0
        if spinning {
            let degrees = reducedMotion ? 0 : (now / g.micSpinPeriod).truncatingRemainder(dividingBy: 1) * 360
            spinner.transform = CATransform3DMakeRotation(-CGFloat(degrees) * .pi / 180, 0, 0, 1)
        }
    }

    /// 正在换样子（或者自己淡入）。
    override func isChanging(at now: Double) -> Bool { super.isChanging(at: now) || now - changedAt < fade }
}

/// 不出声的标记：光珠右下角的小喇叭，和它外面那圈缝（光珠在那儿被咬掉）。
/// 两样同进同退，用的就是小麦克风出现、消失的那一套：同一形态里冒出来的自己淡入，不要了在原地淡出，随内容一起来的跟着内容。
@MainActor final class QuietBadge {
    let layer = CALayer()
    /// 现在还要不要它。
    var wanted = true
    /// 出来了多少（0 到 1）；光珠也照这个数被咬掉。来回点得快时从现在这个数接着走，不闪。
    private(set) var presence: Double
    /// 咬光珠用的遮罩：底下整整一片，咬得越深它越淡；上面一片挖掉了那个圆，一直是实的。
    private let bite = CALayer()
    private let whole = CALayer()
    private let rest = CAShapeLayer()
    static let pad: CGFloat = 8

    init(image: CGImage?, side: CGFloat, presence: Double) {
        self.presence = presence
        let still: [String: any CAAction] = ["position": NSNull(), "bounds": NSNull(), "contents": NSNull(), "opacity": NSNull(), "path": NSNull(), "frame": NSNull()]
        for l in [layer, bite, whole, rest] as [CALayer] { l.actions = still }
        layer.contents = image
        layer.bounds = CGRect(x: 0, y: 0, width: side + 2 * Self.pad, height: side + 2 * Self.pad)
        whole.backgroundColor = CGColor(gray: 0, alpha: 1)
        rest.fillColor = CGColor(gray: 0, alpha: 1)
        rest.fillRule = .evenOdd
        bite.addSublayer(whole)
        bite.addSublayer(rest)
    }

    var isFading: Bool { presence != (wanted ? 1 : 0) }
    var isGone: Bool { !wanted && presence <= 0 }

    func step(_ dt: Double, style g: GlassStyle) {
        presence = VoiceEnvelope.step(presence, toward: wanted ? 1 : 0, dt: dt, attack: g.miniIn, release: g.miniOut)
    }

    /// 小喇叭摆在 `rect`（图层坐标，朝上）。`opacity` 是它所在的那块内容的。
    func place(_ rect: CGRect, opacity: Double) {
        layer.position = CGPoint(x: rect.midX, y: rect.midY)
        show(opacity)
    }

    /// 留在原地，只改深浅。
    func show(_ opacity: Double) { layer.opacity = Float(opacity * presence) }

    /// 从 `target` 上咬掉 `badge` 外面多出 `gap` 的一个圆（`badge` 在它自己的坐标里）。
    func bite(_ target: CALayer, around badge: CGRect, gap: CGFloat) {
        let bounds = target.bounds
        for l in [bite, whole, rest] as [CALayer] { l.frame = bounds }
        whole.opacity = Float(1 - presence)
        let path = CGMutablePath()
        path.addRect(bounds)
        path.addEllipse(in: badge.insetBy(dx: -gap, dy: -gap))
        rest.path = path
        if target.mask !== bite { target.mask = bite }
    }
}

/// 不翻转的图层宿主视图。
@MainActor final class LayerHostView: NSView {
    override init(frame: NSRect) {
        super.init(frame: frame)
        layer = CALayer()
        wantsLayer = true
        layer?.actions = ["sublayers": NSNull()]
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    override func hitTest(_ point: NSPoint) -> NSView? { nil }
}
