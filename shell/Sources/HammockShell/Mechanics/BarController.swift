import AppKit
import ShellCore

// 胶囊的机制，和外观无关：
// - 不激活自己的应用、不出现在程序坞；所有桌面可见，全屏应用上方也可见。
// - 平时不拿键盘；聆听和确认时拿键盘（不激活应用，原窗口保持前台），用完把键盘还回去。
// - 胶囊以外的透明区域点击穿透；只有鼠标在胶囊上时才接收鼠标。
// - 可以拖到屏幕上边缘的左、中、右，松手吸附，位置记住。
// - 点“⋯”、右键、按住 Control 点，弹系统菜单。菜单不激活应用，前台还是原来那个。
// - 藏起来就是面板离开屏幕；叫回来时直接是那一刻的样子。
// - 所有按钮可以用键盘操作（拿到键盘时 ⇥ 切换焦点，空格或回车按下；正在打字时 ⇧⇥ 走到钮上，esc 回来接着打），都有读屏名称。
//   只有图标的钮，鼠标停在上面有悬停提示。

@MainActor final class BarPanel: NSPanel {
    /// 只在需要键盘时允许成为 key window。
    var allowsKey = false
    var onKeyDown: ((NSEvent) -> Bool)?

    override var canBecomeKey: Bool { allowsKey }
    override var canBecomeMain: Bool { false }
    override func constrainFrameRect(_ frameRect: NSRect, to screen: NSScreen?) -> NSRect { frameRect }

    override func sendEvent(_ event: NSEvent) {
        if event.type == .keyDown, let handler = onKeyDown, firstResponder is BarRootView || firstResponder === self, handler(event) {
            return
        }
        super.sendEvent(event)
    }

    override func cancelOperation(_ sender: Any?) {
        if let handler = onKeyDown, let esc = NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: [], timestamp: 0, windowNumber: windowNumber,
                                                              context: nil, characters: "\u{1B}", charactersIgnoringModifiers: "\u{1B}", isARepeat: false, keyCode: Shortcut.escape) {
            _ = handler(esc)
        }
    }

    static func make() -> BarPanel {
        let panel = BarPanel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = false
        panel.level = .statusBar
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
        panel.hidesOnDeactivate = false
        panel.isReleasedWhenClosed = false
        panel.isMovableByWindowBackground = false
        panel.becomesKeyOnlyIfNeeded = false
        panel.worksWhenModal = true
        panel.animationBehavior = .none
        panel.sharingType = .readOnly  // 用户自己录屏时看得见；发给模型的截图由驱动按 hello 里的窗口编号显式排除（规格第 13 节）
        panel.ignoresMouseEvents = true
        // 外壳从来不是前台应用；不开这个，悬停提示不会出来。
        panel.allowsToolTipsWhenApplicationIsInactive = true
        return panel
    }
}

/// 聆听时的输入框。回车、esc、⇥ 交给胶囊；输入法正在组字时这些键留给输入法。
@MainActor final class BarInputField: NSTextField {
    override var acceptsFirstResponder: Bool { true }
    /// 键盘焦点到了输入框里。
    var onFocus: (() -> Void)?

    override func becomeFirstResponder() -> Bool {
        let took = super.becomeFirstResponder()
        if took { onFocus?() }
        return took
    }

    static func make() -> BarInputField {
        let field = BarInputField()
        field.isBezeled = false
        field.isBordered = false
        field.drawsBackground = false
        field.focusRingType = .none
        field.lineBreakMode = .byTruncatingHead
        field.usesSingleLineMode = true
        field.cell?.isScrollable = true
        field.cell?.wraps = false
        field.isHidden = true
        field.setAccessibilityLabel(Copy.inputLabel)
        return field
    }

    /// ⌘V、⌘C、⌘X、⌘A、⌘Z、⇧⌘Z。别的应用里是主菜单的“编辑”菜单把这些键交给输入框；外壳没有主菜单，得自己接。
    /// 只在正在输入时接。输入法正在组字时不拦：组到一半的字归它。
    override func performKeyEquivalent(with event: NSEvent) -> Bool {
        guard event.type == .keyDown, let editor = currentEditor() as? NSTextView, !editor.hasMarkedText(),
              let command = EditCommand(characters: event.characters, modifiers: Shortcut.modifiers(fromEventFlags: UInt64(event.modifierFlags.rawValue)))
        else { return super.performKeyEquivalent(with: event) }
        switch command {
        // 粘贴用系统自己的动作，不去读剪贴板：应用自己读剪贴板，新的系统会弹出来问。换行由单行的输入框变成空格。
        case .paste: editor.paste(self)
        // 没选中东西时不动：系统的复制这时会把剪贴板清空。
        case .copy: if editor.selectedRange().length > 0 { editor.copy(self) }
        case .cut: if editor.selectedRange().length > 0 { editor.cut(self) }
        case .selectAll: editor.selectAll(self)
        case .undo: if let undo = editor.undoManager, undo.canUndo { undo.undo(); editor.didChangeText() }
        // 撤销和重做以后系统不报“文字变了”，要补一声：回车发出去的是状态机记着的字。
        case .redo: if let undo = editor.undoManager, undo.canRedo { undo.redo(); editor.didChangeText() }
        }
        return true
    }
}

