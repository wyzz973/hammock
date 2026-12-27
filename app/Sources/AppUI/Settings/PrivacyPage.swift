import AppCore
import SwiftUI

/// 照现在的设置什么发给谁；哪些应用隐藏着，不进画面。
struct PrivacyPage: View {
    let model: SettingsModel
    let around: Surroundings
    @Environment(\.look) private var look

    var body: some View {
        Page("隐私") {
            if let now = model.status {
                FlowTable(Wording.flows(now) + check(now.settings))
                hidden(now.settings.screenHiddenApps)
            }
        }
    }

    /// 检查更新也是往外发，和别的写在一起。
    private func check(_ settings: SettingsStatus.Settings) -> [Wording.Flow] {
        guard settings.checkUpdates.using, let site = around.updates?.site else { return [] }
        return [Wording.Flow(what: "检查更新", detail: "仅查询最新版本", to: site, when: "每天最多一次")]
    }

    // MARK: 隐藏的应用

    private func hidden(_ setting: SettingsStatus.Setting<[String]>) -> some View {
        let locked = setting.from == .env, ids = setting.using
        // 名单里自带好几个密码管理器，多半没装：照样列出来，排在后面，标一声
        let apps = ids.map { (id: $0, app: around.own.app($0)) }, sorted = apps.filter { $0.app != nil } + apps.filter { $0.app == nil }
        return VStack(alignment: .leading, spacing: 10) {
            CardGroup("隐藏的应用") {
                if ids.isEmpty { Row("无") }
                ForEach(sorted, id: \.id) { one in
                    HiddenRow(name: one.app?.name ?? Self.known[one.id] ?? one.id, icon: one.app?.icon, absent: one.app == nil) { model.change(.screenHiddenApps(ids.filter { $0 != one.id })) }
                }
            }
            .off(locked)
            .animation(look.motion(Pace.snap), value: ids)
            if locked { Text(Wording.fixedByEnvironment).lettering(.note, Tone.text2).padding(.leading, 2) } else {
                HStack(spacing: 14) {
                    SmallButton("添加应用…") { add(to: ids) }
                    if setting.value != nil { LinkButton("恢复默认", kind: .blue, lettering: .control) { model.change(.screenHiddenApps(nil)) } }
                }
            }
        }
    }

    /// 名单里自带的几个，没装的时候问不出名字。
    private static let known = [
        "com.apple.keychainaccess": "钥匙串访问", "com.apple.Passwords": "密码", "com.1password.1password": "1Password", "com.agilebits.onepassword7": "1Password 7",
        "com.bitwarden.desktop": "Bitwarden", "org.keepassxc.keepassxc": "KeePassXC", "com.lastpass.LastPass": "LastPass",
    ]

    private func add(to ids: [String]) {
        model.start { model in
            var next = ids
            for url in await around.own.chooseApps() {
                guard let id = Bundle(url: url)?.bundleIdentifier else {
                    model.complain(.nameless(SettingsOutside.name(of: url)))
                    continue
                }
                if !next.contains(id) { next.append(id) }
            }
            if next != ids { await model.apply([.screenHiddenApps(next)]) }
        }
    }
}

private struct HiddenRow: View {
    let name: String
    let icon: NSImage?
    /// 这台电脑上没装。
    let absent: Bool
    let remove: () -> Void
    @Environment(\.look) private var look

    var body: some View {
        HStack(spacing: 10) {
            ZStack {
                if let icon { Image(nsImage: icon).resizable().interpolation(.high) } else { RoundedRectangle(cornerRadius: 5).strokeBorder(Tone.fieldLine, style: StrokeStyle(lineWidth: 1, dash: [3, 2.5])).padding(1.5) }
            }
            .frame(width: 22, height: 22)
            .accessibilityHidden(true)
            Text(name).lettering(.row, absent ? Tone.text2 : .text).lineLimit(1)
            if absent { Badge("未安装") }
            Spacer(minLength: 0)
            SmallButton("移除", action: remove).accessibilityLabel("移除 \(name)".snug)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 8)
        .frame(minHeight: look.tall(46))
    }
}
