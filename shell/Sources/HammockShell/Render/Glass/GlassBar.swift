import AppKit
import QuartzCore
import ShellCore

// 胶囊：唯一的常驻界面，所有状态都在同一块原生玻璃里变形（docs/ux/v4/index.html）。
// - 材质：NSGlassEffectView（macOS 26 起），不自己画仿玻璃，不设着色。
// - 形态：待命 92×44；输入 600×60；状态条高 46、宽度随文字；确认卡、无法完成、快捷键不可用宽 432，
//   满三十分钟停下的那张随文字。圆角 = min(高/2, 30)。它说的话（气泡）挂在胶囊下方 8 处。
// - 过渡：尺寸用弹簧（约 0.7 秒、过冲约 5%）；旧内容上浮 7pt 并虚化 0.18 秒淡出；新内容晚 0.1 秒从下方 7pt 落下、
//   由虚到实 0.34 秒；每次变形一道高光从左扫到右约 0.8 秒；状态条换文字时文字上浮/落下、宽度跟着弹。
// - 胶囊背后：下沉 9pt 的彩色柔光；等你确认时换成暖色。
// - 最右边的圆钮：手上有事在做是停止，没有事是“⋯”（菜单）。待命、小胶囊、对话条、输入条上都有。它单独一层：
//   圆不动，图标交叉淡变；小胶囊变成别的时跟着滑过去、跟着变大。
// - 对话（规格第 4、6、9 节）：对话条 600×60，左边光珠、中间你说的话、右边麦克风钮、结束对话和“⋯”；对话开着时别的形态上
//   多一个 26 的小麦克风。光珠随你的声音鼓起、它说话时放细环；麦克风钮外缘的音量弧、正在连接的转圈、由灰变薄荷色都是
//   单独的图层，音量只改这些图层，不重新排版、不重画整条胶囊。
// - 只听不说：平时是 138×44 的小胶囊，一头光珠，一头小麦克风和“⋯”；一开口顺着变成对话条，光珠和两个钮贴着两头走。
//   静音时一动不动，逐帧的钟也停。
// - 做完：光珠（待命时是箭头）上轻轻打个勾，不另出一条。
// - 不出声（规格第 6 节）：光珠右下角一个小喇叭，光珠在它外面一圈被咬掉；对话开着时光珠本身就是开关。
// - 边说边做（规格第 6 节）：你说的那一行也是单独的图层，三种深浅、勾、往左走都由 TalkLineArt 画。来一次文字或进度，
//   只重画那一行。

@MainActor final class GlassBarRenderer: NSObject, BarRenderer {
    var theme: Theme {
        didSet {
            glass.apply(theme.material)
            bubbleGlass.apply(theme.material)
            micImages.removeAll()
            roundImages.removeAll()
            quietImage = nil
            invalidateSprites()
        }
    }
    var reducedMotion = false
    /// 焦点跟着钮走：同一个钮换了用处（停止变回“⋯”）不用重画。
    var focusedAction: BarAction? {
        didSet { if focusedAction?.button != oldValue?.button { invalidateSprites() } }
    }
    /// 现在几点。连环图和测试换成自己的钟，按给定的时刻画。
    var time: () -> Double = { CACurrentMediaTime() }

    private let root = FlippedView()
    private let haloView = LayerHostView(frame: .zero)
    private let glass: MaterialBackdropView
    private let contentView = LayerHostView(frame: .zero)
    private lazy var clock = FrameClock(host: root)

    /// 胶囊的投影（原型的 box-shadow：0 1 1.5、0 12 30 -8、0 28 56 -22），只画在胶囊外面，不压暗玻璃。
    private let shadowHost = CALayer()
    private let shadowCutout = CAShapeLayer()
    private var shadows: [(layer: CAShapeLayer, offset: CGFloat, blur: CGFloat, spread: CGFloat)] = []
    private let haloCool = CAGradientLayer()
    private let haloWarm = CAGradientLayer()
    private let haloHost = CALayer()
    private let haloMask = CAShapeLayer()
    private let contentMask = CAShapeLayer()
    private let contentRoot = CALayer()
    /// 光珠和它的焦点环放在这里，只有光珠加上外发光那么大。不出声时在这一层上咬掉一个圆：
    /// 光珠在里面随声音鼓起，缝和小喇叭不跟着动。
    private let beadHost = CALayer()
    private let beadFocus = CAShapeLayer()
    private let beadLayer = CALayer()
    private let beadConic = CAGradientLayer()
    private let beadCore = CAGradientLayer()
    private let tick = CAShapeLayer()
    private let drainTrack = CALayer()
    private let drainFill = CAGradientLayer()
    private let sheen = CAGradientLayer()
    /// 增强对比度时胶囊外面一圈 1 点的墨青色描边。
    private let outlineLayer = CAShapeLayer()

    // 胶囊下方的挂件：它说的话（气泡，一小块玻璃）。
    private let hangView = LayerHostView(frame: .zero)
    private let bubbleGlass: MaterialBackdropView
    private let bubbleText = CALayer()
    private let bubbleWords: CaptionText
    private var caption: CaptionModel?
    private var captionInterval = 0.035
    private var bubbleVisible = 0.0
    private var bubbleSize: CGSize = .zero

    private var scene: BarScene?
    private var target: GlassBarLayout?
    private var targetRect: CGRect = .zero
    private var current: ContentLayer?
    private var leaving: [ContentLayer] = []
    private var geometry: (from: CGRect, to: CGRect, fromRadius: CGFloat, toRadius: CGFloat, start: Double, duration: Double, bounce: Double)?
    private var sheenStart: Double?
    private var bloomStart: Double?
    private var spinBoostStart: Double?
    private var lastInputChange = 0.0
    private var halo: (cool: Double, warm: Double) = (0, 0)
    private var haloTarget: (cool: Double, warm: Double) = (0, 0)
    private(set) var shownRect: CGRect = .zero
    private var shownRadius: CGFloat = 0
    private var started = CACurrentMediaTime()
    private weak var inputField: NSTextField?

    // 对话：音量（主机约每 33 毫秒报一次）只改下面这些图层，不重新排版、不重画胶囊。
    private var voiceTarget: (input: Double, output: Double, at: Double) = (0, 0, -1)
    private var voiceEnvelope: (input: Double, output: Double) = (0, 0)
    private var lastFrame: Double?
    private var lastStep = 0.0
    private var rings = VoiceRings()
    private var ringLayers: [CAShapeLayer] = []
    /// 光珠中心随你的声音变亮的那层高光。
    private let beadGlint = CAGradientLayer()
    /// 正在连接、它在想的时候光珠多转的角度（累加，转完不回退）。
    private var beadSpinExtra = 0.0
    /// 开始连接的时刻：光珠的流光转快一圈（规格第 9 节“接通”）。
    private var connectBoostStart: Double?
    /// 光珠转得多快（0…1）：小胶囊静音时慢慢停住。
    private var beadPace = 1.0
    /// 小胶囊和别的形态互换：光珠、麦克风和最右边的钮不淡出淡入，贴着胶囊的两头滑过去。
    /// 光珠离左边多远，两个钮的右边离胶囊右边多远、多大，都从上一刻的数接着走。
    private struct Glide {
        var inset: CGFloat = 0
        var size: CGFloat = 0
        /// 正在从上一种形态接过来。
        var carries = false
    }
    private var ends: (bead: Glide, mic: Glide, last: Glide) = (Glide(), Glide(), Glide())
    /// 做完时光珠上那个轻的勾：什么时候盖上来的，什么时候开始收。
    private var checkedAt: Double?
    private var uncheckedAt: Double?
    private let checkDisc = CALayer()
    /// 同一形态里不再需要的圆钮：淡出后拿掉。
    private var retired: [RoundLayer] = []
    private var micImages: [String: CGImage] = [:]
    private var roundImages: [String: CGImage] = [:]
    private var quietImage: (image: CGImage?, scale: CGFloat)?
    /// 快照里光珠、音量弧和细环按这份音量画。
    private var snapshotLevels: (input: Double, output: Double) = (0, 0)

    var view: NSView { root }

    init(theme: Theme) {
        self.theme = theme
        glass = MaterialBackdropView(style: theme.material)
        bubbleGlass = MaterialBackdropView(style: theme.material)
        bubbleWords = CaptionText(style: theme.glass)
        super.init()
        root.wantsLayer = true
        root.addSubview(haloView)
        root.addSubview(glass)
        root.addSubview(contentView)
        root.addSubview(bubbleGlass)
        root.addSubview(hangView)
        root.onLayout = { [weak self] in self?.layoutViews() }
        setUpLayers()
        setUpHanging()
    }

    private func setUpHanging() {
        let quiet: [String: any CAAction] = ["position": NSNull(), "bounds": NSNull(), "opacity": NSNull(), "contents": NSNull(), "frame": NSNull(),
                                              "path": NSNull(), "string": NSNull(), "transform": NSNull()]
        bubbleText.opacity = 0
        bubbleText.actions = quiet
        hangView.layer?.addSublayer(bubbleText)
        bubbleGlass.alphaValue = 0
        outlineLayer.fillColor = nil
        outlineLayer.lineWidth = 1
        outlineLayer.actions = quiet
        contentView.layer?.addSublayer(outlineLayer)
    }

    /// 变形、过渡、高光扫过时跟显示器满帧；只有呼吸、转动时 30 帧就够；对话里光珠和音量弧跟着声音动，60 帧。
    private var clockRate: Float??
    private func ensureClock(animating: Bool, voice: Bool = false) {
        // 待命时只有 1.4% 的轻微起伏，小胶囊没声音时只有光珠在转，15 帧看不出台阶；状态条的光珠在转，30 帧。
        let rate: Float? = animating ? nil : voice ? 60 : (target?.form == .idle || target?.form == .ear ? 15 : 30)
        needsClock = true
        if clockRate == .some(rate), clock.isRunning { return }
        clockRate = .some(rate)
        guard root.window != nil else { return }
        clock.run("glass", fps: rate) { [weak self] now in
            guard let self else { return false }
            self.tick(now)
            return self.needsClock
        }
    }
    /// 还要不要一帧一帧地画。小胶囊静音、别的都停稳了，就一帧都不画。
    private(set) var needsClock = false
    /// 现在按每秒多少帧画；跟满显示器时是 nil。
    var frameRate: Float? { clockRate ?? nil }

