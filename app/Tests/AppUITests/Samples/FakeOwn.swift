import AppCore
import AppKit
import AppUI

/// 假的“只有设置窗口要向系统要的”：不看这台电脑上装了什么、设了什么代理，也不弹任何窗口。
@MainActor
package final class FakeOwn {
    /// 装着哪些应用：包标识 → 名字。
    package var installed = ["com.apple.Passwords": "密码", "com.1password.1password": "1Password"]
    /// 选应用窗口里挑中的。
    package var picked: [URL] = []
    package var keys = SystemKeys(inputSources: 2)
    package var proxy = SystemProxy.none
    package var languages = ["zh-CN", "zh-TW", "zh-HK", "yue-CN", "en-US", "en-GB", "ja-JP", "ko-KR", "fr-FR", "de-DE", "es-ES", "it-IT"]
    package var licenses = [SettingsOutside.License(name: "Cua Driver", text: FakeOwn.mit("Cua AI, Inc.")), SettingsOutside.License(name: "DeepSeek Harness", text: FakeOwn.mit("DeepSeek"))]
    /// 装听写要多久，装到几成的时候报一声，装不装得上。
    package var installing = Duration.zero
    package var installDone = 0.42
    package var installFails = false
    /// 被叫做了什么。
    package private(set) var did: [String] = []

    package init() {}

    package var own: SettingsOutside {
        SettingsOutside(
            app: { [self] id in installed[id].map { SettingsOutside.App(id: id, name: $0, icon: Self.icon(id)) } },
            chooseApps: { [self] in did.append("chooseApps"); return picked },
            keys: { [self] in keys }, proxy: { [self] in proxy }, languages: { [self] in await MainActor.run { languages } },
            installEar: { [self] language, progress in
                await MainActor.run {
                    did.append("installEar \(language)")
                    progress(installDone)
                }
                try await Task.sleep(for: installing)
                if await MainActor.run(body: { installFails }) { throw CocoaError(.fileWriteOutOfSpace) }
            },
            askMicrophone: { [self] in await MainActor.run { did.append("askMicrophone") } },
            openLoginItems: { [self] in did.append("openLoginItems") }, licenses: { [self] in licenses })
    }

    /// 一眼看得出是画的图标。
    private static func icon(_ id: String) -> NSImage {
        let hue = CGFloat(id.unicodeScalars.reduce(0) { $0 + Int($1.value) } % 100) / 100
        return NSImage(size: NSSize(width: 64, height: 64), flipped: false) { box in
            NSColor(hue: hue, saturation: 0.45, brightness: 0.9, alpha: 1).setFill()
            NSBezierPath(roundedRect: box.insetBy(dx: 5, dy: 5), xRadius: 13, yRadius: 13).fill()
            NSColor.white.withAlphaComponent(0.85).setFill()
            NSBezierPath(ovalIn: box.insetBy(dx: 21, dy: 21)).fill()
            return true
        }
    }

    private static func mit(_ who: String) -> String {
        """
        MIT License

        Copyright (c) 2026 \(who)

        Permission is hereby granted, free of charge, to any person obtaining a copy
        of this software and associated documentation files (the "Software"), to deal
        in the Software without restriction, including without limitation the rights
        to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
        copies of the Software, and to permit persons to whom the Software is
        furnished to do so, subject to the following conditions:

        The above copyright notice and this permission notice shall be included in all
        copies or substantial portions of the Software.

        THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
        IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
        FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.
        """
    }
}
