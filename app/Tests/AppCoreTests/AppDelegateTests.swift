import AppKit
import AppUISamples
import Testing
@testable import AppCore
@testable import AppUI
@testable import HammockApp

/// 菜单只搭出来，不挂到应用上，屏幕上什么也没有。
@Suite("主菜单")
@MainActor
struct MainMenuTests {
    /// 少了哪一条，对应的快捷键就没反应，而且不报错。
    @Test func whatIsInIt() {
        let menus = mainMenu("Pond").items.compactMap(\.submenu)
        #expect(menus.map(\.title) == ["Pond", "编辑", "窗口"])
        #expect(menus[0].written == ["关于 Pond", "———", "设置…  ⌘,", "———", "隐藏 Pond  ⌘H", "隐藏其他  ⌥⌘H", "全部显示", "———", "退出 Pond  ⌘Q"])
        #expect(menus[1].written == ["撤销  ⌘Z", "重做  ⇧⌘Z", "———", "剪切  ⌘X", "拷贝  ⌘C", "粘贴  ⌘V", "全选  ⌘A"])
        #expect(menus[2].written == ["最小化  ⌘M", "关闭  ⌘W"])
        #expect(menus.map { $0.items.compactMap { $0.action.map(NSStringFromSelector) } } == [
            ["showAbout:", "showSettings:", "hide:", "hideOtherApplications:", "unhideAllApplications:", "terminate:"],
            ["undo:", "redo:", "cut:", "copy:", "paste:", "selectAll:"],
            ["performMiniaturize:", "performClose:"],
        ])
    }
}

extension NSMenu {
    /// 看得见的几行写成字，分隔线是“———”，后面跟着快捷键；点不了的加个括号。系统菜单没法离屏画，就这样对。
    var written: [String] {
        items.filter { !$0.isHidden }.map { item in
            if item.isSeparatorItem { return "———" }
            let mask = item.keyEquivalentModifierMask, key = item.keyEquivalent
            let shown = [(NSEvent.ModifierFlags.control, "⌃"), (.option, "⌥"), (.shift, "⇧"), (.command, "⌘")].filter { mask.contains($0.0) || $0.0 == .shift && key != key.lowercased() }.map(\.1).joined()
            return (item.isEnabled ? item.title : "（\(item.title)）") + (key.isEmpty ? "" : "  \(shown)\(key.uppercased())")
        }
    }
}

/// 菜单栏上的那一份：几种时候各有哪几行。只搭出来，不进菜单栏。
@Suite("菜单栏的菜单")
@MainActor
struct StatusMenuTests {
    private let listening = VoiceStatus(available: true, state: "live", muted: false)

    /// 点了哪一行就记下来。
    private final class Hand {
        var chosen: [StatusMenu.Choice] = [], option = false
    }

    private func menu(_ hand: Hand, canMove: Bool = false) -> StatusMenu {
        StatusMenu(nil, name: "Pond", canMove: canMove, optionHeld: { hand.option }) { hand.chosen.append($0) }
    }

    private func model(_ host: Supervisor.Status?, _ voice: VoiceStatus? = nil, _ settings: SettingsStatus? = SampleStatus.deepseek.status, mustMove: Bool = false) -> MenuModel {
        MenuModel(host: host, voice: voice, settings: settings, mustMove: mustMove)
    }

    @Test func everyKindOfDay() {
        let it = menu(Hand())
        func rows(_ model: MenuModel) -> [String] { it.show(model); return it.menu.written }
        let rest = ["———", "更换模型…", "设置…  ⌘,", "———", "退出 Pond  ⌘Q"]
        #expect(rows(model(.ready, listening)) == ["（正在聆听）", "静音", "隐藏胶囊"] + rest)
        #expect(rows(model(.ready, VoiceStatus(available: true, state: "live", muted: true))) == ["（已静音）", "取消静音", "隐藏胶囊"] + rest)
        #expect(rows(model(.ready, VoiceStatus(available: true, state: "off", muted: false))) == ["（未聆听）", "开始聆听", "隐藏胶囊"] + rest)
        #expect(rows(model(.ready, VoiceStatus(available: false, state: "off", muted: false, reason: "disabled"))) == ["（仅文字输入）", "隐藏胶囊"] + rest)
        #expect(rows(model(.starting)) == ["（正在启动…）"] + rest)
        #expect(rows(model(.waiting(30, failures: 6))) == ["（启动失败）", "重试"] + rest)
        #expect(rows(model(.ready, VoiceStatus(available: true, state: "ended", muted: false, reason: "error", code: "mic_denied"))) == ["（麦克风未授权）", "打开系统设置…", "开始聆听", "隐藏胶囊"] + rest)
        #expect(rows(model(.ready, listening, SampleStatus.fresh.status)) == ["（未连接模型）", "连接模型…", "静音", "隐藏胶囊", "———", "设置…  ⌘,", "———", "退出 Pond  ⌘Q"])
        #expect(rows(model(nil)) == ["（设置未完成）", "继续设置…", "———", "退出 Pond  ⌘Q"], "要改什么都在引导里改，设置还打不开")
        #expect(rows(model(nil, mustMove: true)) == ["（无法在此位置运行）", "移到“应用程序”…", "———", "退出 Pond  ⌘Q"])
        var away = model(.ready, VoiceStatus(available: true, state: "off", muted: false))
        away.hidden = true
        #expect(rows(away) == ["（未聆听）", "开始聆听", "显示胶囊"] + rest)
    }