    private func layoutViews() {
        for v in [haloView, glass, contentView, bubbleGlass, hangView] as [NSView] { v.frame = root.bounds }
        applyFrame(time())
    }

    private var g: GlassStyle { theme.glass }

    private func setUpLayers() {
        for (offset, blur, spread, color) in [(1.0, 1.5, 0.0, RGBA(23.0 / 255, 80.0 / 255, 100.0 / 255, 0.13)),
                                              (12.0, 30.0, -8.0, RGBA(36.0 / 255, 110.0 / 255, 140.0 / 255, 0.30)),
                                              (28.0, 56.0, -22.0, RGBA(36.0 / 255, 110.0 / 255, 140.0 / 255, 0.28))] {
            let l = CAShapeLayer()
            l.fillColor = NSColor.clear.cgColor
            l.shadowColor = color.withAlpha(1).cgColor
            l.shadowOpacity = Float(color.a)
            l.shadowRadius = blur / 2
            l.shadowOffset = CGSize(width: 0, height: -offset)
            l.actions = ["shadowPath": NSNull(), "frame": NSNull(), "bounds": NSNull(), "position": NSNull()]
            shadowHost.addSublayer(l)
            shadows.append((l, offset, blur, spread))
        }
        shadowCutout.fillRule = .evenOdd
        shadowCutout.actions = ["path": NSNull(), "frame": NSNull(), "bounds": NSNull(), "position": NSNull()]
        shadowHost.mask = shadowCutout
        shadowHost.actions = ["frame": NSNull(), "bounds": NSNull(), "position": NSNull(), "opacity": NSNull()]
        haloView.layer?.addSublayer(shadowHost)
        // 胶囊背后的光：冷暖两层 conic 渐变，柔边遮罩用阴影做（形状本身不画，只留它模糊的影子）。
        for (layer, stops) in [(haloCool, g.glowStops), (haloWarm, g.warmGlowStops)] {
            layer.type = .conic
            layer.colors = stops.map(\.color.cgColor)
            layer.locations = stops.map { NSNumber(value: $0.location) }
            layer.startPoint = CGPoint(x: 0.5, y: 0.5)
            layer.endPoint = CGPoint(x: 0.5, y: 0)
            layer.opacity = 0
            layer.actions = ["transform": NSNull(), "bounds": NSNull(), "position": NSNull(), "opacity": NSNull()]
            haloHost.addSublayer(layer)
        }
        haloMask.fillColor = NSColor.clear.cgColor
        haloMask.shadowColor = NSColor.black.cgColor
        haloMask.shadowOpacity = 1
        haloMask.shadowOffset = .zero
        // CSS 的 filter: blur(18px) 是 σ = 18；Core Animation 的 shadowRadius 约等于 σ。
        haloMask.shadowRadius = g.haloBlur
        haloMask.actions = ["shadowPath": NSNull(), "frame": NSNull(), "bounds": NSNull(), "position": NSNull()]
        haloHost.mask = haloMask
        haloHost.actions = ["bounds": NSNull(), "position": NSNull()]
        haloView.layer?.addSublayer(haloHost)

        // 内容：按胶囊形状裁剪（玻璃变形时，比它大的内容不露出来）。
        contentMask.actions = ["path": NSNull()]
        contentRoot.mask = contentMask
        contentRoot.actions = ["bounds": NSNull(), "position": NSNull(), "sublayerTransform": NSNull()]
        contentView.layer?.addSublayer(contentRoot)

        beadConic.type = .conic
        beadConic.colors = g.beadStops.map(\.color.cgColor)
        beadConic.locations = g.beadStops.map { NSNumber(value: $0.location) }
        beadConic.startPoint = CGPoint(x: 0.5, y: 0.5)
        beadConic.endPoint = CGPoint(x: 0.5, y: 1)
        beadConic.masksToBounds = true
        beadCore.type = .radial
        beadCore.colors = [RGBA(1, 1, 1, 1).cgColor, RGBA(1, 1, 1, 0.82).cgColor, RGBA(1, 1, 1, 0.3).cgColor]
        beadCore.locations = [0, 0.38, 1]
        // CSS：radial-gradient(circle at 36% 30%, …)，半径到最远的角。Core Animation 的径向渐变以 endPoint 给出两个半径。
        beadCore.startPoint = CGPoint(x: 0.36, y: 0.70)
        beadCore.endPoint = CGPoint(x: 0.36 + 0.948, y: 0.70 + 0.948)
        beadCore.masksToBounds = true
        // 你说话时中心的高光跟着变亮（规格第 9 节）。
        beadGlint.type = .radial
        beadGlint.colors = [RGBA(1, 1, 1, 1).cgColor, RGBA(1, 1, 1, 0).cgColor]
        beadGlint.locations = [0, 1]
        beadGlint.startPoint = CGPoint(x: 0.4, y: 0.62)
        beadGlint.endPoint = CGPoint(x: 1.1, y: 1.32)
        beadGlint.masksToBounds = true
        beadGlint.opacity = 0
        beadLayer.addSublayer(beadConic)
        beadLayer.addSublayer(beadCore)
        beadLayer.addSublayer(beadGlint)
        beadLayer.backgroundColor = RGBA(1, 1, 1, 0.95).cgColor
        beadLayer.shadowColor = RGBA(120.0 / 255, 225.0 / 255, 215.0 / 255, 1).cgColor
        beadLayer.shadowOpacity = 0.9
        beadLayer.shadowRadius = 6
        beadLayer.shadowOffset = .zero
        beadLayer.opacity = 0
        for l in [beadLayer, beadConic, beadCore, beadGlint] {
            l.actions = ["position": NSNull(), "bounds": NSNull(), "transform": NSNull(), "opacity": NSNull(), "backgroundColor": NSNull(), "shadowRadius": NSNull()]
        }
        // 它说话时从光珠向外放出的细环，画在光珠下面。
        for _ in 0..<max(1, g.ringMax) {
            let ring = CAShapeLayer()
            ring.fillColor = nil
            ring.strokeColor = g.ringColor.cgColor
            ring.lineWidth = CGFloat(g.ringWidth)
            ring.opacity = 0
            ring.actions = ["path": NSNull(), "opacity": NSNull(), "frame": NSNull(), "bounds": NSNull(), "position": NSNull()]
            contentRoot.addSublayer(ring)
            ringLayers.append(ring)
        }
        beadFocus.fillColor = nil
        beadFocus.strokeColor = g.aquaDeep.cgColor
        beadFocus.lineWidth = 2
        beadFocus.opacity = 0
        for l in [beadHost, beadFocus] as [CALayer] {
            l.actions = ["position": NSNull(), "bounds": NSNull(), "opacity": NSNull(), "path": NSNull(), "mask": NSNull(), "frame": NSNull()]
        }
        beadHost.addSublayer(beadLayer)
        beadHost.addSublayer(beadFocus)
        contentRoot.addSublayer(beadHost)
        checkDisc.opacity = 0
        checkDisc.actions = ["position": NSNull(), "bounds": NSNull(), "opacity": NSNull(), "contents": NSNull(), "transform": NSNull()]
        contentRoot.addSublayer(checkDisc)

        tick.fillColor = nil
        tick.strokeColor = g.buttonInk.cgColor
        tick.lineWidth = 2.2
        tick.lineCap = .round
        tick.lineJoin = .round
        tick.strokeEnd = 0
        tick.actions = ["strokeEnd": NSNull(), "position": NSNull(), "path": NSNull(), "opacity": NSNull()]
        contentRoot.addSublayer(tick)

        drainTrack.backgroundColor = RGBA(23.0 / 255, 51.0 / 255, 60.0 / 255, 0.09).cgColor
        drainFill.colors = [g.peach.cgColor, g.peachDeep.cgColor]
        drainFill.startPoint = CGPoint(x: 0, y: 0.5)
        drainFill.endPoint = CGPoint(x: 1, y: 0.5)
        for l in [drainTrack, drainFill] {
            l.actions = ["position": NSNull(), "bounds": NSNull(), "opacity": NSNull()]
            l.opacity = 0
            contentRoot.addSublayer(l)
        }

        sheen.colors = [RGBA(1, 1, 1, 0).cgColor, RGBA(1, 1, 1, 0.75).cgColor, RGBA(1, 1, 1, 0).cgColor]
        sheen.startPoint = CGPoint(x: 0, y: 0.5)
        sheen.endPoint = CGPoint(x: 1, y: 0.4)
        sheen.opacity = 0
        sheen.actions = ["position": NSNull(), "bounds": NSNull(), "opacity": NSNull(), "transform": NSNull()]
        contentRoot.addSublayer(sheen)
    }

    private var engine: GlassBarLayoutEngine { GlassBarLayoutEngine(theme: theme) }

    /// 这几种形态的大小是固定的，不用为了问一句大小把整条排一遍（说话时每来一次文字要问好几次）。
    func capsuleSize(for scene: BarScene) -> CGSize {
        switch GlassBarLayoutEngine.form(of: scene) {
        case .idle: g.idleSize
        case .ask, .talk: g.askSize
        case .ear: g.earSize
        case .status, .card: engine.layout(scene).size
        }
    }

    // MARK: 显示

