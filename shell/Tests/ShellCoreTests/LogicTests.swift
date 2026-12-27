import CoreGraphics
import Foundation
import Testing
@testable import ShellCore

@Suite("确认卡的计时和防误触")
struct ConfirmLogicTests {
    @Test func countdown() {
        let c = ConfirmCountdown(shownAt: 100, timeout: 30)
        #expect(c.fraction(at: 100) == 1)
        #expect(c.fraction(at: 115) == 0.5)
        #expect(!c.isExpired(at: 129.999))
        #expect(c.isExpired(at: 130))
        #expect(c.fraction(at: 200) == 0)
    }

    @Test(arguments: [
        (InputOrigin.physical, 0.49, false), (.physical, 0.5, true), (.accessibility, 0.6, true), (.scripted, 0.6, true),
        (.synthetic(pid: 12), 5, false), (.unknown, 5, false),
    ])
    func guardRule(_ origin: InputOrigin, _ elapsed: Double, _ accepted: Bool) {
        #expect(ConfirmInputGuard(settle: 0.5).accepts(origin: origin, at: 10 + elapsed, shownAt: 10) == accepted)
    }

    @Test func agentTagIsAlwaysTheAgent() {
        let tag = InputOriginRule.agentInputTag
        #expect(tag == 0x48414D4D4F434B31)
        #expect(InputOriginRule.origin(sourcePID: 0, userData: 0) == .physical)
        #expect(InputOriginRule.origin(sourcePID: 0, userData: tag) == .synthetic(pid: 0), "进程号为 0 也认标签")
        #expect(InputOriginRule.origin(sourcePID: 812, userData: tag) == .synthetic(pid: 812))
        #expect(InputOriginRule.origin(sourcePID: 812, userData: 0) == .synthetic(pid: 812))
        #expect(!ConfirmInputGuard(settle: 0.5).accepts(origin: InputOriginRule.origin(sourcePID: 0, userData: tag), at: 10, shownAt: 0))
    }
}

@Suite("坐标换算")
struct GeometryTests {
    let geometry = DesktopGeometry(primaryHeight: 1296)

    @Test func flipIsAnInvolution() {
        let r = CGRect(x: 100, y: 200, width: 300, height: 50)
        #expect(geometry.appKit(fromQuartz: r) == CGRect(x: 100, y: 1046, width: 300, height: 50))
        #expect(geometry.quartz(fromAppKit: geometry.appKit(fromQuartz: r)) == r)
        #expect(geometry.appKit(fromQuartz: CGPoint(x: 5, y: 6)) == CGPoint(x: 5, y: 1290))
    }
}

@Suite("胶囊的位置")
struct PlacementTests {
    // 主屏：菜单栏 30，程序坞在下方 91。
    let screen = ScreenInfo(frame: CGRect(x: 0, y: 0, width: 2304, height: 1296), visibleFrame: CGRect(x: 0, y: 91, width: 2304, height: 1175))
    let size = CGSize(width: 540, height: 56)

    @Test func defaultIsTopCenterBelowMenuBar() {
        let f = Placement.capsuleFrame(size: size, anchor: .top, screen: screen, margin: 12)
        #expect(f == CGRect(x: 882, y: 1296 - 30 - 12 - 56, width: 540, height: 56))
    }

    @Test func notchWinsWhenMenuBarIsHidden() {
        // 全屏应用里菜单栏隐藏，但刘海还在。
        let notched = ScreenInfo(frame: CGRect(x: 0, y: 0, width: 1512, height: 982), visibleFrame: CGRect(x: 0, y: 0, width: 1512, height: 982), safeTopInset: 32)
        #expect(notched.topInset == 32)
        #expect(Placement.capsuleFrame(size: size, anchor: .top, screen: notched, margin: 12).maxY == CGFloat(938))
    }

    @Test func allEightAnchorsStayOnScreen() {
        for anchor in BarAnchor.allCases {
            let f = Placement.capsuleFrame(size: size, anchor: anchor, screen: screen, margin: 12)
            #expect(screen.frame.contains(f), "\(anchor)")
            #expect(f.minY >= screen.visibleFrame.minY, "\(anchor) 不压程序坞")
        }
    }

