import AppCore
import AppUISamples
import Foundation
import Testing
@testable import AppUI

/// 等到这样为止，最多两秒。
@MainActor private func until(_ done: () -> Bool) async {
    for _ in 0..<400 where !done() { try? await Task.sleep(for: .milliseconds(5)) }
}

extension Screens {
@Suite("挑模型和语音")
@MainActor
struct PickingTests {
    private final class Restarts { var count = 0 }
    private let restarts = Restarts()

    private func start(_ sample: SampleStatus, _ change: (FakeSettings) -> Void = { _ in }) async -> (service: FakeSettings, model: SettingsModel, picking: Picking) {
        let service = FakeSettings(sample.status)
        change(service)
        let model = SettingsModel(service: service, restart: { [restarts] in restarts.count += 1 }, calm: .milliseconds(30))
        await model.load()
        return (service, model, Picking(model))
    }

    /// 改了什么，按先后。
    private func sets(_ service: FakeSettings) -> [String] { service.asked.filter { $0.hasPrefix("set ") }.map { String($0.dropFirst(4)) } }

    /// 视觉模型换成了 OpenAI，屏幕和指令就多发给它：照主机的规矩。
    private static func careful(_ status: inout SettingsStatus, _: [SettingsChange]) {
        if status.roles.careful.value == nil { (status.roles.careful.using, status.roles.careful.why) = (nil, .noKey) }
        status.sees.removeAll { $0.who == "OpenAI" }
        if status.roles.careful.using == "gpt-6.1-terra" { status.sees += SampleStatus.three.status.sees.filter { $0.who == "OpenAI" } }
    }
    private static func openAIToo(_ service: FakeSettings) {
        service.now.choices.model = SampleStatus.three.status.choices.model
        service.after = careful
    }

    @Test func 没有多发给谁的直接换() async {
        let (service, model, picking) = await start(.three)
        picking.pick("deepseek-flash", for: .careful)
        await until { restarts.count == 1 }
        #expect(sets(service) == ["[AppCore.SettingsChange.screenCarefulProfile(Optional(\"deepseek-flash\"))]"])
        #expect(picking.slip == nil && model.status?.roles.careful.using == "deepseek-flash")
    }

    @Test func 会多发给谁先问一句点了头才写() async throws {
        let (service, model, picking) = await start(.deepseek, Self.openAIToo)
        picking.pick("gpt-6.1-terra", for: .careful)
        await until { picking.slip != nil }
        guard case .leaving(let leaving) = picking.slip else { Issue.record("没问"); return }
        #expect(leaving.who == "OpenAI" && leaving.flows.map(\.what) == ["屏幕内容", "指令内容"])
        #expect(leaving.flows.allSatisfy { $0.to == "OpenAI" && $0.detail != nil && $0.when.contains("主模型不可用") }, "发什么、什么时候发，都写全")
        #expect(model.status?.roles.careful.value == "gpt-6.1-terra", "画面先照改好的画")
        try await Task.sleep(for: .milliseconds(80))
        #expect(sets(service).isEmpty && service.now.roles.careful.value == nil && restarts.count == 0, "还没点头，什么都没写")
        picking.agree()
        #expect(picking.slip == nil)
        await until { restarts.count == 1 }
        #expect(service.now.roles.careful.value == "gpt-6.1-terra" && sets(service).count == 1)
    }

    /// 点了“取消”的、没答就关了窗的，一样：什么都没写过。
    @Test(arguments: [false, true]) func 没点头的什么都没写(closing: Bool) async throws {
        let (service, model, picking) = await start(.deepseek, Self.openAIToo)
        picking.pick("gpt-6.1-terra", for: .careful)
        await until { picking.slip != nil }
        if closing {
            picking.close()
            model.close()
            await until { service.closed == 1 }
        } else { picking.takeBack() }
        #expect(picking.slip == nil && model.status?.roles.careful.value == nil && model.status?.sees.contains { $0.who == "OpenAI" } == false)
        try await Task.sleep(for: .milliseconds(80))
        #expect(sets(service).isEmpty && service.now.roles.careful.value == nil && restarts.count == 0)
        await model.load() // 又打开
        #expect(model.status?.roles.careful.value == nil)
    }