    func show(_ newScene: BarScene, in rect: CGRect, transition: BarTransition) {
        let now = time()
        let next = engine.layout(newScene)
        let previousScene = scene
        scene = newScene
        let oldForm = target?.form
        target = next
        updateHaloTarget(newScene, previous: previousScene, now: now)
        if newScene.ticked != (previousScene?.ticked ?? false) {
            if newScene.ticked { (checkedAt, uncheckedAt) = (now, nil) } else { uncheckedAt = now }
        }
        // 开始连接：光珠的流光转快一圈（规格第 9 节“接通”）。
        if newScene.voice?.mic == .connecting, previousScene?.voice?.mic != .connecting, !reducedMotion { connectBoostStart = now }

        let instant = transition == .none && current == nil
        let sameForm = oldForm == next.form
        if let current, sameForm, next.form == .status {
            // 状态条换文字：只有文字上浮/落下，宽度跟着弹；光珠和按钮不动。
            let oldText = current.layout.statusText?.string
            replace(current, with: next, scene: newScene, now: now, textSwap: oldText != next.statusText?.string)
            startGeometry(to: rect, radius: next.radius, now: now, duration: g.statusWidthSpring, bounce: g.statusWidthBounce)
        } else if let current, sameForm, transition == .none {
            // 只是内容在变（倒计时、打字）：原地换图，不做过渡。
            replace(current, with: next, scene: newScene, now: now, textSwap: false)
            startGeometry(to: rect, radius: next.radius, now: now, duration: g.springDuration, bounce: g.springBounce)
        } else {
            if let old = current {
                old.leave = now
                leaving.append(old)
                carryEnds(from: old, to: next)
            }
            let content = ContentLayer(scene: newScene, layout: next, enter: now, instant: instant)
            content.fadeOnly = reducedMotion
            current?.fadeOnly = reducedMotion
            render(content)
            current = content
            if instant || targetRect == .zero {
                geometry = nil
                shownRect = rect
                shownRadius = next.radius
            } else {
                let small = next.form == .ear || next.form == .idle
                startGeometry(to: rect, radius: next.radius, now: now, duration: g.springDuration, bounce: small ? g.smallBounce : g.springBounce)
                if !reducedMotion { sheenStart = now }
            }
        }
        targetRect = rect
        if next.form == .status, oldForm != .status, newScene.tone == .normal, !reducedMotion { spinBoostStart = now }
        applyFrame(now)
        ensureClock(animating: true)
    }

    /// 待命的、只听不说的小胶囊变成别的，或者变回来：两边都有的光珠、麦克风和最右边的钮一直在，不跟着内容淡出淡入。
    private func carryEnds(from old: ContentLayer, to next: GlassBarLayout) {
        let small: [GlassBarLayout.Form] = [.idle, .ear]
        let smooth = !reducedMotion && old.layout.form != next.form && (small.contains(old.layout.form) || small.contains(next.form))
        ends.bead.carries = smooth && old.layout.bead != nil && next.bead != nil
        ends.mic.carries = smooth && old.mic != nil && next.micButton != nil
        ends.last.carries = smooth && old.rounds[.last] != nil && next.round(.last) != nil
        // 光珠马上要从那行字上滑过去：字先走。
        if ends.bead.carries, next.form == .ear { old.out = g.earWordsOut }
        // 旧的钮马上让给新的：新的从它的位置、它的大小长过去。
        if ends.mic.carries {
            old.mic?.root.removeFromSuperlayer()
            old.mic = nil
        }
        if ends.last.carries { old.rounds.removeValue(forKey: .last)?.root.removeFromSuperlayer() }
    }

    private func updateHaloTarget(_ s: BarScene, previous: BarScene?, now: Double) {
        let form = GlassBarLayoutEngine.form(of: s)
        // 暖色只表示“需要你”：等你确认、做不到、对话出错要你处理（规格第 7 节）。
        let warm = s.kind == .confirming || s.kind == .failed || s.kind == .voiceFailed
        let cool = !warm && form != .idle && form != .ear && s.tone != .released && s.tone != .stopped
        haloTarget = (cool ? 1 : 0, warm ? 1 : 0)
        // 开始和完成时亮一下；你说着话它就开始做、在对话条上就做完的也一样。
        if (s.isWorking && previous?.isWorking != true) || (s.isFinished && previous?.isFinished != true) { bloomStart = now }
    }

    private func startGeometry(to rect: CGRect, radius: CGFloat, now: Double, duration: Double, bounce: Double) {
        // 已经在往那儿去了就接着走完。说话时文字和进度来得密，每来一次都从头弹一遍的话，变形会一顿一顿的。
        guard rect != targetRect else { return }
        if reducedMotion {
            geometry = nil
            shownRect = rect
            shownRadius = radius
            return
        }
        geometry = (shownRect == .zero ? rect : shownRect, rect, shownRadius == 0 ? radius : shownRadius, radius, now, duration, bounce)
    }

    /// 把一块内容画成图。状态条分成三块：文字、右边的按钮、其余（光珠在单独的图层里）。
    private func render(_ content: ContentLayer) {
        let l = content.layout
        let scale = root.window?.backingScaleFactor ?? 2
        let painter = GlassBarPainter(theme: theme)
        let blur = g.contentBlur
        if l.form == .status {
            let chromeX = l.size.width - l.chromeWidth
            content.chromeSprite = Sprite.make(size: CGSize(width: l.chromeWidth, height: l.size.height), scale: scale, blurMax: blur) { ctx in
                ctx.translateBy(x: -chromeX, y: 0)
                painter.draw(l, part: .chrome, in: ctx, scale: scale, time: 0, bead: false, focused: focusedAction)
            }
            addStatusText(content, now: content.enter)
        } else if l.form == .talk {
            // 对话条：画成图的只有屏幕钮这类不会动的东西；你说的那一行、麦克风钮、右边的圆钮是单独的图层。
            let key = staticScene(content.scene)
            content.staticKey = key
            content.mainSprite = mainSprite(for: key, layout: l, scale: scale)
            updateTalkRow(content, now: content.enter)
        } else {
            content.mainSprite = mainSprite(for: content.scene, layout: l, scale: scale)
        }
        for layer in content.layers where layer.superlayer == nil { contentRoot.insertSublayer(layer, below: beadHost) }
        updateMic(content, now: time())
        updateRounds(content, arriving: !content.instant, now: time())
        updateQuiet(content, arriving: !content.instant)
    }

    // MARK: 对话的图层

    /// 对话条上画成图的那部分只看这些（你说的话、麦克风和右边的圆钮都不在图里），用它当缓存的钥匙，说话时不用每次重画。
    private func staticScene(_ s: BarScene) -> BarScene {
        var copy = s
        copy.title = nil
        copy.talk = nil
        copy.voice = nil
        copy.working = false
        copy.accessibilityLabel = ""
        copy.actions = s.actions.filter { ![.startVoice, .muteVoice, .more, .endVoice].contains($0.id.button) }
        return copy
    }

    private func micImage(_ look: BarScene.Voice.Mic, size: CGFloat, scale: CGFloat) -> CGImage? {
        let key = "\(look.rawValue)-\(size)-\(scale)"
        if let hit = micImages[key] { return hit }
        let image = GlassPaint.micButtonImage(look: look, size: size, style: g, scale: scale, pad: MicLayer.pad)
        micImages[key] = image
        return image
    }

    /// 让这块内容的麦克风图层跟上布局：没有就建，样子变了就交叉淡变，布局里没有了就淡出拿掉。
    private func updateMic(_ content: ContentLayer, now: Double) {
        let scale = root.window?.backingScaleFactor ?? 2
        guard let spot = content.layout.micButton else {
            retire(content.mic, now)
            content.mic = nil
            return
        }
        let size = spot.rect.width
        if let mic = content.mic, mic.size == size {
            mic.setLook(spot.look, image: micImage(spot.look, size: size, scale: scale), now: now, style: g)
            if mic.root.superlayer == nil { contentRoot.insertSublayer(mic.root, below: beadHost) }
            return
        }
        retire(content.mic, now)
        // 随内容一起入场的，跟着内容淡入；同一形态里新出现的（例如状态条上刚开始对话），自己淡入。
        let mic = MicLayer(look: spot.look, size: size, image: micImage(spot.look, size: size, scale: scale), now: now,
                           appear: content.instant ? g.miniIn : 0, style: g)
        content.mic = mic
        contentRoot.insertSublayer(mic.root, below: beadHost)
    }

    /// 你说的那一行：同一句往后长、定稿、做完一段，都在原地变；换成下一句时旧的离场、新的入场。
    private func updateTalkRow(_ content: ContentLayer, now: Double) {
        guard let t = content.layout.talk else {
            for row in content.talkRows where row.leave == nil { row.leave = now }
            return
        }
        if let live = content.talkRows.last(where: { $0.leave == nil }), live.key == t.talk.key {
            live.update(t.talk, width: t.rect.width, now: now, reducedMotion: reducedMotion)
            return
        }
        for row in content.talkRows where row.leave == nil { row.leave = now }
        let art = TalkLineArt(style: g, scale: root.window?.backingScaleFactor ?? 2, height: t.rect.height)
        let row = TalkRow(key: t.talk.key, art: art, enter: now)
        row.update(t.talk, width: t.rect.width, now: now, reducedMotion: reducedMotion)
        content.talkRows.append(row)
        contentRoot.insertSublayer(row.layer, below: beadHost)
    }

    /// 停止、“⋯”和结束对话跟上布局：停止和“⋯”互换时图标交叉淡变，圆不动；冒出来的自己淡入，不要了在原地淡出。
    /// 随内容一起来的（`arriving`）跟着内容淡入。
    private func updateRounds(_ content: ContentLayer, arriving: Bool, now: Double) {
        let scale = root.window?.backingScaleFactor ?? 2
        for slot in GlassBarLayout.RoundSlot.allCases {
            guard let spot = content.layout.round(slot) else {
                retire(content.rounds.removeValue(forKey: slot), now)
                continue
            }
            let size = spot.rect.width
            let image = roundImage(spot.icon, size: size, scale: scale)
            if let button = content.rounds[slot], button.size == size {
                button.setIcon(spot.icon, image: image, now: now)
                if button.root.superlayer == nil { contentRoot.insertSublayer(button.root, below: beadHost) }
                continue
            }
            retire(content.rounds[slot], now)
            let button = RoundButtonLayer(icon: spot.icon, size: size, circle: roundImage(nil, size: size, scale: scale), image: image, now: now,
                                          appear: arriving ? 0 : g.miniIn, swap: g.iconSwap)
            content.rounds[slot] = button
            contentRoot.insertSublayer(button.root, below: beadHost)
        }
    }