/// 面板的内容视图：接鼠标（点按钮、拖动、点击召唤），提供无障碍元素。
@MainActor final class BarRootView: NSView {
    weak var controller: BarController?
    override var isFlipped: Bool { true }
    override var acceptsFirstResponder: Bool { true }
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

    /// 文字区域上盖着的输入框。
    weak var inputArea: NSView?
    /// 文字区域上的点击现在归不归胶囊。胶囊没有键盘（面板不是 key window）时归胶囊：
    /// 那时输入框收不到按键，系统却仍会把点击交给它内部的编辑器，结果就是点了没有任何反应——
    /// 而文字区域占了大半个胶囊（它在等你回答时，看起来就是“点不动”）。
    /// 归胶囊之后，这次点击和点空白处一样：打开输入、把键盘拿回来；按住拖动照样能挪胶囊。
    var capsuleTakesInputClicks: (() -> Bool)?

    override func hitTest(_ point: NSPoint) -> NSView? {
        let hit = super.hitTest(point)
        guard let hit, let inputArea, hit === inputArea || hit.isDescendant(of: inputArea) else { return hit }
        return capsuleTakesInputClicks?() == true ? self : hit
    }

    override func mouseDown(with event: NSEvent) { controller?.mouseDown(event, at: convert(event.locationInWindow, from: nil)) }
    override func rightMouseDown(with event: NSEvent) { controller?.menuClick(event, at: convert(event.locationInWindow, from: nil)) }
    override func mouseDragged(with event: NSEvent) { controller?.mouseDragged(event) }
    override func mouseUp(with event: NSEvent) { controller?.mouseUp(event, at: convert(event.locationInWindow, from: nil)) }

    override func isAccessibilityElement() -> Bool { true }
    override func accessibilityRole() -> NSAccessibility.Role? { .group }
    override func accessibilityLabel() -> String? { controller?.scene?.accessibilityLabel }
    override func accessibilityChildren() -> [Any]? { controller?.accessibilityElements() }
    override func accessibilityPerformShowMenu() -> Bool {
        controller?.onMenu?(.accessibility)
        return controller != nil
    }
}

/// 按钮的无障碍元素：旁白的“按下”走 accessibilityPerformPress，按人手输入算（确认卡认它）。
/// 辅助功能的回调都在主线程上。
final class BarActionElement: NSAccessibilityElement, @unchecked Sendable {
    nonisolated(unsafe) var action: BarAction = .stop
    nonisolated(unsafe) var onPress: (@MainActor (BarAction) -> Void)?

    override func accessibilityPerformPress() -> Bool {
        let action = self.action
        let handler = onPress
        MainActor.assumeIsolated { handler?(action) }
        return true
    }
}

@MainActor final class BarController: NSObject, NSTextFieldDelegate, NSViewToolTipOwner {
    let panel = BarPanel.make()
    let root = BarRootView()
    let input = BarInputField.make()
    private(set) var renderer: BarRenderer
    private(set) var scene: BarScene?
    private(set) var anchor: BarAnchor
    private var screen: NSScreen?
    /// 正要换过去的那块屏幕（还在淡没）。
    private var heading: NSScreen?
    private var theme: Theme