    @Test func 问着的时候别处改的照样算数() async {
        let (service, model, picking) = await start(.deepseek, Self.openAIToo)
        await model.apply([.screenKeepAwake(false)])
        picking.pick("gpt-6.1-terra", for: .careful)
        await until { picking.slip != nil && restarts.count == 1 }
        #expect(restarts.count == 1, "不自动锁那一项早就存了，不用等他答这一句")
        #expect(model.status?.settings.screenKeepAwake.using == false && model.status?.roles.careful.value == "gpt-6.1-terra")
        picking.takeBack()
        #expect(service.now.settings.screenKeepAwake.using == false && service.now.roles.careful.value == nil)
    }

    /// 前一处还没问完就换了后一处：合在一起问一次、存一次。
    @Test(arguments: [true, false]) func 连着换两处只问一次(agree: Bool) async {
        let (service, model, picking) = await start(.deepseek, Self.openAIToo)
        service.hold = true
        picking.pick("gpt-6.1-terra", for: .careful)
        await until { service.held.count == 1 }
        picking.pick("on-device", for: .voice)
        picking.none(for: .standby)
        await until { service.held.count == 3 }
        service.release()
        try? await Task.sleep(for: .milliseconds(30))
        #expect(picking.slip == nil, "后一处还在路上")
        service.hold = false
        while !service.held.isEmpty { service.release() }
        await until { picking.slip != nil }
        guard case .leaving(let leaving) = picking.slip else { Issue.record("没问"); return }
        #expect(leaving.who == "OpenAI" && sets(service).isEmpty)
        if agree {
            picking.agree()
            await until { !sets(service).isEmpty }
            #expect(sets(service).count == 1 && service.now.roles.careful.value == "gpt-6.1-terra" && service.now.roles.standby.value == "off")
        } else {
            picking.takeBack()
            #expect(sets(service).isEmpty && model.status?.roles.careful.value == nil && model.status?.roles.standby.value == nil)
        }
    }

    @Test func 没问成的说一声自己变回去() async {
        let (service, model, picking) = await start(.deepseek, Self.openAIToo)
        service.refuse = SettingsClient.Failure.refused(.settingsBroken, message: "")
        picking.pick("gpt-6.1-terra", for: .careful)
        await until { model.complaint != nil }
        #expect(model.complaint == Trouble(.settingsBroken) && picking.slip == nil)
        #expect(sets(service).isEmpty && model.status?.roles.careful.value == nil)
    }

    @Test func 没密钥的先添加再换() async throws {
        let (service, _, picking) = await start(.deepseek)
        picking.pick("claude-haiku-5-5", for: .hands)
        guard case .connecting(let filling) = picking.slip else { Issue.record("该弹出添加的小窗"); return }
        #expect(filling.vendor == "anthropic" && filling.choice?.id == "claude-haiku-5-5" && filling.kind == .model)
        #expect(sets(service).isEmpty, "密钥还没有，不能先换")
        filling.key = "sk-not-a-real-key-0001"
        picking.save(filling)
        await until { service.now.roles.hands.value == "claude-haiku-5-5" }
        #expect(service.drafts.last?.vendor == "anthropic" && service.drafts.last?.key == "sk-not-a-real-key-0001")
        #expect(filling.key.isEmpty, "存完就清掉")
        await until { restarts.count == 1 }
        #expect(picking.slip == nil)
    }