    @Test(arguments: [
        (CGPoint(x: 1150, y: 1200), BarAnchor.top), (CGPoint(x: 100, y: 1250), .topLeft), (CGPoint(x: 2250, y: 1250), .topRight),
        (CGPoint(x: 50, y: 700), .left), (CGPoint(x: 2290, y: 650), .right), (CGPoint(x: 80, y: 120), .bottomLeft),
        (CGPoint(x: 1100, y: 100), .bottom), (CGPoint(x: 2200, y: 100), .bottomRight),
    ])
    func snapping(_ center: CGPoint, _ expected: BarAnchor) {
        #expect(Placement.nearestAnchor(toCenter: center, size: size, screen: screen, margin: 12) == expected)
        // 只吸附到上边缘的三个位置：底部、两侧都换到同一侧的上边缘。
        let topEdge = Placement.nearestAnchor(toCenter: center, size: size, screen: screen, margin: 12, among: Theme.standard.bar.anchors)
        #expect(Theme.standard.bar.anchors.contains(topEdge))
        #expect(topEdge.horizontal == expected.horizontal)
    }

    @Test func windowKeepsAnchoredEdgeStill() {
        let layout = BarWindowLayout(windowSize: CGSize(width: 800, height: 400), margin: 56)
        let capsule = Placement.capsuleFrame(size: size, anchor: .top, screen: screen, margin: 12)
        let window = layout.windowFrame(capsuleScreenFrame: capsule, anchor: .top)
        // 胶囊顶边在窗口里距顶 56，横向居中。
        #expect(layout.capsuleRect(size: size, anchor: .top) == CGRect(x: 130, y: 56, width: 540, height: 56))
        #expect(window.maxY == capsule.maxY + 56)
        #expect(window.midX == capsule.midX)
        // 同一个窗口里换成更高的卡片，顶边不动。
        let card = layout.capsuleRect(size: CGSize(width: 580, height: 180), anchor: .top)
        #expect(card.minY == 56)
        // 底部吸附时向上长。
        let bottom = layout.capsuleRect(size: CGSize(width: 580, height: 180), anchor: .bottomRight)
        #expect(bottom.maxY == 400 - 56 && bottom.maxX == 800 - 56)
        // 胶囊在窗口里的左上角，换算到屏幕上就是它的左上角。
        #expect(layout.screenPoint(CGPoint(x: 130, y: 56), windowFrame: window) == CGPoint(x: capsule.minX, y: capsule.maxY))
    }
}

@Suite("动效公式")
struct MotionTests {
    @Test func easing() {
        #expect(Motion.easeOut(0) == 0 && Motion.easeOut(1) == 1)
        #expect(Motion.easeOut(0.5) > 0.5, "先快后慢")
        #expect(Motion.easeInOut(0) == 0 && Motion.easeInOut(0.5) == 0.5 && Motion.easeInOut(1) == 1)
        #expect(Motion.easeInOut(0.1) < 0.1, "慢起")
    }
}

@Suite("外观的动效公式")
struct GlassMotionTests {
    @Test func springOvershootsAboutFivePercentAndSettles() {
        #expect(GlassMotion.spring(0, bounce: 0.13) == 0)
        #expect(GlassMotion.spring(1, bounce: 0.13) == 1)
        let peak = stride(from: 0.0, through: 1.0, by: 0.001).map { GlassMotion.spring($0, bounce: 0.13) }.max()!
        #expect(peak > 1.03 && peak < 1.08, "原型的弹簧过冲约 5%：\(peak)")
        #expect(abs(GlassMotion.spring(0.99, bounce: 0.13) - 1) < 0.02)
    }

    @Test func rippleAndBreathe() {
        let r0 = GlassMotion.ripple(0, from: 5, to: 32), r1 = GlassMotion.ripple(1, from: 5, to: 32)
        #expect(r0.radius == 5 && r0.opacity == 0 && r1.radius == 32 && r1.opacity == 0)
        #expect(GlassMotion.ripple(0.5, from: 5, to: 32).opacity > 0.3)
        #expect(abs(GlassMotion.breathe(0.8, period: 3.2) - 1) < 1e-9)
    }

    @Test func themeBasics() {
        let t = Theme.standard
        #expect(t.material.kind == .glass)
        #expect(t.bar.screenMargin == 18)
        #expect(t.bar.anchors == [.topLeft, .top, .topRight], "沿上边缘左、中、右三个吸附位")
        #expect(t.bar.allowedAnchor(.bottomLeft) == .topLeft && t.bar.allowedAnchor(.right) == .topRight && t.bar.allowedAnchor(.top) == .top)
        #expect(t.glass.radius(forHeight: 46) == 23 && t.glass.radius(forHeight: 200) == 30)
        #expect(contrast(t.glass.ink, RGBA(hex: 0xF3F9FA)) >= 4.5, "墨青字在浅底上够清楚")
        #expect(contrast(t.glass.ink2, RGBA(hex: 0xF3F9FA)) >= 4.5)
    }
}

