import AppCore
import AppKit
import AppUI
import AppUISamples
import SwiftUI

// 把界面画成图，不上屏、不抢焦点：
//   swift run --package-path app AppUIShots <放图的目录> [图名…]
// 不写图名就全画，每张都出浅深两份。focus-<引导的一屏> 要单独点名：按着 Tab 一站一站走，每站一张；一次只能走一屏（见 Pretend）。图标从仓库的设计稿里拿，所以要在仓库根目录跑，找不到就用一个空白的。

MainActor.assumeIsolated {
    Offscreen.prepare()
    guard CommandLine.arguments.count > 1 else {
        print("用法：AppUIShots <放图的目录> [图名…]")
        exit(1)
    }
    let out = URL(fileURLWithPath: CommandLine.arguments[1]), wanted = Set(CommandLine.arguments.dropFirst(2))
    let icon = NSImage(contentsOfFile: "docs/ux/setup/icon.png")
    NSApp.applicationIconImage = icon // 真的窗口里用的是它；这个进程不进程序坞，换了也看不见

    @MainActor func save(_ name: String, _ size: CGSize = Framed<EmptyView>.canvas, scale: CGFloat = 2, @ViewBuilder _ view: (_ dark: Bool) -> some View) {
        guard wanted.isEmpty || wanted.contains(name) else { return }
        for dark in [false, true] {
            let view = view(dark).environment(\.appIcon, icon).environment(\.clock, .still(0))
            try! Offscreen.write(Offscreen.image(view, size: size, dark: dark, scale: scale), to: out.appendingPathComponent(name + (dark ? "-dark.png" : ".png")))
        }
    }

    // 零件
    save("parts", CGSize(width: 1320, height: 860)) { _ in PartsSheet() }
    for shot in TrayShot.allCases { save(shot.rawValue) { _ in TraySheet(shot) } }

    // 引导左边的画面，一项一项亮起来，一格一格的，从左到右、从上到下
    for (gift, words) in [(Gift.think, "已连接"), (.hear, "正在聆听"), (.see, "已授权"), (.act, "已授权")] {
        let before = Gift.allCases.prefix { $0 != gift }
        save("strip-\(gift)", CGSize(width: Stage.width * 5, height: 1200), scale: 1) { _ in
            Strip(count: 10, columns: 5) { u in
                Stage(posed: Dictionary(uniqueKeysWithValues: before.map { ($0, 1.0) } + [(gift, u)]), caption: words).frame(width: Stage.width, height: 600)
            }
        }
    }

    // 真的两扇窗
    @MainActor func shoot(_ name: String, _ window: @MainActor () -> NSWindow) {
        save(name) { dark in Framed(lights: .none) { Image(decorative: Offscreen.image(of: window(), dark: dark, settle: 0.4), scale: 2) } }
    }
    for sample in SampleStatus.allCases { shoot("window-settings-\(sample)") { SampleWindows.settings(sample) } }
    for state in SampleWindows.Odd.allCases { shoot("window-settings-\(state)") { SampleWindows.settings(state) } }
    // 设置的每一页、每种小窗、每个状态：settings-…；后面加 +big +bigger +solid +strong +calm 是开了辅助功能以后的样子，要点名才画
    for scene in SettingsScene.all {
        shoot("settings-\(scene.name)") { scene.make(Look()) }
        for (name, look) in [("big", Look(scale: 1.15)), ("bigger", Look(scale: 1.35)), ("solid", Look(solid: true)), ("strong", Look(strong: true)), ("calm", Look(calm: true))] where wanted.contains("settings-\(scene.name)+\(name)") {
            shoot("settings-\(scene.name)+\(name)") { scene.make(look) }
        }
    }
    // 引导每一屏的每一种样子
    @MainActor func guide(_ shot: GuideShot, _ name: String, _ look: Look = Look()) { shoot("guide-" + name) { wait { await shot.window(look).window } } }
    for shot in GuideShot.allCases { guide(shot, shot.rawValue) }
    for (name, look) in [("big", Look(scale: 1.15)), ("bigger", Look(scale: 1.35)), ("solid", Look(solid: true)), ("strong", Look(strong: true)), ("calm", Look(calm: true))] {
        for shot in [GuideShot.welcome, .welcomeImport, .welcomeImportOff, .welcomeImporting, .welcomeImportFailed, .welcomeImportKeys, .welcomeImportNone, .welcomeImportUnreadable, .think, .thinkNoted, .thinkBroken, .thinkHeldBroken, .thinkOther, .hear, .hearBroken, .hearCloudJoin, .hearLiveField, .see, .act, .actNew, .actSome, .ready, .readyMissing, .readyWaiting, .readyHeld, .readyTyping, .move] { guide(shot, "\(shot.rawValue)-\(name)", look) }
    }
    for shot in GivingSheet.Shot.allCases { save("giving-\(shot.rawValue)") { _ in GivingSheet(shot) } }
}

// 焦点圈
MainActor.assumeIsolated {
    guard let name = CommandLine.arguments.dropFirst(2).first(where: { $0.hasPrefix("focus-") }), let shot = GuideShot(rawValue: String(name.dropFirst(6))) else { return }
    let window = wait { await shot.window().window }
    Pretend.front(window)
    for n in 1...9 {
        Pretend.press(.tab, in: window)
        for dark in [false, true] {
            try! Offscreen.write(Offscreen.image(of: window, dark: dark), to: URL(fileURLWithPath: CommandLine.arguments[1]).appendingPathComponent("\(name)-\(n)\(dark ? "-dark" : "").png"))
        }
    }
}

/// 等一件要花点时间的事做完。
@MainActor func wait<Value>(_ work: @escaping @MainActor () async -> Value) -> Value {
    var done: Value?
    Task { done = await work() }
    while done == nil { Offscreen.spin(0.01) }
    return done!
}

/// 一格一格排开。
struct Strip<Cell: View>: View {
    let count: Int, columns: Int
    @ViewBuilder let cell: (Double) -> Cell

    var body: some View {
        VStack(spacing: 0) {
            ForEach(Array(stride(from: 0, to: count, by: columns)), id: \.self) { from in
                HStack(spacing: 0) { ForEach(from..<from + columns, id: \.self) { cell(Double($0) / Double(count - 1)) } }
            }
        }
    }
}