    // 回调：交给 ShellController 变成状态机事件。
    var onAction: ((BarAction, InputOrigin) -> Void)?
    var onInputChanged: ((String) -> Void)?
    var onSubmit: (() -> Void)?
    var onCancel: (() -> Void)?
    var onToggleMode: (() -> Void)?
    var onAnchorChanged: ((BarAnchor) -> Void)?
    var onBackgroundClick: (() -> Void)?
    /// 胶囊拿着键盘时，用户点了别的窗口把键盘拿走了。
    var onFocusLost: (() -> Void)?
    /// 胶囊拿着键盘、不在输入框里时按了 esc（确认卡以外）。
    var onReleaseFocus: (() -> Void)?
    /// 要菜单：右键、按住 Control 点，或者读屏。点“⋯”走 onAction。
    var onMenu: ((InputOrigin) -> Void)?
    /// 菜单里选了一项。
    var onCommand: ((CapsuleCommand, InputOrigin) -> Void)?
    /// 弹出系统菜单，左上角在 `point`（root 坐标），选完才返回。测试换成自己的。
    lazy var popUp: (NSMenu, CGPoint) -> Void = { [weak self] menu, point in
        guard let self else { return }
        ActivationGuard.shared.whileMenuIsOpen { menu.popUp(positioning: nil, at: point, in: self.root) }
    }
    /// 等手上这一轮事件走完再做。菜单开着时系统自己转事件循环，直接在里面弹，主机的消息和计时器会卡到它关上。
    var afterEvent: (@escaping @MainActor () -> Void) -> Void = { work in
        RunLoop.main.perform(inModes: [.default]) { MainActor.assumeIsolated(work) }
    }

    private var monitors: [Any] = []
    private var drag: (start: NSPoint, origin: NSPoint, moved: Bool)?
    private var elements: [BarAction: BarActionElement] = [:]
    /// ⇥ 选中的钮（BarAction.button）。记的是哪个钮，不是第几个，也不是它此刻的用处：
    /// 停止变回“⋯”，焦点还在它上面；别的钮多了少了也不会错位；这个钮没有了，焦点就没有了，空格和回车不会按到别的钮上。
    private var focusedButton: BarAction?
    /// 右键点在哪（root 坐标）；点“⋯”、读屏要的菜单没有，挂在“⋯”下面。
    private var menuSpot: CGPoint?
    /// 菜单开着，或者正要弹。
    private var menuIsOpen = false
    /// 上一次告诉读屏软件时，胶囊上有哪些东西。
    private var announcedShape: AccessibilityShape?
    /// 告诉读屏软件胶囊上的东西变了（测试换掉它来数次数）。
    var tellScreenReader: (BarRootView) -> Void = { NSAccessibility.post(element: $0, notification: .layoutChanged) }
    /// 挂着悬停提示的地方（root 坐标）：哪个钮、在哪。
    private(set) var tips: [Tip] = []
    struct Tip: Equatable {
        var button: BarAction
        var frame: CGRect
    }
    /// 状态机是否要键盘（边沿触发：只在要与不要之间切换时动手，用户点走之后不再抢回来）。
    private var focusRequested = false
    private var givingBack = false

    // 它动的是真鼠标：要点的地方不能被胶囊、字幕挡着，它的点击也不能落在胶囊上。
    private var dodge = CapsuleDodge()
    private var owner = MouseOwner()
    let stage: BarStage
    private var recheck: DispatchWorkItem?
    /// 现在几点。测试换成自己的钟。
    var time: () -> Double = { Clock.now }
    /// 胶囊所在屏幕的范围（AppKit 全局坐标）：让路时不出这块屏幕。测试换成自己的。
    lazy var stageBounds: () -> CGRect? = { [weak self] in self?.currentScreen?.frame }

    init(theme: Theme, anchor: BarAnchor) {
        self.theme = theme
        self.anchor = theme.bar.allowedAnchor(anchor)
        renderer = Appearance.makeBarRenderer(theme: theme)
        stage = BarStage(panel: panel)
        super.init()
        root.controller = self
        root.wantsLayer = true
        panel.contentView = root
        renderer.view.frame = root.bounds
        renderer.view.autoresizingMask = [.width, .height]
        root.addSubview(renderer.view)
        root.addSubview(input)
        // 只有浅色一种样子：玻璃和文字不跟随系统的深色模式。
        panel.appearance = NSAppearance(named: .aqua)
        input.delegate = self
        input.onFocus = { [weak self] in
            self?.focusedButton = nil
            self?.renderer.focusedAction = nil
        }
        root.inputArea = input
        root.capsuleTakesInputClicks = { [weak self] in self?.panel.isKeyWindow != true }
        panel.onKeyDown = { [weak self] event in self?.keyDown(event) ?? false }
        if let warning = WindowServer.shared.excludeFromScreenshotSelection(panel.windowNumber) {
            Log.info("胶囊：\(warning)")
        }
        NotificationCenter.default.addObserver(forName: NSWindow.didResignKeyNotification, object: panel, queue: .main) { _ in
            MainActor.assumeIsolated { OverlayHub.bar?.panelResignedKey() }
        }
    }

    fileprivate func panelResignedKey() {
        guard !givingBack, focusRequested else { return }
        focusedButton = nil
        renderer.focusedAction = nil
        onFocusLost?()
    }

