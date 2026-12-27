import SwiftUI

/// 一扇窗里，回车按哪个、Esc 按哪个。按钮出现时自己登记，按不了或者走了就撤掉；后登记的在上面，所以小窗开着时归小窗。
@MainActor
public final class WindowKeys {
    public enum Slot: Sendable { case go, cancel }

    private var held: [(owner: ObjectIdentifier, slot: Slot, press: () -> Void)] = []

    public init() {}

    func hold(_ slot: Slot, by owner: AnyObject, _ press: @escaping () -> Void) {
        drop(owner)
        held.append((ObjectIdentifier(owner), slot, press))
    }

    func drop(_ owner: AnyObject) { held.removeAll { $0.owner == ObjectIdentifier(owner) } }

    /// 有按钮接着就按它。false：没人接。
    @discardableResult public func press(_ slot: Slot) -> Bool {
        guard let top = held.last(where: { $0.slot == slot }) else { return false }
        top.press()
        return true
    }
}

extension EnvironmentValues {
    @Entry public var windowKeys: WindowKeys?
    /// 上面盖着小窗：按不了，可样子照旧，不跟着变灰。
    @Entry var covered = false
    /// 该画成按不了的样子。
    var faded: Bool { !isEnabled && !covered }
    /// 正按着哪个 Press、鼠标在不在上面。只有 Press 填，给它里面的样子看。
    @Entry fileprivate var touch = Touch()
}

/// 手现在在它身上的哪一步。
public struct Touch: Equatable, Sendable {
    public var hover = false
    public var down = false
    /// 键盘走到了这儿，画着焦点圈。只有 Press 会说。
    public var focus = false
}

/// 能按的东西都包着它：点一下，或者 Tab 走到了按空格、回车。长相由外面给。
///
/// 系统缺省时 Tab 只停输入框，停不到按钮；引导和设置要能只用键盘走完，所以自己收焦点、自己画焦点圈。
public struct Press<Face: View, Outline: InsettableShape>: View {
    private let outline: Outline
    private let gap: CGFloat
    private let slot: WindowKeys.Slot?
    private let enter: Bool
    private let action: () -> Void
    private let face: (Touch) -> Face
    @Environment(\.isEnabled) private var enabled
    @Environment(\.windowKeys) private var keys
    @State private var hover = false
    @State private var struck = false
    @State private var focus = false
    @State private var latest = Latest()

    /// outline：焦点圈沿着什么形状画。gap：圈离多远，外面已经有一圈边的要让开它。slot：回车（go）或 Esc（cancel）按的就是它。
    /// enter：Tab 走到了，回车也按它；勾一下、不往下走的给 false，把回车留给往下走的按钮。
    public init(in outline: Outline, gap: CGFloat = 2, slot: WindowKeys.Slot? = nil, enter: Bool = true, action: @escaping () -> Void, @ViewBuilder face: @escaping (Touch) -> Face) {
        self.outline = outline
        self.gap = gap
        self.slot = slot
        self.enter = enter
        self.action = action
        self.face = face
    }

    public var body: some View {
        let _ = (latest.action = action)
        ZStack {
            Button(action: action) { Drawn(face: face) }
                .buttonStyle(Feel(hover: hover, struck: struck, focus: focus))
                .focusable(false)
        }
        .onHover { hover = $0 }
        .focusStop(in: outline, gap: gap) { focus = $0 }
        .onKeyPress(keys: enter ? [.space, .return] : [.space], phases: .down) { _ in strike() }
        .onAppear(perform: register)
        .onDisappear { keys?.drop(latest) }
        .onChange(of: enabled) { register() }
    }

