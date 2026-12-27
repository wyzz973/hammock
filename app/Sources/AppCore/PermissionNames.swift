import Foundation

/// 三样要用户在系统里点头的权限。
public enum Permission: String, CaseIterable, Sendable { case microphone, screenRecording, control }

/// 系统设置里管这一样的那一页。名字和收不收拖动跟着系统版本变，只在这里写一份；
/// 主机那边的在 host/native/permissions.mjs，两边由一条测试比着。
public struct PermissionPage: Equatable, Sendable {
    public var name: String
    /// 能不能把应用拖进那一页的列表。不能的，只能一步一步指给他看。
    public var takesDrops: Bool
    public var link: String

    public static func of(_ permission: Permission, on system: OperatingSystemVersion = ProcessInfo.processInfo.operatingSystemVersion) -> PermissionPage {
        let version = (system.majorVersion, system.minorVersion)
        let base = "x-apple.systempreferences:com.apple.preference.security"
        switch permission {
        case .microphone: return PermissionPage(name: "麦克风", takesDrops: false, link: "\(base)?Privacy_Microphone")
        case .screenRecording: return PermissionPage(name: "录屏与系统录音", takesDrops: true, link: "\(base)?Privacy_ScreenCapture")
        case .control:
            let name = version < (27, 0) ? "辅助功能" : version < (27, 3) ? "设备控制和数据访问" : "系统与 App 保护覆盖"
            return PermissionPage(name: name, takesDrops: version < (27, 3), link: "\(base)?Privacy_Accessibility")
        }
    }
}