    /// 主模型还空着，头一个添加的就让它来：不用回头再挑一次。
    @Test func 头一个添加的就是主模型() async {
        let (_, model, picking) = await start(.fresh)
        picking.list(.model)
        picking.connect("openai", .model)
        guard case .connecting(let filling) = picking.slip else { Issue.record("该弹出添加的小窗"); return }
        filling.key = "sk-not-a-real-key-0002"
        picking.save(filling)
        await until { model.status?.roles.hands.value != nil }
        #expect(model.status?.roles.hands.value == "gpt-6.1-terra")
    }

    @Test func 再添加一个不动别的() async throws {
        let (service, model, picking) = await start(.deepseek)
        picking.connect("anthropic", .model)
        guard case .connecting(let filling) = picking.slip else { Issue.record("该弹出添加的小窗"); return }
        filling.key = "sk-not-a-real-key-0003"
        picking.save(filling)
        await until { picking.slip == nil }
        #expect(model.status?.connections.map(\.id) == ["deepseek", "anthropic"])
        #expect(sets(service).isEmpty)
        #expect(picking.tried["anthropic"] == .untried)
    }

    /// 有了 MOSS 的密钥，没人挑过，主机自己就换过去听：存密钥之前就得问。
    private static func mossByItself(_ service: FakeSettings) {
        service.now.expect(.voiceProfile(nil))
        service.after = { status, _ in
            let held = status.connections.contains { $0.vendor == "moss" }
            if status.voice.value == nil { (status.voice.using, status.voice.why) = held ? ("moss-ear", .default) : ("on-device", .noKey) }
            status.sees.removeAll { $0.who == "MOSS" }
            if status.voice.using == "moss-ear" { status.sees += SampleStatus.three.status.sees.filter { $0.who == "MOSS" } }
        }
    }

    /// 添加 MOSS、填上密钥、点了存，等到问他那一句。
    private func askedAboutMOSS(_ picking: Picking, _ model: SettingsModel) async throws -> Connecting {
        picking.connect("moss", .ear)
        guard case .connecting(let filling) = picking.slip else { throw Missing.connecting }
        filling.key = "sk-not-a-real-key-0006"
        picking.save(filling)
        await until { if case .leaving = picking.slip { true } else { false } }
        guard case .leaving(let leaving) = picking.slip else { throw Missing.question }
        #expect(leaving.who == "MOSS" && leaving.flows.map(\.what) == ["语音音频", "屏幕上的名称"])
        return filling
    }
    private enum Missing: Error { case connecting, question }

    @Test func 添加以后自己就会用上的点了头才存密钥() async throws {
        let (service, model, picking) = await start(.deepseek, Self.mossByItself)
        let filling = try await askedAboutMOSS(picking, model)
        #expect(service.drafts.isEmpty && service.now.connections.map(\.id) == ["deepseek"], "密钥还只在内存里")
        #expect(filling.key == "sk-not-a-real-key-0006" && restarts.count == 0)
        picking.agree()
        await until { service.now.voice.value == "moss-ear" && picking.slip == nil }
        #expect(service.drafts.map(\.key) == ["sk-not-a-real-key-0006"] && service.now.connections.map(\.id) == ["deepseek", "moss"])
        #expect(sets(service).count == 1 && filling.key.isEmpty, "说话的声音发给它，刚才已经问过，不再问一遍")
        #expect(picking.tried["moss"] == .untried)
    }

    /// 点了“取消”的、没答就关了窗的，一样：密钥没有存过，内存里的也清掉。
    @Test(arguments: [false, true]) func 没点头的密钥不存(closing: Bool) async throws {
        let (service, model, picking) = await start(.deepseek, Self.mossByItself), before = service.now
        let filling = try await askedAboutMOSS(picking, model)
        if closing {
            picking.close()
            model.close()
            await until { service.closed == 1 }
        } else { picking.takeBack() }
        try await Task.sleep(for: .milliseconds(80))
        #expect(service.drafts.isEmpty && service.now == before && !service.asked.contains { $0.hasPrefix("connection.remove") })
        #expect(filling.key.isEmpty && picking.slip == nil && restarts.count == 0)
    }

