import AppCore
import SwiftUI

/// 语音识别、实时语音、关闭；用哪个服务商、哪个模型，说哪种语言，麦克风，测试。
struct VoicePage: View {
    let model: SettingsModel
    let around: Surroundings
    let picking: Picking
    @State private var trying: Connecting?
    /// 本机识别支持的语言。
    @State private var languages: [String] = []
    @Environment(\.look) private var look

    var body: some View {
        Page("语音") {
            if let now = model.status {
                let locked = now.voice.from == .env, way = now.voice.way
                VStack(alignment: .leading, spacing: 7) {
                    Ways("语音", [(SettingsStatus.Voice.Way.ear, ModelKind.ear.name, .words), (.live, ModelKind.live.name, .wave), (.off, "关闭", .mute)], chosen: way) {
                        switch $0 {
                        case .ear: picking.talk(by: .ear)
                        case .live: picking.talk(by: .live)
                        case .off: picking.none(for: .voice)
                        }
                    }
                    .off(locked)
                    if locked { Text(Wording.fixedByEnvironment).lettering(.note, Tone.text2).padding(.horizontal, 2) }
                }
                alarm(now)
                VStack(alignment: .leading, spacing: 18) {
                    switch way {
                    case .ear: ear(now, locked)
                    case .live: live(now, locked)
                    case .off, nil: off(now)
                    }
                    if way == .ear || way == .live, let one = now.talker { hearing(one, now) }
                }
                .id(way)
                .transition(.turn(calm: look.calm))
            }
        }
        .task { languages = await around.own.languages() }
        .onChange(of: model.status.map { [$0.talker?.id, $0.voice.locale] }) { stop() }
        .onDisappear(perform: stop)
    }

    // MARK: 哪儿不对

    /// 语音那边报上来的毛病，和能当场做的那一下。
    @ViewBuilder private func alarm(_ now: SettingsStatus) -> some View {
        let voice = around.voice, code = voice?.code, one = now.talker, home = now.connections.first { $0.id == one?.connection }
        if now.voice.why == .unknown, let value = now.voice.value {
            banner(Trouble.gone(value))
        } else if around.installing {
            Card {
                Row("正在下载语音组件") {
                    Text("\(Int(around.own.installed.done * 100))%").lettering(.side, Tone.text2).monospacedDigit()
                    Spinner()
                    SmallButton("停止") { around.stopInstalling() }
                }
            }
        } else if let voice, !voice.available, voice.reason != "disabled" {
            banner(.noVoice) { SmallButton("重试") { around.launcher?.restartHost() } }
        } else if voice?.reason == "error", code != "no_key" || one?.ready != false { // 缺密钥的在下面那张卡里写
            let remedy = remedy(code.flatMap(SettingsCode.init(rawValue:)), now, home)
            banner(now.trouble(code), fixed: remedy != nil) {
                switch code {
                case "mic_denied": SmallButton("打开“权限”") { around.page = .access }
                case "ear_missing": install(now)
                case "no_key", "bad_key": if let home { mendKey(home, now.voice.mode == .live ? .live : .ear) }
                default: if let remedy { SmallButton(remedy.title) { model.change(remedy.change) } }
                }
            }
        }
    }

    /// fixed：后面的按钮已经写了怎么办，不再写一遍。
    private func banner<Mend: View>(_ trouble: Trouble, fixed: Bool = false, @ViewBuilder mend: () -> Mend = { EmptyView() }) -> some View {
        let words = fixed ? trouble.what : trouble.line
        return Banner(text: words, trailing: mend).tells(words, .no)
    }

    private func remedy(_ code: SettingsCode?, _ now: SettingsStatus, _ home: SettingsStatus.Connection?) -> (title: String, change: SettingsChange)? {
        now.remedy(for: code, proxy: around.own.proxy(), here: home?.baseUrl?.isHere == true)
    }

    private func mendKey(_ home: SettingsStatus.Connection, _ kind: ModelKind) -> some View { SmallButton(home.hasKey ? "更换密钥…" : "添加密钥…") { picking.edit(home, kind) } }

    // MARK: 语音识别

