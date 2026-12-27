import Foundation

/// 菜单里的一项做什么。
public enum CapsuleCommand: String, Sendable, CaseIterable, Equatable {
    case stop, mute, unmute, listen, type, model, settings, hide, quit
}

/// 胶囊的菜单：点“⋯”、右键、按住 Control 点。这里定有哪几项、叫什么；画成系统菜单是 BarController 的事。
/// 确认卡开着时照样弹得出来，但里面没有“同意”：那一下只认卡片上的钮。
public struct CapsuleMenu: Sendable, Equatable {
    public struct Item: Sendable, Equatable {
        public var command: CapsuleCommand
        public var title: String
        /// 写在右边的快捷键。
        public var shortcut: Shortcut?
        public var enabled: Bool

        public init(_ command: CapsuleCommand, _ title: String, shortcut: Shortcut? = nil, enabled: Bool = true) {
            self.command = command
            self.title = title
            self.shortcut = shortcut
            self.enabled = enabled
        }
    }

    /// 一组一组的，组之间隔一条线。
    public var groups: [[Item]]

    public init(groups: [[Item]]) { self.groups = groups }

    public var items: [Item] { groups.flatMap { $0 } }

    public static func build(_ m: ShellModel) -> CapsuleMenu {
        var now: [Item] = []
        if m.canStop { now.append(Item(.stop, Copy.stop)) }
        if m.voice.available {
            now.append(!m.voice.isOpen ? Item(.listen, Copy.menuListen) : m.voice.effectiveMuted ? Item(.unmute, Copy.menuUnmute) : Item(.mute, Copy.menuMute))
        }
        // 输入框已经开着，或者有张卡片在等他：这一项没有用处。
        let typing = m.listening?.summonedLocally == true
        let carded = m.confirm?.isPending == true || m.fail != nil || m.voice.failure != nil
        now.append(Item(.type, Copy.menuType, shortcut: m.hotkeyWorks ? m.hotkey : nil, enabled: !typing && !carded))

        let settings = m.hasSettings ? [Item(.model, Copy.menuModel), Item(.settings, Copy.menuSettings)] : []
        // 没有叫它回来的办法就不能藏：快捷键没登记上，又没有菜单栏图标。
        let away = m.hotkeyWorks || m.hasSettings ? [Item(.hide, Copy.menuHide, enabled: !m.asking)] : []
        return CapsuleMenu(groups: [now, settings, away + [Item(.quit, Copy.menuQuit)]].filter { !$0.isEmpty })
    }
}