    /// 点了头却没存上：小窗回来，填的都还在，原因也写着。
    @Test func 点了头没存上的小窗放回来() async throws {
        let (service, model, picking) = await start(.deepseek, Self.mossByItself)
        let filling = try await askedAboutMOSS(picking, model)
        service.refuse = SettingsClient.Failure.refused(.notSaved, message: "")
        picking.agree()
        await until { picking.slip != nil }
        guard case .connecting(let back) = picking.slip else { Issue.record("小窗没回来"); return }
        #expect(back === filling && filling.phase == .failed(Trouble(.notSaved)))
        #expect(filling.key == "sk-not-a-real-key-0006" && service.now.connections.map(\.id) == ["deepseek"])
    }

    /// 主模型用的是自己填地址的那个，改个名字：发给谁没有变，变的是叫法。
    @Test func 只改了名字不问() async {
        let (service, model, picking) = await start(.own) {
            $0.after = { status, _ in
                let name = status.connections.first { $0.id == "c_1" }!.name
                for i in status.sees.indices { status.sees[i].who = name }
            }
        }
        picking.edit(model.status!.connections.first { $0.id == "c_1" }!, .model)
        guard case .connecting(let filling) = picking.slip else { Issue.record("该弹出编辑"); return }
        filling.name = "书房那台"
        picking.save(filling)
        await until { picking.slip == nil }
        #expect(picking.slip == nil && service.now.connections.contains { $0.name == "书房那台" })

        picking.edit(model.status!.connections.first { $0.id == "c_1" }!, .model)
        guard case .connecting(let moved) = picking.slip else { Issue.record("该弹出编辑"); return }
        (moved.name, moved.baseUrl) = ("楼上那台", "http://upstairs.local:11434/v1")
        picking.save(moved)
        await until { if case .leaving = picking.slip { true } else { false } }
        guard case .leaving(let leaving) = picking.slip else { Issue.record("换了地址的要问"); return }
        #expect(leaving.who == "楼上那台" && service.now.connections.contains { $0.name == "书房那台" })
    }

    // MARK: 语音识别和实时语音

    @Test func 头一次选实时语音先不出声() async {
        let (service, model, picking) = await start(.live) {
            $0.now.expect(.voiceProfile("on-device"))
            $0.now.settings.voiceSound = SampleStatus.fresh.status.settings.voiceSound
        }
        picking.talk(by: .live)
        await until { model.status?.voice.mode == .live }
        #expect(model.status?.voice.using == "gemini-live", "只有它有密钥")
        #expect(model.status?.settings.voiceSound.value == false)
        picking.talk(by: .ear)
        await until { model.status?.voice.mode == .ear }
        model.change(.voiceSound(true))
        await until { service.now.settings.voiceSound.value == true }
        picking.talk(by: .live)
        await until { model.status?.voice.mode == .live }
        #expect(model.status?.settings.voiceSound.value == true, "他自己打开过，不再替他关")
    }

    @Test func 换回来还是上次那个() async {
        let (_, model, picking) = await start(.three)
        #expect(model.status?.voice.using == "moss-ear")
        picking.none(for: .voice)
        await until { model.status?.voice.mode == .off }
        picking.talk(by: .ear)
        await until { model.status?.voice.mode == .ear }
        #expect(model.status?.voice.using == "moss-ear", "不会变成本机识别")
    }

    @Test func 没有能用的就请他挑一个() async {
        let (service, _, picking) = await start(.deepseek)
        picking.talk(by: .live)
        guard case .offers(.live) = picking.slip else { Issue.record("该列出来"); return }
        #expect(sets(service).isEmpty)
        picking.talk(by: .ear) // 已经是语音识别了
        guard case .offers(.live) = picking.slip else { Issue.record("什么都不该变"); return }
    }