    var windowNumbers: [UInt32] {
        [panel.windowNumber].compactMap { UInt32(exactly: $0) }.filter { $0 != 0 }
    }

    func setTheme(_ newTheme: Theme) {
        theme = newTheme
        renderer.theme = newTheme
        if let scene { show(scene, transition: .none) }
    }

    func setReducedMotion(_ reduced: Bool) {
        renderer.reducedMotion = reduced
        stage.reducedMotion = reduced
    }

    // MARK: 位置

    var windowLayout: BarWindowLayout {
        let m = theme.bar.windowMargin
        return BarWindowLayout(windowSize: CGSize(width: theme.bar.listeningWidth + 2 * m, height: theme.bar.windowHeight + 2 * m), margin: m)
    }

    /// 放到某块屏幕上，按记住的吸附位置。
    func place(on screen: NSScreen?) {
        guard let screen = screen ?? NSScreen.main ?? NSScreen.screens.first else { return }
        self.screen = screen
        let layout = windowLayout
        let capsule = Placement.capsuleFrame(size: theme.bar.idleSize, anchor: anchor, screen: screen.info, margin: theme.bar.screenMargin)
        stage.settle()
        panel.setFrame(layout.windowFrame(capsuleScreenFrame: capsule, anchor: anchor), display: false)
        if let scene { show(scene, transition: .none) }
    }

    /// 换到它干活的那块屏幕：在原地淡没，到那边再淡出来，不横穿屏幕。本来就在那儿就不动。
    func go(to place: CapsulePlace) {
        guard drag == nil else { return }
        let target: NSScreen?
        switch place {
        case .display(let number):
            let mouse = NSEvent.mouseLocation
            target = NSScreen.screens.first { $0.displayNumber == number } ?? NSScreen.screens.first { $0.frame.contains(mouse) }
        case .point(let point):
            let p = DesktopGeometry(primaryHeight: NSScreen.primaryHeight).appKit(fromQuartz: point)
            target = NSScreen.screens.first { $0.frame.contains(p) }
        }
        guard let target, target != (heading ?? currentScreen) else { return }
        heading = target
        let style = theme.glass.screenInk
        stage.cross(out: style.moveOut, into: style.moveIn) { [weak self] in
            guard let self, let screen = self.heading else { return }
            self.heading = nil
            self.place(on: screen)
        }
    }

    /// 召唤时：鼠标在哪块屏幕上就到哪块屏幕上去（规格第 4 节）。
    func moveToMouseScreen() {
        let mouse = NSEvent.mouseLocation
        guard let target = NSScreen.screens.first(where: { $0.frame.contains(mouse) }), target != screen else { return }
        place(on: target)
    }

    func prewarm(_ scene: BarScene) { renderer.prewarm(scene) }

    /// 胶囊现在在哪块屏幕上（对话时给它看的就是这块）。
    var currentScreen: NSScreen? { screen ?? NSScreen.main }

    func screensChanged() {
        place(on: screen.flatMap { s in NSScreen.screens.first { $0 == s } } ?? NSScreen.main)
    }

    // MARK: 显示

    func show(_ newScene: BarScene, transition: BarTransition) {
        scene = newScene
        let size = renderer.capsuleSize(for: newScene)
        let rect = windowLayout.capsuleRect(size: size, anchor: anchor)
        followFocus()
        renderer.show(newScene, in: rect, transition: transition)
        if !panel.isVisible, !stage.isAway { panel.orderFrontRegardless() }
        layoutInput()
        refreshToolTip()
        refreshAccessibility()
        if isYourTurn { dodge.clear() }
        updateDodge()
        updateMouseIgnoring()
    }

    /// 藏起来：键盘还回去，在原地淡没，离开屏幕。
    func leave() {
        guard !stage.isAway else { return }
        setKeyboardFocus(false, focusInput: false)
        stage.leave { [weak self] in self?.renderer.reset() }
        updateMouseIgnoring()
    }

    /// 叫回来：直接是 `scene` 的样子，在原地淡出来。还没淡没的接着变形。
    func comeBack(_ scene: BarScene) {
        guard stage.isAway else { return }
        if !panel.isVisible { renderer.reset() }
        show(scene, transition: panel.isVisible ? .morph : .none)
        stage.enter()
        updateMouseIgnoring()
    }

    private func layoutInput() {
        if let frame = renderer.layoutInput(input) {
            input.frame = frame
            if input.isHidden {
                input.isHidden = false
            }
        } else if !input.isHidden {
            input.isHidden = true
        }
    }

    /// 它说的话（气泡）。
    func showCaption(_ caption: CaptionModel?, interval: Double) {
        renderer.showCaption(caption, interval: interval)
        updateDodge()
    }

