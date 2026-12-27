import AppKit
import ShellCore
import Testing

@testable import HammockShell

/// 输入框里的 ⌘V、⌘C、⌘X、⌘A、⌘Z、⇧⌘Z。外壳没有主菜单，系统没地方把这些键交给输入框，它得自己接。
///
/// 按键事件直接交给面板的 performKeyEquivalent：应用收到带 ⌘ 的键，第一步问的就是它。
/// 面板只建不上屏，也不是 key window，不碰用户的屏幕和键盘。
/// 剪贴板换成测试自己的一块（见 PrivateEditor），用户的剪贴板一个字也不读、不写。
@MainActor
@Suite("输入框的编辑快捷键", .serialized)
struct InputEditingTests {
    /// 输入框的编辑器：复制、剪切、粘贴都改到一块私有的剪贴板上，别的和系统的一样。
    final class PrivateEditor: NSTextView {
        let board = NSPasteboard.withUniqueName()
        override func paste(_ sender: Any?) { readSelection(from: board) }
        override func copy(_ sender: Any?) { writeSelection(to: board, types: writablePasteboardTypes) }
        override func cut(_ sender: Any?) {
            copy(sender)
            delete(sender)
        }
    }

    /// 一个真的胶囊，正在输入。
    @MainActor final class Desk: NSObject, NSWindowDelegate {
        let bar = BarController(theme: .standard, anchor: .top)
        let editor = PrivateEditor(frame: .zero)
        /// 控制层收到的字，按先后。回车发出去的是它，不是输入框里画着的。
        private(set) var typed: [String] = []

        override init() {
            super.init()
            editor.isFieldEditor = true
            bar.panel.delegate = self
            bar.onInputChanged = { [weak self] in self?.typed.append($0) }
            // 不调用 show（那会让面板上屏），输入框直接摆出来。
            bar.input.frame = CGRect(x: 0, y: 0, width: 300, height: 24)
            bar.input.isHidden = false
            bar.panel.makeFirstResponder(bar.input)
        }

        func windowWillReturnFieldEditor(_ sender: NSWindow, to client: Any?) -> Any? { editor }

        var text: String { bar.input.stringValue }

        func type(_ text: String) {
            editor.insertText(text, replacementRange: NSRange(location: NSNotFound, length: 0))
        }

        func put(_ text: String) {
            editor.board.clearContents()
            editor.board.setString(text, forType: .string)
        }

        var clipboard: String? { editor.board.string(forType: .string) }

