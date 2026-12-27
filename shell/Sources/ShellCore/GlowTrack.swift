import CoreGraphics
import Foundation

/// 真鼠标的光这一刻该画成什么样。位置都是屏幕点坐标（y 向下）。
public struct GlowFrame: Sendable, Equatable {
    public struct Ghost: Sendable, Equatable {
        public var point: CGPoint
        public var opacity: Double

        public init(point: CGPoint, opacity: Double) {
            self.point = point
            self.opacity = opacity
        }
    }

    public struct Ripple: Sendable, Equatable {
        public var center: CGPoint
        /// 走到几成，0…1。
        public var progress: Double

        public init(center: CGPoint, progress: Double) {
            self.center = center
            self.progress = progress
        }
    }

    public var center: CGPoint
    /// 整团多亮，0…1。
    public var level: Double
    /// 整团多大：按下时缩小。
    public var scale: Double
    /// 外面那圈环另外再乘多大：打字时一呼一吸。
    public var ring: Double
    /// 身后的光影，由近到远。
    public var trail: [Ghost]
    public var ripples: [Ripple]
    /// 流光转到多少度。
    public var degrees: Double

    public init(center: CGPoint, level: Double = 1, scale: Double = 1, ring: Double = 1, trail: [Ghost] = [], ripples: [Ripple] = [], degrees: Double = 0) {
        self.center = center
        self.level = level
        self.scale = scale
        self.ring = ring
        self.trail = trail
        self.ripples = ripples
        self.degrees = degrees
    }
}

/// 跟着真鼠标的光。它动手时（pointer 消息）亮起来，位置每一帧用真鼠标的，不自己算路线；
/// 两步之间暗一点歇着，环也停住，这时一帧都不用画；停手、让出、或者用户自己动了鼠标就熄掉。
/// 只是规则：时间和鼠标位置由调用方喂进来，所以测试不用碰真的鼠标。
public struct GlowTrack: Sendable {
    public var style: GlassStyle
    public var reducedMotion = false

    /// 亮着（正在熄的不算）。
    public private(set) var isLit = false
    private var gesture = PointerGesture.move
    private var pressAt = 0.0
    private var arriveAt = 0.0
    private var pressed = false
    private var releasedAt: Double?
    private var ripples: [(center: CGPoint, at: Double)] = []
    private var typingAt: Double?
    private var typing = 0.0
    private var level = 0.0
    private var last: Double?
    /// 最近一小段时间里真鼠标在哪：光影从这里取。
    private var history: [(at: Double, point: CGPoint)] = []
    /// 鼠标停稳的地方。停稳以后再走开，就是用户在动。
    private var settled: CGPoint?
    private var stillSince: Double?
    /// 流光转到哪了、现在转多快（0…1）。
    private var degrees = 0.0
    private var spin = 0.0
    /// 还要不要接着一帧一帧地画。歇着、停住了，就等下一条消息或者鼠标再动。
    public private(set) var needsFrames = false

    /// 停稳之后挪开这么远才算用户在动：碰一下桌子不算。
    static let nudge: CGFloat = 4

    private var ink: InkStyle { style.screenInk }

    public init(style: GlassStyle) { self.style = style }

    /// 它要用真鼠标做一下什么。
    public mutating func begin(_ p: RealPointer, at now: Double) {
        if !isLit, level == 0 {
            history = []
            last = nil
        }
        isLit = true
        needsFrames = true
        gesture = p.gesture
        arriveAt = now + max(0, p.seconds)
        pressAt = max(now + style.tapLead, arriveAt)
        pressed = false
        releasedAt = nil
        settled = nil
        stillSince = nil
        typingAt = p.gesture == .type ? now : nil
    }

    /// 停手、让出。
    public mutating func end(at now: Double) {
        if isLit { needsFrames = true }
        isLit = false
    }