    private func ear(_ now: SettingsStatus, _ locked: Bool) -> some View {
        let one = now.talker, here = one?.id == SettingsStatus.onDevice, lack = one.flatMap(now.lack), receivers = now.sees.filter { $0.what == .audio }.map(\.who)
        return CardGroup {
            Row("服务商", lack != nil ? "正在使用本机识别" : here ? "音频不离开此 Mac" : receivers.isEmpty ? nil : "音频会发送给 \(Wording.names(receivers))".snug) {
                if let one, let lack { missing(one, lack, locked) }
                Chooser("服务商", one.map { $0.id == SettingsStatus.onDevice ? $0.name : now.maker(of: $0) } ?? "选择服务商") { picking.list(.ear) }.off(locked)
            }
            if !here, let one { sizes(one, .ear, now, locked) }
            Row("语言", now.settings.voiceLocale.from == .env ? Wording.fixedByEnvironment : nil) {
                Popup("语言", Spoken.parts(languages, now: now.voice.locale), chosen: now.voice.locale, shown: Spoken.name(now.voice.locale)) { model.change(.voiceLocale($0)) }
                    .off(now.settings.voiceLocale.from == .env)
            }
        }
    }

    /// 同一个服务商的几个模型。
    @ViewBuilder private func sizes(_ one: SettingsStatus.Choice, _ kind: ModelKind, _ now: SettingsStatus, _ locked: Bool) -> some View {
        let all = now.choices[kind].filter { $0.connection == one.connection }, home = now.connections.first { $0.id == one.connection }
        Row("模型") {
            Popup("模型", [Popup.Part(all.map { Popup.Item($0.id, $0.model) }), Popup.Part(home == nil ? [] : [Popup.Item("", "输入模型名称…")])].filter { !$0.items.isEmpty }, chosen: one.id, shown: one.model) {
                if $0.isEmpty, let home { picking.edit(home, kind, for: .voice) } else { picking.pick($0, for: .voice) }
            }
            .off(locked)
        }
    }

    // MARK: 实时语音

    private func live(_ now: SettingsStatus, _ locked: Bool) -> some View {
        let one = now.talker, sound = now.settings.voiceSound, lack = one.flatMap(now.lack), receivers = now.sees.filter { $0.what == .audio }.map(\.who)
        return CardGroup {
            Row("模型", receivers.isEmpty ? nil : "聆听期间音频持续发送给 \(Wording.names(receivers))".snug) {
                if let one, let lack { missing(one, lack, locked) }
                Chooser("模型", one?.name ?? "选择模型") { picking.list(.live) }.off(locked)
            }
            // 能只要文字的，不出声就不花出声的钱
            Row("语音播报", one?.textOnly == false ? "关闭后仍按语音计费" : nil) {
                Switch("语音播报", isOn: sound.using) { model.change(.voiceSound($0)) }.off(sound.from == .env)
            }
        }
    }

    /// 差的是什么，和去填它的按钮。
    @ViewBuilder private func missing(_ one: SettingsStatus.Choice, _ lack: SettingsStatus.Lack, _ locked: Bool) -> some View {
        Tag(lack.words, .no)
        if !locked { SmallButton(lack.fill, kind: .tint) { picking.pick(one.id, for: .voice) } }
    }

    // MARK: 关闭

    private func off(_ now: SettingsStatus) -> some View {
        Card { Row("打开输入框") { Text(SummonKey(now.shell.hotkey).shown).lettering(.row, Tone.text2) } }
    }

    // MARK: 麦克风、测试

    private func hearing(_ one: SettingsStatus.Choice, _ now: SettingsStatus) -> some View {
        let home = now.connections.first { $0.id == one.connection }, kind = now.voice.mode == .live ? ModelKind.live : .ear
        let here = one.id == SettingsStatus.onDevice // 它不是添加的哪个服务商
        let remedy = remedy(trying?.code, now, home)
        func tryOut() {
            let filling = trying ?? home.map { picking.trying($0, kind) } ?? model.connecting(kind, to: one.connection)
            filling.model = one.id
            trying = filling
            filling.tryOut()
        }
        return CardGroup {
            Row("麦克风") { Text("跟随系统").lettering(.row, Tone.text2) }
            TryRow(phase: trying?.phase ?? .idle, kind: kind, free: here || home?.baseUrl?.isHere == true, lacks: now.lack(of: one) != nil, fixed: remedy != nil, go: tryOut) { trying?.cancel() } mend: {
                if [.badKey, .noKey].contains(trying?.code), let home { mendKey(home, kind) }
                if trying?.code == .earMissing { install(now) } else if let remedy {
                    SmallButton(remedy.title) { model.start { if await $0.apply([remedy.change]) { tryOut() } } }
                } else { SmallButton("重试", action: tryOut) }
            }
            .off(here && around.installing)
            .onChange(of: around.installing) { if here { stop() } } // 下载好了，刚才那句“缺少语音组件”就不算数了
        }
    }

    private func install(_ now: SettingsStatus) -> some View { SmallButton("下载语音组件", kind: .tint) { around.installEar(now.voice.locale, model) } }

    private func stop() {
        trying?.forget()
        trying = nil
    }
}