    // MARK: 给它自己要点的地方让路

    /// 它马上要把真鼠标挪到 `area`（AppKit 全局坐标）去点。最快 40 毫秒就按下了：胶囊当场就不接点击，挪开的动画随后。
    func makeWay(for area: CGRect) {
        guard !isYourTurn else { return }
        let now = time()
        owner.moved(byAgent: true, at: now)
        dodge.aim(area, at: now)
        updateDodge()
        updateMouseIgnoring()
        lookAgain()
    }

    /// 它停手、让出了：胶囊马上点得到。
    func handsOff() {
        dodge.handsOff()
        updateDodge()
        updateMouseIgnoring()
    }

    /// 在等你回答、或者它已经让出了：胶囊不让路、不变淡，这时鼠标是你的。
    private var isYourTurn: Bool {
        scene.map { [.confirming, .failed, .voiceFailed, .yielded, .notice].contains($0.kind) } ?? false
    }

    /// 胶囊和字幕在原处各占哪一块（AppKit 全局坐标）；藏着的时候哪儿都不占。
    var footprint: [CGRect] {
        guard let scene, !stage.isAway else { return [] }
        let capsule = windowLayout.capsuleRect(size: renderer.capsuleSize(for: scene), anchor: anchor)
        return ([capsule] + [renderer.captionRect(below: capsule)].compactMap { $0 }).map { r in
            CGRect(origin: windowLayout.screenPoint(CGPoint(x: r.minX, y: r.maxY), windowFrame: stage.rest), size: r.size)
        }
    }

    private func updateDodge() {
        guard drag == nil, dodge.nextCheck != nil || stage.plan != CapsuleDodge.Plan(), let bounds = stageBounds() else { return }
        stage.dodge(dodge.update(parts: footprint, screen: bounds, at: time()))
    }

    /// 看一眼：该不该回原处、鼠标是不是又归你了。
    func look() {
        updateDodge()
        updateMouseIgnoring()
        lookAgain()
    }

    /// 到时间再看一眼。它一直在动的时候，等它停下来再说；你正按着胶囊的时候，松手再说。
    private func lookAgain() {
        guard recheck == nil, drag == nil else { return }
        let now = time()
        let next = [owner.agentIsMoving(at: now) ? now + MouseOwner.hold : nil, dodge.nextCheck].compactMap { $0 }.min()
        guard let next else { return }
        let work = DispatchWorkItem { [weak self] in
            MainActor.assumeIsolated {
                guard let self else { return }
                self.recheck = nil
                self.look()
            }
        }
        recheck = work
        DispatchQueue.main.asyncAfter(deadline: .now() + max(0, next - now) + 0.01, execute: work)
    }

    /// 对话的音量：直接交给绘制层驱动光珠和音量弧，不经过状态机、不重新排版。
    func setVoiceLevel(input: Double, output: Double) {
        renderer.setVoiceLevel(input: input, output: output)
    }

    /// 输入框里的字（新一次召唤时清空；对话开始前没发出去的字接着打）。
    func setInputText(_ text: String) {
        input.stringValue = text
    }

    // MARK: 键盘

    /// 拿键盘或还键盘。拿的时候不激活应用（非激活面板），原来的应用仍在前台；还的时候让面板不再是 key window。
    /// 边沿触发：状态机一直“要键盘”时不会反复去抢；用户点走之后也不抢回来。`force` 用于新一次召唤。
    func setKeyboardFocus(_ wanted: Bool, focusInput: Bool, force: Bool = false) {
        if wanted {
            guard !focusRequested || force else { return }
            focusRequested = true
            panel.allowsKey = true
            if !panel.isKeyWindow { panel.makeKey() }
            if focusInput, !input.isHidden {
                if panel.firstResponder !== input.currentEditor() { panel.makeFirstResponder(input) }
            } else if !(panel.firstResponder is BarRootView) {
                panel.makeFirstResponder(root)
            }
        } else {
            guard focusRequested || panel.isKeyWindow else { return }
            focusRequested = false
            panel.allowsKey = false
            focusedButton = nil
            renderer.focusedAction = nil
            if panel.isKeyWindow {
                // 非激活面板交出 key 状态：先收再放，系统把键盘交回前台应用的窗口。
                givingBack = true
                NSAnimationContext.runAnimationGroup { context in
                    context.duration = 0
                    panel.orderOut(nil)
                    panel.orderFrontRegardless()
                }
                givingBack = false
            }
            // 万一外壳成了前台应用，把前台还给用户之前的应用，键盘才真的回得去。
            ActivationGuard.shared.handBackIfActive()
        }
    }