    /// 这一刻该画的样子；nil 是已经熄了，不用再画。`agentMoving`：鼠标这会儿是它在动，不是用户。
    public mutating func frame(at now: Double, mouse: CGPoint, agentMoving: Bool = false) -> GlowFrame? {
        let dt = last.map { min(0.1, max(0, now - $0)) } ?? 1.0 / 60
        last = now
        history.append((now, mouse))
        let keep = style.ghostInterval * Double(style.ghostCount) + 0.03
        history.removeAll { now - $0.at > keep }
        if isLit { watchHand(now, mouse, agentMoving) }

        let resting = isLit && now > arriveAt + ink.glowLinger && settled != nil && typingAt == nil
        let goal = !isLit ? 0 : resting ? ink.glowRest : 1
        let speed = goal == 0 ? 1 / ink.glowFadeOut : goal > level ? 1 / ink.glowFadeIn : 1 / ink.glowCalm
        level = level < goal ? min(goal, level + dt * speed) : max(goal, level - dt * speed)
        ripples.removeAll { now - $0.at >= style.rippleDuration }
        guard level > 0.001 || isLit || !ripples.isEmpty else {
            history = []
            needsFrames = false
            return nil
        }
        // 环的呼吸淡入淡出，换动作时不跳。
        let wantsTyping = typingAt != nil && !reducedMotion ? 1.0 : 0
        typing += max(-dt / 0.2, min(dt / 0.2, wantsTyping - typing))
        let swell = ink.typingSwell * typing * sin(2 * .pi * (now - (typingAt ?? 0)) / ink.typingPeriod)
        spin = resting ? max(0, spin - dt / ink.glowCalm) : 1
        guard !reducedMotion else {
            needsFrames = !resting || level != goal
            return GlowFrame(center: mouse, level: level)
        }
        degrees = (degrees + dt * style.degreesPerSecond * spin).truncatingRemainder(dividingBy: 360)
        needsFrames = !resting || level != goal || spin > 0 || typing > 0 || !ripples.isEmpty
        return GlowFrame(center: mouse, level: level, scale: scale(now), ring: 1 + swell, trail: trail(now, mouse),
                         ripples: ripples.map { GlowFrame.Ripple(center: $0.center, progress: (now - $0.at) / style.rippleDuration) }, degrees: degrees)
    }

    /// 到没到、按没按、是不是用户自己在动。
    private mutating func watchHand(_ now: Double, _ mouse: CGPoint, _ agentMoving: Bool) {
        if !pressed, now >= pressAt - 1e-6 {
            pressed = true
            if gesture == .click || gesture == .drag {
                if !reducedMotion { ripples.append((mouse, now)) }
                if gesture == .click { releasedAt = now }
            }
        }
        if let place = settled {
            guard hypot(mouse.x - place.x, mouse.y - place.y) > Self.nudge else { return }
            guard agentMoving else { isLit = false; return }
            settled = nil
            stillSince = nil
        }
        guard now >= arriveAt, let previous = history.dropLast().last?.point else { return }
        guard hypot(mouse.x - previous.x, mouse.y - previous.y) < 0.5 else {
            stillSince = nil
            return
        }
        let since = stillSince ?? now
        stillSince = since
        // 拖动时先按住、再走到头：按住的那一下停顿不算到头，多等一会儿。
        guard now - since >= (gesture == .drag ? 0.2 : 0.08), gesture != .drag || now - pressAt > 0.4 else { return }
        settled = mouse
        if gesture == .drag, releasedAt == nil { releasedAt = now }
    }

    /// 按下前一点点开始缩，按下时最小，松开后弹回来。
    private func scale(_ now: Double) -> Double {
        guard gesture == .click || gesture == .drag else { return 1 }
        let small = style.pressScale
        if let releasedAt, now >= releasedAt { return small + (1 - small) * Motion.easeOut(min(1, (now - releasedAt) / style.tapTail)) }
        guard now > pressAt - style.tapLead else { return 1 }
        return 1 - (1 - small) * Motion.easeOut(min(1, (now - pressAt + style.tapLead) / style.tapLead))
    }

    private func trail(_ now: Double, _ mouse: CGPoint) -> [GlowFrame.Ghost] {
        (1...max(1, style.ghostCount)).compactMap { k in
            let at = now - Double(k) * style.ghostInterval
            guard let after = history.firstIndex(where: { $0.at >= at }), after > 0 else { return nil }
            let a = history[after - 1], b = history[after], t = CGFloat((at - a.at) / max(1e-6, b.at - a.at))
            let p = CGPoint(x: a.point.x + (b.point.x - a.point.x) * t, y: a.point.y + (b.point.y - a.point.y) * t)
            // 挨着鼠标的时候叠在一起会显得脏，离开一点才显出来。
            let apart = min(1, Double(hypot(p.x - mouse.x, p.y - mouse.y)) / (Double(k) * 4))
            let opacity = (style.ghostOpacity - Double(k - 1) * style.ghostStep) * apart
            return opacity > 0.01 ? GlowFrame.Ghost(point: p, opacity: opacity) : nil
        }
    }
}
