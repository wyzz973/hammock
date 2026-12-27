import CoreGraphics
import Testing
@testable import ShellCore

// 胶囊上的“⋯”和它的菜单、藏起来、退出（docs/UX.md 第 6 节“菜单”）。系统菜单没法离屏画，这里把菜单写成文字对着看。

private struct Harness {
    var model = ShellModel()
    var effects: [ShellEffect] = []

    mutating func send(_ event: ShellEvent) { effects += ShellReducer().reduce(&model, event) }
    /// 标准输入来的一行。
    mutating func line(_ text: String, at t: Double) throws { send(.inbound(try InboundParser.parse(line: text).get(), at: t)) }
    mutating func click(_ action: BarAction, at t: Double, origin: InputOrigin = .physical) { send(.action(action, origin: origin, at: t)) }
    mutating func pick(_ command: CapsuleCommand, at t: Double, origin: InputOrigin = .physical) { send(.command(command, origin: origin, at: t)) }
    mutating func clear() { effects = [] }

    var sent: [String] { effects.compactMap { if case .send(let m) = $0 { return m.line } else { return nil } } }
    var announcements: [String] { effects.compactMap { if case .announce(let s) = $0 { return s } else { return nil } } }
    var shownMenus: [CapsuleMenu] { effects.compactMap { if case .showMenu(let m) = $0 { return m } else { return nil } } }
    func scheduled(_ id: TimerID) -> Double? { effects.reversed().compactMap { if case .schedule(id, let at) = $0 { return at } else { return nil } }.first }
    func scene(at t: Double) -> BarScene { BarSceneBuilder.build(model, now: t) }
    /// 现在的菜单，一行一项：名字、快捷键；点不了的打括号，组之间一条线。
    var menu: String { Self.text(CapsuleMenu.build(model)) }

    static func text(_ menu: CapsuleMenu) -> String {
        menu.groups.map { group in
            group.map { item in
                let line = [item.title, item.shortcut?.display].compactMap { $0 }.joined(separator: "  ")
                return item.enabled ? line : "（\(line)）"
            }.joined(separator: "\n")
        }.joined(separator: "\n———\n")
    }

    static let voice = #"{"type":"voice","available":true,"state":"live","local":true}"#
    /// 只听不说，开着。
    static func ear() throws -> Harness {
        var h = Harness()
        try h.line(voice, at: 0)
        h.clear()
        return h
    }
    static let confirm = #"{"type":"confirm","id":"c1","title":"要发送这封邮件吗？","primary":"发送","secondary":"取消"}"#
}