    private func retire(_ button: RoundLayer?, _ now: Double) {
        guard let button else { return }
        button.retiredAt = now
        retired.append(button)
    }

    /// 不出声的小喇叭跟上布局。随内容一起来的（`arriving`）跟着内容淡入；内容早就在了、它才冒出来的，自己淡入；不要了在原地淡出。
    private func updateQuiet(_ content: ContentLayer, arriving: Bool) {
        let wanted = content.layout.quietBadge(g) != nil
        if let badge = content.quiet {
            badge.wanted = wanted
            return
        }
        guard wanted else { return }
        let scale = root.window?.backingScaleFactor ?? 2
        if quietImage?.scale != scale { quietImage = (GlassPaint.quietBadgeImage(style: g, scale: scale, pad: QuietBadge.pad), scale) }
        let badge = QuietBadge(image: quietImage?.image, side: g.quietBadge, presence: arriving ? 1 : 0)
        content.quiet = badge
        contentRoot.insertSublayer(badge.layer, above: beadHost)
    }

    /// 圆钮的一层：图标，或者（nil）底下那个圆。四周留出投影的余量。
    private func roundImage(_ icon: GlassPaint.Icon?, size: CGFloat, scale: CGFloat) -> CGImage? {
        let key = "\(icon.map { "\($0)" } ?? "circle")-\(size)-\(scale)"
        if let hit = roundImages[key] { return hit }
        let pad = RoundLayer.pad, box = CGRect(x: pad, y: pad, width: size, height: size)
        guard let ctx = PaintKit.bitmap(size: CGSize(width: size + 2 * pad, height: size + 2 * pad), scale: scale) else { return nil }
        if let icon {
            GlassPaint.drawIcon(ctx, icon, center: CGPoint(x: box.midX, y: box.midY), color: g.ink, k: size / g.talkButton)
        } else {
            GlassPaint.drawButton(ctx, rect: box, tinted: false, style: g, scale: scale)
        }
        let image = ctx.makeImage()
        roundImages[key] = image
        return image
    }

    // MARK: 预先画好的图

    private struct SpriteKey: Equatable {
        var scene: BarScene
        var focused: BarAction?
        var scale: CGFloat
    }
    /// 最近画过的几块内容（整块画的形态：待命、输入、卡片）。
    private var spriteCache: [(key: SpriteKey, sprite: Sprite)] = []

    private func mainSprite(for scene: BarScene, layout l: GlassBarLayout, scale: CGFloat) -> Sprite? {
        let key = SpriteKey(scene: scene, focused: focusedAction?.button, scale: scale)
        if let i = spriteCache.firstIndex(where: { $0.key == key }) {
            let hit = spriteCache.remove(at: i)
            spriteCache.append(hit)
            return hit.sprite
        }
        let painter = GlassBarPainter(theme: theme)
        let focused = focusedAction
        let began = CACurrentMediaTime()
        guard let sprite = Sprite.make(size: l.size, scale: scale, blurMax: g.contentBlur, draw: { ctx in
            painter.draw(l, part: .all, in: ctx, scale: scale, time: 0, bead: false, focused: focused)
        }) else { return nil }
        Log.info(String(format: "画胶囊内容（%@）：%.1f 毫秒", "\(l.form)", (CACurrentMediaTime() - began) * 1000))
        spriteCache.append((key, sprite))
        if spriteCache.count > 8 { spriteCache.removeFirst() }
        return sprite
    }

    func prewarm(_ scene: BarScene) {
        let l = engine.layout(scene)
        guard l.form != .status else { return }
        _ = mainSprite(for: scene, layout: l, scale: root.window?.backingScaleFactor ?? 2)
    }

    private func addStatusText(_ content: ContentLayer, now: Double) {
        guard let t = content.layout.statusText else { return }
        let scale = root.window?.backingScaleFactor ?? 2
        let size = CGSize(width: t.line.width + 8, height: t.height + 8)
        guard let sprite = Sprite.make(size: size, scale: scale, blurMax: g.statusTextBlur, draw: { ctx in
            PaintKit.draw(t.line, at: CGPoint(x: 4, y: 4), lineHeight: t.height, in: ctx)
        }) else { return }
        let layer = CALayer()
        layer.anchorPoint = .zero
        layer.actions = ["position": NSNull(), "bounds": NSNull(), "contents": NSNull(), "opacity": NSNull()]
        content.texts.append((layer, sprite, now, nil))
        contentRoot.insertSublayer(layer, below: beadHost)
    }

    /// 同一形态里换内容：换布局；状态条换文字时旧文字离场、新文字入场；对话条原地更新。
    private func replace(_ content: ContentLayer, with next: GlassBarLayout, scene: BarScene, now: Double, textSwap: Bool) {
        // 刚点开对话，主机紧跟着说这次不出声：内容还没露出来，小喇叭就和它一起淡入，不先露出一颗会出声的光珠。
        let joins = content.quiet == nil && next.quietBadge(g) != nil && contentOpacity(content, now: now, outgoing: false).opacity <= 0
        if next.form == .talk, content.layout.form == .talk {
            // 对话条：你说的话、麦克风的样子、停止还是“⋯”在变，图里的东西一般不变，不重画。
            content.scene = scene
            content.layout = next
            let key = staticScene(scene)
            if key != content.staticKey {
                content.staticKey = key
                content.mainSprite = mainSprite(for: key, layout: next, scale: root.window?.backingScaleFactor ?? 2)
            }
            updateTalkRow(content, now: now)
            updateMic(content, now: now)
            updateRounds(content, arriving: false, now: now)
            updateQuiet(content, arriving: joins)
            return
        }
        let replacement = ContentLayer(scene: scene, layout: next, enter: content.enter, instant: !joins)
        replacement.fadeOnly = content.fadeOnly
        // 麦克风、右边的圆钮和小喇叭接着用：换样子时交叉淡变（连上时由灰变薄荷色），不会一闪。
        replacement.mic = content.mic
        content.mic = nil
        replacement.rounds = content.rounds
        content.rounds = [:]
        replacement.quiet = content.quiet
        content.quiet = nil
        if next.form == .status {
            replacement.texts = content.texts
            if textSwap {
                for i in replacement.texts.indices where replacement.texts[i].leave == nil { replacement.texts[i].leave = now }
                let scale = root.window?.backingScaleFactor ?? 2
                let painter = GlassBarPainter(theme: theme)
                let chromeX = next.size.width - next.chromeWidth
                replacement.chromeSprite = Sprite.make(size: CGSize(width: next.chromeWidth, height: next.size.height), scale: scale, blurMax: g.contentBlur) { ctx in
                    ctx.translateBy(x: -chromeX, y: 0)
                    painter.draw(next, part: .chrome, in: ctx, scale: scale, time: 0, bead: false, focused: focusedAction)
                }
                replacement.main.removeFromSuperlayer()
                content.main.removeFromSuperlayer()
                content.chrome.removeFromSuperlayer()
                current = replacement
                for layer in [replacement.chrome] { contentRoot.insertSublayer(layer, below: beadHost) }
                addStatusText(replacement, now: now)
                updateMic(replacement, now: now)
                updateRounds(replacement, arriving: false, now: now)
                updateQuiet(replacement, arriving: joins)
                return
            }
        }
        content.remove()
        current = replacement
        render(replacement)
        if next.form == .status {
            // render() 已经加了一份新文字；保留旧的文字图层（同一句话）会重复，去掉新加的。
            if replacement.texts.count > 1, let extra = replacement.texts.popLast() { extra.layer.removeFromSuperlayer() }
            for item in replacement.texts where item.layer.superlayer == nil { contentRoot.insertSublayer(item.layer, below: beadHost) }
        }
    }

    private func invalidateSprites() {
        guard let current else { return }
        let fresh = ContentLayer(scene: current.scene, layout: current.layout, enter: current.enter, instant: true)
        // 麦克风、右边的圆钮、小喇叭和你说的那一行接着用（⇥ 换焦点时会走到这里），不然它们会闪一下。
        fresh.mic = current.mic
        fresh.rounds = current.rounds
        fresh.quiet = current.quiet
        fresh.talkRows = current.talkRows
        current.mic = nil
        current.rounds = [:]
        current.quiet = nil
        current.talkRows = []
        current.remove()
        spriteCache.removeAll()
        render(fresh)
        self.current = fresh
        // 钟停着的时候也要再画一帧，新的图层才有位置。
        if !clock.isRunning { ensureClock(animating: true) }
    }

    // MARK: 逐帧

    private func tick(_ now: Double) {
        applyFrame(now)
        let typing = caption.map { now < $0.typedAt(interval: captionInterval) + 0.1 } ?? false
        let fading = (bubbleVisible > 0.001 && bubbleVisible < 0.999) || (caption != nil && (isBubbleGrowing || !bubbleSettled))
        let animating = geometry != nil || sheenStart != nil || !leaving.isEmpty || bloomStart != nil || typing || fading
            || (current.map { now - $0.enter < 1 || isTalkMoving($0, now: now) } ?? false)
            || checkedAt.map { now - $0 < 1 } ?? false || uncheckedAt != nil
        let ear = target?.form == .ear, sound = voiceEnvelope.input > 0.01 || voiceEnvelope.output > 0.01
        if ear, scene?.voice?.mic == .muted, !animating, !sound, beadPace == 0, retired.isEmpty, current?.mic?.isChanging(at: now) != true {
            needsClock = false
            clockRate = nil
            return
        }
        ensureClock(animating: animating, voice: ear ? sound || scene?.voice?.mic == .connecting
                        : scene?.voice != nil || !retired.isEmpty || current?.quiet?.isFading == true)
    }

    /// 你说的那一行还在动（描勾、退浅、往左走、换句），或者停止和“⋯”正在互换。
    private func isTalkMoving(_ c: ContentLayer, now: Double) -> Bool {
        c.talkRows.contains { $0.stale || $0.leave != nil || now - $0.enter < g.talkSwapIn }
            || c.rounds.values.contains { $0.isChanging(at: now) }
    }

