import AppCore
import SwiftUI

/// 添加一个服务商：填密钥、挑模型、测试、保存。自己填地址的多两格；编辑添加过的也是它。
struct ConnectSheet: View {
    @Bindable var filling: Connecting
    let model: SettingsModel
    let outside: Outside
    let around: Surroundings
    let picking: Picking
    /// 他要自己写模型的名字，不从列表里挑。
    @State private var typing = false
    /// 测试通过了就接着存。
    @State private var saving = false
    /// 问一句是不是真的移除。
    @State private var removing = false
    @Environment(\.look) private var look

    private var status: SettingsStatus? { model.status }
    private var vendor: SettingsStatus.Vendor? { status?.vendor(filling.vendor) }
    private var kind: ModelKind { filling.kind }

    var body: some View {
        InnerSheet(title) {
            VStack(alignment: .leading, spacing: 0) {
                if removing {
                    if let goodbye { Text(goodbye).lettering(.row, Tone.text2).fixedSize(horizontal: false, vertical: true).padding(.top, 10).transition(.turn(calm: true)) }
                } else {
                    VStack(alignment: .leading, spacing: 0) { form }.transition(.turn(calm: true))
                }
            }
        } status: {
            state
        } buttons: {
            Group { buttons }.geometryGroup()
        }
        .onChange(of: filling.offered) { choose(from: filling.offered) }
    }

    private var title: String {
        if removing { return "移除 \(name)？".snug }
        if filling.editing != nil { return "编辑 \(name)".snug }
        return filling.isCompatible ? "添加自定义服务商" : "添加 \(name)".snug
    }
    private var name: String { filling.editing?.name ?? vendor?.name ?? "" }

    // MARK: 要填的

    @ViewBuilder private var form: some View {
        if filling.isCompatible {
            FormLine("名称") { LineField("名称", text: $filling.name, prompt: "可选", focused: filling.editing == nil) }
            FormLine("地址") { LineField("地址", text: $filling.baseUrl, prompt: kind == .model ? "http://localhost:11434/v1" : "https://example.com/v1") }
        }
        FormLine("API 密钥") {
            KeyField(text: $filling.key, prompt: filling.connected?.key ?? (filling.isCompatible ? "可选" : "粘贴 API 密钥"), focused: !filling.isCompatible && filling.editing == nil) {
                if let link = filling.keyUrl { LinkButton("获取密钥", kind: .blue, lettering: .control) { outside.open(link) } }
            }
        }
        if let remark = vendor?.remark { FormNote(remark) }
        ForEach(filling.neededFields) { field in
            FormLine(field.name) {
                LineField(field.name, text: Binding(get: { filling.fields[field.id] ?? "" }, set: { filling.fields[field.id] = $0 }), prompt: field.hint) {
                    if let link = field.url.flatMap({ URL(string: $0) }) { LinkButton("打开控制台", kind: .blue, lettering: .control) { outside.open(link) } }
                }
            }
        }
        FormLine("模型") { modelField }
        if !isHere { FormNote("测试会消耗少量额度") }
        if case .failed(let trouble) = filling.phase { failure(trouble) }
        ownModels
    }