    /// ⇥ 选中的那个钮现在是什么用处。
    private var focusedAction: BarScene.Action? {
        focusedButton.flatMap { button in scene?.controls.first { $0.id.button == button } }
    }

    /// 场景换了：焦点环跟着选中的钮，钮没有了就不再有焦点。
    private func followFocus() {
        guard focusedButton != nil else { return }
        if focusedAction == nil { focusedButton = nil }
        renderer.focusedAction = focusedAction?.id
    }

    /// 面板拿着键盘、但焦点不在输入框里时的按键（确认卡、键盘操作按钮）。返回 true 表示处理了。
    private func keyDown(_ event: NSEvent) -> Bool {
        guard let scene else { return false }
        let origin = InputProvenance.origin(of: event)
        let mods = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
        switch event.keyCode {
        case Shortcut.returnKey:
            // 回车：用 ⇥ 选中了哪个按钮就按哪个；否则按这个场景的默认按钮（发送、继续、重试……，规格第 10 节）。
            if let action = focusedAction { onAction?(action.id, origin); return true }
            if let action = scene.defaultAction { onAction?(action, origin); return true }
            return false
        case Shortcut.escape:
            // 从输入框走到钮上来的：回去接着打。
            if scene.kind == .listening, !input.isHidden {
                panel.makeFirstResponder(input)
                input.currentEditor()?.selectedRange = NSRange(location: (input.stringValue as NSString).length, length: 0)
                return true
            }
            // esc：取消（确认卡）、关闭（做不到）；对话开着时是停止或结束对话；别的时候只是把键盘交还。
            if let action = scene.cancelAction { onAction?(action, origin); return true }
            onReleaseFocus?()
            return true
        case Shortcut.tab:
            return moveFocus(mods.contains(.shift) ? -1 : 1)
        case 49:  // 空格
            if let action = focusedAction { onAction?(action.id, origin); return true }
            return false
        default:
            return false
        }
    }

    /// ⇥、⇧⇥：只在画出来的钮之间走。
    private func moveFocus(_ step: Int) -> Bool {
        guard let scene else { return false }
        let shown = Set(renderer.actionFrames().map(\.action))
        let actions = scene.controls.filter { $0.enabled && $0.role != .surface && shown.contains($0.id) }
        guard !actions.isEmpty else { return false }
        let current = actions.firstIndex { $0.id.button == focusedButton } ?? (step > 0 ? -1 : actions.count)
        let next = actions[(current + step + actions.count) % actions.count].id
        focusedButton = next.button
        renderer.focusedAction = next
        return true
    }

    // NSTextFieldDelegate：输入框里的回车、esc、⇥、⇧⇥。输入法组字时不拦。
    func control(_ control: NSControl, textView: NSTextView, doCommandBy selector: Selector) -> Bool {
        if textView.hasMarkedText() { return false }
        switch selector {
        case #selector(NSResponder.insertNewline(_:)), #selector(NSResponder.insertLineBreak(_:)):
            onSubmit?()
            return true
        case #selector(NSResponder.cancelOperation(_:)):
            onCancel?()
            return true
        case #selector(NSResponder.insertTab(_:)):
            onToggleMode?()
            return true
        case #selector(NSResponder.insertBacktab(_:)):
            panel.makeFirstResponder(root)
            return moveFocus(-1)
        default:
            return false
        }
    }

    func controlTextDidChange(_ notification: Notification) {
        onInputChanged?(input.stringValue)
    }

    // MARK: 鼠标

    /// 胶囊以外点击穿透：鼠标移动时判断它在不在胶囊上。全局监听鼠标移动不需要权限。
    func startMouseTracking() {
        guard monitors.isEmpty else { return }
        let mask: NSEvent.EventTypeMask = [.mouseMoved, .leftMouseDragged, .rightMouseDragged]
        if let global = NSEvent.addGlobalMonitorForEvents(matching: mask, handler: { event in
            let byAgent = InputProvenance.isAgent(event)
            MainActor.assumeIsolated { OverlayHub.bar?.mouseMoved(byAgent: byAgent) }
        }) { monitors.append(global) }
        if let local = NSEvent.addLocalMonitorForEvents(matching: mask, handler: { event in
            let byAgent = InputProvenance.isAgent(event)
            MainActor.assumeIsolated { OverlayHub.bar?.mouseMoved(byAgent: byAgent) }
            return event
        }) { monitors.append(local) }
    }

    /// 鼠标动了：谁动的。
    var onMouseMoved: ((_ byAgent: Bool) -> Void)?
    func mouseMoved(byAgent: Bool) {
        owner.moved(byAgent: byAgent, at: time())
        updateMouseIgnoring()
        if byAgent { lookAgain() }
        onMouseMoved?(byAgent)
    }

