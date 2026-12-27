import Foundation

// 输入框的编辑快捷键：⌘V ⌘C ⌘X ⌘A ⌘Z ⇧⌘Z 各是哪个动作。
// 别的应用靠主菜单里的“编辑”菜单认这些键；外壳没有主菜单，输入框得自己认。这里只有纯逻辑。

public enum EditCommand: String, Sendable, CaseIterable, Equatable {
    case paste, copy, cut, selectAll, undo, redo

    /// `characters` 用按键事件的 characters：按着 ⌘ 时俄文、注音这类键盘布局给的也是拉丁字母。
    /// ⇧⌘Z 给大写还是小写，各个布局不一样，所以不看大小写。
    /// 带 ⌃ 或 ⌥ 的是别的快捷键，不认；⇧ 只配 Z。
    public init?(characters: String?, modifiers: Shortcut.Modifiers) {
        switch (characters?.lowercased(), modifiers) {
        case ("v"?, .command): self = .paste
        case ("c"?, .command): self = .copy
        case ("x"?, .command): self = .cut
        case ("a"?, .command): self = .selectAll
        case ("z"?, .command): self = .undo
        case ("z"?, [.shift, .command]): self = .redo
        default: return nil
        }
    }
}