    private func failure(_ trouble: Trouble) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            // 底下那个按钮已经写了怎么办的，前面不再写一遍
            StateLine(fix == nil ? trouble.line : trouble.what, .no, small: true)
            Group {
                if let fix { SmallButton(fix.title) { retry(with: fix.change) } }
                if let file = trouble.file { SmallButton(Wording.reveal) { around.reveal([file]) } }
            }
            .padding(.leading, 30)
        }
        .padding(.top, 16)
        .transition(.turn(calm: true))
    }

    private var fix: (title: String, change: SettingsChange)? { status?.remedy(for: filling.code, proxy: around.own.proxy(), here: isHere) }
    private var isHere: Bool { filling.isCompatible && filling.baseUrl.isHere }

    private func retry(with change: SettingsChange) { model.start { if await $0.apply([change]) { tryOut(thenSave: saving) } } }

    // MARK: 测试、保存

    private func tryOut(thenSave save: Bool) {
        saving = save
        filling.tryOut { if save { picking.save(filling) } }
    }

    /// 刚才没成的那一件，再来一次。
    private func again() {
        if filling.unsaved { picking.save(filling) } else if filling.listing { filling.listModels() } else { tryOut(thenSave: saving) }
    }

    /// 没测过的先测，通过了接着存：密钥错了当场就知道。什么都没换的不用再测。
    private func save() {
        if case .passed = filling.phase { picking.save(filling) } else if filling.isNew { tryOut(thenSave: true) } else { picking.save(filling) }
    }

    // MARK: 模型

    private enum Option: Hashable { case model(String), typed, more }

    @ViewBuilder private var modelField: some View {
        let known = known
        if typing || known.isEmpty && filling.offered == nil {
            LineField("模型", text: Binding(get: { filling.model ?? "" }, set: { filling.model = $0 }), prompt: "模型名称") {
                if known.isEmpty && filling.offered == nil { LinkButton("获取列表", kind: .blue, lettering: .control, action: filling.listModels).off(!filling.canList) }
                else { LinkButton("从列表选择", kind: .blue, lettering: .control) { (typing, filling.model) = (false, nil) } }
            }
        } else {
            Popup("模型", parts(known), chosen: (filling.choice?.id ?? filling.model?.trimmed).map(Option.model), shown: filling.choice.map(called) ?? filling.model?.trimmed ?? "选择模型", width: .fill) {
                switch $0 {
                case .model(let id): filling.model = id
                case .typed: (typing, filling.model) = (true, "")
                case .more: filling.listModels()
                }
            }
        }
    }

    /// 语音识别的几个叫的是服务商的名字，看不出是哪个模型：写模型自己的名字，和语音页那一行一样。
    private func called(_ choice: SettingsStatus.Choice) -> String { kind == .ear ? choice.model : choice.name }

    /// 这个服务商自带的、他自己加过的。
    private var known: [SettingsStatus.Choice] {
        status?.choices[kind].filter { filling.isCompatible ? $0.connection == filling.editing?.id && filling.editing != nil : $0.vendor == filling.vendor } ?? []
    }

    private func parts(_ known: [SettingsStatus.Choice]) -> [Popup<Option>.Part] {
        typealias Part = Popup<Option>.Part
        typealias Item = Popup<Option>.Item
        let others = (filling.offered ?? []).filter { one in !known.contains { $0.model == one.id } }
        // 不支持图像的做不了主模型，收到一边，不藏起来：那边说得不一定对
        let blind = kind == .model ? others.filter { $0.vision == false } : [], fit = others.filter { one in !blind.contains(one) }
        return [known.map { Item(.model($0.id), called($0)) }, fit.map { Item(.model($0.id), $0.id) }].filter { !$0.isEmpty }.map { Part($0) }
            + (blind.isEmpty ? [] : [Part(blind.map { Item(.model($0.id), $0.id) }, title: "不支持图像", folded: true)])
            + [Part((filling.offered == nil ? [Item(.more, "获取更多模型…", enabled: filling.canList)] : []) + [Item(.typed, "输入模型名称…")])]
    }

    /// 问来了：没挑过的，替他挑头一个支持图像的；看不出来的让他自己挑。
    private func choose(from offered: [RemoteModel]?) {
        guard let offered, filling.choice == nil, filling.model?.trimmed == nil else { return }
        typing = false
        filling.model = (offered.count == 1 ? offered.first : kind == .model ? offered.first { $0.vision == true } : nil)?.id
    }

    // MARK: 自定义模型

    @ViewBuilder private var ownModels: some View {
        let mine = filling.editing.map { one in ModelKind.allCases.flatMap { kind in status?.choices[kind].filter { $0.mine && $0.connection == one.id }.map { (kind, $0) } ?? [] } } ?? []
        if !mine.isEmpty {
            CardGroup("自定义模型") {
                ForEach(mine, id: \.1.id) { kind, choice in
                    let users = status?.users(of: [choice.id], chosen: true) ?? []
                    // 用着的移除不了，写着在哪儿用
                    Row(choice.name, aside: users.isEmpty ? kind.name : "用于\(users.joined(separator: "、"))") {
                        SmallButton("移除") { model.start { await $0.remove(model: choice.id) } }.off(!users.isEmpty).accessibilityLabel("移除 \(choice.name)".snug)
                    }
                }
            }
            .padding(.top, 20)
        }
    }

    // MARK: 底下那一排

    @ViewBuilder private var state: some View {
        Group {
            switch filling.phase {
            case .trying(let steps): StateLine(filling.listing ? "正在获取模型列表…" : Wording.trying(steps, kind), .wait, small: true)
            case .saving: AfterAWhile(0.4) { StateLine("正在保存…", .wait, small: true) }
            case .passed(let result): StateLine(Wording.passed(result, kind), .ok, small: true)
            case .idle where filling.listing: StateLine(filling.offered?.isEmpty == true ? "未找到模型，请输入名称" : "找到 \(filling.offered?.count ?? 0) 个模型", filling.offered?.isEmpty == true ? .no : .ok, small: true)
            case .idle, .failed:
                if filling.editing != nil, !removing { SmallButton("移除…", kind: .danger) { ask(true) } }
            }
        }
        .transition(.turn(calm: true))
    }

    /// 每个按钮一直是同一个，只换字：小窗变高变矮时它们跟着走，不会一个淡出、一个淡入叠成两份。
    @ViewBuilder private var buttons: some View {
        let busy = filling.phase.isBusy, failed = if case .failed = filling.phase { true } else { false }
        if removing {
            Group {
                SmallButton(keptBy == nil ? "取消" : "返回", slot: .cancel) { ask(false) }
                if keptBy == nil, let one = filling.editing { SmallButton("移除", kind: .danger) { picking.remove(one) } }
            }
            .transition(.turn(calm: true))
        } else {
            Group {
                // 等着的时候先停下，再按一次才是关掉
                SmallButton(busy ? "停止" : "取消", slot: .cancel) { if busy { filling.cancel() } else { picking.back(filling) } }
                // 没通过的，换过来：再试一次是该按的那个，照样存下来的在旁边。没存上的只有再存一次
                if !(failed && filling.unsaved) {
                    SmallButton(!failed ? "测试连接" : filling.isNew ? "仍然保存" : "保存") { if failed { picking.save(filling) } else { tryOut(thenSave: false) } }.off(busy || !(failed ? savable : filling.ready))
                }
                SmallButton(failed ? "重试" : "保存", kind: .tint, slot: .go) { if failed { again() } else { save() } }
                    .off(busy || !(!failed || filling.unsaved ? savable : filling.listing ? filling.canList : filling.ready))
            }
            .transition(.turn(calm: true))
        }
    }

    private func ask(_ really: Bool) { withAnimation(look.motion(Pace.settle)) { removing = really } }

    /// 编辑的：地址、那几格都还在就能存，不一定要挑模型。
    private var savable: Bool { filling.isNew ? filling.ready : !filling.isCompatible || filling.baseUrl.trimmed != nil }

    // MARK: 移除

    /// 移除不了的话，为什么。
    private var keptBy: String? {
        guard let one = filling.editing, let status else { return nil }
        let users = status.users(of: status.models(of: one.id), chosen: true)
        if !users.isEmpty { return "正在用作\(users.joined(separator: "、"))，请先选择其他模型" }
        switch one.from {
        case .env: return "密钥来自环境变量，请在环境变量中删除"
        case .secrets: return "密钥来自 secrets.env，请在该文件中删除"
        default: return nil
        }
    }

    private var goodbye: String? { keptBy ?? (filling.editing?.hasKey == true ? "本机保存的密钥将一并删除" : nil) }
}

/// 小窗里一格底下的话，和填的东西对齐。
struct FormNote: View {
    private let text: String
    init(_ text: String) { self.text = text }
    var body: some View { Text(text).lettering(.hint, Tone.text2).fixedSize(horizontal: false, vertical: true).padding(.leading, 86).padding(.top, 9) }
}

extension ModelKind {
    /// 哪一种模型。
    var name: String {
        switch self {
        case .model: "模型"
        case .ear: "语音识别"
        case .live: "实时语音"
        }
    }
}