    /// 你的音量和它的音量（0 到 1，主机每秒最多 30 次）。只改光珠、细环和音量弧这些图层，不重新排版、不重画胶囊。
    func setVoiceLevel(input: Double, output: Double) {
        voiceTarget = (min(1, max(0, input)), min(1, max(0, output)), time())
        snapshotLevels = (voiceTarget.input, voiceTarget.output)
        guard let voice = scene?.voice else { return }
        if target?.form == .ear {
            // 静音时音量什么都不带动，不叫醒；有声音了马上跟满 60 帧。
            if voice.mic == .live, voiceTarget.input > 0.02, frameRate == 15 { ensureClock(animating: false, voice: true) }
        } else if !clock.isRunning {
            ensureClock(animating: false, voice: true)
        }
    }

    private func seg(_ t: Double, _ a: Double, _ b: Double) -> Double { min(1, max(0, (t - a) / max(0.0001, b - a))) }

    private func applyFrame(_ now: Double) {
        guard let target else { return }
        let t = now - started
        // 胶囊尺寸：弹簧。
        if let geo = geometry {
            let u = seg(now, geo.start, geo.start + geo.duration)
            let p = CGFloat(GlassMotion.spring(u, bounce: geo.bounce))
            shownRect = ShapePath.lerp(geo.from, geo.to, p)
            shownRadius = min(shownRect.height / 2, CGFloat(g.radiusCap))
            if u >= 1 {
                geometry = nil
                shownRect = geo.to
                shownRadius = geo.toRadius
            }
        } else if shownRect == .zero {
            shownRect = targetRect
            shownRadius = target.radius
        }
        let height = root.bounds.height
        let flip = Flipper(height: height)
        let breathe = GlassMotion.breathe(t, period: g.breathePeriod)
        var angle = t * g.degreesPerSecond
        if let s = spinBoostStart { angle += 150 * Motion.easeOut(seg(now, s, s + 1.15)) }

        // 对话：音量的包络（起 60 毫秒，落 220 毫秒）。静音、暂时不听、正在连接时你的声音不驱动任何东西；
        // 太久没收到音量就当没声音了。
        let elapsed = lastFrame.map { max(0, now - $0) } ?? 0, dt = min(0.1, elapsed)
        lastFrame = now
        lastStep = dt
        let voice = scene?.voice
        // 小胶囊静音：光珠慢慢停住。角度是按时间算的，停着的这段时间要减回去，再打开时从停的地方接着转。
        if beadPace < 1 { beadSpinExtra -= elapsed * g.degreesPerSecond * (1 - beadPace) }
        let still = target.form == .ear && voice?.mic == .muted
        beadPace = still ? max(0, beadPace - (reducedMotion ? 1 : dt / g.earStop)) : min(1, beadPace + dt / g.earStop)
        let fresh = now - voiceTarget.at <= g.levelStale
        voiceEnvelope.input = VoiceEnvelope.step(voiceEnvelope.input, toward: voice?.mic == .live && fresh ? voiceTarget.input : 0,
                                                 dt: dt, attack: g.levelAttack, release: g.levelRelease)
        voiceEnvelope.output = VoiceEnvelope.step(voiceEnvelope.output, toward: voice != nil && fresh ? voiceTarget.output : 0,
                                                  dt: dt, attack: g.levelAttack, release: g.levelRelease)
        // 光珠的流光：开始连接时转快一圈；之后还在连接、或者它在想的时候，比平时转得快。
        if let s = connectBoostStart, now - s >= g.connectDuration {
            beadSpinExtra += 360
            connectBoostStart = nil
        }
        if let voice, !reducedMotion, connectBoostStart == nil, voice.mic == .connecting || voice.thinking {
            beadSpinExtra += dt * g.degreesPerSecond * (g.talkSpinFactor - 1)
        }
        let connectBoost = connectBoostStart.map { 360 * Motion.easeInOut(seg(now, $0, $0 + g.connectDuration)) } ?? 0
        let beadAngle = angle + beadSpinExtra + connectBoost

        CATransaction.begin()
        CATransaction.setDisableActions(true)

        // 待命时轻轻地一呼一吸。
        let bob = target.form == .idle && !reducedMotion ? 1 + g.idleBobAmplitude * sin(t / g.idleBobPeriod * 2 * .pi) : 1
        glass.setShape(shownRect.applying(scaleAbout(shownRect.center, bob)), radius: shownRadius * CGFloat(bob))
        let capsuleUp = flip.rect(shownRect)
        contentMask.frame = contentView.bounds
        contentRoot.frame = contentView.bounds
        contentMask.path = ShapePath.roundedRect(capsuleUp, radius: shownRadius)
        contentRoot.sublayerTransform = CATransform3DConcat(
            CATransform3DConcat(CATransform3DMakeTranslation(-capsuleUp.midX, -capsuleUp.midY, 0), CATransform3DMakeScale(bob, bob, 1)),
            CATransform3DMakeTranslation(capsuleUp.midX, capsuleUp.midY, 0))

        // 投影：跟着胶囊的形状，挖掉胶囊里面那一块。
        shadowHost.frame = haloView.bounds
        shadowCutout.frame = haloView.bounds
        let bobbed = flip.rect(shownRect.applying(scaleAbout(shownRect.center, bob)))
        let outside = CGMutablePath()
        outside.addRect(haloView.bounds)
        outside.addPath(ShapePath.roundedRect(bobbed, radius: shownRadius * CGFloat(bob)))
        shadowCutout.path = outside
        for s in shadows {
            s.layer.frame = haloView.bounds
            let r = bobbed.insetBy(dx: -s.spread, dy: -s.spread)
            s.layer.shadowPath = ShapePath.roundedRect(r, radius: max(0, shownRadius * CGFloat(bob) + s.spread))
        }

        // 胶囊背后的光：冷暖交替，执行开始和完成时亮一下。
        let step = reducedMotion ? 1.0 : 1.0 / 12
        halo.cool += (haloTarget.cool - halo.cool) * step
        halo.warm += (haloTarget.warm - halo.warm) * step
        if reducedMotion { halo = haloTarget }
        var bloom = 0.0
        if let b = bloomStart {
            let u = seg(now, b, b + 1.1)
            bloom = u > 0 && u < 1 ? sin(u * .pi) : 0
            if u >= 1 { bloomStart = nil }
        }
        let haloRect = CGRect(x: shownRect.midX - shownRect.width * g.haloScaleX / 2, y: shownRect.midY - shownRect.height * g.haloScaleY / 2 + g.haloOffsetY,
                              width: shownRect.width * g.haloScaleX, height: shownRect.height * g.haloScaleY)
        let haloUp = flip.rect(haloRect)
        haloHost.frame = haloView.bounds
        haloMask.frame = haloView.bounds
        haloMask.shadowPath = ShapePath.roundedRect(haloUp, radius: min(haloUp.height / 2, CGFloat(g.radiusCap)))
        let side = hypot(haloUp.width, haloUp.height) + g.haloBlur * 4
        for (layer, opacity) in [(haloCool, halo.cool * (g.haloOpacity + g.haloBreathe * breathe) + bloom * g.haloBloom),
                                 (haloWarm, halo.warm * (g.haloWarmOpacity + g.haloWarmBreathe * breathe))] {
            layer.bounds = CGRect(x: 0, y: 0, width: side, height: side)
            layer.position = CGPoint(x: haloUp.midX, y: haloUp.midY)
            layer.transform = CATransform3DMakeRotation(-CGFloat(angle) * .pi / 180, 0, 0, 1)
            layer.opacity = Float(reducedMotion ? opacity : opacity)
        }

        // 内容：旧的上浮淡出，新的落下淡入，带一点虚化。
        leaving.removeAll { content in
            guard let leave = content.leave, now - leave > (content.out ?? g.contentOut) + 0.05 else { return false }
            content.remove()
            return true
        }
        for content in leaving + [current].compactMap({ $0 }) {
            content.quiet?.step(dt, style: g)
            guard let quiet = content.quiet, quiet.isGone else { continue }
            quiet.layer.removeFromSuperlayer()
            content.quiet = nil
        }
        for content in leaving { place(content, now: now, capsule: shownRect, flip: flip, outgoing: true) }
        if let current { place(current, now: now, capsule: shownRect, flip: flip, outgoing: false) }

        // 光珠：跟着当前内容，转着 conic 渐变；打字时轻轻跳动。对话开着时它就是它的声音：
        // 你说话时随音量鼓起、中心变亮；它说话时向外放出细环（规格第 9 节）。减少动态效果时不鼓起、不放环，只用明暗。
        // 不出声时也不放环：正往外扩的几圈跟着小喇叭淡入一起淡掉。
        let hush = current?.quiet?.presence ?? 0
        var beadCenter: CGPoint?
        var beadOpacity = 0.0
        if let current, let bead = current.layout.bead {
            var o = contentOpacity(current, now: now, outgoing: false)
            if ends.bead.carries { o = (1, 0, 0) }
            follow(&ends.bead, inset: bead.minX, size: bead.width)
            let left = ends.bead.carries ? shownRect.minX + ends.bead.inset - bead.minX : shownRect.midX - currentWidth(current) / 2
            let top = ends.bead.carries ? shownRect.midY - bead.midY : shownRect.minY
            let r = CGRect(x: left + bead.minX, y: top + bead.minY + o.drift, width: bead.width, height: bead.height)
            let pulse = current.layout.form == .ask && now - lastInputChange < 0.4 && !reducedMotion ? 1 + 0.07 * sin(t * 7.5) : 1
            let swell = voice?.mic == .live && !reducedMotion ? 1 + g.beadSwell * voiceEnvelope.input : 1
            // 白色细边在 24pt 的圆外面（CSS 的 box-shadow 0 0 0 1.5px），所以外层比光珠大 3pt。
            let up = flip.rect(r).insetBy(dx: -1.5, dy: -1.5)
            let host = up.insetBy(dx: -Self.beadGlow, dy: -Self.beadGlow)
            beadHost.bounds = CGRect(origin: .zero, size: host.size)
            beadHost.position = CGPoint(x: host.midX, y: host.midY)
            let middle = CGPoint(x: host.width / 2, y: host.height / 2)
            beadLayer.bounds = CGRect(origin: .zero, size: up.size)
            beadLayer.position = middle
            beadLayer.cornerRadius = up.width / 2
            beadLayer.transform = CATransform3DMakeScale(pulse * swell, pulse * swell, 1)
            beadLayer.opacity = Float(o.opacity)
            beadCenter = CGPoint(x: up.midX, y: up.midY)
            beadOpacity = o.opacity
            // ⇥ 选中了光珠：外面一圈焦点环，和别的钮一样离边 3。
            let reach = bead.width / 2 + 3
            beadFocus.frame = beadHost.bounds
            beadFocus.path = CGPath(ellipseIn: CGRect(x: middle.x - reach, y: middle.y - reach, width: 2 * reach, height: 2 * reach), transform: nil)
            beadFocus.opacity = focusedAction?.button == .quietOn ? Float(o.opacity) : 0
            if let quiet = current.quiet {
                // 小喇叭在光珠中心的右下方；图层坐标朝上，往下是减。
                quiet.bite(beadHost, around: CGRect(x: middle.x + g.quietOffset - g.quietBadge / 2, y: middle.y - g.quietOffset - g.quietBadge / 2,
                                                    width: g.quietBadge, height: g.quietBadge), gap: g.quietGap)
            } else {
                beadHost.mask = nil
            }
            // 带旋转的图层不能设 frame（transform 不是单位阵时 frame 没有定义），用 bounds 和 position。
            let conicSize = beadLayer.bounds.insetBy(dx: 1.5, dy: 1.5).size
            beadConic.bounds = CGRect(origin: .zero, size: conicSize)
            beadConic.position = CGPoint(x: beadLayer.bounds.midX, y: beadLayer.bounds.midY)
            beadConic.cornerRadius = conicSize.width / 2
            beadConic.transform = CATransform3DMakeRotation(-CGFloat(current.layout.beadMuted || reducedMotion ? 0 : beadAngle) * .pi / 180, 0, 0, 1)
            beadConic.colors = current.layout.beadMuted ? [g.greyBlue.cgColor, g.greyBlue.cgColor] : g.beadStops.map(\.color.cgColor)
            beadConic.locations = current.layout.beadMuted ? [0, 1] : g.beadStops.map { NSNumber(value: $0.location) }
            let coreSize = beadLayer.bounds.insetBy(dx: 5, dy: 5).size
            beadCore.bounds = CGRect(origin: .zero, size: coreSize)
            beadCore.position = CGPoint(x: beadLayer.bounds.midX, y: beadLayer.bounds.midY)
            beadCore.cornerRadius = beadCore.bounds.width / 2
            let glintSize = beadLayer.bounds.insetBy(dx: 4, dy: 4).size
            beadGlint.bounds = CGRect(origin: .zero, size: glintSize)
            beadGlint.position = CGPoint(x: beadLayer.bounds.midX, y: beadLayer.bounds.midY)
            beadGlint.cornerRadius = glintSize.width / 2
            beadGlint.opacity = Float(voice?.mic == .live ? 0.8 * voiceEnvelope.input : 0)
            beadLayer.shadowOpacity = current.layout.beadMuted ? 0 : 0.9
            // 减少动态效果时它说话用外面的光变亮来表示。
            beadLayer.shadowRadius = 6 + (reducedMotion && voice != nil ? 8 * voiceEnvelope.output * (1 - hush) : 0)
        } else {
            beadLayer.opacity = max(0, beadLayer.opacity - 0.25)
            beadFocus.opacity = 0
            for content in leaving { content.quiet?.show(Double(beadLayer.opacity)) }
        }
        if let voice, !reducedMotion, beadCenter != nil {
            rings.step(now: now, level: voice.quiet ? 0 : voiceEnvelope.output, period: g.ringPeriod, maxRings: g.ringMax)
        } else {
            rings.clear()
        }
        for (i, ring) in ringLayers.enumerated() {
            guard i < rings.starts.count, let c = beadCenter else {
                ring.opacity = 0
                continue
            }
            let shape = VoiceRings.ring(start: rings.starts[i], now: now, period: g.ringPeriod, from: g.ringFrom, to: g.ringTo)
            let radius = CGFloat(shape.radius)
            ring.frame = contentView.bounds
            ring.path = CGPath(ellipseIn: CGRect(x: c.x - radius, y: c.y - radius, width: 2 * radius, height: 2 * radius), transform: nil)
            ring.opacity = Float(0.85 * shape.opacity * beadOpacity * (1 - hush))
        }
        // 不再需要的圆钮：在原地淡出后拿掉。
        retired.removeAll { button in
            button.place(button.lastRect, opacity: 1, now: now, style: g)
            guard button.isGone else { return false }
            button.root.removeFromSuperlayer()
            return true
        }

        applyCheck(now, flip: flip)

        // 确认卡的倒计时细条。
        if let current, let drain = current.layout.drain {
            let left = shownRect.midX - currentWidth(current) / 2
            let o = contentOpacity(current, now: now, outgoing: false)
            let r = flip.rect(CGRect(x: left + drain.minX, y: shownRect.minY + drain.minY + o.drift, width: drain.width, height: drain.height))
            drainTrack.frame = r
            drainTrack.cornerRadius = r.height / 2
            let fraction = CGFloat(max(0, min(1, target.drainFraction)))
            drainFill.frame = CGRect(x: r.minX, y: r.minY, width: r.width * fraction, height: r.height)
            drainFill.cornerRadius = r.height / 2
            drainTrack.opacity = Float(o.opacity)
            drainFill.opacity = Float(o.opacity)
        } else {
            drainTrack.opacity = 0
            drainFill.opacity = 0
        }

        // 每次变形，一道高光从左到右扫过玻璃。
        if let s = sheenStart {
            let u = seg(now, s + g.sheenStart, s + g.sheenEnd)
            sheen.opacity = Float(sin(u * .pi) * g.sheenOpacity)
            let w = CGFloat(g.sheenWidth)
            let x = shownRect.minX + CGFloat(-110 + (Double(shownRect.width) + 130) * Motion.easeInOut(u))
            let r = flip.rect(CGRect(x: x, y: shownRect.minY - shownRect.height * 0.2, width: w, height: shownRect.height * 1.4))
            sheen.bounds = CGRect(origin: .zero, size: r.size)
            sheen.position = CGPoint(x: r.midX, y: r.midY)
            sheen.transform = CATransform3DMakeAffineTransform(CGAffineTransform(a: 1, b: 0, c: tan(16 * .pi / 180), d: 1, tx: 0, ty: 0))
            if u >= 1 { sheenStart = nil; sheen.opacity = 0 }
        }

        // 增强对比度：胶囊外面一圈 1 点的墨青色描边。
        if let outline = theme.material.outline {
            outlineLayer.frame = contentView.bounds
            outlineLayer.strokeColor = outline.cgColor
            outlineLayer.path = ShapePath.roundedRect(bobbed.insetBy(dx: 0.5, dy: 0.5), radius: max(0, shownRadius * CGFloat(bob) - 0.5))
            outlineLayer.opacity = 1
        } else {
            outlineLayer.opacity = 0
        }
        applyHanging(now: now, flip: flip)
        CATransaction.commit()

        // 输入框跟着输入形态的内容淡入淡出。
        if let field = inputField, let current {
            field.alphaValue = current.layout.form == .ask ? contentOpacity(current, now: now, outgoing: false).opacity : 0
        }
    }

