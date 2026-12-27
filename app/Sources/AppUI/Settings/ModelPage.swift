import AppCore
import SwiftUI

/// 主模型、视觉模型、备用模型，服务商，网络。
struct ModelPage: View {
    let model: SettingsModel
    let around: Surroundings
    let picking: Picking

    var body: some View {
        Page("模型") {
            if let now = model.status {
                if now.isBare { bare } else {
                    CardGroup {
                        seat("主模型", now.roles.hands, .hands, now)
                        seat("视觉模型", now.roles.careful, .careful, now)
                        if now.carefulCovers {
                            Row("备用模型", badge: Self.optional) { Text("与视觉模型相同").lettering(.row, Tone.text3) }
                        } else {
                            seat("备用模型", now.roles.standby, .standby, now)
                        }
                    }
                    services(now)
                }
                net(now.settings)
            }
        }
    }

    private static let optional = "可选"

    // MARK: 三个角色

    /// more：这个服务商的别的模型。
    private enum Option: Hashable { case off, model(String), more(String), another }

    private func seat(_ name: String, _ role: SettingsStatus.Role, _ seat: Picking.Seat, _ now: SettingsStatus) -> some View {
        let first = seat == .hands, picked = now.choice(role.value ?? role.using), locked = role.from == .env
        // 主模型没挑过、缺省的那个又没有密钥：就是还没选，不替他摆一个用不了的
        let chosen = first && role.value == nil && picked?.ready != true ? nil : picked, lack = chosen.flatMap(now.lack), wrong = chosen == nil && role.value == nil ? nil : now.trouble(with: role)
        return Row(name, locked ? Wording.fixedByEnvironment : nil, badge: first ? nil : Self.optional) {
            if let wrong { Tag(wrong, .no) }
            if let chosen, let lack, !locked { SmallButton(lack.fill, kind: .tint) { picking.pick(chosen.id, for: seat) } }
            Popup(name, parts(now, off: !first), chosen: chosen.map { .model($0.id) } ?? (first ? nil : .off), shown: chosen?.name ?? (role.why == .missing ? role.value : first ? "选择模型" : "关闭"), width: .upTo(200)) {
                switch $0 {
                case .off: picking.none(for: seat)
                case .model(let id): picking.pick(id, for: seat)
                case .more(let id): if let home = now.connections.first(where: { $0.id == id }) { picking.more(of: home, for: seat) }
                case .another: picking.list(.model, for: seat)
                }
            }
            .off(locked)
        }
    }

    /// 连着的服务商摊开，没有密钥的一家收成一个下级菜单：挑了就在原地填。
    private func parts(_ now: SettingsStatus, off: Bool) -> [Popup<Option>.Part] {
        typealias Part = Popup<Option>.Part
        typealias Item = Popup<Option>.Item
        // 连着的，自带的几个之外还能问它要别的
        let linked = now.connections.filter { one in now.kinds(of: one).contains(.model) && (one.hasKey || now.vendor(one.vendor)?.keyRequired == false) }
        let able = linked.map { one in Part(now.choices.model.filter { $0.connection == one.id }.map { Item(.model($0.id), $0.name) } + [Item(.more(one.id), "更多模型…")], title: one.name) }
        let keyless = now.choices.model.filter { choice in !linked.contains { $0.id == choice.connection } }
        let unable = keyless.map(\.connection).uniqued().map { id in keyless.filter { $0.connection == id } }.map { all in Part(all.map { Item(.model($0.id), $0.name) }, title: now.maker(of: all[0]), folded: true) }
        return (off ? [Part([Item(.off, "关闭")])] : []) + able + (unable.isEmpty ? [] : [Part([], title: "添加密钥后可用")]) + unable + [Part([Item(.another, "添加服务商…")])]
    }

    // MARK: 服务商

    /// 一个服务商都没有、也没挑过模型：这一页只有一件事可做。
    private var bare: some View {
        Card {
            VStack(spacing: 16) {
                Text("尚未添加服务商").lettering(.group, Tone.text2)
                SmallButton("添加服务商", kind: .tint) { picking.list(.model) }
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 38)
        }
    }

