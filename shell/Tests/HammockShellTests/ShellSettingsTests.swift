import AppKit
import Carbon.HIToolbox
import ShellCore
import Testing

@testable import HammockShell

/// 每个测试自己的一个空目录，用完删掉。从不碰用户的设置目录：读写都明说是哪个文件。
private struct TemporaryFile {
    let directory = FileManager.default.temporaryDirectory.appendingPathComponent("hammock-shell-test-\(UUID().uuidString)", isDirectory: true)
    var url: URL { directory.appendingPathComponent("shell.json") }

    init(_ text: String? = nil) throws {
        guard let text else { return }
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try Data(text.utf8).write(to: url)
    }

    var text: String? { try? String(contentsOf: url, encoding: .utf8) }
    var names: [String] { ((try? FileManager.default.contentsOfDirectory(atPath: directory.path)) ?? []).sorted() }
    func remove() { try? FileManager.default.removeItem(at: directory) }
}

/// 谁能读、谁能写。
private func mode(_ url: URL) throws -> Int { try #require(FileManager.default.attributesOfItem(atPath: url.path)[.posixPermissions] as? Int) }
private func setMode(_ mode: Int, _ url: URL) throws { try FileManager.default.setAttributes([.posixPermissions: mode], ofItemAtPath: url.path) }

private func load(_ text: String) throws -> ShellSettings {
    let file = try TemporaryFile(text)
    defer { file.remove() }
    return ShellSettings.load(from: file.url)
}

private func settings(anchor: BarAnchor = .top, hotkey: String = "ctrl+shift+space", reduceMotion: Bool? = nil) -> ShellSettings {
    var s = ShellSettings()
    s.anchor = anchor
    s.hotkey = hotkey
    s.reduceMotion = reduceMotion
    return s
}

@Suite("外壳的设置文件")
struct ShellSettingsFileTests {
    @Test("读回来还是它，写出来一个字节都不差")
    func roundTrip() throws {
        let plain = """
        {
          "anchor" : "top",
          "hotkey" : "ctrl+shift+space"
        }
        """
        let full = """
        {
          "anchor" : "topRight",
          "hotkey" : "cmd+shift+k",
          "reduceMotion" : true
        }
        """
        #expect(ShellSettings() == settings())
        for (text, value) in [(plain, settings()), (full, settings(anchor: .topRight, hotkey: "cmd+shift+k", reduceMotion: true))] {
            #expect(try load(text) == value)
            let file = try TemporaryFile()
            defer { file.remove() }
            value.save(to: file.url)
            #expect(file.text == text)
        }
    }

    @Test("文件里我们不认识的键：不碍事，存的时候原样留着；定过又恢复缺省的，那个键拿掉")
    func keepsWhatItDoesNotKnow() throws {
        let file = try TemporaryFile("""
        {
          "accent" : "#3DE0C2",
          "anchor" : "topRight",
          "hotkey" : "cmd+shift+k",
          "reduceMotion" : true,
          "speed" : "fast"
        }
        """)
        defer { file.remove() }
        var s = ShellSettings.load(from: file.url)
        #expect(s == settings(anchor: .topRight, hotkey: "cmd+shift+k", reduceMotion: true))
        s.take(PrefsMessage(hotkey: "cmd+shift+j", reduceMotion: .some(nil)))
        s.save(to: file.url)
        #expect(file.text == """
        {
          "accent" : "#3DE0C2",
          "anchor" : "topRight",
          "hotkey" : "shift+cmd+j",
          "speed" : "fast"
        }
        """)
    }

    @Test("原来的文件坏了：存的时候整个换成好的")
    func savesOverABrokenFile() throws {
        for broken in ["{", "[1]", ""] {
            let file = try TemporaryFile(broken)
            defer { file.remove() }
            settings(hotkey: "cmd+shift+k").save(to: file.url)
            #expect(ShellSettings.load(from: file.url) == settings(hotkey: "cmd+shift+k"))
        }
    }

    @Test("只有他自己读得到：文件 0600、目录 0700；已经是别人也能读的，存一次就收紧；只是读一遍的，不动它")
    func onlyHisToRead() throws {
        let fresh = try TemporaryFile()
        defer { fresh.remove() }
        settings().save(to: fresh.url)
        #expect(try [mode(fresh.url), mode(fresh.directory)] == [0o600, 0o700])

        let loose = try TemporaryFile("{}")
        defer { loose.remove() }
        try setMode(0o644, loose.url)
        try setMode(0o755, loose.directory)
        _ = ShellSettings.load(from: loose.url)
        #expect(try [mode(loose.url), mode(loose.directory)] == [0o644, 0o755])
        settings().save(to: loose.url)
        #expect(try [mode(loose.url), mode(loose.directory)] == [0o600, 0o700])
        #expect(loose.names == ["shell.json"])
    }

    @Test("先在旁边写好、落到盘上，再换上去：落不了盘的不换，原来那份还在，旁边也不留东西")
    func flushesBeforeItReplaces() throws {
        struct Seen: Equatable { var names: Int; var draft: String?; var draftMode: Int?; var target: String? }
        let file = try TemporaryFile("原来的")
        defer { file.remove() }
        var seen: [Seen] = []
        func look(_ answer: Bool) -> (Int32) -> Bool {
            { _ in
                let draft = file.names.first { $0 != "shell.json" }.map(file.directory.appendingPathComponent)
                seen.append(Seen(names: file.names.count, draft: draft.flatMap { try? String(contentsOf: $0, encoding: .utf8) }, draftMode: draft.flatMap { try? mode($0) }, target: file.text))
                return answer
            }
        }
        #expect(throws: (any Error).self) { try ShellSettings.replace(file.url, with: Data("新的".utf8), flush: look(false)) }
        #expect(file.text == "原来的" && file.names == ["shell.json"])
        try ShellSettings.replace(file.url, with: Data("新的".utf8), flush: look(true))
        #expect(file.text == "新的" && file.names == ["shell.json"])
        #expect(seen == Array(repeating: Seen(names: 2, draft: "新的", draftMode: 0o600, target: "原来的"), count: 2), "落盘的时候新的已经写全，原来那份还没动")
    }

    @Test("写不进去的，原来那份好好的；是个链接的，换的是它指到的那份，链接还是链接")
    func leavesTheRest() throws {
        let file = try TemporaryFile(#"{"hotkey":"cmd+shift+k"}"#)
        defer { try? setMode(0o700, file.directory); file.remove() }
        let elsewhere = try TemporaryFile(#"{"hotkey":"cmd+shift+j","accent":"mint"}"#)
        defer { elsewhere.remove() }
        // 建不了新文件的目录：save 会把目录的权限改回来，所以直接试换的那一步。
        try setMode(0o500, file.directory)
        #expect(throws: POSIXError(.EACCES)) { try ShellSettings.replace(file.url, with: Data()) }
        #expect(file.text == #"{"hotkey":"cmd+shift+k"}"#)

        let linked = try TemporaryFile()
        defer { linked.remove() }
        try FileManager.default.createDirectory(at: linked.directory, withIntermediateDirectories: true)
        try FileManager.default.createSymbolicLink(at: linked.url, withDestinationURL: elsewhere.url)
        settings(anchor: .topLeft).save(to: linked.url)
        #expect(try FileManager.default.destinationOfSymbolicLink(atPath: linked.url.path) == elsewhere.url.path)
        #expect(ShellSettings.load(from: elsewhere.url) == settings(anchor: .topLeft) && elsewhere.text?.contains("mint") == true)
        #expect(try mode(elsewhere.url) == 0o600)
    }

    @Test("没有文件、整个不是 JSON、不是对象：都用缺省的，和原来一样", arguments: ["", "{", "[]", "3", "null"])
    func unreadable(_ text: String) throws {
        #expect(try load(text) == ShellSettings())
        let missing = try TemporaryFile()
        #expect(ShellSettings.load(from: missing.url) == ShellSettings())
    }

    @Test("少一个键：只有它用缺省的")
    func missingKeys() throws {
        #expect(try load(#"{"anchor":"topLeft"}"#) == settings(anchor: .topLeft))
        #expect(try load(#"{"hotkey":"cmd+shift+k","reduceMotion":true}"#) == settings(hotkey: "cmd+shift+k", reduceMotion: true))
        #expect(try load("{}") == ShellSettings())
    }

    @Test("一个键写错了：只丢它", arguments: [
        (#"{"anchor":"middle","hotkey":"cmd+shift+k","reduceMotion":true}"#, settings(hotkey: "cmd+shift+k", reduceMotion: true)),
        (#"{"anchor":3,"hotkey":"cmd+shift+k","reduceMotion":true}"#, settings(hotkey: "cmd+shift+k", reduceMotion: true)),
        (#"{"anchor":"topLeft","hotkey":["cmd","k"],"reduceMotion":true}"#, settings(anchor: .topLeft, reduceMotion: true)),
        (#"{"anchor":"topLeft","hotkey":"cmd+shift+k","reduceMotion":"yes"}"#, settings(anchor: .topLeft, hotkey: "cmd+shift+k")),
        (#"{"anchor":null,"hotkey":null,"reduceMotion":true}"#, settings(reduceMotion: true)),
    ])
    func wrongKeys(_ text: String, _ expected: ShellSettings) throws {
        #expect(try load(text) == expected)
    }

    @Test("认得字、认不得意思的召唤键：用的是缺省的，写的那句留着")
    func unknownWords() throws {
        let s = try load(#"{"anchor":"topLeft","hotkey":"wat","extra":1}"#)
        #expect(s == settings(anchor: .topLeft, hotkey: "wat"))
        #expect(s.shortcut == .summonDefault)
    }

    @Test("动画：没定过就不写这个键；定了照写照读")
    func reduceMotion() throws {
        for choice in [true, false] {
            let file = try TemporaryFile()
            defer { file.remove() }
            settings(reduceMotion: choice).save(to: file.url)
            #expect(file.text?.contains(#""reduceMotion" : \#(choice)"#) == true)
            #expect(ShellSettings.load(from: file.url).reduceMotion == choice)
        }
        let file = try TemporaryFile()
        defer { file.remove() }
        settings().save(to: file.url)
        #expect(file.text?.contains("reduceMotion") == false)
    }

    @Test("设置窗口改的：没提到的不动，null 恢复缺省，看不懂的召唤键不换")
    func takesPrefs() {
        var s = settings(anchor: .topLeft, hotkey: "cmd+shift+k", reduceMotion: true)
        let before = s
        s.take(PrefsMessage())
        #expect(s == before)
        s.take(PrefsMessage(hotkey: "ctrl+wat"))
        #expect(s == before)
        s.take(PrefsMessage(hotkey: "⌃⌥J"))
        #expect(s == settings(anchor: .topLeft, hotkey: "ctrl+option+j", reduceMotion: true))
        s.take(PrefsMessage(reduceMotion: false))
        #expect(s.reduceMotion == false)
        s.take(PrefsMessage(hotkey: .some(nil), reduceMotion: .some(nil)))
        #expect(s == settings(anchor: .topLeft))
    }
}

/// 一整套真的控制层：胶囊在所有屏幕之外，没有启动（不建全屏的面板、不监听鼠标、不登记全局快捷键），登记召唤键的那一下是假的。
@MainActor private final class HiddenShell {
    let controller: ShellController
    let file: TemporaryFile
    /// 登记过哪些召唤键。
    var claimed: [String] = []
    /// 这些键登记不上。
    var taken: Set<String> = []
    private let output = Pipe()

    init(_ settings: ShellSettings = ShellSettings(), saves: Bool = true) throws {
        _ = NSApplication.shared
        let screen = try #require(NSScreen.main, "需要一块屏幕来算胶囊的尺寸")
        file = try TemporaryFile()
        controller = ShellController(settings: settings, theme: .standard, writer: LineWriter(handle: output.fileHandleForWriting), settingsFile: saves ? file.url : nil)
        controller.bar.place(on: screen)  // 只算好窗口的尺寸；这时还没有场景，面板不上屏
        controller.bar.panel.setFrameOrigin(NSPoint(x: -30000, y: -30000))
        controller.claimHotkey = { [weak self] shortcut in
            self?.claimed.append(shortcut.configString)
            return self?.taken.contains(shortcut.configString) == true ? OSStatus(eventHotKeyExistsErr) : noErr
        }
    }

    func prefs(_ fields: String) { controller.handle(line: #"{"type":"prefs",\#(fields)}"#) }

    var saved: ShellSettings? { file.text == nil ? nil : ShellSettings.load(from: file.url) }

    func close() {
        #expect(!controller.bar.panel.isKeyWindow, "全程不碰用户的键盘")
        #expect(NSScreen.screens.allSatisfy { !$0.frame.intersects(controller.bar.panel.frame) }, "也没有回到屏幕上")
        controller.bar.panel.orderOut(nil)
        file.remove()
        OverlayHub.shared = nil
        MotionPreference.reduced = { false }
        SystemPreferences.shared.chosenReduceMotion = nil
    }
}

@MainActor
@Suite("主机来的一行看不懂", .serialized)
struct UnreadableLineTests {
    @Test("日志里只有是哪一种、多长，没有他说的话")
    func saysNothingOfWhatWasSaid() throws {
        let said = "给王小明转两百块"
        let lines: [(line: String, kind: String?)] = [
            (said, nil),
            (#"{"type":"caption","text":"\#(said)","#, nil),
            (#"{"type":"caption","text":["\#(said)"]}"#, "caption"),
            (#"{"type":"ink","id":"a","shape":"\#(said)"}"#, "ink"),
            (#"{"type":"\#(said)","text":"\#(said)"}"#, nil),
            (#"{"type":"subtitle","text":"\#(said)"}"#, "subtitle"),
            (#"{"text":"\#(said)"}"#, nil),
            (#"["\#(said)"]"#, nil),
        ]
        let shell = try HiddenShell()
        defer { shell.close() }
        var logged: [String] = []
        shell.controller.warn = { logged.append($0) }
        for (line, _) in lines { shell.controller.handle(line: line) }
        #expect(logged.count == lines.count)
        for (text, (line, kind)) in zip(logged, lines) {
            #expect(!text.contains(said.prefix(3)), "\(text)")
            #expect(text.contains("\(line.utf8.count) 字节") && text.contains(kind ?? "说不出是哪一种"), "\(text)")
        }
    }
}

@MainActor
@Suite("设置窗口改了召唤键、动画：当场换上，自己存", .serialized)
struct PrefsTakeEffectTests {
    /// 换键成了会播报一句；测试里不真的念。
    init() { Announcer.muted = true }

    @Test("换召唤键：登记新的，待命的胶囊上写的也是新的，别的设置原样留着")
    func changesTheHotkey() throws {
        let shell = try HiddenShell(settings(anchor: .topLeft))
        defer { shell.close() }
        shell.controller.ownsHotkey = true
        shell.prefs(#""hotkey":"cmd+shift+k""#)
        #expect(shell.claimed == ["shift+cmd+k"])
        #expect(shell.controller.model.hotkeyDisplay == "⇧⌘K")
        #expect(shell.saved == settings(anchor: .topLeft, hotkey: "shift+cmd+k"))
        #expect(shell.controller.model.notice == nil)
        // 恢复缺省。
        shell.prefs(#""hotkey":null"#)
        #expect(shell.claimed == ["shift+cmd+k", "ctrl+shift+space"])
        #expect(shell.saved == settings(anchor: .topLeft))
    }

    @Test("没变、看不懂、没提到：不重新登记，也不写文件", arguments: [#""hotkey":"⌃⇧ space""#, #""hotkey":"ctrl+wat""#, #""reduceMotion":null"#, #""x":1"#])
    func leavesItAlone(_ fields: String) throws {
        let shell = try HiddenShell()
        defer { shell.close() }
        shell.controller.ownsHotkey = true
        shell.prefs(fields)
        #expect(shell.claimed.isEmpty)
        #expect(shell.saved == nil)
        #expect(shell.controller.model.hotkeyDisplay == Shortcut.summonDefault.display)
    }

    @Test("新的登记不上：接着用原来的，出那张提示卡，文件不动")
    func keepsTheOldOneWhenTheNewOneIsTaken() throws {
        let shell = try HiddenShell()
        defer { shell.close() }
        shell.controller.ownsHotkey = true
        shell.taken = ["shift+cmd+k"]
        shell.prefs(#""hotkey":"cmd+shift+k""#)
        #expect(shell.claimed == ["shift+cmd+k", "ctrl+shift+space"], "原来的重新登记上")
        #expect(shell.controller.model.hotkeyDisplay == Shortcut.summonDefault.display)
        #expect(shell.controller.model.notice?.shortcut == "⇧⌘K")
        #expect(shell.controller.model.notice?.reasons.contains("已被其他应用占用") == true)
        #expect(shell.saved == nil)
        // 再换一个能用的：旧的提示跟着收走。
        shell.prefs(#""hotkey":"cmd+shift+j""#)
        #expect(shell.controller.model.notice == nil)
        #expect(shell.saved?.hotkey == "shift+cmd+j")
    }

    @Test("这次运行不占全局快捷键（--no-hotkey）：只换字，不登记")
    func doesNotClaimWhenItOwnsNone() throws {
        let shell = try HiddenShell()
        defer { shell.close() }
        shell.prefs(#""hotkey":"cmd+shift+k""#)
        #expect(shell.claimed.isEmpty)
        #expect(shell.controller.model.hotkeyDisplay == "⇧⌘K")
        #expect(shell.saved?.hotkey == "shift+cmd+k")
    }

    @Test("动画：当场换，缺省跟着系统，定过的压过系统")
    func reduceMotion() throws {
        let system = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
        let shell = try HiddenShell()
        defer { shell.close() }
        #expect(SystemPreferences.shared.reduceMotion == system)
        for choice in [true, false] {
            shell.prefs(#""reduceMotion":\#(choice)"#)
            #expect(SystemPreferences.shared.reduceMotion == choice)
            #expect(shell.controller.bar.renderer.reducedMotion == choice && shell.controller.bar.stage.reducedMotion == choice)
            #expect(MotionPreference.reduced() == choice, "流光、墨和标签问的是这个")
            #expect(shell.saved?.reduceMotion == choice)
        }
        shell.prefs(#""reduceMotion":null"#)
        #expect(SystemPreferences.shared.reduceMotion == system)
        #expect(shell.controller.bar.renderer.reducedMotion == system)
        #expect(shell.file.text?.contains("reduceMotion") == false)
        #expect(shell.claimed.isEmpty, "和召唤键没有关系")
    }

    @Test("启动时文件里定过的就生效；命令行的 --reduce-motion 比它大")
    func fromTheFile() throws {
        let shell = try HiddenShell(settings(reduceMotion: true))
        defer { shell.close() }
        #expect(SystemPreferences.shared.reduceMotion)
        shell.prefs(#""reduceMotion":false"#)
        #expect(!SystemPreferences.shared.reduceMotion)
        SystemPreferences.shared.forceReduceMotion = true
        defer { SystemPreferences.shared.forceReduceMotion = false }
        #expect(SystemPreferences.shared.reduceMotion)
    }

    @Test("演示、回放不写盘")
    func demoDoesNotSave() throws {
        let shell = try HiddenShell(saves: false)
        defer { shell.close() }
        shell.prefs(#""hotkey":"cmd+shift+k","reduceMotion":true"#)
        #expect(shell.controller.settings == settings(hotkey: "shift+cmd+k", reduceMotion: true))
        #expect(shell.saved == nil)
    }
}