    /// 有密钥，可这一种用法还要多填一格的，也先补上。
    @Test func 少一格的先补上() async {
        let (service, model, picking) = await start(.own) {
            $0.now.connections = $0.now.connections.map { var one = $0; one.fields = nil; return one }
            $0.now.recount()
        }
        picking.pick("qwen-audio-live", for: .voice)
        guard case .connecting(let filling) = picking.slip else { Issue.record("该弹出添加的小窗"); return }
        #expect(filling.neededFields.map(\.name) == ["业务空间 ID"] && !filling.ready)
        filling.fields["workspace"] = "ws-123"
        #expect(filling.ready, "密钥存着，不用再填")
        picking.save(filling)
        await until { model.status?.voice.using == "qwen-audio-live" }
        #expect(service.drafts.last?.fields == ["workspace": "ws-123"] && model.status?.voice.mode == .live)
    }

    @Test func 从列表里点进来的取消了退回列表() async {
        let (_, _, picking) = await start(.deepseek)
        picking.list(.ear)
        picking.connect("moss", .ear)
        guard case .connecting(let filling) = picking.slip else { Issue.record("该弹出添加的小窗"); return }
        filling.key = "sk-not-a-real-key-0006"
        picking.back(filling)
        guard case .offers(.ear) = picking.slip else { Issue.record("该退回列表"); return }
        #expect(filling.key.isEmpty)
        picking.connect("moss", .ear)
        guard case .connecting(let again) = picking.slip else { return }
        again.key = "sk-not-a-real-key-0007"
        picking.close()
        #expect(picking.slip == nil && again.key.isEmpty, "关窗也清掉")
    }

    /// 从视觉模型的选单里点“添加服务商…”：加好了就给它用，不用回头再选一次。从服务商那张卡下面加的，只是加上。
    @Test func 从选单里点来添加的加好就给它用() async throws {
        let (service, model, picking) = await start(.three)
        func add(_ vendor: String, _ key: String) throws -> Connecting {
            picking.connect(vendor, .model)
            guard case .connecting(let filling) = picking.slip else { throw CancellationError() }
            filling.key = key
            return filling
        }
        picking.list(.model, for: .careful)
        picking.back(try add("xai", "sk-not-a-real-key-0012"))
        guard case .offers(.model) = picking.slip else { Issue.record("该退回列表"); return }
        let filling = try add("anthropic", "sk-not-a-real-key-0013"), wanted = try #require(filling.choice?.id)
        picking.save(filling)
        await until { service.now.roles.careful.value == wanted }
        #expect(service.now.roles.careful.value == wanted && service.now.roles.hands.value == nil)
        await until { picking.slip == nil }

        picking.list(.model)
        picking.save(try add("xai", "sk-not-a-real-key-0014"))
        await until { model.status?.connections.contains { $0.id == "xai" } == true && picking.slip == nil }
        #expect(service.now.roles.careful.value == wanted && service.now.roles.hands.value == nil)
    }

    // MARK: 这个服务商的别的模型

    /// 从“更多模型…”进来：当场去问它有哪些，先摆着现在用的那个；挑好、存下就用上，不用回头再选一次。
    @Test func 要别的模型的挑好就用上() async throws {
        let (service, model, picking) = await start(.three)
        service.remote = FakeSettings.remote([("gpt-6.1-terra", true), ("gpt-7-preview", true), ("gpt-text", false)])
        picking.more(of: model.status!.connections.first { $0.id == "openai" }!, for: .careful)
        guard case .connecting(let filling) = picking.slip else { Issue.record("该弹出编辑"); return }
        #expect(filling.editing?.id == "openai" && filling.choice?.id == "gpt-6.1-terra")
        await until { filling.offered != nil && !filling.phase.isBusy }
        #expect(filling.offered?.count == 3 && filling.listing && filling.choice?.id == "gpt-6.1-terra", "问来了也不替他换")
        filling.model = "gpt-7-preview"
        #expect(!filling.listing, "挑了，就不再说找到几个")
        picking.save(filling)
        await until { service.now.roles.careful.value == "m_1" }
        #expect(service.asked.contains("model.save openai gpt-7-preview") && service.now.roles.careful.value == "m_1")
        #expect(service.now.roles.hands.value == nil, "主模型没动")
        await until { picking.slip == nil }
        #expect(picking.slip == nil)
    }