    /// 查得了新版本才有那一行，查到了写是哪一版；放的地方不太好的多一行；给开发者看的，按着 Option 打开才有。
    @Test func whatIsNotAlwaysThere() {
        let hand = Hand(), it = menu(hand, canMove: true)
        it.show(model(.ready, listening))
        it.show(update: .check)
        #expect(it.menu.written == ["（正在聆听）", "静音", "隐藏胶囊", "———", "更换模型…", "设置…  ⌘,", "检查更新…", "移到“应用程序”…", "———", "退出 Pond  ⌘Q"])
        it.show(update: .found("1.2.0"))
        hand.option = true
        it.menuNeedsUpdate(it.menu)
        #expect(it.menu.written == ["（正在聆听）", "静音", "隐藏胶囊", "———", "更换模型…", "设置…  ⌘,", "更新到 1.2.0…", "移到“应用程序”…", "打开日志", "点击精度测试…", "———", "退出 Pond  ⌘Q"])
        it.show(model(.starting))
        #expect(!it.menu.written.contains("点击精度测试…") && it.menu.written.contains("打开日志"), "页面要从主机那儿开")
        it.show(model(nil))
        #expect(it.menu.written == ["（设置未完成）", "继续设置…", "———", "移到“应用程序”…", "打开日志", "———", "退出 Pond  ⌘Q"])
        hand.option = false
        it.menuNeedsUpdate(it.menu)
        it.show(model(nil, mustMove: true))
        #expect(it.menu.written.filter { $0 == "移到“应用程序”…" }.count == 1, "用不了的那种，状态下面已经有了")
    }

    /// 每一行点下去说的是哪件事。
    @Test func eachRowSaysWhatItIs() {
        Offscreen.prepare() // 菜单的动作由 NSApp 发，它还没有的时候点了什么也不发生
        let hand = Hand(), it = menu(hand, canMove: true)
        hand.option = true
        func chooseAll(_ model: MenuModel) -> [StatusMenu.Choice] {
            hand.chosen = []
            it.show(model)
            for (n, row) in it.menu.items.enumerated() where !row.isHidden && row.isEnabled && row.action != nil { it.menu.performActionForItem(at: n) }
            return hand.chosen
        }
        #expect(chooseAll(model(.ready, listening)) == [.toggle(.mute), .capsule(hidden: true), .model, .settings, .move, .log, .aim, .quit])
        it.show(update: .check)
        var away = model(.ready, listening, SampleStatus.fresh.status)
        away.hidden = true
        #expect(chooseAll(away) == [.fix(.settings(.model)), .toggle(.mute), .capsule(hidden: false), .settings, .checkUpdates, .move, .log, .aim, .quit])
        it.show(update: .found("1.2.0"))
        #expect(chooseAll(model(.waiting(30, failures: 6))) == [.fix(.retry), .model, .settings, .update, .move, .log, .quit])
    }
}

@Suite("菜单栏的标志")
@MainActor
struct MarkTests {
    /// 离屏画下来，看每个像素有多实。
    private func pixels(_ image: NSImage, _ side: Int) -> [UInt8] {
        let map = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: side, pixelsHigh: side, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: map)
        image.draw(in: NSRect(x: 0, y: 0, width: side, height: side))
        NSGraphicsContext.restoreGraphicsState()
        return (0..<side * side).map { UInt8(((map.colorAt(x: $0 % side, y: $0 / side)?.alphaComponent ?? 0) * 255).rounded()) }
    }

    /// 单色、由系统上色，18 点；出错时只多右下角一个点，标志还是那个标志。
    @Test(arguments: [18, 36]) func isOurOwnAndGetsADotWhenSomethingIsWrong(_ side: Int) {
        let calm = Mark.image(alert: false, says: "Pond：正在聆听"), alert = Mark.image(alert: true, says: "Pond：启动失败")
        #expect(calm.isTemplate && alert.isTemplate && calm.size == NSSize(width: 18, height: 18) && alert.accessibilityDescription == "Pond：启动失败")
        let a = pixels(calm, side), b = pixels(alert, side), solid = a.count { $0 > 200 }
        #expect(solid > side * side / 5 && solid < side * side / 2, "不是空的，也不是一整块：\(solid)")
        let changed = a.indices.filter { a[$0] != b[$0] }
        #expect(!changed.isEmpty && changed.allSatisfy { $0 % side > side * 6 / 10 && $0 / side > side * 6 / 10 }, "变的只有右下角")
        let middle = Int(Double(side) * 15.6 / 18), row = Int(Double(side) * 15.4 / 18)
        #expect(b[row * side + middle] > 200, "那儿有个点")
    }
}

/// 编出来的那个程序真的跑一下，只问它打算怎么起：不出界面，不起任何东西。
@Suite("打算怎么起")
struct PlanTests {
    @Test func saysWhatThePackagingChecksRead() throws {
        let process = Process(), out = Pipe()
        process.executableURL = Bundle(for: TempDir.self).bundleURL.deletingLastPathComponent().appendingPathComponent("Hammock")
        process.arguments = ["--plan"]
        process.standardOutput = out
        try process.run()
        let data = out.fileHandleForReading.readDataToEndOfFile()
        process.waitUntilExit()
        let plan = try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
        #expect(Set(plan.keys) == ["required", "missing", "onboarding", "arguments", "environment"])
        #expect(plan["onboarding"] as? Bool == true && plan["missing"] is [String] && plan["arguments"] is [String])
        #expect(plan["environment"] is [String: String])
    }
}