    @ViewBuilder private func services(_ now: SettingsStatus) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            CardGroup("服务商") {
                if now.connections.isEmpty { Row("尚未添加服务商") }
                ForEach(now.connections) { one in
                    let keyless = !one.hasKey && now.vendor(one.vendor)?.keyRequired == true
                    Row(one.name, aside: one.about.joined(separator: "  ")) {
                        // “已连接”只写给这会儿真测通过的；没测过的只有名字和密钥
                        if keyless { Tag("缺少密钥", .no) } else if let trouble = failing(one, now) { Tag(trouble.what, .no) } else if picking.tried[one.id] == .good { Tag("已连接", .ok) }
                        SmallButton(keyless ? "添加密钥…" : "编辑", kind: keyless ? .tint : .plain) { picking.edit(one, now.kinds(of: one)[0]) }
                            .accessibilityLabel((keyless ? "添加 \(one.name) 的密钥" : "编辑 \(one.name)").snug)
                    }
                }
            }
            SmallButton("添加服务商…", kind: now.connections.isEmpty ? .tint : .plain) { picking.list(.model) }
        }
    }

    /// 刚测过没通过，或者语音那边正报着它的错。
    private func failing(_ one: SettingsStatus.Connection, _ now: SettingsStatus) -> Trouble? {
        if case .bad(let trouble) = picking.tried[one.id] { return trouble }
        guard picking.tried[one.id] == nil, now.blames(around.voice) == one.id else { return nil }
        return now.trouble(around.voice?.code)
    }

    // MARK: 网络

    private func net(_ settings: SettingsStatus.Settings) -> some View {
        let proxy = around.own.proxy(), through = settings.systemProxy, trust = settings.systemCertificates
        return CardGroup(Wording.network) {
            Row(Wording.proxy, through.from == .env ? Wording.fixedByEnvironment : nil) {
                if let now = proxy.now { Text(now).lettering(.rowNote, Tone.text3) }
                Switch(Wording.proxy, isOn: through.using) { model.change(.systemProxy($0)) }.off(through.from == .env || !through.using && proxy.isUseless)
            }
            Row(Wording.certificates, trust.from == .env ? Wording.fixedByEnvironment : "公司网络或代理可能会读取通信内容") {
                Switch(Wording.certificates, isOn: trust.using) { model.change(.systemCertificates($0)) }.off(trust.from == .env)
            }
        }
    }
}

extension SystemProxy {
    /// 开了也没有用：这几种走不通。
    fileprivate var isUseless: Bool { self == .automatic || self == .unsupported }

    /// 系统里现在设的是哪儿，没设是 nil。用不了的，写用得了的是哪种，名字照系统设置里的。
    fileprivate var now: String? {
        switch self {
        case .none: nil
        case .manual(let url, _): url.replacingOccurrences(of: "http://", with: "")
        case .automatic: "不支持“自动代理配置”"
        case .unsupported: "仅支持“安全网页代理”"
        }
    }
}

extension SettingsStatus.Lack {
    /// 差什么，标签上写的。
    var words: String {
        switch self {
        case .key: "缺少密钥"
        case .field(let name): Trouble.lacking(name).what
        }
    }
    /// 去填它的那个按钮。
    var fill: String { self == .key ? "添加密钥…" : "填写…" }
}

extension SettingsStatus {
    /// 一个服务商都没有，模型也一个都没挑过。
    var isBare: Bool { connections.isEmpty && [roles.hands, roles.careful, roles.standby].allSatisfy { $0.value == nil } }

    /// 这个角色哪儿不对，标签上写的；好好的是 nil。
    func trouble(with role: Role) -> String? {
        switch role.why {
        case .missing: "找不到此模型"
        case .noVision: "不支持图像"
        case .otherSpace where role.value != nil: "与主模型不兼容"
        case .same where role.value != nil: "与主模型相同"
        default: choice(role.using).flatMap(lack)?.words
        }
    }

    /// 这个服务商能拿来做哪几种事，用着的、自己加了模型的排在前面。
    func kinds(of connection: Connection) -> [ModelKind] {
        let able = vendor(connection.vendor)?.kinds ?? ModelKind.allCases
        let first = able.filter { kind in choices[kind].contains { $0.connection == connection.id && $0.mine } }
        return (first + able).uniqued()
    }
}

extension SettingsStatus.Connection {
    /// 名字后面的灰字：连的是哪儿，用的是哪把密钥。
    var about: [String] {
        let address = baseUrl.flatMap { URL(string: $0) }.flatMap { url in url.host().map { $0 + (url.port.map { ":\($0)" } ?? "") } } ?? host.map { "经 \($0)" }
        return [address, key].compactMap { $0 }
    }

    /// 存着的那把密钥怎么写：末 4 位，不是在这里填的写明在哪儿。没有是 nil。
    var key: String? {
        guard hasKey else { return nil }
        let place: String? = switch from {
        case .env: "环境变量"
        case .secrets: "secrets.env"
        case .credentials, .config, .unknown, nil: nil
        }
        return [tail.map { "••••\($0)" } ?? "••••", place.map { "（\($0)）" }].compactMap { $0 }.joined()
    }
}
