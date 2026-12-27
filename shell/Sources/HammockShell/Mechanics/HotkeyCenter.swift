import AppKit
import Carbon.HIToolbox
import ShellCore

/// 全局快捷键：Carbon 的 RegisterEventHotKey，不需要辅助功能或输入监控权限。
/// 回调在主线程上，带着按键发生的时间（开机以来的秒数），用来量召唤延迟。
/// 也收“松开”：按住召唤键 0.35 秒开始对话（规格第 10 节）要知道键松开了没有。按下照旧立刻回调，召唤的延迟不变。
@MainActor final class HotkeyCenter {
    static let shared = HotkeyCenter()

    private var handler: EventHandlerRef?
    private var refs: [UInt32: EventHotKeyRef] = [:]
    private var actions: [UInt32: @MainActor (Double) -> Void] = [:]
    private var releases: [UInt32: @MainActor (Double) -> Void] = [:]

    /// 只有召唤键一个全局快捷键。“继续”是胶囊有键盘焦点时的回车，不占全局的。
    enum ID: UInt32 {
        case summon = 1
    }

    /// 注册；返回 Carbon 的状态码（noErr 为成功，eventHotKeyExistsErr 表示别的应用占用了）。
    /// `released` 在键松开时调用（可以不给）。
    @discardableResult
    func register(_ id: ID, _ shortcut: Shortcut, action: @escaping @MainActor (Double) -> Void, released: (@MainActor (Double) -> Void)? = nil) -> OSStatus {
        installHandler()
        unregister(id)
        var ref: EventHotKeyRef?
        let hotKeyID = EventHotKeyID(signature: OSType(0x484D_5348), id: id.rawValue)  // 'HMSH'
        let status = RegisterEventHotKey(UInt32(shortcut.keyCode), shortcut.carbonModifiers, hotKeyID, GetApplicationEventTarget(), 0, &ref)
        if status == noErr, let ref {
            refs[id.rawValue] = ref
            actions[id.rawValue] = action
            releases[id.rawValue] = released
        }
        return status
    }

    func unregister(_ id: ID) {
        if let ref = refs.removeValue(forKey: id.rawValue) { UnregisterEventHotKey(ref) }
        actions[id.rawValue] = nil
        releases[id.rawValue] = nil
    }

    fileprivate func fire(_ id: UInt32, pressed: Bool, at time: Double) {
        if pressed {
            actions[id]?(time)
        } else {
            releases[id]?(time)
        }
    }

    private func installHandler() {
        guard handler == nil else { return }
        var specs = [
            EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed)),
            EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyReleased)),
        ]
        InstallEventHandler(GetApplicationEventTarget(), { _, event, _ -> OSStatus in
            guard let event else { return OSStatus(eventNotHandledErr) }
            var hotKey = EventHotKeyID()
            let status = GetEventParameter(event, EventParamName(kEventParamDirectObject), EventParamType(typeEventHotKeyID), nil,
                                           MemoryLayout<EventHotKeyID>.size, nil, &hotKey)
            guard status == noErr else { return status }
            let time = GetEventTime(event)
            let pressed = GetEventKind(event) == UInt32(kEventHotKeyPressed)
            MainActor.assumeIsolated { HotkeyCenter.shared.fire(hotKey.id, pressed: pressed, at: time) }
            return noErr
        }, specs.count, &specs, nil, &handler)
    }

    // MARK: 冲突检测

    /// 读系统快捷键表和启用的输入源，判断召唤键是否和系统冲突。
    func conflicts(for shortcut: Shortcut, registrationStatus: OSStatus) -> [HotkeyConflict] {
        HotkeyConflicts.detect(
            shortcut, symbolicHotKeys: Self.symbolicHotKeys(), enabledInputSources: Self.enabledInputSources(),
            voiceOverEnabled: SystemPreferences.shared.voiceOverEnabled,
            registrationFailed: registrationStatus != noErr)
    }

    func suggestion(avoiding shortcut: Shortcut) -> Shortcut? {
        HotkeyConflicts.suggestion(
            avoiding: shortcut, symbolicHotKeys: Self.symbolicHotKeys(), enabledInputSources: Self.enabledInputSources(),
            voiceOverEnabled: SystemPreferences.shared.voiceOverEnabled)
    }

    static func symbolicHotKeys() -> [String: Any]? {
        CFPreferencesCopyAppValue("AppleSymbolicHotKeys" as CFString, "com.apple.symbolichotkeys" as CFString) as? [String: Any]
    }

    static func enabledInputSources() -> [[String: Any]]? {
        CFPreferencesCopyAppValue("AppleEnabledInputSources" as CFString, "com.apple.HIToolbox" as CFString) as? [[String: Any]]
    }

    /// 召唤键的修饰键这一刻是不是都还按着（读的是键盘的真实状态，不需要任何权限）。
    static func modifiersHeld(_ shortcut: Shortcut) -> Bool {
        Shortcut.modifiers(fromEventFlags: UInt64(NSEvent.modifierFlags.rawValue)).isSuperset(of: shortcut.modifiers)
    }
}