@Suite("“⋯”在哪些胶囊上")
struct MoreButtonTests {
    @Test("待命、小胶囊、对话条、输入条上都有；手上有事时那个位置是停止")
    func whereItIs() throws {
        #expect(Harness().scene(at: 0).actions.map(\.id) == [.more, .summon])
        var h = try Harness.ear()
        #expect(h.scene(at: 0).kind == .ear && h.scene(at: 0).actions.map(\.id) == [.muteVoice, .more, .summon])
        try h.line(#"{"type":"voice_text","text":"把这张","final":false}"#, at: 1)
        #expect(h.scene(at: 1).kind == .conversation && h.scene(at: 1).actions.map(\.id) == [.muteVoice, .more])
        try h.line(#"{"type":"state","state":"acting"}"#, at: 2)
        #expect(h.scene(at: 2).actions.map(\.id) == [.muteVoice, .stop], "对话条上手里有事")
        // 平常的对话，没有事在做：结束对话的右边。
        var talk = Harness()
        try talk.line(#"{"type":"voice","available":true,"state":"live"}"#, at: 0)
        #expect(talk.scene(at: 0).actions.map(\.id) == [.muteVoice, .endVoice, .more])
        // 打字时：没接语音模型、接了、对话开着。
        var typing = Harness()
        typing.send(.summon(at: 1))
        #expect(typing.scene(at: 1).actions.map(\.id) == [.submitIntent, .more])
        talk.send(.summon(at: 1))
        #expect(talk.scene(at: 1).actions.map(\.id) == [.submitIntent, .muteVoice, .endVoice, .more])
        // 状态条、卡片上没有：那儿有停止，右键照样出菜单。
        typing.send(.cancel(at: 2))
        try typing.line(#"{"type":"state","state":"planning"}"#, at: 3)
        #expect(typing.scene(at: 3).actions.map(\.id) == [.stop])
    }

    @Test("读屏叫它“更多”，和停止是同一个钮")
    func name() {
        #expect(BarSceneBuilder.moreAction.accessibilityLabel == "更多")
        #expect(BarAction.stop.button == .more && BarAction.more.button == .more)
        #expect(Copy.tip(.more) == "更多")
    }

    @Test("点它出菜单；只认真人的，读屏的算")
    func humansOnly() {
        for origin in [InputOrigin.physical, .accessibility, .scripted] {
            var h = Harness()
            h.click(.more, at: 1, origin: origin)
            #expect(h.shownMenus.count == 1, "\(origin)")
        }
        var h = Harness()
        h.click(.more, at: 1, origin: .synthetic(pid: 7))
        h.send(.openMenu(origin: .synthetic(pid: 7), at: 1))
        #expect(h.shownMenus.isEmpty)
        h.send(.openMenu(origin: .physical, at: 1))
        #expect(h.shownMenus.count == 1, "右键、按住 Control 点")
    }

    @Test("事情刚做完的 0.5 秒里点它不算：那儿刚才还是停止")
    func rightAfterStop() throws {
        var h = Harness()
        try h.line(#"{"type":"state","state":"acting"}"#, at: 1)
        try h.line(#"{"type":"done","summary":"好了","quiet":true}"#, at: 5)
        h.clear()
        h.click(.more, at: 5.4)
        #expect(h.shownMenus.isEmpty)
        h.click(.more, at: 5.6)
        #expect(h.shownMenus.count == 1)
    }
}

@Suite("胶囊的菜单")
struct CapsuleMenuTests {
    @Test("待命，没接语音模型")
    func idle() {
        #expect(Harness().menu == """
        输入指令…  ⌃⇧ 空格
        ———
        更换模型…
        设置…
        ———
        隐藏胶囊
        退出 Hammock
        """)
    }

    @Test("正在聆听、静音了、没在听")
    func voice() throws {
        var h = try Harness.ear()
        #expect(h.menu == """
        静音
        输入指令…  ⌃⇧ 空格
        ———
        更换模型…
        设置…
        ———
        隐藏胶囊
        退出 Hammock
        """)
        h.click(.muteVoice, at: 1)
        #expect(h.menu.hasPrefix("取消静音\n输入指令…"), "主机还没回话，写的已经是下一步")
        try h.line(#"{"type":"voice","available":true,"state":"off","local":true}"#, at: 2)
        #expect(h.menu.hasPrefix("开始聆听\n输入指令…"))
        try h.line(#"{"type":"voice","available":false}"#, at: 3)
        #expect(h.menu.hasPrefix("输入指令…"))
    }

    @Test("手上有事：第一项是停止")
    func working() throws {
        var h = try Harness.ear()
        try h.line(#"{"type":"state","state":"acting"}"#, at: 1)
        #expect(h.menu == """
        停止
        静音
        输入指令…  ⌃⇧ 空格
        ———
        更换模型…
        设置…
        ———
        隐藏胶囊
        退出 Hammock
        """)
    }

    @Test("确认卡开着：能停止、能退出，没有“同意”，也藏不起来")
    func confirming() throws {
        var h = try Harness.ear()
        try h.line(#"{"type":"state","state":"acting"}"#, at: 1)
        try h.line(Harness.confirm, at: 2)
        #expect(h.menu == """
        停止
        静音
        （输入指令…  ⌃⇧ 空格）
        ———
        更换模型…
        设置…
        ———
        （隐藏胶囊）
        退出 Hammock
        """)
        h.clear()
        h.pick(.hide, at: 3)
        #expect(h.effects.isEmpty && !h.model.hidden)
        // 菜单里的每一项都不替用户点“发送”。
        for command in CapsuleCommand.allCases {
            var each = h
            each.pick(command, at: 3)
            #expect(!each.sent.contains { $0.contains("approve") }, "\(command)")
        }
    }

    @Test("停下来等他：能停止，藏不起来；正在打字：不再列“输入指令…”能点")
    func waiting() throws {
        var h = Harness()
        try h.line(#"{"type":"state","state":"yielded"}"#, at: 1)
        #expect(h.menu.contains("（隐藏胶囊）") && !h.menu.contains("（输入指令"))
        var typing = Harness()
        typing.send(.summon(at: 1))
        #expect(typing.menu.hasPrefix("（输入指令…  ⌃⇧ 空格）") && !typing.menu.contains("（隐藏胶囊）"))
    }

    @Test("快捷键写用户自己的；没登记上的不写；没有设置窗口的不列那两项")
    func shortcutAndSettings() {
        var h = Harness()
        h.send(.hotkeyApplied(Shortcut(keyCode: Shortcut.space, modifiers: .option)))
        #expect(h.menu.hasPrefix("输入指令…  ⌥ 空格\n"))
        h.send(.hotkeyApplied(Shortcut.summonDefault, works: false))
        #expect(h.menu.hasPrefix("输入指令…\n"))
        #expect(h.menu.contains("隐藏胶囊"), "菜单栏上还能叫它回来")
        h.model.hasSettings = false
        #expect(h.menu == "输入指令…\n———\n退出 Hammock", "快捷键不行、又没有菜单栏图标：藏了就叫不回来")
        h.send(.hotkeyApplied(Shortcut.summonDefault))
        #expect(h.menu == "输入指令…  ⌃⇧ 空格\n———\n隐藏胶囊\n退出 Hammock")
    }

    @Test("每一项做什么")
    func commands() throws {
        var h = try Harness.ear()
        h.pick(.mute, at: 1)
        h.pick(.unmute, at: 2)
        #expect(h.sent == [#"{"type":"voice","action":"mute"}"#, #"{"type":"voice","action":"unmute"}"#])
        h.clear()
        h.pick(.type, at: 3)
        #expect(h.effects == [.openInput], "和按召唤键走一条路")
        h.clear()
        h.pick(.model, at: 4)
        h.pick(.settings, at: 5)
        #expect(h.sent == [#"{"type":"open","page":"model"}"#, #"{"type":"open"}"#], "“设置…”不说哪一页：上次看的那页")
        try h.line(#"{"type":"voice","available":true,"state":"off","local":true}"#, at: 6)
        h.clear()
        h.pick(.listen, at: 7)
        #expect(h.sent == [#"{"type":"voice","action":"start"}"#])
    }

    @Test("别的进程合成的、说不清是谁选的都不算；说不清的只有停止照做")
    func humansOnly() throws {
        for command in CapsuleCommand.allCases {
            var h = try Harness.ear()
            try h.line(#"{"type":"state","state":"acting"}"#, at: 1)
            h.clear()
            h.pick(command, at: 2, origin: .synthetic(pid: 7))
            #expect(h.sent.isEmpty && !h.effects.contains(.openInput) && !h.model.hidden, "\(command)")
            h.pick(command, at: 2, origin: .unknown)
            #expect(h.sent == (command == .stop ? [#"{"type":"stop","source":"button"}"#] : []), "\(command)")
        }
    }

    @Test("菜单开着的时候情况变了：每一项照现在的样子再看一遍")
    func stale() throws {
        var h = try Harness.ear()
        try h.line(#"{"type":"state","state":"acting"}"#, at: 1)
        try h.line(#"{"type":"state","state":"idle"}"#, at: 2)
        h.clear()
        h.pick(.stop, at: 3)
        #expect(h.effects.isEmpty, "已经做完了，没有东西可停")
        try h.line(Harness.confirm, at: 4)
        h.clear()
        h.pick(.hide, at: 5)
        #expect(h.effects.isEmpty, "刚出来一张确认卡")
        h.pick(.unmute, at: 6)
        #expect(h.sent.isEmpty, "本来就没静音")
    }
}

@Suite("藏起来")
struct HideTests {
    /// 写完“已隐藏”、麦克风也关了。
    private func hidden(from start: Harness, at t: Double = 1) throws -> Harness {
        var h = start
        h.pick(.hide, at: t)
        if h.model.voice.isOpen { try h.line(#"{"type":"voice","available":true,"state":"off","local":true}"#, at: t + 0.1) }
        h.send(.timer(.hideDismiss, at: t + Behavior.standard.hiddenNotice))
        #expect(!h.model.isShown)
        h.clear()
        return h
    }

    @Test("先告诉主机，写 1.6 秒怎么叫回来，再淡出")
    func says() throws {
        var h = Harness()
        h.pick(.hide, at: 1)
        #expect(h.sent == [#"{"type":"capsule","hidden":true}"#])
        #expect(h.scheduled(.hideDismiss) == 2.6)
        #expect(h.announcements == ["已隐藏，按 Control Shift 空格 显示"])
        let scene = h.scene(at: 1.1)
        #expect(scene.kind == .hidden && scene.title == "已隐藏，按 ⌃⇧ 空格 显示" && scene.actions.isEmpty)
        #expect(h.model.isShown)
        h.send(.timer(.hideDismiss, at: 2.6))
        #expect(!h.model.isShown)
    }

    @Test("快捷键没登记上：不叫他按，说菜单栏")
    func withoutHotkey() {
        var h = Harness()
        h.send(.hotkeyApplied(Shortcut.summonDefault, works: false))
        h.pick(.hide, at: 1)
        #expect(h.scene(at: 1).title == "已隐藏，可从菜单栏显示")
    }

    @Test("麦克风还没关上就不淡出，钮一直看得见；关上了才走")
    func waitsForTheMicrophone() throws {
        var h = try Harness.ear()
        h.pick(.hide, at: 1)
        #expect(h.scene(at: 1).actions.map(\.id) == [.muteVoice] && h.scene(at: 1).voice != nil)
        h.send(.timer(.hideDismiss, at: 2.6))
        #expect(h.model.isShown, "主机还没说关了")
        try h.line(#"{"type":"voice","available":true,"state":"ended","local":true,"reason":"user"}"#, at: 3)
        #expect(!h.model.isShown && !h.model.voice.isOpen)
    }

    @Test("按召唤键回来，一起打开输入；告诉主机接着听")
    func hotkeyBringsItBack() throws {
        var h = try hidden(from: Harness.ear())
        h.send(.summon(at: 5))
        #expect(h.sent == [#"{"type":"capsule","hidden":false}"#, #"{"type":"summon"}"#])
        #expect(!h.model.hidden && h.model.isShown && h.scene(at: 5).kind == .listening)
    }

    @Test("主机让它回来（菜单栏、又打开了一次应用）：回到平常的样子，不打开输入；本来就在的回一声就行")
    func hostBringsItBack() throws {
        var h = try hidden(from: Harness.ear())
        try h.line(#"{"type":"capsule","hidden":false}"#, at: 5)
        #expect(h.sent == [#"{"type":"capsule","hidden":false}"#] && h.model.isShown && h.scene(at: 5).kind == .idle)
        h.clear()
        try h.line(#"{"type":"capsule","hidden":false}"#, at: 6)
        #expect(h.sent == [#"{"type":"capsule","hidden":false}"#] && h.model.isShown)
    }

    @Test("主机让它藏（菜单栏）：和在胶囊上选一样；已经藏着再说一遍，不再写一遍")
    func hostHidesIt() throws {
        var h = Harness()
        try h.line(#"{"type":"capsule","hidden":true}"#, at: 1)
        #expect(h.sent == [#"{"type":"capsule","hidden":true}"#] && h.scene(at: 1).kind == .hidden)
        h.send(.timer(.hideDismiss, at: 2.6))
        h.clear()
        try h.line(#"{"type":"capsule","hidden":true}"#, at: 5)
        #expect(h.sent == [#"{"type":"capsule","hidden":true}"#] && h.announcements.isEmpty && !h.model.isShown)
    }

    @Test("藏着的时候要确认：自己出来，答完再收，不再写“已隐藏”，也不替他开麦克风")
    func confirmBringsItOut() throws {
        var h = try hidden(from: Harness.ear())
        try h.line(#"{"type":"state","state":"acting"}"#, at: 5)
        #expect(!h.model.isShown, "只是接着做")
        try h.line(Harness.confirm, at: 6)
        #expect(h.model.isShown && h.scene(at: 6).kind == .confirming)
        #expect(h.sent.isEmpty, "没说回来了：麦克风还关着")
        h.click(.approve, at: 7)
        #expect(h.model.isShown, "“已确认”停一会儿")
        try h.line(#"{"type":"confirm_clear","id":"c1"}"#, at: 7.2)
        #expect(!h.model.isShown && h.model.hidden && h.announcements.allSatisfy { !$0.contains("已隐藏") })
    }

    @Test("停下了、出错了、问了一句在等：都自己出来；处理完再收")
    func anythingThatNeedsHim() throws {
        var paused = try hidden(from: Harness())
        try paused.line(#"{"type":"state","state":"yielded","pause":{"reason":"error","message":"模型未响应"}}"#, at: 5)
        #expect(paused.model.isShown && paused.scene(at: 5).title == "模型未响应")
        paused.click(.resume, at: 6)
        #expect(!paused.model.isShown)

        var failed = try hidden(from: Harness())
        try failed.line(#"{"type":"fail","message":"未找到目标，已停止。请换个说法重试"}"#, at: 5)
        #expect(failed.model.isShown && failed.scene(at: 5).kind == .failed)
        failed.click(.dismiss, at: 6)
        #expect(!failed.model.isShown)

        var asked = try hidden(from: Harness())
        try asked.line(#"{"type":"state","state":"listening"}"#, at: 5)
        #expect(asked.model.isShown && asked.scene(at: 5).kind == .listening)

        var voice = try hidden(from: Harness.ear())
        try voice.line(#"{"type":"voice","available":true,"state":"ended","local":true,"reason":"error","error":{"code":"mic_denied"}}"#, at: 5)
        #expect(voice.model.isShown && voice.scene(at: 5).title == "麦克风未授权")
        voice.click(.dismissVoice, at: 6)
        #expect(!voice.model.isShown)
    }

    @Test("出来的时候按召唤键：就算叫回来了，答完不再收")
    func summonWhileACardIsUp() throws {
        var h = try hidden(from: Harness.ear())
        try h.line(Harness.confirm, at: 6)
        h.send(.summon(at: 7))
        #expect(h.sent == [#"{"type":"capsule","hidden":false}"#] && h.model.wantsKeyboard)
        try h.line(#"{"type":"confirm_clear","id":"c1"}"#, at: 8)
        #expect(h.model.isShown)
    }

    @Test("麦克风开着，胶囊就看得见：别处让它听（按住召唤键、主机自己开了）")
    func neverListensUnseen() throws {
        var h = try hidden(from: Harness.ear())
        h.click(.startVoice, at: 5)
        #expect(h.sent == [#"{"type":"voice","action":"start"}"#, #"{"type":"capsule","hidden":false}"#], "先说要听：不照藏之前的静音来")
        #expect(h.model.isShown && !h.model.hidden)
        var other = try hidden(from: Harness.ear())
        try other.line(Harness.voice, at: 5)
        #expect(other.model.isShown && other.scene(at: 5).voice?.mic == .live)
    }

    @Test("菜单栏里选隐藏时正有一张确认卡：卡片留着，答完才走")
    func hostHidesUnderACard() throws {
        var h = Harness()
        try h.line(Harness.confirm, at: 1)
        h.clear()
        try h.line(#"{"type":"capsule","hidden":true}"#, at: 2)
        #expect(h.sent == [#"{"type":"capsule","hidden":true}"#] && h.scene(at: 2).kind == .confirming && h.model.isShown)
        try h.line(#"{"type":"confirm_clear","id":"c1"}"#, at: 3)
        #expect(!h.model.isShown)
    }

    @Test("出错的卡片开着时隐藏：一起收掉，不留着它又把胶囊叫出来")
    func takesTheErrorCardAway() throws {
        var h = try Harness.ear()
        try h.line(#"{"type":"voice","available":true,"state":"ended","local":true,"reason":"error","error":{"code":"no_key","open":"voice"}}"#, at: 1)
        #expect(h.model.voice.failure != nil)
        h.pick(.hide, at: 2)
        #expect(h.model.voice.failure == nil && h.scene(at: 2).kind == .hidden)
        var failed = Harness()
        try failed.line(#"{"type":"fail","message":"x"}"#, at: 1)
        failed.pick(.hide, at: 2)
        #expect(failed.scene(at: 2).kind == .hidden && failed.sent == [#"{"type":"capsule","hidden":true}"#, #"{"type":"dismiss"}"#])
    }

    @Test("正在打字时隐藏：输入收起来，键盘还回去")
    func typing() {
        var h = Harness()
        h.send(.summon(at: 1))
        h.send(.inputChanged("写到一半"))
        h.pick(.hide, at: 2)
        #expect(!h.model.wantsKeyboard && h.model.listening == nil && h.scene(at: 2).kind == .hidden)
    }

    @Test("上一个外壳没了的时候藏着：这一个起来接着藏，不出声、不闪一下")
    func startsHidden() throws {
        var h = Harness()
        h.model.hidden = true
        #expect(!h.model.isShown)
        try h.line(#"{"type":"state","state":"idle"}"#, at: 1)
        try h.line(#"{"type":"voice","available":true,"state":"off","local":true}"#, at: 1)
        #expect(!h.model.isShown && h.sent.isEmpty)
        h.send(.summon(at: 5))
        #expect(h.model.isShown && h.sent.first == #"{"type":"capsule","hidden":false}"#)
    }
}

@Suite("从菜单退出")
struct QuitTests {
    @Test("没有事：只说要退出")
    func idle() {
        var h = Harness()
        h.pick(.quit, at: 1)
        #expect(h.sent == [#"{"type":"quit"}"#])
    }

    @Test("手上有事、有张确认卡在等：先停手再退")
    func stopsFirst() throws {
        var h = Harness()
        try h.line(#"{"type":"state","state":"acting"}"#, at: 1)
        h.pick(.quit, at: 2)
        #expect(h.sent == [#"{"type":"stop","source":"button"}"#, #"{"type":"quit"}"#])
        var asking = Harness()
        try asking.line(Harness.confirm, at: 1)
        asking.pick(.quit, at: 2)
        #expect(asking.sent == [#"{"type":"stop","source":"button"}"#, #"{"type":"quit"}"#])
    }
}

@Suite("菜单、藏起来、退出的消息")
struct CapsuleMessageTests {
    @Test("主机来的：要写明藏还是不藏")
    func inbound() throws {
        #expect(try InboundParser.parse(line: #"{"type":"capsule","hidden":true}"#).get() == .capsule(hidden: true))
        #expect(try InboundParser.parse(line: #"{"type":"capsule","hidden":false}"#).get() == .capsule(hidden: false))
        for bad in [#"{"type":"capsule"}"#, #"{"type":"capsule","hidden":"yes"}"#] {
            #expect(throws: MessageError.self) { try InboundParser.parse(line: bad).get() }
        }
        #expect(InboundMessage.capsule(hidden: true).typeName == "capsule")
    }

    @Test("发出去的样子")
    func outbound() {
        #expect(OutboundMessage.capsule(hidden: true).line == #"{"type":"capsule","hidden":true}"#)
        #expect(OutboundMessage.quit.line == #"{"type":"quit"}"#)
        #expect(OutboundMessage.open(nil).line == #"{"type":"open"}"#)
        #expect([OutboundMessage.capsule(hidden: false), .quit, .open(nil)].map(\.typeName) == ["capsule", "quit", "open"])
    }
}