        /// 按一下，返回输入框接没接。
        @discardableResult
        func press(_ characters: String, _ flags: NSEvent.ModifierFlags = .command) throws -> Bool {
            let event = try #require(NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: flags, timestamp: ProcessInfo.processInfo.systemUptime,
                                                      windowNumber: bar.panel.windowNumber, context: nil, characters: characters,
                                                      charactersIgnoringModifiers: characters, isARepeat: false, keyCode: 0))
            return bar.panel.performKeyEquivalent(with: event)
        }
    }

    private func desk() throws -> Desk {
        _ = NSApplication.shared
        let desk = Desk()
        try #require(desk.bar.input.currentEditor() === desk.editor, "编辑器得是测试的那个，不然会动到用户的剪贴板")
        try #require(!desk.bar.panel.isVisible && !desk.bar.panel.isKeyWindow, "不上屏，不碰键盘")
        return desk
    }

    @Test func pasteTurnsLineBreaksIntoSpaces() throws {
        let d = try desk()
        defer { d.editor.board.releaseGlobally() }
        d.type("转发：")
        d.put("第一行\n第二行\r第三行")
        #expect(try d.press("v"))
        #expect(d.text == "转发：第一行 第二行 第三行", "输入框只有一行，换行变成空格")
        #expect(d.typed.last == d.text)
    }

    @Test func pasteReplacesWhatIsSelected() throws {
        let d = try desk()
        defer { d.editor.board.releaseGlobally() }
        d.type("发给张三")
        d.put("李四")
        d.editor.setSelectedRange(NSRange(location: 2, length: 2))
        #expect(try d.press("v"))
        #expect(d.text == "发给李四")
    }

    @Test func copyAndCutTakeTheSelection() throws {
        let d = try desk()
        defer { d.editor.board.releaseGlobally() }
        d.type("把附件存到桌面")
        d.editor.setSelectedRange(NSRange(location: 1, length: 2))
        #expect(try d.press("c"))
        #expect(d.clipboard == "附件")
        #expect(d.text == "把附件存到桌面", "复制不改字")
        #expect(try d.press("a"))
        #expect(d.editor.selectedRange() == NSRange(location: 0, length: 7))
        #expect(try d.press("x"))
        #expect(d.clipboard == "把附件存到桌面")
        #expect(d.text == "")
        #expect(d.typed.last == "")
    }

    @Test func copyingNothingKeepsTheClipboard() throws {
        let d = try desk()
        defer { d.editor.board.releaseGlobally() }
        d.type("没选中")
        d.put("用户原来复制的")
        #expect(try d.press("c"))
        #expect(try d.press("x"))
        #expect(d.clipboard == "用户原来复制的", "没选中东西时不能把剪贴板清空")
        #expect(d.text == "没选中")
    }

    /// 撤销和重做以后，系统不报“文字变了”。不补报一声的话，回车发出去的还是撤销之前的字。
    @Test func undoAndRedoReachTheControllerToo() throws {
        let d = try desk()
        defer { d.editor.board.releaseGlobally() }
        // 打字算不进来：撤销按事件分步，测试里没有主循环，打字和剪切会算成同一步。
        d.bar.setInputText("转发给张三")
        try d.press("a")
        try d.press("x")
        #expect(d.text == "")
        #expect(try d.press("z"))
        #expect(d.text == "转发给张三")
        #expect(d.typed.last == "转发给张三")
        #expect(try d.press("z", [.command, .shift]))
        #expect(d.text == "")
        #expect(d.typed.last == "")
    }

    @Test func undoWithNothingToUndoDoesNothing() throws {
        let d = try desk()
        defer { d.editor.board.releaseGlobally() }
        d.type("上一次说的")
        // 新的一次召唤：输入框里换成别的字，上一次的不该被撤销回来。
        d.bar.setInputText("没发出去的")
        let before = d.typed.count
        #expect(try d.press("z"))
        #expect(try d.press("z", [.command, .shift]))
        #expect(d.text == "没发出去的")
        #expect(d.typed.count == before)
    }

    @Test func compositionIsLeftToTheInputMethod() throws {
        let d = try desk()
        defer { d.editor.board.releaseGlobally() }
        d.put("剪贴板")
        d.editor.setMarkedText("pin yin", selectedRange: NSRange(location: 7, length: 0), replacementRange: NSRange(location: NSNotFound, length: 0))
        try #require(d.editor.hasMarkedText())
        for key in ["v", "c", "x", "a", "z"] {
            #expect(try !d.press(key), "正在组字，⌘\(key.uppercased()) 不拦")
        }
        #expect(d.editor.hasMarkedText())
        #expect(d.text == "pin yin")
        #expect(d.clipboard == "剪贴板")
    }

    @Test func otherShortcutsPassThrough() throws {
        let d = try desk()
        defer { d.editor.board.releaseGlobally() }
        d.put("剪贴板")
        d.type("原来的")
        #expect(try !d.press("v", [.command, .option]))
        #expect(try !d.press("v", [.command, .control]))
        #expect(try !d.press("b"))
        #expect(d.text == "原来的")
    }

    @Test func onlyWhileTyping() throws {
        let d = try desk()
        defer { d.editor.board.releaseGlobally() }
        d.put("剪贴板")
        d.type("原来的")
        // 键盘在胶囊上、不在输入框里（确认卡、用 ⇥ 选钮的时候）。
        d.bar.panel.makeFirstResponder(d.bar.root)
        #expect(try !d.press("v"))
        #expect(d.text == "原来的")
    }
}