    /// 鼠标在哪（AppKit 全局坐标）。测试换成自己的。
    var mouseLocation: () -> NSPoint = { NSEvent.mouseLocation }

    func updateMouseIgnoring() {
        guard drag == nil else { return }
        let mouse = mouseLocation()
        let point = root.convert(panel.convertPoint(fromScreen: mouse), from: nil)
        let hit = renderer.hitTest(point)
        // 它在动这只鼠标、它要点的就是这儿、或者胶囊没地方让只好变淡的时候，点击都从胶囊穿过去。
        let takes = hit != .outside && !stage.isAway && !stage.plan.faded && !owner.agentIsMoving(at: time()) && !dodge.covers(mouse)
        if panel.ignoresMouseEvents == takes { panel.ignoresMouseEvents = !takes }
    }

    func mouseDown(_ event: NSEvent, at point: CGPoint) {
        // 它自己的点击不按胶囊上的任何东西（正常情况下落不到这儿，早就穿过去了）。
        guard !InputProvenance.isAgent(event) else { return }
        if event.modifierFlags.contains(.control) { return menuClick(event, at: point) }
        switch renderer.hitTest(point) {
        case .action(let action):
            onAction?(action, InputProvenance.origin(of: event))
        case .background:
            drag = (NSEvent.mouseLocation, panel.frame.origin, false)
        case .outside:
            break
        }
    }

    /// 右键、按住 Control 点：胶囊上哪儿都行，点在钮上也是要菜单。
    func menuClick(_ event: NSEvent, at point: CGPoint) {
        guard !InputProvenance.isAgent(event), renderer.hitTest(point) != .outside else { return }
        menuSpot = point
        onMenu?(InputProvenance.origin(of: event))
        menuSpot = nil
    }

    func mouseDragged(_ event: NSEvent) {
        guard var d = drag else { return }
        let now = NSEvent.mouseLocation
        let dx = now.x - d.start.x, dy = now.y - d.start.y
        if !d.moved {
            guard hypot(dx, dy) >= 3 else { return }
            // 你拖起来了：就从现在的地方算起，不再自己挪。
            dodge.clear()
            stage.settle()
            d = (now, panel.frame.origin, true)
        }
        drag = d
        panel.setFrameOrigin(NSPoint(x: d.origin.x + now.x - d.start.x, y: d.origin.y + now.y - d.start.y))
    }

    func mouseUp(_ event: NSEvent, at point: CGPoint) {
        guard let d = drag else { return }
        drag = nil
        guard d.moved else {
            look()
            if let action = scene?.surfaceAction { onAction?(action, InputProvenance.origin(of: event)) } else { onBackgroundClick?() }
            return
        }
        snap()
    }

    /// 松手吸附到最近的位置（屏幕上边缘的左、中、右），并记住。
    private func snap() {
        guard let scene else { return }
        let size = renderer.capsuleSize(for: scene)
        let local = windowLayout.capsuleRect(size: size, anchor: anchor)
        let center = windowLayout.screenPoint(local.center, windowFrame: panel.frame)
        let target = NSScreen.screens.first { $0.frame.contains(center) } ?? screen ?? NSScreen.main
        guard let target else { return }
        let newAnchor = Placement.nearestAnchor(toCenter: center, size: size, screen: target.info, margin: theme.bar.screenMargin, among: theme.bar.anchors)
        // 先在不动画的情况下换对齐方式（胶囊在屏幕上的位置不变），再把窗口动画到吸附位置。
        let currentCapsule = CGRect(origin: CGPoint(x: center.x - size.width / 2, y: center.y - size.height / 2), size: size)
        anchor = newAnchor
        screen = target
        panel.setFrame(windowLayout.windowFrame(capsuleScreenFrame: currentCapsule, anchor: newAnchor), display: false)
        show(scene, transition: .none)
        let capsule = Placement.capsuleFrame(size: size, anchor: newAnchor, screen: target.info, margin: theme.bar.screenMargin)
        let destination = windowLayout.windowFrame(capsuleScreenFrame: capsule, anchor: newAnchor)
        NSAnimationContext.runAnimationGroup { context in
            context.duration = renderer.reducedMotion ? 0 : theme.snap
            context.timingFunction = CAMediaTimingFunction(controlPoints: 0.33, 1, 0.68, 1)
            panel.animator().setFrame(destination, display: true)
        }
        onAnchorChanged?(newAnchor)
    }

    // MARK: 菜单