    /// 做完了：一片圆片轻轻盖住光珠（待命时是箭头），勾从左往右描出来，停一会儿一起淡掉。
    private func applyCheck(_ now: Double, flip: Flipper) {
        tick.opacity = 0
        guard let start = checkedAt, let current, let spot = current.layout.checkSpot else {
            checkDisc.opacity = 0
            if current?.layout.checkSpot == nil { (checkedAt, uncheckedAt) = (nil, nil) }
            return
        }
        let gone = uncheckedAt.map { seg(now, $0, $0 + (reducedMotion ? 0 : g.beadCheckOut)) } ?? 0
        if gone >= 1 {
            (checkedAt, uncheckedAt) = (nil, nil)
            checkDisc.opacity = 0
            return
        }
        let u = reducedMotion ? 1 : seg(now, start, start + g.beadCheckIn)
        let shown = Motion.easeOut(u) * (1 - gone)
        let scale = root.window?.backingScaleFactor ?? 2, pad: CGFloat = 14
        if checkDisc.contents == nil {
            let side = spot.width + 2 * pad
            if let ctx = PaintKit.bitmap(size: CGSize(width: side, height: side), scale: scale) {
                GlassPaint.drawCheckDisc(ctx, rect: CGRect(x: pad, y: pad, width: spot.width, height: spot.width), caution: false, style: g, scale: scale, tick: false)
                checkDisc.contents = ctx.makeImage()
                checkDisc.bounds = CGRect(x: 0, y: 0, width: side, height: side)
            }
        }
        // 光珠在哪它就在哪；待命时在箭头的位置，箭头让位。
        let c = current.layout.bead == nil ? flip.point(CGPoint(x: shownRect.minX + spot.midX, y: shownRect.minY + spot.midY)) : beadHost.position
        checkDisc.position = c
        checkDisc.opacity = Float(shown)
        let k = 0.7 + 0.3 * (reducedMotion ? 1 : CGFloat(GlassMotion.spring(seg(now, start, start + 0.36), bounce: 0.25)))
        checkDisc.transform = CATransform3DMakeScale(k, k, 1)
        if current.layout.bead == nil { current.main.opacity *= Float(1 - shown) }
        tick.path = checkPath(at: c)
        tick.opacity = Float(shown)
        tick.strokeEnd = reducedMotion ? 1 : CGFloat(Motion.easeOut(seg(now, start + g.beadCheckDraw, start + g.beadCheckDraw + g.tickDraw)))
    }

