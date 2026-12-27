import Foundation
import Testing

/// docs/dev/writing.md 的叫法表：同一样东西只有一个叫法。照那张表查界面上的字，注释不算。
@Suite("叫法")
struct NamesTests {
    @Test func 不用的叫法一个都没有() throws {
        let app = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let guide = try String(contentsOf: app.appendingPathComponent("../docs/dev/writing.md"), encoding: .utf8)
        // | 移除 | 拿掉 |：前一格是该用的，后一格是不用的几个
        let rows = try #require(guide.components(separatedBy: "\n## 叫法").last).split(separator: "\n").filter { $0.hasPrefix("| ") }.dropFirst()
            .map { $0.split(separator: "|").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty } }
        #expect(rows.count > 15 && rows.allSatisfy { $0.count == 2 })

        let sources = try #require(FileManager.default.enumerator(at: app.appendingPathComponent("Sources"), includingPropertiesForKeys: nil)).compactMap { $0 as? URL }.filter { $0.pathExtension == "swift" }
        #expect(sources.count > 60)
        for file in sources {
            // 只进日志的几句不算
            let text = try String(contentsOf: file, encoding: .utf8).replacing(/(?m)(^|\s)\/\/.*$/, with: "").replacing(/(?m)^.*\b(?:note|failAll|SpawnError)\(.*$/, with: "")
            let words = text.matches(of: /"((?:[^"\\\n]|\\.)*)"/).map { String($0.1) }.filter { $0.contains(/\p{Han}/) }
            for row in rows {
                // 选项叫“关闭”，不叫“不用”：只有整个标签就这两个字的才算，句子里照常能说“不用”
                let whole = row[0].contains("（选项）")
                for name in row[1].components(separatedBy: "、") {
                    for one in words where whole ? one == name : one.contains(name) { Issue.record("\(file.lastPathComponent) 里还写着“\(one)”，“\(name)”该叫“\(row[0])”") }
                }
            }
        }
    }
}
