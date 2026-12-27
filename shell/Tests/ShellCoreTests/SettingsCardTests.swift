import CoreGraphics
import Testing
@testable import ShellCore

// 要到我们自己的设置里补一样的卡片：没装语音组件、没填密钥、密钥无效、额度用尽这些。还有这台电脑不支持本机识别的那张。
// 主机没点明去哪一页（open）时，没有“打开设置”这个钮：点了也没有人接。

private struct Harness {
    var model = ShellModel()
    var effects: [ShellEffect] = []

    mutating func send(_ event: ShellEvent) { effects += ShellReducer().reduce(&model, event) }
    mutating func inbound(_ message: InboundMessage, at t: Double) { send(.inbound(message, at: t)) }
    /// 标准输入来的一行。
    mutating func line(_ text: String, at t: Double) throws { inbound(try InboundParser.parse(line: text).get(), at: t) }
    mutating func click(_ action: BarAction, at t: Double, origin: InputOrigin = .physical) { send(.action(action, origin: origin, at: t)) }
    mutating func clear() { effects = [] }

    var sent: [String] { effects.compactMap { if case .send(let m) = $0 { return m.line } else { return nil } } }
    var announcements: [String] { effects.compactMap { if case .announce(let s) = $0 { return s } else { return nil } } }
    func scene(at t: Double) -> BarScene { BarSceneBuilder.build(model, now: t) }