/// 测试那一行：放一句“打开日历”，看识别成什么。
private struct TryRow<Mend: View>: View {
    let phase: Connecting.Phase
    let kind: ModelKind
    /// 就在这台 Mac 上识别，不花钱。
    let free: Bool
    /// 密钥之类的还没填，测不了。
    let lacks: Bool
    /// 后面的按钮已经写了怎么办。
    let fixed: Bool
    let go: () -> Void
    let stop: () -> Void
    /// 没通过时能当场做的。
    @ViewBuilder let mend: Mend

    var body: some View {
        TellingRow("语音测试", line, how) {
            switch phase {
            case .trying, .saving:
                Spinner()
                SmallButton("停止", action: stop)
            case .passed:
                DoneMark()
                SmallButton("重新测试", action: go)
            case .failed: mend
            case .idle: SmallButton("测试", action: go).off(lacks)
            }
        }
        .animation(.easeOut(duration: 0.16), value: phase)
    }

    private var line: String? {
        switch phase {
        case .idle, .saving: free || lacks ? nil : "测试会消耗少量额度"
        case .trying(let steps): Wording.trying(steps, kind)
        case .passed(let result): Wording.passed(result, kind)
        case .failed(let trouble): fixed ? trouble.what : trouble.line
        }
    }
    private var how: StateLine.Kind {
        switch phase {
        case .passed: .ok
        case .failed: .no
        case .idle, .saving, .trying: .wait
        }
    }
}

/// 和 Row 一样的一行，下面那句小字写的是做得怎么样：成了是绿的，不行是红的，读屏也会念。没有话说就不占地方。
struct TellingRow<Trailing: View>: View {
    private let title: String
    private let note: String?
    private let how: StateLine.Kind
    private let trailing: Trailing
    @Environment(\.look) private var look

    init(_ title: String, _ note: String?, _ how: StateLine.Kind, @ViewBuilder trailing: () -> Trailing) {
        self.title = title
        self.note = note
        self.how = note == nil ? .wait : how
        self.trailing = trailing()
    }

    var body: some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 0) {
                Text(title).lettering(.row)
                if let note { Text(note).lettering(.rowNote, how == .ok ? Tone.done : how == .no ? .warn : .text2) }
            }
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            HStack(spacing: 12) { trailing }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 8)
        .frame(minHeight: look.tall(46))
        .tells(note ?? "", how)
    }
}

/// 长得和弹出选择一样，点开的是一个小窗。
struct Chooser: View {
    private let label: String
    private let title: String
    private let open: () -> Void

    init(_ label: String, _ title: String, open: @escaping () -> Void) {
        self.label = label
        self.title = title
        self.open = open
    }

    var body: some View {
        Press(in: RoundedRectangle(cornerRadius: Round.control), action: open) { PopupFace(title: title, touch: $0) }
            .accessibilityLabel(label)
            .accessibilityValue(title)
            .accessibilityHint("打开列表")
    }
}

/// 语音识别的几种语言叫什么、怎么排。
enum Spoken {
    private static let chinese = ["zh-CN": "普通话", "zh-TW": "国语（台湾）", "zh-HK": "粤语（香港）", "yue-CN": "粤语"]
    /// 问不出系统支持哪些时，先列这几种。
    private static let usual = ["zh-CN", "zh-HK", "zh-TW", "en-US", "en-GB", "ja-JP", "ko-KR"]

    static func name(_ id: String) -> String { chinese[id] ?? Locale(identifier: "zh-Hans").localizedString(forIdentifier: id) ?? id }

    /// 中文和英文摆在前面，其余收在“更多”里；现在用的那种总在前面。
    static func parts(_ all: [String], now: String) -> [Popup<String>.Part] {
        let all = (all.isEmpty ? usual : all) + (all.contains(now) ? [] : [now])
        let first = (usual.filter(all.contains).prefix(4) + [now]).uniqued(), rest = all.filter { !first.contains($0) }.map { ($0, name($0)) }.sorted { $0.1.localizedStandardCompare($1.1) == .orderedAscending }
        return [Popup.Part(first.map { Popup.Item($0, name($0)) })] + (rest.isEmpty ? [] : [Popup.Part(rest.map { Popup.Item($0.0, $0.1) }, title: "更多", folded: true)])
    }
}

extension SettingsStatus.Voice {
    enum Way: Hashable, Sendable { case ear, live, off }

    /// 现在选的是哪一种。写着的名字已经没有了的，哪一种都不是。
    var way: Way? {
        switch mode {
        case .ear: .ear
        case .live: .live
        case .off, .unknown: why == .unknown ? nil : .off
        }
    }
}
