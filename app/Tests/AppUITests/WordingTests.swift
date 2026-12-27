import AppCore
import AppUISamples
import Foundation
import Testing
@testable import AppUI

@Suite("说的话")
struct WordingTests {
    @Test(arguments: SettingsCode.allCases) func 每个出错代号都说得出怎么了和怎么办(_ code: SettingsCode) {
        let trouble = Trouble(code, who: "DeepSeek")
        #expect(!trouble.what.isEmpty)
        #expect((trouble.next?.isEmpty ?? true) == (code == .cancelled), "他自己取消的，没有下一步")
        #expect(!trouble.line.contains(code.rawValue), "代号不给他看")
        #expect(!trouble.line.hasSuffix("。"))
        #expect(trouble.line.replacingOccurrences(of: "API 密钥", with: "").range(of: "[A-Za-z_]*(token|API|key|error|HTTP|model)[A-Za-z_]*", options: .regularExpression) == nil, "不用术语：\(trouble.line)")
        #expect(!Trouble(code).line.contains("nil"), "不知道是哪个服务商也说得通")
    }

    /// 一句发生了什么、一句做什么，都不超过 20 个字；带文件路径的不算。
    @Test func 出错的话都短() {
        let all = SettingsCode.allCases.flatMap { [Trouble($0, who: "OpenAI"), Trouble($0, who: "OpenAI", own: true)] } + Trouble.voiceCodes.map { Trouble(voice: $0, who: "OpenAI") }
            + [Trouble(.offline, who: "OpenAI", proxied: true), .noVoice, .noMicrophone, .faint, .micRestricted, .notToldYet, .onlySomeApps, .motionNotSaved, .login, .updates, .ear, .taken(.standard)]
        for one in all + all.map({ $0.inGuide() }) + all.map({ $0.inGuide(fix: true) }) {
            for words in [one.what, one.next].compactMap({ $0 }) { #expect(words.count <= 20, "\(words)") }
        }
    }

    @Test func 对话那边的代号也都有话() {
        let unknown = Trouble(voice: "以后才有的")
        #expect(unknown.next != nil)
        for code in Trouble.voiceCodes {
            #expect(Trouble(voice: code) != unknown, "\(code) 没有自己的话")
            #expect(Trouble(voice: code).next != nil)
        }
        #expect(Trouble(voice: nil) == unknown)
    }

    /// 服务商怎么了，每一种说的都不一样，也说得出是哪一个；没有一种再笼统说成“语音已断开”。
    @Test func 服务商怎么了各有各的一句() {
        let codes = ["no_key", "bad_key", "no_money", "region", "no_access", "no_model", "busy", "offline", "certificate", "down"]
        #expect(Set(codes).isSubset(of: Trouble.voiceCodes))
        #expect(Set(Trouble.voiceCodes.map { Trouble(voice: $0, who: "MOSS").what }).count == Trouble.voiceCodes.count)
        #expect(!Trouble.voiceCodes.contains { Trouble(voice: $0).what == Trouble(voice: nil).what })
        for code in codes where code != "no_model" { #expect(Trouble(voice: code, who: "MOSS").line.contains("MOSS"), "\(code)") }
        #expect(!Trouble(voice: "no_access", who: "MOSS").line.contains("无效") && Trouble(voice: "no_access").what != Trouble(voice: "bad_key").what, "密钥是对的，只是用不了这个模型")
    }

    /// 密钥填了、只差一格的，说差的是哪一格，不说没密钥。
    @Test func 差一格的说得出是哪一格() {
        let now = SampleStatus.halfway.status
        #expect(now.talker.flatMap(now.lack) == .field("业务空间 ID"))
        #expect(now.trouble("no_key").line == "缺少业务空间 ID。填写后可用")
        #expect(now.trouble("bad_key") == Trouble(.badKey, who: "阿里云百炼"))
        let lost = SampleStatus.lostKey.status
        #expect(lost.talker.flatMap(lost.lack) == .key && lost.trouble("no_key") == Trouble(.noKey, who: "MOSS"))
        #expect(SampleStatus.three.status.talker.flatMap(SampleStatus.three.status.lack) == nil)
        #expect(SampleStatus.three.status.blames(.ended("no_money")) == "moss" && SampleStatus.three.status.blames(.ended("audio")) == nil && SampleStatus.three.status.blames(nil) == nil)
    }

    @Test func 抛出来的错都变成人话() {
        #expect(Trouble(SettingsClient.Failure.refused(.badKey, message: "x"), who: "OpenAI").line == "密钥无效。从 OpenAI 重新复制完整密钥")
        #expect(Trouble(SettingsClient.Failure.refused(.badRequest, message: "地址缺少 /v1，应为 http://localhost:1/v1")).line == "地址缺少 /v1，应为 http://localhost:1/v1。修改后重试", "说不清的才用那边的原话")
        #expect(Trouble(SettingsClient.Failure.refused(.badRequest, message: "语音组件未启动。请重试")).line == "语音组件未启动。请重试", "那边连下一步也说了的，照它的")
        #expect(Trouble(SettingsClient.Failure.broken("exit 1: /a/b")).line.contains("/a/b") == false, "里面的细节只进日志")
        #expect(Trouble(CancellationError()) == Trouble(.cancelled))
        #expect(Trouble(Trouble(.busy)) == Trouble(.busy))
    }

    @Test func 出错的话里提到的开关就是模型页上那个名字() {
        #expect(Trouble(.offline).line.contains(Wording.proxy))
        #expect(Trouble(.certificate).line.contains(Wording.certificates))
        // 代理已经开着的，不再叫他去打开
        let through = Trouble(.offline, who: "OpenAI", proxied: true)
        #expect(through.what == "无法连接 OpenAI" && !through.line.contains(Wording.proxy) && through.line.contains("代理"))
    }

    @Test func 试成了怎么说() {
        #expect(Wording.passed(FakeSettings.passed(ms: 640), .model) == "连接成功，0.6 秒")
        #expect(Wording.passed(FakeSettings.passed(ms: 12), .model) == "连接成功，0.1 秒", "不说 0.0 秒")
        #expect(Wording.passed(FakeSettings.passed(precise: false), .model).contains("建议添加视觉模型"))
        #expect(Wording.passed(FakeSettings.passed(text: "打开日历"), .ear) == "识别为“打开日历”")
        #expect(Wording.passed(FakeSettings.passed(text: "打开日历", taskMs: 1830), .live) == "识别为“打开日历”，响应 1.8 秒")
    }

    @Test func 设置坏了说清楚用的是哪一份() throws {
        let text = Wording.broken(SampleStatus.broken.status.broken!)
        #expect(text.contains("config.json"))
        #expect(text.contains("正在使用上次的备份"))
        #expect(text.contains("credentials.json"))
        #expect(text.contains("已保存的密钥不可用"), "密钥没有缺省的")
        #expect(text.contains("还原") && text.contains("无法更改设置"))
        #expect(text.split(separator: "\n").count == 3, "一个文件一行，最后一行是后果")
        let one = Wording.broken(try JSONDecoder().decode([SettingsStatus.Broken].self, from: Data(#"[{"file":"config.json","path":"/x/config.json","using":"defaults"}]"#.utf8)))
        #expect(one.contains("正在使用默认设置"))
    }

    /// 导入以前的设置，有几份没导入：到了的、没到的、接下来做什么，各写各的，不拿一句话糊弄。
    @Test func 没导入的是哪几样接下来怎么办() {
        func said(_ sample: SampleStatus, _ left: [(String, SettingsStatus.Left.Why)], _ change: (inout SettingsStatus) -> Void = { _ in }) -> String? {
            var status = sample.status
            status.left = left.map { .init($0.0, $0.1) }
            change(&status)
            return Wording.leftOut(status)
        }
        let hidden = "。隐藏的应用需重新添加"
        #expect(said(.three, []) == nil)
        #expect(said(.three, [("config.json", .broken)]) == "设置文件已损坏，仅导入了密钥" + hidden)
        #expect(said(.three, [("config.json", .broken), ("credentials.json", .broken)]) { $0.connections[0].from = .secrets } == "设置文件已损坏，仅导入了部分密钥" + hidden)
        #expect(said(.own, [("config.json", .broken)]) == "设置文件已损坏，仅导入了密钥和自定义服务商" + hidden)
        #expect(said(.fresh, [("config.json", .broken)]) == "设置文件已损坏，无法导入")
        #expect(said(.fresh, [("config.json", .unreadable)]) == "设置文件无法读取，无法导入")
        #expect(said(.three, [("config.json", .unreadable)]) == "设置文件无法读取，仅导入了密钥" + hidden)
        #expect(said(.environment, [("config.json", .broken)]) { $0.connections.removeAll { $0.from != .env } } == "设置文件已损坏，无法导入", "写在环境变量里的那把，不是导入的")
        #expect(said(.fresh, [("secrets.env", .unreadable)]) { $0.importable = true } == "密钥未能导入，请重新输入", "原来就只有那一份")
        // 设置导入了，少的是别的
        #expect(said(.fresh, [("credentials.json", .broken)]) == "密钥未能导入，请重新输入")
        #expect(said(.three, [("secrets.env", .unreadable)]) == "部分密钥未能导入，请重新输入")
        #expect(said(.three, [("models.json", .broken)]) == "自定义服务商未能导入，请重新添加")
        #expect(said(.fresh, [("models.json", .broken), ("credentials.json", .unreadable)]) == "密钥和自定义服务商未能导入，请重新添加")
        #expect(said(.three, [("shell.json", .unreadable)]) == "快捷键未能导入，可在设置中更改")
    }

    // MARK: 发给谁，只照 sees 说

    private func flows(_ what: String, _ sample: SampleStatus) -> [Wording.Flow] { Wording.flows(sample.status).filter { $0.what == what } }
    private static let (screen, words, audio, names) = ("屏幕内容", "指令内容", "语音音频", "屏幕上的名称")
    private static let (whole, text) = ("整个屏幕，不含隐藏的应用", "文字，含旁人说的话")

    @Test func 隐私页每一行() {
        #expect(flows(Self.screen, .three) == [
            Wording.Flow(what: Self.screen, detail: Self.whole, to: "DeepSeek", when: "听到说话、输入和执行时"), Wording.Flow(what: Self.screen, detail: Self.whole, to: "OpenAI", when: "识别图标、沿线拖动、操作受阻或主模型不可用时"),
        ], "看情况才发的另占一行，写清楚什么时候")
        #expect(flows(Self.words, .three) == [
            Wording.Flow(what: Self.words, detail: Self.text, to: "DeepSeek", when: "听到说话、输入和执行时"), Wording.Flow(what: Self.words, detail: Self.text, to: "OpenAI", when: "识别图标、操作受阻或主模型不可用时"),
        ])
        #expect(flows(Self.audio, .three) == [Wording.Flow(what: Self.audio, to: "MOSS", when: "听到说话时")])
        #expect(flows(Self.names, .three) == [Wording.Flow(what: Self.names, detail: "仅限读音相近的", to: "MOSS", when: "听到说话时")])
        #expect(flows(Self.names, .live).isEmpty && flows("其他数据", .three).isEmpty)
        #expect(Wording.each(SampleStatus.three.status.sees).last == flows(Self.names, .three).first, "换过去之前问的那张单子上也有")
        #expect(flows(Self.audio, .deepseek) == [Wording.Flow(what: Self.audio, to: "不发送", when: "使用本机识别", stays: true)])
        #expect(flows(Self.audio, .live).map(\.when) == ["聆听期间持续发送"])
        #expect(flows("执行进度", .live) == [Wording.Flow(what: "执行进度", detail: "含界面名称和部分输入内容", to: "Google", when: "执行时")])
        #expect(flows("执行进度", .three).isEmpty)
        #expect(flows(Self.screen, .environment).map(\.to) == ["OpenAI（经 gateway.example）", "DeepSeek"], "地址不是目录里的，把主机名带上")
        #expect(flows(Self.screen, .own).map(\.to) == ["本机的"])
        for sample in SampleStatus.allCases {
            let flows = Wording.flows(sample.status)
            #expect(flows.last == Wording.Flow(what: "API 密钥", detail: "仅保存在本机", to: "对应的服务商", when: "连接时"), "它要发出去，不能说不发送")
            for one in flows { #expect(one.stays == (one.to == "不发送") && !one.when.isEmpty) }
            #expect(Set(flows.map(\.id)).count == flows.count, "表里一行一个编号")
        }
    }

    @Test func 谁都不发的时候() {
        var status = SampleStatus.fresh.status
        #expect(status.sees.isEmpty && Wording.flows(status).map(\.to) == Array(repeating: "不发送", count: 3) + ["对应的服务商"])
        #expect(Wording.leaving([]) == nil)
        status.voice.mode = .off
        #expect(Wording.flows(status).first { $0.what == Self.audio }?.when == "语音已关闭")
    }

    /// 语音关着，只有他打的字：不说“听到说话时”。
    @Test func 语音关着时不提说话() {
        var status = SampleStatus.deepseek.status
        status.voice.mode = .off
        #expect(Wording.flows(status).prefix(2).map(\.when) == ["输入和执行时", "输入和执行时"])
        #expect(Wording.flows(status)[1].detail == "文字")
    }

    @Test func 看情况才发的说清楚是什么情况() {
        func when(_ times: SettingsStatus.Seen.When...) -> String? {
            var status = SampleStatus.deepseek.status, other = status.sees[0]
            (other.who, other.when) = ("乙", times)
            status.sees.append(other)
            return Wording.flows(status).first { $0.to == "乙" }?.when
        }
        #expect(when(.icons, .stuck) == "识别图标或操作受阻时")
        #expect(when(.routes) == "沿线拖动时")
        #expect(when(.unknown) == "特定情况下", "这一版不认识的也不能不说")
    }

    /// 引导里的小块只写前半句；后半句是用它之前该知道的，挑中了再写出来。
    @Test func 目录里那句介绍拆成两半() {
        let vendors = SampleStatus.fresh.status.vendors
        func halves(_ id: String) -> [String?] { vendors.first { $0.id == id }.map { [$0.brief, $0.remark] } ?? [] }
        #expect(halves("gemini") == ["Gemini", "免费版内容会用于改进产品"] && halves("deepseek") == ["", nil])
        #expect(halves("siliconflow").last??.hasPrefix("2026-12-09") == true)
        #expect(halves("elevenlabs").last == "会保留请求记录，仅企业版可关闭")
        #expect(halves("moss") == ["", nil])
    }

    @Test func 名字里没有给开发的人看的说明() {
        let choices = SampleStatus.own.status.choices, all = choices.model + choices.ear + choices.live
        #expect(all.allSatisfy { !$0.name.isEmpty && !$0.name.contains("（") })
        #expect(choices.live.first { $0.id == "gemini-live" }?.name == "Gemini Live")
        #expect(choices.ear.first { $0.id == "on-device" }?.name == "本机识别")
        var mine = choices.model.last!
        mine.label = "我的（测试）"
        #expect(mine.mine && mine.name == "我的（测试）", "他自己起的名字一个字都不动")
    }

    @Test func 一句话写完会发给谁() {
        #expect(Wording.leaving(SampleStatus.deepseek.status.sees) == "屏幕内容和指令会发送给 DeepSeek")
        #expect(Wording.leaving(SampleStatus.three.status.sees) == "屏幕内容和指令会发送给 DeepSeek 和 OpenAI，音频和屏幕上的部分名称会发送给 MOSS")
        #expect(Wording.leaving(SampleStatus.live.status.sees)?.hasSuffix("，音频会发送给 Google") == true, "不收名字的不提")
        #expect(Wording.names(["甲", "乙", "甲", "丙"]) == "甲、乙 和 丙")
    }
}

@Suite("左下角那两行")
struct StandingTests {
    private let listening = VoiceStatus(available: true, state: "live", muted: false), allowed = Permissions(mic: .granted, control: .all, screenRecording: true)
    private let system = OperatingSystemVersion(majorVersion: 26, minorVersion: 1, patchVersion: 0)

    private func standing(_ sample: SampleStatus = .deepseek, host: Supervisor.Status? = .ready, voice: VoiceStatus?, _ permissions: Permissions? = nil) -> Standing {
        Standing(host: host, voice: voice, permissions: permissions ?? allowed, status: sample.status, on: system)
    }

    @Test func 正在聆听的时候() {
        let now = standing(voice: listening)
        #expect(now == Standing(title: "正在聆听", detail: "DeepSeek，本机识别", lit: true))
        #expect(standing(.three, voice: listening).detail == "DeepSeek，MOSS")
        #expect(standing(.live, voice: listening) == Standing(title: "正在聆听", detail: "Gemini Live，DeepSeek", lit: true), "实时语音也是在聆听")
        #expect(standing(.own, voice: listening).detail == "本机的，本机识别")
        #expect(standing(voice: VoiceStatus(available: true, state: "live", muted: true)) == Standing(title: "已静音", detail: "DeepSeek，本机识别", lit: false))
        #expect(standing(voice: VoiceStatus(available: true, state: "off", muted: false)).title == "未聆听")
        var same = SampleStatus.three.status
        (same.voice.value, same.voice.using, same.roles.hands.value, same.roles.hands.using) = ("openai-ear", "openai-ear", "gpt-6.1-terra", "gpt-6.1-terra")
        #expect(Standing(host: .ready, voice: listening, permissions: allowed, status: same, on: system).detail == "OpenAI", "两样是同一个服务商，写一遍")
    }

    /// 听得见，可说了也没有谁来做：标题说这个，光珠不亮，听得怎么样放到小字里。
    @Test func 没有能用的模型() {
        #expect(standing(.fresh, voice: listening) == Standing(title: "未连接模型", detail: "正在聆听", lit: false, attention: [.model], page: .model))
        #expect(standing(.fresh, voice: nil).detail == "正在启动…")
        var odd = SampleStatus.three.status
        (odd.roles.hands.value, odd.roles.hands.using, odd.roles.hands.why) = ("m_9", "m_9", .missing)
        #expect(Standing(host: .ready, voice: listening, permissions: allowed, status: odd, on: system).title == "未连接模型", "设置里写的那个不在了")
    }

    @Test func 主机没起来() {
        #expect(standing(host: nil, voice: nil).title == "未启动")
        #expect(standing(host: .starting, voice: nil).title == "正在启动…")
        #expect(standing(host: .waiting(1, failures: 1), voice: nil).title == "正在重新连接…", "偶尔掉一次不用吓人")
        let failed = standing(host: .waiting(8, failures: 5), voice: nil)
        #expect(failed.title == "启动失败" && failed.detail == "稍后自动重试")
        #expect(standing(voice: VoiceStatus(available: false, state: "off", muted: false, reason: "disabled")).title == "仅文字输入")
        let down = standing(voice: VoiceStatus(available: false, state: "off", muted: false))
        #expect(down.title == "语音未启动" && down.page == .voice && down.attention == [.voice])
    }

    /// 他退了旧的那一份才往下走：别的先不说，也不带他去哪一页；侧栏上的小点照旧。
    @Test func 等他退出旧的那个() {
        #expect(standing(host: .yielding, voice: nil) == Standing(title: OldApp.waiting, detail: "DeepSeek，本机识别", lit: false))
        let short = standing(.fresh, host: .yielding, voice: nil, Permissions(mic: .granted, control: .none, screenRecording: false))
        #expect(short.title == OldApp.waiting && short.page == nil && short.attention == [.model, .access])
    }

    @Test func 需要授权的时候写缺哪几样() {
        var some = allowed
        some.screenRecording = false
        some.control = .some
        let now = standing(voice: listening, some)
        #expect(now.title == "需要授权" && now.detail == "2 项", "只给了几个应用的也算没给全")
        some.screenRecording = true
        #expect(standing(voice: listening, some).detail == PermissionPage.of(.control, on: system).name, "只缺一样的写名字，跟着系统版本")
        #expect(now.attention == [.access] && now.page == .access)
        #expect(!now.lit)
        #expect(Standing(host: .ready, voice: listening, permissions: nil, status: SampleStatus.deepseek.status, on: system).attention.isEmpty, "问不到的不乱说")
    }

    @Test func 哪一页要看一眼() {
        #expect(standing(.fresh, voice: nil).attention == [.model], "未连接模型；语音没挑过，用本机识别顶着，不用他管")
        #expect(standing(.broken, voice: listening).attention == [.model], "密钥读不出来了")
        #expect(standing(.three, voice: listening).attention.isEmpty)
        var status = SampleStatus.deepseek.status
        (status.roles.careful.value, status.roles.careful.why) = ("gpt-6.1-terra", .otherSpace)
        #expect(Standing(host: .ready, voice: listening, permissions: allowed, status: status, on: system).attention == [.model], "挑的那个搭不上")
        #expect(standing(.lostKey, voice: listening).attention == [.model, .voice], "自己挑的视觉模型和语音识别都没了密钥")
        let denied = standing(voice: .ended("mic_denied"))
        #expect(denied.title == "麦克风未授权" && denied.page == .access)
        #expect(denied.attention == [.access])
        let away = standing(.live, voice: .ended("offline"))
        #expect(away.title == "无法连接 Google" && away.attention == [.voice], "说得出是哪个服务商")
        #expect(standing(voice: .ended("bad_key")).attention == [.voice])
    }
}