    private func checkPath(at c: CGPoint) -> CGPath {
        let path = CGMutablePath()
        path.move(to: CGPoint(x: c.x - 4.4, y: c.y - 0.4))
        path.addLine(to: CGPoint(x: c.x - 1.4, y: c.y - 3.4))
        path.addLine(to: CGPoint(x: c.x + 4.4, y: c.y + 3))
        return path
    }

    /// 光珠外面留多宽：外发光（减少动态效果时它说话会变宽）加上鼓起来的那一点。
    private static let beadGlow: CGFloat = 34

    private func scaleAbout(_ c: CGPoint, _ s: Double) -> CGAffineTransform {
        CGAffineTransform(translationX: c.x, y: c.y).scaledBy(x: CGFloat(s), y: CGFloat(s)).translatedBy(x: -c.x, y: -c.y)
    }

    /// 内容这一刻的不透明度、上下偏移和虚化。
    private func contentOpacity(_ c: ContentLayer, now: Double, outgoing: Bool) -> (opacity: Double, drift: CGFloat, blur: Double) {
        if c.instant && !outgoing { return (1, 0, 0) }
        let motion = c.fadeOnly ? 0.0 : 1.0
        if outgoing, let leave = c.leave {
            let o = 1 - seg(now, leave, leave + (c.out ?? g.contentOut))
            return (o, -CGFloat((1 - Motion.easeOut(o)) * g.contentDrift * motion), (1 - o) * g.contentBlur * motion)
        }
        let o = seg(now, c.enter + g.contentInDelay, c.enter + g.contentInDelay + g.contentIn)
        return (o, CGFloat((1 - Motion.easeOut(o)) * g.contentDrift * motion), (1 - o) * g.contentBlur * motion)
    }

    /// 当前这块内容的宽度：变形期间按它自己的最终宽度（居中），之后跟胶囊一起弹。
    private func currentWidth(_ c: ContentLayer) -> CGFloat {
        c.layout.form == .status && geometry == nil ? shownRect.width : c.layout.size.width
    }

    /// 离边多远、多大：正从上一种形态接过来的慢慢走到新的数，别的时候直接就是。
    private func follow(_ end: inout Glide, inset: CGFloat, size: CGFloat) {
        let k = end.carries ? CGFloat(1 - exp(-lastStep / 0.085)) : 1
        end.inset += (inset - end.inset) * k
        end.size += (size - end.size) * k
    }

    private func place(_ c: ContentLayer, now: Double, capsule: CGRect, flip: Flipper, outgoing: Bool) {
        let o = contentOpacity(c, now: now, outgoing: outgoing)
        let width = outgoing ? c.layout.size.width : currentWidth(c)
        let left = capsule.midX - width / 2
        let top = capsule.minY
        if let sprite = c.mainSprite {
            let r = flip.rect(CGRect(x: left, y: top + o.drift, width: sprite.size.width, height: sprite.size.height))
            c.main.contents = sprite.image(blur: o.blur, max: g.contentBlur)
            c.main.bounds = CGRect(origin: .zero, size: r.size)
            c.main.position = r.origin
            c.main.opacity = Float(o.opacity)
        }
        if let sprite = c.chromeSprite {
            let r = flip.rect(CGRect(x: left + width - sprite.size.width, y: top + o.drift, width: sprite.size.width, height: sprite.size.height))
            c.chrome.contents = sprite.image(blur: o.blur, max: g.contentBlur)
            c.chrome.bounds = CGRect(origin: .zero, size: r.size)
            c.chrome.position = r.origin
            c.chrome.opacity = Float(o.opacity)
        }
        // 圆钮：状态条上靠右的那一块跟着胶囊右边走（宽度在弹时也贴着），别的形态按布局的位置。
        // 小胶囊变成别的、别的变回来时（`glide` 在接），贴着右边走，大小跟着变。
        func spot(_ rect: CGRect, _ glide: Glide?) -> (rect: CGRect, opacity: Double) {
            if let glide, glide.carries, !outgoing {
                let side = glide.size
                return (flip.rect(CGRect(x: capsule.maxX - glide.inset - side, y: capsule.midY - side / 2, width: side, height: side)), 1)
            }
            return (flip.rect(CGRect(x: left + width - (c.layout.size.width - rect.minX), y: top + rect.minY + o.drift, width: rect.width, height: rect.height)), o.opacity)
        }
        if let mic = c.mic, let rect = c.layout.micButton?.rect {
            if !outgoing { follow(&ends.mic, inset: c.layout.size.width - rect.maxX, size: rect.width) }
            let (r, opacity) = spot(rect, ends.mic)
            mic.update(buttonRect: r, opacity: opacity, level: voiceEnvelope.input, now: now, reducedMotion: reducedMotion, style: g)
        }
        for (slot, button) in c.rounds {
            guard let rect = c.layout.round(slot)?.rect else { continue }
            if slot == .last, !outgoing { follow(&ends.last, inset: c.layout.size.width - rect.maxX, size: rect.width) }
            let (r, opacity) = spot(rect, slot == .last ? ends.last : nil)
            button.place(r, opacity: opacity, now: now, style: g)
        }
        // 不出声的小喇叭挂在光珠右下角。光珠只有一颗，换内容时马上归新的内容，旧内容里的小喇叭不再跟着文字走
        // （新的内容没有光珠时，它和光珠一起在原地淡掉，见 applyFrame）。
        if let quiet = c.quiet, let spot = c.layout.quietSpot(g) {
            if outgoing {
                quiet.show(0)
            } else {
                quiet.place(flip.rect(spot.offsetBy(dx: left, dy: top + o.drift)), opacity: o.opacity)
            }
        }
        // 你说的那一行：换成下一句时旧的上浮 6 淡出（0.16 秒），新的从下方 6 处落下（0.24 秒）。减少动态效果时只淡入淡出。
        if !c.talkRows.isEmpty {
            let origin = c.layout.talk?.rect.origin ?? CGPoint(x: g.askLeading + g.bead + g.askGap, y: c.layout.size.height / 2 - 15)
            let motion = c.fadeOnly || reducedMotion ? 0.0 : 1.0
            var keep: [TalkRow] = []
            for item in c.talkRows {
                var opacity = o.opacity, drift = o.drift
                if !outgoing {
                    if let leave = item.leave {
                        let u = seg(now, leave, leave + g.talkSwapOut)
                        if u >= 1 { item.layer.removeFromSuperlayer(); continue }
                        opacity = o.opacity * (1 - u)
                        drift = -CGFloat(Motion.easeOut(u) * g.talkSwapDrift * motion)
                    } else if item.enter > c.enter + 0.001 {
                        let u = Motion.easeOut(seg(now, item.enter, item.enter + g.talkSwapIn))
                        opacity = o.opacity * u
                        drift = CGFloat((1 - u) * g.talkSwapDrift * motion)
                    }
                }
                item.redraw(at: now)
                let r = flip.rect(CGRect(origin: CGPoint(x: left + origin.x - TalkLineArt.pad, y: top + origin.y - TalkLineArt.pad + drift), size: item.art.size))
                item.layer.bounds = CGRect(origin: .zero, size: r.size)
                item.layer.position = r.origin
                item.layer.opacity = Float(opacity)
                keep.append(item)
            }
            c.talkRows = keep
        }
        guard let t = c.layout.statusText else { return }
        var keep: [(layer: CALayer, sprite: Sprite, enter: Double, leave: Double?)] = []
        for item in c.texts {
            var opacity = o.opacity, drift = o.drift, blur = o.blur
            if !outgoing {
                if let leave = item.leave {
                    let u = seg(now, leave, leave + g.statusTextOut)
                    opacity = 1 - u
                    drift = -CGFloat(u * g.statusTextDrift)
                    blur = u * g.statusTextBlur
                    if u >= 1 { item.layer.removeFromSuperlayer(); continue }
                } else if item.enter > c.enter + 0.001 {
                    let u = Motion.easeOut(seg(now, item.enter + g.statusTextInDelay, item.enter + g.statusTextInDelay + g.statusTextIn))
                    opacity = u
                    drift = CGFloat((1 - u) * g.statusTextDrift)
                    blur = (1 - u) * g.statusTextBlur
                }
            }
            let r = flip.rect(CGRect(x: left + t.origin.x - 4, y: top + t.origin.y - 4 + drift, width: item.sprite.size.width, height: item.sprite.size.height))
            item.layer.contents = item.sprite.image(blur: blur, max: max(g.statusTextBlur, 0.001))
            item.layer.bounds = CGRect(origin: .zero, size: r.size)
            item.layer.position = r.origin
            item.layer.opacity = Float(opacity)
            keep.append(item)
        }
        c.texts = keep
    }

    // MARK: 命中、输入框、快照

    func hitTest(_ point: CGPoint) -> BarHit {
        guard let target, targetRect != .zero else { return .outside }
        guard ShapePath.roundedRect(targetRect, radius: target.radius).contains(point) else { return .outside }
        let local = CGPoint(x: point.x - targetRect.minX, y: point.y - targetRect.minY)
        return target.buttons.first { $0.area.contains(local) }.map { .action($0.action) } ?? .background
    }

    func actionFrames() -> [(action: BarAction, frame: CGRect)] {
        guard let target else { return [] }
        return target.hits.map { ($0.action, $0.frame.offsetBy(dx: targetRect.minX, dy: targetRect.minY)) }
    }

    func showCaption(_ caption: CaptionModel?, interval: Double) {
        guard caption != self.caption else { return }
        self.caption = caption
        captionInterval = interval
        if let caption {
            bubbleWords.set(caption)
            bubbleShown = nil
            // 新冒出来的气泡一开始就是该有的大小；一句话往后长的，下面慢慢撑开。
            if bubbleVisible == 0 { bubbleSize = bubbleWords.size }
        }
        ensureClock(animating: true)
    }