    /// 只听不说，一打开就报这个错。
    static func failed(_ error: String) throws -> Harness {
        var h = Harness()
        try h.line(#"{"type":"voice","available":true,"state":"connecting","local":true}"#, at: 0)
        h.clear()
        try h.line(#"{"type":"voice","available":true,"state":"ended","local":true,"reason":"error","error":\#(error)}"#, at: 1)
        return h
    }

    /// 整台电脑模式里动着手，停下来说一段话。
    static func paused(_ pause: String) throws -> Harness {
        var h = Harness()
        try h.line(#"{"type":"state","state":"acting","scope":"screen","display":1}"#, at: 0)
        h.clear()
        try h.line(#"{"type":"state","state":"yielded","scope":"screen","pause":\#(pause)}"#, at: 1)
        return h
    }
}

@Suite("用不了本机识别的卡片")
struct EarCardTests {
    @Test("没装语音组件：标题说清缺什么，按钮是“打开设置”，发 open 去语音那一页")
    func missing() throws {
        var h = try Harness.failed(#"{"code":"ear_missing","message":"系统里没有装 中文 的听写模型","open":"voice"}"#)
        let scene = h.scene(at: 1)
        #expect(scene.kind == .voiceFailed)
        #expect(scene.title == "未安装语音组件" && scene.subtitle == nil)
        #expect(scene.actions.map(\.label) == ["打开设置", "取消"])
        #expect(scene.actions.map(\.id) == [.openAppSettings, .dismissVoice])
        #expect(scene.defaultAction == .openAppSettings && scene.cancelAction == .dismissVoice)
        #expect(h.announcements == ["未安装语音组件"])
        #expect(h.sent.isEmpty, "它不会自己打开设置")
        h.clear()
        h.click(.openAppSettings, at: 2, origin: .synthetic(pid: 1))
        #expect(h.sent.isEmpty, "别的进程不能替你点")
        h.clear()
        h.click(.openMicSettings, at: 2)
        h.click(.retryVoice, at: 2)
        #expect(h.effects.isEmpty, "这张卡上没有的按钮不起作用")
        h.click(.openAppSettings, at: 2)
        #expect(h.sent == [#"{"type":"open","page":"voice"}"#])
        #expect(!h.effects.contains(.openMicrophoneSettings), "不是麦克风那一页")
        #expect(h.scene(at: 2).kind == .idle, "卡片收起")
        #expect(!h.model.wantsKeyboard)
    }

    @Test("没装，主机又没点明去哪一页：没有设置窗口可以打开，只说去哪儿装，按钮是“关闭”", arguments: [
        #"{"code":"ear_missing"}"#, #"{"code":"ear_missing","open":"somewhere"}"#, #"{"code":"ear_missing","open":null}"#,
    ])
    func missingWithoutSettings(_ error: String) throws {
        var h = try Harness.failed(error)
        let scene = h.scene(at: 1)
        #expect(scene.kind == .voiceFailed && scene.title == "未安装语音组件")
        #expect(scene.subtitle == "请在应用的设置中下载。")
        #expect(scene.actions.map(\.label) == ["关闭"])
        #expect(scene.defaultAction == .dismissVoice && scene.cancelAction == .dismissVoice)
        #expect(h.announcements == ["未安装语音组件 · 请在应用的设置中下载。"])
        h.clear()
        h.click(.openAppSettings, at: 2)
        h.click(.retryVoice, at: 2)
        #expect(h.effects.isEmpty, "没有的按钮不起作用")
        h.click(.dismissVoice, at: 2)
        #expect(h.sent.isEmpty)
        #expect(h.scene(at: 2).kind == .idle)
    }

    @Test("这台电脑用不了：去设置里换语音服务、换语言")
    func unsupportedInSettings() throws {
        var h = try Harness.failed(#"{"code":"ear_unsupported","open":"voice"}"#)
        let scene = h.scene(at: 1)
        #expect(scene.kind == .voiceFailed && scene.title == "本机识别不可用" && scene.subtitle == nil)
        #expect(scene.actions.map(\.label) == ["打开设置", "取消"])
        h.clear()
        h.click(.openAppSettings, at: 2)
        #expect(h.sent == [#"{"type":"open","page":"voice"}"#])
    }

    @Test("这台电脑用不了，又没有设置窗口：没有能做的，只有“关闭”，↩ 和 esc 都是它")
    func unsupported() throws {
        var h = try Harness.failed(#"{"code":"ear_unsupported"}"#)
        let scene = h.scene(at: 1)
        #expect(scene.kind == .voiceFailed)
        #expect(scene.title == "本机识别不可用")
        #expect(scene.subtitle == "请更换语音服务，或输入文字。")
        #expect(scene.actions.map(\.label) == ["关闭"])
        #expect(scene.actions.map(\.id) == [.dismissVoice])
        #expect(scene.defaultAction == .dismissVoice && scene.cancelAction == .dismissVoice)
        h.clear()
        h.click(.openAppSettings, at: 2)
        h.click(.retryVoice, at: 2)
        #expect(h.effects.isEmpty)
        h.click(.dismissVoice, at: 2)
        #expect(h.sent.isEmpty)
        #expect(h.scene(at: 2).kind == .idle)
        // 打字照样行：按召唤键就是输入条。
        h.send(.summon(at: 3))
        #expect(h.scene(at: 3).kind == .listening)
    }

    @Test("取消：收起，什么都不发；召唤键照旧先把键盘交给卡片")
    func dismiss() throws {
        var h = try Harness.failed(#"{"code":"ear_missing","open":"voice"}"#)
        h.send(.summon(at: 2))
        #expect(h.model.listening == nil && h.model.wantsKeyboard)
        h.clear()
        h.click(.dismissVoice, at: 3)
        #expect(h.sent.isEmpty)
        #expect(!h.model.wantsKeyboard)
        #expect(h.scene(at: 3).kind == .idle)
    }

    @Test("主机另外点明了页，就去那一页")
    func explicitPage() throws {
        var h = try Harness.failed(#"{"code":"ear_missing","open":"general"}"#)
        h.click(.openAppSettings, at: 2)
        #expect(h.sent == [#"{"type":"open","page":"general"}"#])
    }

    @Test("装好了又开起来：卡片自己收走")
    func recovers() throws {
        var h = try Harness.failed(#"{"code":"ear_missing"}"#)
        try h.line(#"{"type":"voice","available":true,"state":"live","local":true}"#, at: 5)
        #expect(h.model.voice.failure == nil)
        #expect(h.scene(at: 5).kind == .ear)
    }
}

@Suite("语音服务出错，要到设置里改")
struct VoiceKeyCardTests {
    /// 出了什么事，标题一样一句；说不清下一步的才多写一句。
    static let reasons: [(String, String, String?)] = [
        ("no_key", "语音服务缺少密钥", nil), ("bad_key", "语音服务的密钥无效", nil), ("no_money", "语音服务的额度已用尽", nil),
        ("region", "语音服务不支持当前地区", nil), ("no_access", "密钥无权使用此语音模型", nil), ("no_model", "语音模型不存在", nil),
        ("busy", "语音服务繁忙", nil), ("offline", "无法连接语音服务", "请检查网络。"),
        ("certificate", "语音服务的证书不受信任", nil), ("down", "语音服务异常", nil),
        ("connect", "无法连接语音服务", nil), ("dropped", "语音连接已断开", nil),
    ]
    static let unknown: [(String, String, String?)] = [("something_new", "语音连接失败", nil)]

    @Test("点明了页：说清出了什么事，“重试”换成“打开设置”", arguments: reasons + unknown)
    func withPage(_ code: String, _ title: String, _ detail: String?) throws {
        var h = try Harness.failed(#"{"code":"\#(code)","open":"voice"}"#)
        let scene = h.scene(at: 1)
        #expect(scene.kind == .voiceFailed)
        #expect(scene.title == title && scene.subtitle == detail)
        #expect(scene.actions.map(\.label) == ["打开设置", "取消"])
        h.clear()
        h.click(.openAppSettings, at: 2)
        #expect(h.sent == [#"{"type":"open","page":"voice"}"#])
        #expect(h.scene(at: 2).kind == .idle)
    }

    @Test("没点明页：也说清是哪一种，按钮是“重试”", arguments: reasons + unknown)
    func reasonsWithoutPage(_ code: String, _ title: String, _ detail: String?) throws {
        var h = try Harness.failed(#"{"code":"\#(code)","message":"给日志看的"}"#)
        let scene = h.scene(at: 1)
        #expect(scene.title == title && scene.subtitle == detail)
        #expect(scene.actions.map(\.label) == ["重试", "取消"])
        #expect(h.announcements == [[title, detail].compactMap { $0 }.joined(separator: " · ")])
        h.clear()
        h.click(.retryVoice, at: 2)
        #expect(h.sent == [#"{"type":"voice","action":"start"}"#])
    }

    @Test("离线、不认证书的去“模型”那一页：上网的开关在那儿", arguments: ["offline", "certificate"])
    func networkPage(_ code: String) throws {
        var h = try Harness.failed(#"{"code":"\#(code)","open":"model"}"#)
        h.click(.openAppSettings, at: 2)
        #expect(h.sent == [#"{"type":"open","page":"model"}"#])
    }

    @Test("没点明、写错了：还是原来那张", arguments: [
        #"{"code":"no_key"}"#, #"{"code":"no_key","open":"somewhere"}"#, #"{"code":"no_key","open":3}"#, #"{"code":"no_key","open":null}"#,
    ])
    func withoutPage(_ error: String) throws {
        var h = try Harness.failed(error)
        let scene = h.scene(at: 1)
        #expect(scene == BarSceneBuilder.voiceFailed(VoiceFailure(code: .noKey)))
        #expect(scene.actions.map(\.label) == ["重试", "取消"])
        h.clear()
        h.click(.openAppSettings, at: 2)
        #expect(h.effects.isEmpty)
    }

    @Test("麦克风的问题照旧去系统设置，点明了页也不变", arguments: ["mic_denied", "mic_unavailable", "audio"])
    func microphoneStaysWithTheSystem(_ code: String) throws {
        let h = try Harness.failed(#"{"code":"\#(code)","open":"access"}"#)
        #expect(h.scene(at: 1).actions.map(\.id) == [.openMicSettings, .dismissVoice])
    }
}

@Suite("停下来等你去设置里补")
struct PausePageTests {
    private static let why = "DeepSeek 无法连接。请检查网络，或打开“使用系统代理”"

    @Test("点明了页：“继续”“停止”换成“打开设置”“取消”，卡片留着等你")
    func opensThePage() throws {
        var h = try Harness.paused(#"{"reason":"error","message":"\#(Self.why)","open":"model"}"#)
        #expect(h.announcements.last == Self.why)
        let scene = h.scene(at: 1)
        #expect(scene.title == "DeepSeek 无法连接" && scene.subtitle == "请检查网络，或打开“使用系统代理”。")
        #expect(scene.actions.map(\.label) == ["打开设置", "取消"])
        #expect(scene.actions.map(\.id) == [.openAppSettings, .end])
        #expect(scene.defaultAction == .openAppSettings && scene.cancelAction == .end)
        // 和缺系统权限的那张是同一种卡片。
        let permission = try Harness.paused(#"{"reason":"permission","message":"需要“辅助功能”权限。授权后自动继续"}"#).scene(at: 1)
        #expect(scene.kind == permission.kind && scene.tone == permission.tone)
        #expect(scene.actions.map(\.role) == permission.actions.map(\.role) && scene.actions.map(\.shortcut) == permission.actions.map(\.shortcut))

        h.clear()
        h.click(.openAppSettings, at: 2, origin: .synthetic(pid: 1))
        #expect(h.sent.isEmpty, "别的进程不能替你点")
        h.click(.openAppSettings, at: 2)
        #expect(h.sent == [#"{"type":"open","page":"model"}"#])
        #expect(h.scene(at: 2) == scene, "没填完还能再点一次")
        h.click(.openAppSettings, at: 3)
        #expect(h.sent.count == 2)
        h.clear()
        h.click(.end, at: 4)
        #expect(h.sent == [#"{"type":"stop","source":"button"}"#])
    }

    @Test("它自己接着做了：页跟着清掉，做着的时候带来的也不算", arguments: ["", #","pause":{"reason":"error","message":"x","open":"model"}"#])
    func clearsWhenItGoesOn(_ stale: String) throws {
        var h = try Harness.paused(#"{"reason":"error","message":"\#(Self.why)","open":"model"}"#)
        try h.line(#"{"type":"state","state":"acting","scope":"screen"\#(stale)}"#, at: 2)
        #expect(h.model.pausePage == nil)
        h.clear()
        h.click(.openAppSettings, at: 3)
        #expect(h.sent.isEmpty, "卡片已经不在了")
    }

    @Test("没点明、写错了、没有话：还是原来的样子", arguments: [
        #"{"reason":"error","message":"模型未响应"}"#, #"{"reason":"error","message":"模型未响应","open":"nowhere"}"#,
        #"{"reason":"error","message":"模型未响应","open":{}}"#, #"{"reason":"error","open":"model"}"#,
    ])
    func withoutPage(_ pause: String) throws {
        let h = try Harness.paused(pause)
        #expect(h.model.pausePage == nil)
        #expect(h.scene(at: 1).kind == .yielded)
        #expect(h.scene(at: 1).actions.map(\.label) == ["继续", "停止"])
    }

    @Test("缺的是系统权限：去的一定是系统设置")
    func permissionComesFirst() throws {
        let h = try Harness.paused(#"{"reason":"permission","message":"需要“辅助功能”权限。授权后自动继续","open":"access"}"#)
        #expect(h.scene(at: 1).actions.map(\.id) == [.openPermissionSettings, .end])
    }

    @Test("语音服务出错和停下撞在一起：先出语音那张，点的是谁的按钮就去谁那一页")
    func voiceCardFirst() throws {
        var h = try Harness.paused(#"{"reason":"error","message":"\#(Self.why)","open":"model"}"#)
        try h.line(#"{"type":"voice","available":true,"state":"live"}"#, at: 2)
        try h.line(#"{"type":"voice","available":true,"state":"ended","reason":"error","error":{"code":"no_key","open":"voice"}}"#, at: 3)
        #expect(h.scene(at: 3).title == "语音服务缺少密钥")
        h.clear()
        h.click(.openAppSettings, at: 4)
        #expect(h.sent == [#"{"type":"open","page":"voice"}"#])
        #expect(h.scene(at: 4).title == "DeepSeek 无法连接", "语音那张收起，露出停下的那张")
        h.clear()
        h.click(.openAppSettings, at: 5)
        #expect(h.sent == [#"{"type":"open","page":"model"}"#])
    }
}

@Suite("设置窗口改的（prefs）")
struct PrefsMessageTests {
    private func prefs(_ fields: String) throws -> PrefsMessage {
        guard case .prefs(let p) = try InboundParser.parse(line: #"{"type":"prefs"\#(fields)}"#).get() else { throw MessageError.unknownType("prefs") }
        return p
    }

    @Test("没写是不动，null 是恢复缺省，类型不对的当没写")
    func parses() throws {
        #expect(try prefs("") == PrefsMessage())
        #expect(try prefs(#","hotkey":"cmd+shift+k","reduceMotion":true"#) == PrefsMessage(hotkey: "cmd+shift+k", reduceMotion: true))
        #expect(try prefs(#","reduceMotion":false"#) == PrefsMessage(reduceMotion: false))
        #expect(try prefs(#","hotkey":null,"reduceMotion":null"#) == PrefsMessage(hotkey: .some(nil), reduceMotion: .some(nil)))
        #expect(try prefs(#","hotkey":null"#) != PrefsMessage())
        #expect(try prefs(#","hotkey":3,"reduceMotion":true"#) == PrefsMessage(reduceMotion: true), "写错一个，另一个照收")
        #expect(try prefs(#","hotkey":"cmd+shift+k","reduceMotion":"yes","anchor":"top""#) == PrefsMessage(hotkey: "cmd+shift+k"))
        #expect(InboundMessage.prefs(PrefsMessage()).typeName == "prefs")
    }

    @Test("状态机只转手：界面上什么都不变，也不往回发")
    func passesThrough() throws {
        var h = Harness()
        let before = h.scene(at: 0)
        try h.line(#"{"type":"prefs","hotkey":"cmd+shift+k"}"#, at: 1)
        #expect(h.effects == [.applyPrefs(PrefsMessage(hotkey: "cmd+shift+k"))])
        #expect(h.scene(at: 0) == before)
    }
}

@Suite("打开设置的消息和字")
struct SettingsCopyTests {
    @Test("每一页发出去的样子", arguments: SettingsPage.allCases)
    func pages(_ page: SettingsPage) {
        #expect(OutboundMessage.open(page).line == #"{"type":"open","page":"\#(page.rawValue)"}"#)
        #expect(OutboundMessage.open(page).typeName == "open")
    }

    @Test("页名和约定第 6 节的一样")
    func pageNames() {
        #expect(SettingsPage.allCases.map(\.rawValue) == ["general", "model", "voice", "access", "privacy", "about"])
    }

    @Test("语音服务和本机识别的错误码来回一样，也不算麦克风的问题", arguments: VoiceKeyCardTests.reasons.map(\.0) + ["ear_missing", "ear_unsupported"])
    func codes(_ raw: String) {
        #expect(VoiceErrorCode(raw: raw).rawValue == raw)
        #expect(VoiceErrorCode(raw: raw) != .other(raw))
        #expect(!VoiceErrorCode(raw: raw).isMicrophone)
    }

    @Test("产品名从环境里取；没有、空着就是 Hammock")
    func productName() {
        #expect(Product.named(in: [:]) == "Hammock")
        #expect(Product.named(in: ["HAMMOCK_PRODUCT_NAME": ""]) == "Hammock")
        #expect(Product.named(in: ["HAMMOCK_PRODUCT_NAME": "  \n"]) == "Hammock")
        #expect(Product.named(in: ["HAMMOCK_PRODUCT_NAME": " Hammock "]) == "Hammock")
    }
}
