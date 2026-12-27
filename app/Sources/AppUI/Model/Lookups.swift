import AppCore
import Foundation

/// 从现状里查：一个模型是谁家的、现在用的是哪个、还差什么才能用。
extension SettingsStatus {
    /// 本机识别。
    static let onDevice = "on-device"

    public func choice(_ id: String?) -> Choice? { id.flatMap { id in (choices.model + choices.ear + choices.live).first { $0.id == id } } }

    public func vendor(_ id: String?) -> Vendor? { vendors.first { $0.id == id } }

    func kind(of id: String) -> ModelKind? { ModelKind.allCases.first { kind in choices[kind].contains { $0.id == id } } }

    /// 一个能选的模型是谁家的，短名字：DeepSeek、OpenAI、我的服务。
    public func maker(of choice: Choice) -> String {
        if choice.vendor != nil, choice.vendor != "compatible", let vendor = vendor(choice.vendor) { return vendor.name }
        return connections.first { $0.id == choice.connection }?.name ?? choice.name
    }

    /// 主模型能用：指令有谁来执行。
    var handsReady: Bool { choice(roles.hands.using)?.ready == true }

    /// 没另外挑备用模型，由视觉模型顶上。它没有密钥时也算：缺什么在视觉模型那一行写一遍就够。
    var carefulCovers: Bool { roles.standby.value == nil && roles.standby.using != nil && roles.standby.using == roles.careful.using }

    /// 选着的那个语音识别或者实时语音，可能还用不了；语音关着是 nil。
    var talker: Choice? { choice(voice.value ?? voice.using) }

    enum Lack: Equatable {
        case key
        /// 密钥有了，差这个服务商另外要的一格，比如百炼的业务空间 ID。
        case field(String)
    }

    /// 还差什么才能用；什么都不差是 nil。
    func lack(of choice: Choice) -> Lack? {
        guard !choice.ready else { return nil }
        guard let home = connections.first(where: { $0.id == choice.connection }), home.hasKey, let kind = kind(of: choice.id) else { return .key }
        let asked = vendor(choice.vendor)?.fields.filter { $0.kinds.contains(kind) } ?? []
        return (asked.first { home.fields?[$0.id] == nil } ?? asked.first).map { .field($0.name) } ?? .key
    }

    /// 连不上、证书不认，多半打开一个开关就好了：是哪一个。没有这样的开关是 nil。here：就在这台 Mac 上跑着的，连不上和代理没有关系。
    func remedy(for code: SettingsCode?, proxy: SystemProxy, here: Bool) -> (title: String, change: SettingsChange)? {
        func shut(_ one: Setting<Bool>) -> Bool { !one.using && one.from != .env }
        if code == .offline, !here, shut(settings.systemProxy), case .manual = proxy { return ("\(Wording.proxy)并重试", .systemProxy(true)) }
        if code == .certificate, shut(settings.systemCertificates) { return ("\(Wording.certificates)并重试", .systemCertificates(true)) }
        return nil
    }

    /// 语音报的错是哪个服务商的事。麦克风、音频的事和服务商没有关系，是 nil。
    func blames(_ voice: VoiceStatus?) -> String? {
        guard let voice, voice.reason == "error", let code = voice.code, SettingsCode(rawValue: code) != nil else { return nil }
        return talker?.connection
    }

    /// 语音那边报上来的毛病，说得出是哪个服务商的。
    func trouble(_ code: String?) -> Trouble {
        // 差一格的，那边也只说没配好密钥
        if code == "no_key", case .field(let name) = talker.flatMap(lack) { return .lacking(name) }
        return Trouble(voice: code, who: talker.map(maker), own: talker?.vendor == "compatible", proxied: settings.systemProxy.using)
    }
}

extension String {
    /// 这个地址就在这台 Mac 上。
    var isHere: Bool { ["localhost", "127.0.0.1", "[::1]", "::1"].contains(URL(string: trimmed ?? "")?.host() ?? "") }
}

extension SettingsStatus.Vendor {
    /// 目录里那句的前半句：有哪几种模型，名字已经说明白的是空的。
    var brief: String { String(blurb.prefix { !"，。".contains($0) }) }
    /// 后半句：用它之前该知道的，比如免费版的内容拿去做什么、哪些密钥快失效了。没有是 nil。
    var remark: String? { String(blurb.dropFirst(brief.count + 1)).trimmed }
}

extension SettingsStatus.Choice {
    /// 界面上叫它什么。自带的名字后面括号里是写给开发的人看的说明，不给他看。
    public var name: String { id == SettingsStatus.onDevice ? "本机识别" : mine ? label : String(label.prefix { $0 != "（" }) }
}
