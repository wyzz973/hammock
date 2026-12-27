import AppKit
import ShellCore

// 绘制层的接口。机制层（面板、层级、点击穿透、拖动吸附、键盘、无障碍）只通过这些接口和外观打交道；
// 换外观只换实现这些接口的类和 Theme 数据，状态机和机制都不用动。实现在 Render/Glass。

enum BarTransition: Equatable {
    case none
    /// 胶囊第一次出现：缩放加淡入。
    case appear
    /// 在状态之间变形。
    case morph
}

enum BarHit: Equatable {
    case outside
    case background
    case action(BarAction)
}

/// 胶囊的绘制。
@MainActor protocol BarRenderer: AnyObject {
    /// 放进面板内容视图、铺满窗口的视图（翻转坐标）。
    var view: NSView { get }
    var theme: Theme { get set }
    var reducedMotion: Bool { get set }
    /// 键盘在按钮间切换时，焦点在哪个按钮上（绘制焦点环）。
    var focusedAction: BarAction? { get set }
    /// 这个场景要多大的胶囊。
    func capsuleSize(for scene: BarScene) -> CGSize
    /// 显示场景，胶囊落在 `rect`（view 坐标）。
    func show(_ scene: BarScene, in rect: CGRect, transition: BarTransition)
    /// 胶囊收起来了：手上的样子丢掉，下次出来直接是新的，不从旧的变过去。
    func reset()
    /// 点击穿透用：这一点在胶囊外、胶囊背景上，还是某个按钮上。
    func hitTest(_ point: CGPoint) -> BarHit
    /// 各按钮的位置（view 坐标），给无障碍元素用。
    func actionFrames() -> [(action: BarAction, frame: CGRect)]
    /// 聆听时输入框该放在哪、长什么样。返回 nil 表示这个场景没有输入框。
    func layoutInput(_ field: NSTextField) -> CGRect?
    /// 快照：把场景静态地画进 context（翻转坐标），`backdrop` 是胶囊后面的画面，用来模拟模糊材质。
    func drawSnapshot(_ scene: BarScene, in ctx: CGContext, capsule: CGRect, time: Double, backdrop: CGImage?, scale: CGFloat)
    /// 预先把下一次多半要显示的场景画好（召唤要在 80 毫秒内上屏，输入框那一帧不该在关键路径上现画）。
    func prewarm(_ scene: BarScene)
    /// 它说的话：胶囊下方 8 处的气泡，逐字出现。nil 表示收起。时间和 Clock.now 同一个基准。
    func showCaption(_ caption: CaptionModel?, interval: Double)
    /// 对话的音量（你的、它的，0 到 1，每秒最多 30 次）：只驱动光珠和麦克风音量弧的动画，不能因此重新排版或重画胶囊。
    /// 快照前调用它，快照就按这份音量画。
    func setVoiceLevel(input: Double, output: Double)
    /// 胶囊落在 `capsule`（view 坐标）时，字幕占哪一块；没有字幕是 nil。
    func captionRect(below capsule: CGRect) -> CGRect?
}

/// 减少动态效果时，流光不转、不呼吸，开始和完成也不闪；点击不出涟漪，光标原地出现、原地消失。
@MainActor enum MotionPreference {
    static var reduced: () -> Bool = { false }
}

/// 屏幕边缘流光的状态：执行期间冷色，等你确认时暖色。
enum AmbientMode: Equatable {
    case off, cool, warm
}

/// 每块屏幕一个的边缘流光层。
@MainActor protocol AmbientVisuals: AnyObject {
    var layer: CALayer { get }
    var theme: Theme { get set }
    func attach(to view: NSView)
    func update(bounds: CGRect, scale: CGFloat)
    func setMode(_ mode: AmbientMode)
    /// 开始执行和完成时亮一下。
    func flash()
    /// 它在看这块屏幕（对话开着、屏幕钮是“在看”）：四边一圈很淡的静止流光，和动手时那圈是同一个东西的两档亮度，
    /// 两档同时有时以更亮的为准；事情做完回到淡的这一档，不熄灭。
    func setWatching(_ watching: Bool)
    /// 动手时那一档有多亮。
    func setStrength(_ strength: Double)
    /// 光完全熄灭、不再需要逐帧画的时候调用（面板可以收起来）。
    var onIdle: (() -> Void)? { get set }
}

/// 换外观的唯一入口。现在的是玻璃胶囊加流光。
@MainActor enum Appearance {
    static let defaultTheme: Theme = .standard

    static func makeBarRenderer(theme: Theme) -> BarRenderer { GlassBarRenderer(theme: theme) }

    static func makeAmbientVisuals(theme: Theme) -> AmbientVisuals { GlassAmbientVisuals(theme: theme) }
}