    /// 胶囊下方的气泡：跟着胶囊的下边走（变形期间也贴着），淡入淡出。
    private func applyHanging(now: Double, flip: Flipper) {
        let y = shownRect.maxY + CGFloat(g.hangGap)
        // 气泡：逐字出现，最后一个字出现 4 秒后由状态机收起；来了新的话，旧的立刻让位。
        let wantBubble = caption != nil
        bubbleVisible += ((wantBubble ? 1 : 0) - bubbleVisible) * (reducedMotion ? 1.0 : 1.0 / 7)
        if abs(bubbleVisible - (wantBubble ? 1 : 0)) < 0.01 { bubbleVisible = wantBubble ? 1 : 0 }
        if bubbleVisible > 0, bubbleWords.size != .zero {
            let want = bubbleWords.size, k = reducedMotion ? 1.0 : 1.0 / 6
            bubbleSize.width += (want.width - bubbleSize.width) * k
            bubbleSize.height += (want.height - bubbleSize.height) * k
            if !isBubbleGrowing { bubbleSize = want }
            let rect = CGRect(x: bubbleLeft(under: shownRect, width: bubbleSize.width), y: y + CGFloat((1 - bubbleVisible) * 6), width: bubbleSize.width, height: bubbleSize.height)
            bubbleGlass.setShape(rect, radius: min(rect.height / 2, CGFloat(g.bubbleRadius)))
            bubbleGlass.alphaValue = CGFloat(bubbleVisible)
            if let caption {
                let visible = caption.visibleCount(at: now, interval: captionInterval)
                bubbleWords.follow(visible: visible, at: now, reducedMotion: reducedMotion)
                if visible != bubbleShown || bubbleWords.isScrolling(at: now) || !bubbleSettled {
                    bubbleSettled = !bubbleWords.isScrolling(at: now)
                    bubbleShown = visible
                    let scale = root.window?.backingScaleFactor ?? 2
                    bubbleText.contentsScale = scale
                    bubbleText.contents = bubbleWords.image(visible: visible, at: now, scale: scale)
                    bubbleTextSize = want
                }
            }
            // 字跟着气泡的左上角走，不跟着拉伸。
            bubbleText.frame = flip.rect(CGRect(origin: rect.origin, size: bubbleTextSize))
            bubbleText.opacity = Float(bubbleVisible)
        } else {
            bubbleGlass.alphaValue = 0
            bubbleText.opacity = 0
            if !wantBubble {
                bubbleText.contents = nil
                bubbleShown = nil
            }
        }
    }
    /// 气泡居中挂在胶囊下面；小胶囊在屏幕角上时往里挪，不伸出胶囊最宽时占的那一段。
    private func bubbleLeft(under capsule: CGRect, width: CGFloat) -> CGFloat {
        let middle = capsule.midX - width / 2, side = (root.bounds.width - g.askSize.width) / 2
        guard side > 0, width <= g.askSize.width else { return middle.rounded() }
        return min(max(middle, side), root.bounds.width - side - width).rounded()
    }

    func captionRect(below capsule: CGRect) -> CGRect? {
        guard caption != nil, bubbleWords.size != .zero else { return nil }
        let size = bubbleWords.size
        return CGRect(x: bubbleLeft(under: capsule, width: size.width), y: capsule.maxY + g.hangGap, width: size.width, height: size.height)
    }

    /// 气泡里画出来的是打到第几个字、按多大画的；滚完之后还要再画一次停住的样子。
    private var bubbleShown: Int?
    private var bubbleTextSize: CGSize = .zero
    private var bubbleSettled = true
    private var isBubbleGrowing: Bool {
        abs(bubbleWords.size.width - bubbleSize.width) > 0.5 || abs(bubbleWords.size.height - bubbleSize.height) > 0.5
    }

    func layoutInput(_ field: NSTextField) -> CGRect? {
        inputField = field
        guard let target, let rect = target.input else { return nil }
        field.font = target.inputFont
        field.textColor = g.ink.nsColor
        if let placeholder = target.placeholder {
            field.placeholderAttributedString = NSAttributedString(string: placeholder, attributes: [
                .font: NSFont.systemFont(ofSize: g.askFont.size, weight: .medium), .foregroundColor: g.ink3.nsColor,
            ])
        }
        lastInputChange = time()
        // NSTextField 的文字基线比 Core Text 的行盒稍高，往下挪 1pt 和设计对齐。
        return rect.offsetBy(dx: targetRect.minX - 2, dy: targetRect.minY + 1)
    }

    /// 离屏取一帧：把胶囊里的内容在某一刻的样子画进位图（翻转坐标，和 view 一样大）。
    /// 走的是真界面那条路，同样的图层、同样的逐帧更新，只是不等显示器的回调；玻璃由调用方先画好。连环图和测试用。
    func drawFrame(at now: Double, in ctx: CGContext) {
        applyFrame(now)
        ctx.saveGState()
        // 图层的坐标朝上。
        ctx.translateBy(x: 0, y: root.bounds.height)
        ctx.scaleBy(x: 1, y: -1)
        contentRoot.render(in: ctx)
        ctx.restoreGState()
    }

    func reset() {
        for content in leaving + [current].compactMap({ $0 }) { content.remove() }
        for button in retired { button.root.removeFromSuperlayer() }
        (leaving, retired) = ([], [])
        (current, scene, target, geometry, sheenStart) = (nil, nil, nil, nil, nil)
        (targetRect, shownRect) = (.zero, .zero)
        (checkedAt, uncheckedAt) = (nil, nil)
        if caption == nil { bubbleVisible = 0 }
    }

    /// 离屏用：没有显示器的回调，由调用方一帧一帧地推着走。
    func advance(to now: Double) { tick(now) }

    /// 你说的那一行现在挂着的图，和一共有几行（换句的时候是两行）。动画放完以后图一直是同一张。测试看这两个。
    var bubbleImage: CGImage? { bubbleText.contents.map { $0 as! CGImage } }
    /// 气泡（玻璃）和里面那张字图各多大。
    var bubbleSizes: (glass: CGSize, words: CGSize) { (bubbleSize, bubbleText.frame.size) }
    var talkImage: CGImage? { current?.talkRows.last?.layer.contents.map { $0 as! CGImage } }
    var talkRowCount: Int { current?.talkRows.count ?? 0 }

    /// 离屏用：给胶囊一块地方（不进窗口就没有人替它排版），时间听调用方的。
    func prepareOffscreen(size: CGSize, time: @escaping () -> Double) {
        self.time = time
        started = time()
        root.frame = CGRect(origin: .zero, size: size)
        layoutViews()
        // 内容的图层单独拿出来：留在翻转的视图下面，render(in:) 会把图也跟着翻过来。
        contentRoot.removeFromSuperlayer()
    }

    func drawSnapshot(_ scene: BarScene, in ctx: CGContext, capsule: CGRect, time: Double, backdrop: CGImage?, scale: CGFloat) {
        let l = engine.layout(scene)
        let rect = CGRect(origin: capsule.origin, size: l.size)
        let warm = scene.kind == .confirming || scene.kind == .failed || scene.kind == .voiceFailed
        let form = GlassBarLayoutEngine.form(of: scene)
        let breathe = GlassMotion.breathe(time, period: g.breathePeriod)
        // 胶囊背后的光。
        if form != .idle, form != .ear {
            let haloRect = CGRect(x: rect.midX - rect.width * g.haloScaleX / 2, y: rect.midY - rect.height * g.haloScaleY / 2 + g.haloOffsetY,
                                  width: rect.width * g.haloScaleX, height: rect.height * g.haloScaleY)
            let opacity = warm ? g.haloWarmOpacity + g.haloWarmBreathe * breathe : g.haloOpacity + g.haloBreathe * breathe
            GlassPaint.blurredConic(ctx, path: ShapePath.roundedRect(haloRect, radius: min(haloRect.height / 2, g.radiusCap)),
                                    stops: warm ? g.warmGlowStops : g.glowStops, angle: GlassPaint.cssAngle(time * g.degreesPerSecond),
                                    blur: g.haloBlur, opacity: opacity, scale: scale)
        }
        if theme.material.kind == .opaque {
            // 减少透明度 / 增强对比度：不透明的浅色底，一圈细边。
            let path = ShapePath.roundedRect(rect, radius: l.radius)
            PaintKit.outerShadow(path, color: RGBA(36.0 / 255, 110.0 / 255, 140.0 / 255, 0.3), offsetY: 12, blur: 30, scale: scale, in: ctx)
            PaintKit.fill(path, theme.material.tint, in: ctx)
            PaintKit.stroke(ShapePath.roundedRect(rect.insetBy(dx: 0.5, dy: 0.5), radius: l.radius - 0.5), g.ink.withAlpha(0.18), width: 1, in: ctx)
        } else {
            GlassPaint.simulateGlass(ctx, rect: rect, radius: l.radius, backdrop: backdrop, backdropRect: ctx.boundingBoxOfClipPath, scale: scale, shine: form == .ear ? 0.5 : 1)
        }
        if let outline = theme.material.outline {
            // 增强对比度：一圈 1 点的墨青色描边（规格第 12 节）。
            PaintKit.stroke(ShapePath.roundedRect(rect.insetBy(dx: 0.5, dy: 0.5), radius: l.radius - 0.5), outline, width: 1, in: ctx)
        }
        ctx.saveGState()
        ctx.translateBy(x: rect.minX, y: rect.minY)
        var painter = GlassBarPainter(theme: theme)
        painter.levels = snapshotLevels
        painter.draw(l, part: .all, in: ctx, scale: scale, time: time, bead: true, ticked: scene.ticked)
        if let input = l.input {
            let text = scene.listening?.text ?? ""
            let line = text.isEmpty
                ? PaintKit.line(l.placeholder ?? "", font: NSFont.systemFont(ofSize: g.askFont.size, weight: .medium), color: g.ink3.cgColor, maxWidth: input.width)
                : PaintKit.line(text, font: g.askFont.nsFont, color: g.ink.cgColor, maxWidth: input.width)
            PaintKit.draw(line, at: input.origin, lineHeight: input.height, in: ctx)
            let caretX = input.minX + (text.isEmpty ? 0 : line.width) + 2
            PaintKit.fill(ShapePath.roundedRect(CGRect(x: caretX, y: input.midY - 12, width: 2.5, height: 24), radius: 1.25), g.aquaDeep, in: ctx)
        }
        ctx.restoreGState()
    }
}
