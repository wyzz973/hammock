import AppCore
import SwiftUI

/// 三项系统授权，和去授权的按钮。叫什么跟着系统版本走。
struct AccessPage: View {
    let outside: Outside
    let around: Surroundings
    /// 语音开着，用得着麦克风。
    let hears: Bool

    var body: some View {
        Page("权限") {
            VStack(alignment: .leading, spacing: 10) {
                CardGroup {
                    row(.microphone, .hear) { microphone }
                    row(.screenRecording, .see) { ask(.screenRecording, around.permissions.map { $0.screenRecording ? .given : .missing("未授权") }) }
                    row(.control, .act) { ask(.control, around.permissions.map { $0.control == .all ? .given : .missing($0.control == .some ? "仅部分应用" : "未授权") }) }
                }
                SmallButton("重新运行设置向导…") { around.guideAgain() }
            }
        }
    }

    private func row(_ permission: Permission, _ glyph: Glyph, @ViewBuilder _ state: () -> some View) -> some View { Row(outside.page(permission).name, note(permission), glyph: glyph, trailing: state) }

    /// 正在系统设置里授权的，写在那一页怎么做：浮条要用鼠标拖，只用键盘的、用旁白的照这句做。
    private func note(_ permission: Permission) -> String? {
        if permission == .control, around.permissions?.control == .some { return Trouble.onlySomeApps.next }
        guard around.granting.permission == permission else { return nil }
        if permission == .microphone { return "在列表中打开 \(outside.product.name) 的开关".snug }
        return outside.page(permission).takesDrops ? "将应用拖入列表，或点按“+”添加" : "点按“+”添加应用，再选“绕过系统保护”"
    }

    private enum Given: Equatable { case given, missing(String) }

    @ViewBuilder private var microphone: some View {
        switch around.permissions?.mic {
        case .notAsked:
            // 没问过的，系统设置那一页里还没有我们，只能先问
            Tag("未授权", hears ? .no : .quiet)
            SmallButton("允许使用麦克风…", kind: hears ? .tint : .plain) {
                _ = Task {
                    await around.own.askMicrophone()
                    around.permissions = await outside.permissions()
                }
            }
        case .restricted: Tag("管理员已禁用", .no)
        case let mic: ask(.microphone, mic.map { $0 == .granted ? .given : .missing("未授权") })
        }
    }

    @ViewBuilder private func ask(_ permission: Permission, _ given: Given?) -> some View {
        let name = outside.page(permission).name
        switch given {
        case .given: Tag("已授权", .ok)
        case .missing(let words):
            Tag(words, .no)
            SmallButton("打开系统设置", kind: .tint) { around.grant(permission) }.accessibilityLabel("打开系统设置，\(name)")
        case nil where around.asked:
            Tag("无法检测", .quiet)
            SmallButton("打开系统设置") { outside.openPage(permission) }.accessibilityLabel("打开系统设置，\(name)")
        case nil: AfterAWhile(0.5) { Spinner() }
        }
    }
}