    /// 没问到的，重试是再问一次，不是去测试。
    @Test func 没问到有哪些模型的说得出来() async {
        let (service, model, picking) = await start(.three)
        service.failure = SettingsClient.Failure.refused(.offline, message: "")
        picking.more(of: model.status!.connections.first { $0.id == "openai" }!, for: .hands)
        guard case .connecting(let filling) = picking.slip else { Issue.record("该弹出编辑"); return }
        await until { filling.code == .offline }
        #expect(filling.phase == .failed(Trouble(.offline, who: "OpenAI")) && filling.listing && filling.canList)
    }

    // MARK: 试过的、移除

    @Test func 试过怎么样记在那一行() async {
        let (service, model, picking) = await start(.three)
        let openai = model.status!.connections.first { $0.id == "openai" }!
        picking.edit(openai, .model)
        guard case .connecting(let filling) = picking.slip else { Issue.record("该弹出编辑"); return }
        service.result = FakeSettings.passed(ok: false, code: "bad_key")
        filling.tryOut()
        await until { picking.tried["openai"] != nil }
        #expect(picking.tried["openai"] == .bad(Trouble(.badKey, who: "OpenAI")))
        filling.key = "sk-not-a-real-key-0008"
        service.result = FakeSettings.passed()
        filling.tryOut()
        await until { filling.phase == .passed(FakeSettings.passed()) }
        try? await Task.sleep(for: .milliseconds(20))
        #expect(picking.tried["openai"] == .bad(Trouble(.badKey, who: "OpenAI")), "试的是新填的，存下来才算")
        picking.save(filling)
        await until { picking.slip == nil }
        #expect(picking.tried["openai"] == .good)
        #expect(!sets(service).contains { $0.contains("Profile") }, "改密钥不动别的")
    }

    @Test func 用着的说得出是谁在用() async {
        let three = SampleStatus.three.status
        #expect(three.users(of: three.models(of: "openai")) == ["视觉模型"], "备用的也是它，不单算")
        #expect(three.users(of: three.models(of: "moss")) == ["语音识别"])
        #expect(SampleStatus.live.status.users(of: SampleStatus.live.status.models(of: "gemini")) == ["实时语音"])
        let fixed = SampleStatus.environment.status
        #expect(fixed.users(of: fixed.models(of: "deepseek")) == ["备用模型"])
        #expect(fixed.users(of: fixed.models(of: "deepseek"), chosen: true).isEmpty, "自动用上的，移除以后自己会换")
    }

    @Test func 移除一个服务商() async {
        let (service, model, picking) = await start(.own)
        picking.edit(model.status!.connections.first { $0.id == "qwen" }!, .model)
        picking.remove(model.status!.connections.first { $0.id == "qwen" }!)
        #expect(picking.slip == nil)
        await until { model.status?.connections.contains { $0.id == "qwen" } == false }
        #expect(service.asked.contains("connection.remove qwen"))
        #expect(model.status?.connections.map(\.id) == ["c_1"])
    }
}

@Suite("列表里有哪些服务商")
@MainActor
struct OffersTests {
    private func names(_ status: SettingsStatus, _ kind: ModelKind, more: Bool = false) -> [String] { status.offers(kind).filter { $0.more == more }.map(\.name) }
    private func state(_ status: SettingsStatus, _ kind: ModelKind, _ name: String) -> SettingsStatus.Offer.State? { status.offers(kind).first { $0.name == name }?.state }