    /// 弹出系统菜单：右键的在鼠标那儿，点“⋯”的挂在它下面。
    func showMenu(_ menu: CapsuleMenu) {
        guard !menuIsOpen else { return }
        menuIsOpen = true
        let native = NativeMenu.make(menu, target: self, action: #selector(picked(_:)))
        let spot = menuSpot ?? belowMore
        afterEvent { [weak self] in
            guard let self else { return }
            self.popUp(native, spot)
            self.menuIsOpen = false
            // 菜单开着的时候收不到鼠标的动静：它现在在不在胶囊上，重新看一眼。
            self.look()
        }
    }

    private var belowMore: CGPoint {
        guard let scene else { return .zero }
        let capsule = windowLayout.capsuleRect(size: renderer.capsuleSize(for: scene), anchor: anchor)
        let more = renderer.actionFrames().first { $0.action == .more }?.frame
        return CGPoint(x: more?.minX ?? capsule.minX, y: capsule.maxY + 6)
    }

    @objc private func picked(_ item: NSMenuItem) {
        guard let command = NativeMenu.command(of: item) else { return }
        onCommand?(command, InputProvenance.ofPick(NSApp.currentEvent, agentIsMoving: owner.agentIsMoving(at: time())))
    }

    // MARK: 悬停提示

    /// 钮挪了地方、多了少了才重新挂：每来一次文字都重挂的话，正显示着的提示会被收掉。
    private func refreshToolTip() {
        let frames = renderer.actionFrames()
        let next = (scene?.controls ?? []).compactMap { action in
            Copy.tip(action.id).flatMap { _ in frames.first { $0.action == action.id }?.frame }.map { Tip(button: action.id.button, frame: $0) }
        }
        guard next != tips else { return }
        tips = next
        root.removeAllToolTips()
        for tip in next { root.addToolTip(tip.frame, owner: self, userData: nil) }
    }

    /// 要显示的时候才来问，所以点过以后再停上去，写的已经是另一句。
    func view(_ view: NSView, stringForToolTip tag: NSView.ToolTipTag, point: NSPoint, userData data: UnsafeMutableRawPointer?) -> String {
        guard let tip = tips.first(where: { $0.frame.contains(point) }), let action = scene?.controls.first(where: { $0.id.button == tip.button }) else { return "" }
        return Copy.tip(action.id) ?? ""
    }

    // MARK: 无障碍

    func accessibilityElements() -> [Any] {
        guard let scene else { return [] }
        let frames = Dictionary(renderer.actionFrames().map { ($0.action, $0.frame) }, uniquingKeysWith: { a, _ in a })
        var result: [Any] = []
        for action in scene.controls {
            guard let frame = frames[action.id] else { continue }
            // 一个钮一个元素：停止变回“⋯”时，旁白的光标还停在它上面，名字和用处一起换。
            let element = elements[action.id.button] ?? {
                let e = BarActionElement()
                e.onPress = { [weak self] a in self?.onAction?(a, .accessibility) }
                elements[action.id.button] = e
                return e
            }()
            element.action = action.id
            element.setAccessibilityRole(action.id == .more ? .menuButton : .button)
            element.setAccessibilityLabel(action.shortcut.map { "\(action.accessibilityLabel)，\($0)" } ?? action.accessibilityLabel)
            element.setAccessibilityEnabled(action.enabled)
            element.setAccessibilityParent(root)
            element.setAccessibilityFrame(panel.convertToScreen(root.convert(frame, to: nil)))
            result.append(element)
        }
        if !input.isHidden { result.append(input) }
        return result
    }

    /// 读屏软件关心的样子：有哪些钮、叫什么、能不能按，有没有输入框，这条胶囊写着什么。
    private struct AccessibilityShape: Equatable {
        var kind: BarScene.Kind
        var label: String?
        var actions: [BarScene.Action]
        var hasInput: Bool
    }

    /// 样子变了才告诉读屏软件。你说话时文字和进度一秒来好几次，这些不算（规格第 12 节：不要每次进度都播报）；
    /// 旁白停在胶囊上时读到的总是最新的那句，因为标签是现问现取的。
    private func refreshAccessibility() {
        guard let scene else { return }
        let shape = AccessibilityShape(kind: scene.kind, label: scene.kind == .conversation ? nil : scene.accessibilityLabel,
                                       actions: scene.controls, hasInput: !input.isHidden)
        guard shape != announcedShape else { return }
        announcedShape = shape
        // 旁白手里可能还拿着上一次的元素：先把它们的用处换成现在的，按下去才不会按成旧的。
        _ = accessibilityElements()
        tellScreenReader(root)
    }
}
