import AppCore
import AppKit
import Foundation
import Testing
@testable import AppUI

@Suite("快捷键")
struct SummonKeyTests {
    @Test(arguments: [
        ("ctrl+shift+space", "⌃⇧ 空格", "Control Shift 空格"), ("cmd+shift+k", "⇧⌘K", "Shift Command K"), ("option+cmd+f5", "⌥⌘ F5", "Option Command F5"), ("option+return", "⌥↩", "Option ↩"),
    ]) func 读得懂存着的写法(_ written: String, _ shown: String, _ spoken: String) {
        let key = SummonKey(written)
        #expect(key.shown == shown && key.spoken == spoken)
        #expect(SummonKey(key.written) == key)
    }

    /// 他手写设置文件时的写法外壳都认，这里也要认，不然窗口里写的和真的登记的是两个。
    @Test func 手写的别的叫法也认() {
        #expect(SummonKey("Control+Opt+Esc") == SummonKey(53, [.control, .option]))
        #expect(SummonKey("⌃⌥空格") == SummonKey(49, [.control, .option]))
        #expect(SummonKey("command shift k") == SummonKey(40, [.command, .shift]))
        for odd in [nil, "", "ctrl+shift", "ctrl+space+k", "ctrl+hyper+k"] { #expect(SummonKey(odd) == .standard, "\(odd ?? "没写")：外壳用的是缺省那个") }
    }

    /// 登记它的是外壳：两边认得的键要一样多、一样准。
    private static let table = URL(fileURLWithPath: #filePath).appendingPathComponent("../../../../shell/Sources/ShellCore/Hotkey.swift").standardizedFileURL
    @Test(.enabled(if: FileManager.default.fileExists(atPath: table.path), "只有这一个包时没有外壳的源码")) func 和外壳认得的键一样() throws {
        let source = try String(contentsOf: Self.table, encoding: .utf8)
        let names = try #require(source.firstMatch(of: /static let keyNames: \[String: UInt16\] = \[([^\]]*)\]/)).1
        let shell = Dictionary(uniqueKeysWithValues: names.matches(of: /"([^"]+)": (\d+)/).map { (String($0.1), UInt16($0.2)!) })
        #expect(shell == SummonKey.keys.merging(SummonKey.aliases) { $1 })
    }

    @Test(arguments: [
        ("k", "需包含"), ("shift+k", "需包含"), ("cmd+c", "请再加"), ("cmd+space", "聚焦搜索"), ("ctrl+space", "切换输入法"), ("ctrl+option+space", "切换输入法"), ("ctrl+cmd+space", "表情与符号"), ("cmd+tab", "切换应用"),
    ]) func 用不了的说得出为什么(_ written: String, _ why: String) {
        #expect(SystemKeys(inputSources: 2).objection(to: SummonKey(written))?.contains(why) == true)
    }

    @Test(arguments: ["ctrl+shift+space", "cmd+shift+k", "option+space", "ctrl+f5"]) func 用得了的不拦(_ written: String) {
        #expect(SystemKeys(inputSources: 2).objection(to: SummonKey(written)) == nil)
    }

    @Test func 看系统现在怎么设的() {
        let next = SummonKey("ctrl+option+space"), spotlight = SummonKey("cmd+space")
        #expect(SystemKeys(inputSources: 1).objection(to: next) == nil, "只有一种输入法，那两个键不起作用")
        #expect(SystemKeys(inputSources: 1, voiceOver: true).objection(to: next)?.contains("旁白") == true)
        #expect(SystemKeys(table: ["64": ["enabled": false]]).objection(to: spotlight) == nil, "他自己关掉了聚焦的快捷键")
        // 聚焦改成了 ⌥空格（524288 是系统里 ⌥ 的那一位）
        let moved = SystemKeys(table: ["64": ["enabled": true, "value": ["parameters": [32, 49, 524_288]]]])
        #expect(moved.objection(to: spotlight) == nil)
        #expect(moved.objection(to: SummonKey("option+space"))?.contains("聚焦搜索") == true)
        #expect(SystemKeys().objection(to: SummonKey(10, .command)) == "不支持此按键", "键盘上有、外壳不认的键")
    }
}