    @Test func 语音识别先摆常用的() {
        let three = SampleStatus.three.status
        #expect(names(three, .ear) == ["本机识别", "MOSS", "OpenAI", "豆包语音", "硅基流动", "自定义"])
        #expect(names(three, .ear, more: true).contains("Groq"))
        #expect(state(three, .ear, "MOSS") == .using)
        #expect(state(three, .ear, "OpenAI") == .ready("openai-ear"), "和模型用同一把密钥")
        #expect(state(three, .ear, "豆包语音") == .needsKey("doubao-ear"))
        #expect(state(three, .ear, "自定义") == .needsAddress)
    }

    @Test func 实时语音先摆常用的() {
        let live = SampleStatus.live.status, first = live.offers(.live).filter { !$0.more }
        #expect(first.count == 5 && first.last?.name == "自定义")
        #expect(first.filter { $0.state == .using }.map(\.vendor) == ["gemini"])
    }

    /// 挑中的那个不管在哪儿都摆在外面。
    @Test func 正在用的不收进更多() {
        var status = SampleStatus.live.status
        let hidden = status.choices.live.first(where: \.more)!
        (status.voice.value, status.voice.using) = (hidden.id, hidden.id)
        #expect(status.offers(.live).first { $0.id == hidden.id }?.more == false)
    }

    @Test func 模型一个服务商一行() {
        let status = SampleStatus.three.status
        #expect(names(status, .model) == ["DeepSeek", "OpenAI", "Anthropic", "Google", "xAI", "自定义"])
        #expect(names(status, .model, more: true).contains("阿里云百炼"))
        #expect(state(status, .model, "DeepSeek") == .added)
        #expect(state(status, .model, "Anthropic") == .needsKey(nil))
    }

    /// 目录里那句的前半说的是它的模型（“GPT”），放在语音识别里就不对了。
    @Test func 语音识别里不写主模型的事() {
        let ears = SampleStatus.fresh.status.offers(.ear), makers = SampleStatus.fresh.status.offers(.model)
        #expect(makers.first { $0.vendor == "openai" }?.series == "GPT" && ears.first { $0.vendor == "openai" }.map(\.series) == .some(nil))
        #expect(ears.first { $0.vendor == "groq" }?.series == "Whisper", "只做语音识别的，写的就是它的模型")
    }

    /// 留不留记录、密钥什么时候失效，是用它之前该知道的：选语音识别、选实时语音的时候也要看得到。
    @Test func 用它之前该知道的在哪儿都看得到() {
        let ears = SampleStatus.fresh.status.offers(.ear), lives = SampleStatus.fresh.status.offers(.live)
        for (vendor, words) in [("gemini", "免费版内容会用于改进产品"), ("siliconflow", "2027 年起失效"), ("elevenlabs", "会保留请求记录，仅企业版可关闭"), ("groq", "免费版每天限 100 次")] {
            #expect(ears.first { $0.vendor == vendor }?.note?.contains(words) == true, "\(vendor)")
        }
        #expect(lives.first { $0.vendor == "gemini" }?.note?.contains("免费版内容会用于改进产品") == true)
        #expect(ears.first { $0.id == "on-device" }?.note == "音频不离开此 Mac")
    }

    @Test func 自己填地址的也在同一个列表里() {
        var status = SampleStatus.own.status
        var mine = status.choices.model.first(where: \.mine)!
        for (id, label) in [("m_2", "大的那只"), ("m_3", "小的那只")] {
            (mine.id, mine.label) = (id, label)
            status.choices.ear.append(mine)
        }
        #expect(names(status, .ear).suffix(2) == ["本机的", "自定义"], "一个服务商一行，几个模型到语音页的“模型”里换")
        #expect(state(status, .ear, "本机的") == .ready("m_2"))
        (status.voice.value, status.voice.using) = ("m_3", "m_3")
        #expect(state(status, .ear, "本机的") == .using)
        #expect(status.offers(.ear).first { $0.name == "本机的" }?.series == "小的那只")
    }
}
}
