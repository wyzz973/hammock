import AppKit
import QuartzCore
import ShellCore

/// 胶囊那块面板临时挪开、变淡，换屏时的淡出淡入，和藏起来、再出来。面板平时在哪由 BarController 定；这里只从它歇着的地方
/// 加一段偏移，走完就停，不占逐帧的钟。平时（没在让路、没在换屏）一次都不碰面板的位置。
@MainActor final class BarStage {
    private let panel: NSWindow
    private var clock: FrameClock?
    /// 现在几点。测试换成自己的钟。
    var time: () -> Double = { CACurrentMediaTime() }
    var reducedMotion = false

    /// 变淡时多淡。
    static let faint = 0.35
    static let fadeOut = 0.12
    static let fadeIn = 0.25
    /// 藏起来淡没多久，回来淡出来多久。
    static let leaving = 0.25
    static let entering = 0.2

    private(set) var plan = CapsuleDodge.Plan()
    /// 挪开的时候，原来歇着的地方。
    private var home: NSRect?
    private var slide = GlideSpring(response: 0.3)
    private var veil = 1.0
    private var curtain = 1.0
    /// 换屏：淡没了以后要做的事。
    private var crossing: (() -> Void)?
    /// 藏起来了，或者正在淡没。
    private(set) var isAway = false
    /// 淡没、离开屏幕以后要做的事。
    private var gone: (() -> Void)?
    private var deadline: DispatchWorkItem?
    private var out = 0.16
    private var into = 0.22
    private var last: Double?

    init(panel: NSWindow) { self.panel = panel }

    /// 不让路的时候面板该在的地方。
    var rest: NSRect { home ?? panel.frame }

    /// 从歇着的地方挪开这么多、要不要变淡。同一个结果重复给没有关系。
    func dodge(_ next: CapsuleDodge.Plan) {
        guard next != plan else { return }
        plan = next
        if home == nil, next.shift != 0 { home = panel.frame }
        slide.target = Double(next.shift)
        wake()
    }

    /// 在原地淡没，做完 `change`（搬到另一块屏上）再淡出来。
    func cross(out: Double, into: Double, _ change: @escaping () -> Void) {
        self.out = out
        self.into = into
        crossing = change
        wake()
    }

    /// 藏起来：在原地淡没，离开屏幕，再做 `done`。
    func leave(_ done: @escaping () -> Void) {
        isAway = true
        gone = done
        out = Self.leaving
        wake()
        settleBy(Self.leaving)
    }

    /// 出来：回到屏幕上，在原地淡出来。还没淡没就叫回来的，从现在的深浅往回走。
    func enter() {
        isAway = false
        gone = nil
        into = Self.entering
        // 完全透明的窗口，显示器的回调可能不来：从看不出来的一点点开始。
        curtain = max(curtain, 0.08)
        apply()
        if !panel.isVisible { panel.orderFrontRegardless() }
        wake()
        settleBy(Self.entering)
    }

    /// 没有显示器的回调（锁了屏、显示器睡了）时到点也要到位：不能藏不掉，更不能叫不回来。
    private func settleBy(_ seconds: Double) {
        deadline?.cancel()
        let work = DispatchWorkItem { [weak self] in
            MainActor.assumeIsolated {
                guard let self, self.curtain != (self.isAway ? 0 : 1) || self.gone != nil else { return }
                self.finish()
            }
        }
        deadline = work
        DispatchQueue.main.asyncAfter(deadline: .now() + seconds + 0.5, execute: work)
    }

    /// 面板有了新的歇处（放到屏幕上、用户拖走了）：从那儿重新算。
    func settle() {
        home = nil
        slide.jump(to: 0)
        plan = CapsuleDodge.Plan()
        if veil != 1 { wake() }
    }

    private func wake() {
        // 看不见的时候没有显示器的回调，直接到位。
        guard panel.isVisible, let view = panel.contentView else { return finish() }
        if last == nil { last = time() }
        let clock = clock ?? FrameClock(host: view)
        self.clock = clock
        clock.run("stage") { [weak self] now in self?.step(now) ?? false }
    }

    private func finish() {
        if let change = crossing {
            crossing = nil
            change()
        }
        slide.jump(to: slide.target)
        veil = plan.faded ? Self.faint : 1
        curtain = isAway ? 0 : 1
        apply()
        depart()
    }

    private func depart() {
        guard let done = gone else { return }
        gone = nil
        panel.orderOut(nil)
        done()
    }

    /// 走一帧；返回还要不要接着走。
    @discardableResult func step(_ now: Double) -> Bool {
        let dt = min(0.05, max(0, now - (last ?? now)))
        last = now
        if reducedMotion { slide.jump(to: slide.target) } else if !slide.isSettled { slide.step(dt) }
        let goal = plan.faded ? Self.faint : 1
        veil = Self.approach(veil, goal, dt * (1 - Self.faint) / (goal < veil ? Self.fadeOut : Self.fadeIn))
        let open = crossing == nil && !isAway
        curtain = Self.approach(curtain, open ? 1 : 0, dt / (open ? into : out))
        if curtain <= 0, crossing != nil || gone != nil {
            panel.alphaValue = 0
            if let change = crossing {
                crossing = nil
                change()
            }
            depart()
        }
        apply()
        let busy = !slide.isSettled || veil != goal || curtain != (isAway ? 0 : 1)
        if !busy { last = nil }
        return busy
    }

    private static func approach(_ value: Double, _ goal: Double, _ step: Double) -> Double {
        value < goal ? min(goal, value + step) : max(goal, value - step)
    }

    private func apply() {
        if let home {
            let scale = panel.backingScaleFactor
            panel.setFrameOrigin(NSPoint(x: ((home.minX + slide.value) * scale).rounded() / scale, y: home.minY))
            if slide.isSettled, slide.value == 0 { self.home = nil }
        }
        let alpha = CGFloat(veil * Motion.easeInOut(curtain))
        if panel.alphaValue != alpha { panel.alphaValue = alpha }
    }
}