@Suite("召唤键")
struct HotkeyTests {
    /// ⌃⌥ 空格：系统用它切换输入法，下面的冲突测试用它。
    let switchesInput = Shortcut(keyCode: 49, modifiers: [.control, .option])

    @Test func parsingAndDisplay() {
        #expect(Shortcut(parsing: "ctrl+shift+space") == Shortcut.summonDefault)
        #expect(Shortcut(parsing: "⌃⇧空格") == Shortcut.summonDefault)
        #expect(Shortcut(parsing: "Control+Option+Space") == switchesInput)
        #expect(Shortcut(parsing: "cmd+k")?.keyCode == 40)
        #expect(Shortcut(parsing: "ctrl+option") == nil, "必须有一个非修饰键")
        #expect(Shortcut(parsing: "ctrl+a+b") == nil)
        #expect(Shortcut.summonDefault.display == "⌃⇧ 空格")
        #expect(switchesInput.display == "⌃⌥ 空格")
        #expect(Shortcut(keyCode: 36, modifiers: [.option]).display == "⌥↩")
        #expect(Shortcut.summonDefault.configString == "ctrl+shift+space")
        #expect(Shortcut(parsing: Shortcut.summonFallbacks[1].configString) == Shortcut.summonFallbacks[1])
        #expect(Shortcut.summonDefault.carbonModifiers == 0x1200)
        #expect(switchesInput.carbonModifiers == 0x1800)
        #expect(Shortcut.summonDefault.spoken == "Control Shift 空格")
    }

    // 一台真机上的设置：ABC 加简体拼音，60 和 61 都开着。
    let symbolic: [String: Any] = [
        "60": ["enabled": NSNumber(value: true), "value": ["parameters": [NSNumber(value: 32), NSNumber(value: 49), NSNumber(value: 262_144)], "type": "standard"]],
        "61": ["enabled": NSNumber(value: true), "value": ["parameters": [NSNumber(value: 32), NSNumber(value: 49), NSNumber(value: 786_432)], "type": "standard"]],
        "64": ["enabled": NSNumber(value: true), "value": ["parameters": [NSNumber(value: 65535), NSNumber(value: 49), NSNumber(value: 1_048_576)], "type": "standard"]],
    ]
    let twoSources: [[String: Any]] = [
        ["InputSourceKind": "Keyboard Layout", "KeyboardLayout Name": "ABC"],
        ["InputSourceKind": "Input Mode", "Input Mode": "com.apple.inputmethod.SCIM.ITABC"],
        ["InputSourceKind": "Non Keyboard Input Method", "Bundle ID": "com.apple.CharacterPaletteIM"],
    ]

    @Test func switchingInputSourcesConflicts() {
        let conflicts = HotkeyConflicts.detect(switchesInput, symbolicHotKeys: symbolic, enabledInputSources: twoSources, voiceOverEnabled: false, registrationFailed: false)
        #expect(conflicts.map(\.reason) == [.inputSource])
        #expect(HotkeyConflicts.keyboardSourceCount(twoSources) == 2)
    }

    @Test func defaultIsFree() {
        #expect(HotkeyConflicts.detect(.summonDefault, symbolicHotKeys: symbolic, enabledInputSources: twoSources, voiceOverEnabled: true, registrationFailed: false).isEmpty)
    }

    @Test func singleSourceOrDisabledEntryIsFine() {
        let one: [[String: Any]] = [["InputSourceKind": "Keyboard Layout"]]
        #expect(HotkeyConflicts.detect(switchesInput, symbolicHotKeys: symbolic, enabledInputSources: one, voiceOverEnabled: false, registrationFailed: false).isEmpty)
        var disabled = symbolic
        disabled["61"] = ["enabled": NSNumber(value: false)]
        #expect(HotkeyConflicts.detect(switchesInput, symbolicHotKeys: disabled, enabledInputSources: twoSources, voiceOverEnabled: false, registrationFailed: false).isEmpty)
    }