    /// 用键盘按的，也让它陷下去一下，看得出按到了。
    private func strike() -> KeyPress.Result {
        guard enabled else { return .ignored }
        struck = true
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.12) { struck = false }
        action()
        return .handled
    }

    private func register() {
        guard let slot, let keys else { return }
        if enabled { keys.hold(slot, by: latest) { [latest] in latest.action() } } else { keys.drop(latest) }
    }

    /// 登记出去的是它，不是当时那个闭包：界面更新以后按下去的总是最新的。
    private final class Latest { var action: () -> Void = {} }

    private struct Drawn: View {
        let face: (Touch) -> Face
        @Environment(\.touch) private var touch
        var body: some View { face(touch) }
    }

    private struct Feel: ButtonStyle {
        let hover: Bool, struck: Bool, focus: Bool
        func makeBody(configuration: Configuration) -> some View {
            configuration.label
                .environment(\.touch, Touch(hover: hover, down: configuration.isPressed || struck, focus: focus))
                .contentShape(Rectangle())
        }
    }
}

extension View {
    /// 它自己的原因按不了：上面盖着小窗的时候也照旧灰着。用 disabled 的，小窗一开会亮回来。
    func off(_ off: Bool) -> some View {
        disabled(off).transformEnvironment(\.covered) { if off { $0 = false } }
    }

    /// 让 Tab 停在这儿，并画焦点圈。鼠标点出来的焦点不画圈，和系统一样。changed：圈画上了、收走了。
    func focusStop(in outline: some InsettableShape, gap: CGFloat = 2, changed: @escaping (Bool) -> Void = { _ in }) -> some View { modifier(FocusStop(outline: outline, gap: gap, changed: changed)) }
}

private struct FocusStop<Outline: InsettableShape>: ViewModifier {
    let outline: Outline, gap: CGFloat
    let changed: (Bool) -> Void
    @FocusState private var focused: Bool
    @State private var shown = false
    @Environment(\.isEnabled) private var enabled

    func body(content: Content) -> some View {
        content
            .focusable(enabled)
            .focused($focused)
            .focusEffectDisabled()
            .overlay { if shown { FocusRing(outline: outline, gap: gap) } }
            .onChange(of: focused) { shown = focused && !FocusRing<Outline>.byMouse }
            .onChange(of: shown) { changed(shown) }
    }
}

struct FocusRing<Outline: InsettableShape>: View {
    let outline: Outline
    var gap: CGFloat = 2
    @Environment(\.look) private var look

    static var byMouse: Bool {
        switch NSApp?.currentEvent?.type {
        case .leftMouseDown, .leftMouseUp, .leftMouseDragged: true
        default: false
        }
    }

    var body: some View {
        let width: CGFloat = look.strong ? 3 : 2
        outline.inset(by: -gap - width / 2).stroke(Dye.aquaDeep, lineWidth: width).background(Reveal(ring: true)).allowsHitTesting(false).accessibilityHidden(true)
    }
}

extension View {
    /// 他点了一下才冒出来的话：字放大了，可能在一页的外面，滚过去让他看见。words：在原处换着说的，换一句滚一次。
    func revealed(_ words: String = "") -> some View { background(Reveal(ring: false).id(words)) }
}

/// 冒出来的地方不在眼前，就把那一页滚过去：SwiftUI 自己不滚，焦点圈画在窗口外面就等于看不见。
private struct Reveal: NSViewRepresentable {
    let ring: Bool
    func makeNSView(context: Context) -> Shown { ring ? Spot() : Shown() }
    func updateNSView(_ view: Shown, context: Context) {}

    /// 焦点圈的那一个。测试照它找焦点在哪儿。
    final class Spot: Shown {}

    class Shown: NSView {
        override func viewDidMoveToWindow() {
            super.viewDidMoveToWindow()
            guard enclosingScrollView != nil else { return }
            DispatchQueue.main.async { [weak self] in // 这会儿还没排好位置
                NSAnimationContext.runAnimationGroup {
                    $0.duration = 0.2
                    $0.allowsImplicitAnimation = true
                    if let self { self.scrollToVisible(self.bounds.insetBy(dx: 0, dy: -30)) }
                }
            }
        }
    }
}
