import AppKit
import ShellCore

/// 一条不上屏的胶囊：按时间喂消息，再问它某一刻是什么样子。
/// 走的是真界面那条路（状态机 → 场景 → 绘制层的图层 → 逐帧更新），只有两处是替身：时间由脚本给，玻璃是模拟的。
/// 连环图、测试和量耗时都用它，不开窗口。
@MainActor final class OffscreenBar {
    static let size = CGSize(width: 600, height: 60)

    let renderer: GlassBarRenderer
    private(set) var model = ShellModel()
    private(set) var scene: BarScene?
    private let reducer: ShellReducer
    /// 走到了哪一刻。
    private(set) var clock = 0.0

    init(theme: Theme, reducedMotion: Bool = false, behavior: Behavior = .standard) {
        renderer = GlassBarRenderer(theme: theme)
        reducer = ShellReducer(behavior: behavior)
        renderer.reducedMotion = reducedMotion
        renderer.prepareOffscreen(size: Self.size) { [weak self] in self?.clock ?? 0 }
    }

    /// 收到一条消息、点了一下，或者计时器到点。时间写在事件里，没写的算在上一次的时刻。
    func send(_ event: ShellEvent) {
        advance(to: event.time ?? clock)
        _ = reducer.reduce(&model, event)
        show(BarSceneBuilder.build(model, now: clock, behavior: reducer.behavior))
        renderer.showCaption(model.caption, interval: reducer.behavior.captionCharInterval)
    }

    /// 和 ShellController.render() 一样：没变就不动，同一种形态、同样大小就原地更新，否则变形。
    private func show(_ next: BarScene) {
        guard next != scene else { return }
        let size = renderer.capsuleSize(for: next)
        let still = scene.map { $0.kind == next.kind && renderer.capsuleSize(for: $0) == size } ?? true
        let rect = CGRect(x: (Self.size.width - size.width) / 2, y: 0, width: size.width, height: size.height)
        renderer.show(next, in: rect, transition: still ? .none : .morph)
        scene = next
    }

    /// 走到 `t`。中间的时间也照每秒 60 帧走过来，和真界面一样：变形走完，换掉的内容拿掉。
    func advance(to t: Double) {
        while clock + 1.0 / 60 < t {
            clock += 1.0 / 60
            if scene != nil { renderer.advance(to: clock) }
        }
        clock = max(clock, t)
    }

    /// 把 `t` 那一刻的样子画进来（翻转坐标，左上角是原点）。
    func draw(at t: Double, in ctx: CGContext) {
        advance(to: t)
        renderer.drawFrame(at: clock, in: ctx)
    }
}