    @Test func missingEntriesUseMacOSDefaults() {
        #expect(HotkeyConflicts.detect(switchesInput, symbolicHotKeys: nil, enabledInputSources: twoSources, voiceOverEnabled: false, registrationFailed: false).map(\.reason) == [.inputSource])
        let spotlight = Shortcut(keyCode: 49, modifiers: [.command])
        #expect(HotkeyConflicts.detect(spotlight, symbolicHotKeys: nil, enabledInputSources: nil, voiceOverEnabled: false, registrationFailed: false).map(\.reason) == [.system("聚焦搜索")])
    }

    @Test func voiceOverRegistrationAndBareKeys() {
        let one: [[String: Any]] = [["InputSourceKind": "Keyboard Layout"]]
        #expect(HotkeyConflicts.detect(switchesInput, symbolicHotKeys: nil, enabledInputSources: one, voiceOverEnabled: true, registrationFailed: true).map(\.reason) == [.voiceOver, .takenByAnotherApp])
        #expect(HotkeyConflicts.detect(.summonDefault, symbolicHotKeys: nil, enabledInputSources: one, voiceOverEnabled: true, registrationFailed: true).map(\.reason) == [.takenByAnotherApp])
        #expect(HotkeyConflicts.detect(Shortcut(keyCode: 49, modifiers: [.shift]), symbolicHotKeys: nil, enabledInputSources: one, voiceOverEnabled: false, registrationFailed: false).map(\.reason) == [.noModifier])
        #expect(HotkeyConflicts.detect(Shortcut(keyCode: 49, modifiers: [.control, .command]), symbolicHotKeys: nil, enabledInputSources: one, voiceOverEnabled: false, registrationFailed: false).map(\.reason) == [.system("表情与符号")])
    }

    @Test func suggestionAvoidsConflicts() {
        let s = HotkeyConflicts.suggestion(avoiding: switchesInput, candidates: [Shortcut.summonDefault] + Shortcut.summonFallbacks, symbolicHotKeys: symbolic,
                                           enabledInputSources: twoSources, voiceOverEnabled: true)
        #expect(s == Shortcut.summonDefault)
        #expect(HotkeyConflicts.suggestion(avoiding: .summonDefault, symbolicHotKeys: symbolic, enabledInputSources: twoSources, voiceOverEnabled: false) == Shortcut.summonFallbacks[0])
    }
}

@Suite("输入框的编辑快捷键：哪个键是哪个动作")
struct EditCommandTests {
    @Test func theSixKeys() {
        #expect(EditCommand(characters: "v", modifiers: .command) == .paste)
        #expect(EditCommand(characters: "c", modifiers: .command) == .copy)
        #expect(EditCommand(characters: "x", modifiers: .command) == .cut)
        #expect(EditCommand(characters: "a", modifiers: .command) == .selectAll)
        #expect(EditCommand(characters: "z", modifiers: .command) == .undo)
        #expect(EditCommand(characters: "z", modifiers: [.shift, .command]) == .redo)
    }

    @Test func letterCaseDoesNotMatter() {
        // 有的键盘布局按 ⇧⌘Z 给的是大写；开着大写锁定时也是。
        #expect(EditCommand(characters: "Z", modifiers: [.shift, .command]) == .redo)
        #expect(EditCommand(characters: "V", modifiers: .command) == .paste)
    }

    @Test(arguments: ["v", "c", "x", "a", "z"])
    func controlAndOptionAreOtherShortcuts(_ key: String) {
        for extra: Shortcut.Modifiers in [.control, .option, [.control, .option]] {
            #expect(EditCommand(characters: key, modifiers: extra.union(.command)) == nil)
            #expect(EditCommand(characters: key, modifiers: extra.union([.shift, .command])) == nil)
        }
        #expect(EditCommand(characters: key, modifiers: []) == nil, "不按 ⌘ 就是打字")
        #expect(EditCommand(characters: key, modifiers: .shift) == nil)
    }

    @Test func shiftOnlyGoesWithRedo() {
        for key in ["v", "c", "x", "a"] {
            #expect(EditCommand(characters: key, modifiers: [.shift, .command]) == nil)
        }
    }

    @Test func otherKeysAreNotOurs() {
        for key in ["b", "q", "w", "", "vv", "м", "\u{F702}"] {
            #expect(EditCommand(characters: key, modifiers: .command) == nil)
        }
        #expect(EditCommand(characters: nil, modifiers: .command) == nil)
    }
}

@Suite("回放脚本")
struct ScriptTests {
    @Test func parsesMessagesDirectivesAndDelays() throws {
        let text = """
        # 注释
        {"type":"state","state":"acting","$delay":250}
        {"$":"summon"}
        {"$":"type","text":"把这封邮件转发给张三"}
        {"$":"key","key":"return","$delay":100}
        {"$":"click","action":"approve"}
        {"$":"wait","ms":800}

        {"type":"pointer","x":2,"y":3,"kind":"click","rect":{"x":1,"y":2,"w":3,"h":4}}
        """
        let steps = try ScriptParser.parse(text).get()
        #expect(steps.count == 7)
        #expect(steps[0] == ScriptStep(line: 2, delayMs: 250, item: .message(.state(StateMessage(state: .acting)))))
        #expect(steps[1].item == .directive(.summon))
        #expect(steps[3] == ScriptStep(line: 5, delayMs: 100, item: .directive(.key("return"))))
        #expect(steps[4].item == .directive(.click(.approve)))
        #expect(steps[5].item == .directive(.wait(ms: 800)))
        #expect(steps[6].item == .message(.pointer(PointerMessage(point: CGPoint(x: 2, y: 3), gesture: .click, rect: CGRect(x: 1, y: 2, width: 3, height: 4)))))
    }

    @Test func errorsNameTheLine() {
        if case .failure(let e) = ScriptParser.parse("{\"type\":\"state\",\"state\":\"idle\"}\n{\"$\":\"key\",\"key\":\"f13\"}") {
            #expect(e.line == 2)
        } else {
            Issue.record("应该报错")
        }
        if case .failure(let e) = ScriptParser.parse("{\"type\":\"pointer\",\"x\":\"左边\",\"y\":2,\"kind\":\"click\"}") {
            #expect(e.line == 1 && e.reason.contains("x"))
        } else {
            Issue.record("消息写错了应该报错")
        }
        #expect((try? ScriptParser.parse("oops").get()) == nil)
    }

    @Test func capturing() throws {
        #expect(try ScriptParser.parse("{\"$\":\"capture\",\"name\":\"07-确认\"}").get().map(\.item) == [.directive(.capture("07-确认"))])
        // 截图名不能带路径分隔符（截图只写进 --capture 指定的目录）。
        #expect((try? ScriptParser.parse("{\"$\":\"capture\",\"name\":\"../x\"}").get()) == nil)
    }
}

@Suite("主题")
struct ThemeTests {
    @Test func accessibilityAdjustments() {
        let plain = Theme.standard
        let opaque = plain.adjusted(increaseContrast: false, reduceTransparency: true)
        #expect(opaque.material.kind == .opaque && opaque.material.tint.a == 1 && opaque.material.outline == nil)
        let outlined = plain.adjusted(increaseContrast: true, reduceTransparency: false)
        #expect(outlined.material.kind == .glass && outlined.material.outline == plain.glass.ink)
    }

    @Test func colorUtilities() {
        #expect(RGBA(hex: 0xFF8000, alpha: 0.5) == RGBA(1, 128.0 / 255, 0, 0.5))
        #expect(abs(contrast(RGBA(hex: 0xFFFFFF), RGBA(hex: 0x000000)) - 21) < 1e-9)
    }
}

/// 两个不透明颜色的对比度（WCAG）。
func contrast(_ x: RGBA, _ y: RGBA) -> Double {
    func luminance(_ c: RGBA) -> Double {
        func linear(_ v: Double) -> Double { v <= 0.04045 ? v / 12.92 : pow((v + 0.055) / 1.055, 2.4) }
        return 0.2126 * linear(c.r) + 0.7152 * linear(c.g) + 0.0722 * linear(c.b)
    }
    let (a, b) = (luminance(x), luminance(y))
    return (max(a, b) + 0.05) / (min(a, b) + 0.05)
}

@Suite("场景描述不带外观")
struct SceneTests {
    @Test func idleAdvertisesHotkey() {
        let scene = BarSceneBuilder.build(ShellModel(), now: 0)
        #expect(scene.kind == .idle)
        #expect(scene.accessibilityLabel == "Hammock，按 ⌃⇧ 空格 输入指令")
        #expect(scene.actions.map(\.id) == [.more, .summon] && scene.surfaceAction == .summon)
        #expect(!scene.isWorking)
    }

    @Test func everyKindHasAnAccessibleName() {
        var model = ShellModel()
        for session in SessionState.allCases {
            model.session = session
            let scene = BarSceneBuilder.build(model, now: 0)
            #expect(!scene.accessibilityLabel.isEmpty, "\(session)")
            for action in scene.actions { #expect(!action.accessibilityLabel.isEmpty) }
        }
    }
}
