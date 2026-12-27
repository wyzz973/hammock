import AppCore
import AppUISamples
import Foundation
import Testing
@testable import AppUI

/// 等到这样为止，最多两秒。
@MainActor private func until(_ done: () -> Bool) async {
    for _ in 0..<400 where !done() { try? await Task.sleep(for: .milliseconds(5)) }
}

private let busy = SettingsClient.Failure.refused(.busy, message: "")

extension Screens {
@Suite("改设置")
@MainActor
struct SettingsModelTests {
    private final class Restarts { var count = 0 }
    private let restarts = Restarts()

    private func model(_ service: FakeSettings, patience: Duration = .milliseconds(500)) -> SettingsModel {
        SettingsModel(service: service, restart: { [restarts] in restarts.count += 1 }, patience: patience, calm: .milliseconds(30))
    }

    @Test func 先照改好的样子画() async {
        let service = FakeSettings(SampleStatus.deepseek.status), model = model(service)
        await model.load()
        service.hold = true
        model.change(.screenKeepAwake(false), .voiceSound(false))
        await until { !service.held.isEmpty }
        #expect(model.status?.settings.screenKeepAwake.using == false)
        #expect(service.now.settings.screenKeepAwake.using, "那头还没答，画面已经变了")
        #expect(model.status?.voice.sound == false)
        service.hold = false
        service.release()
        await until { restarts.count == 1 }
        #expect(!service.now.settings.screenKeepAwake.using)
        #expect(model.status?.settings.screenKeepAwake.from == .config)
        #expect(model.complaint == nil)
    }

    @Test func 没改成的自己变回去说一声() async {
        let service = FakeSettings(SampleStatus.deepseek.status), model = model(service)
        await model.load()
        service.refuse = busy
        #expect(await model.apply([.screenKeepAwake(false)]) == false)
        #expect(model.status?.settings.screenKeepAwake.using == true)
        #expect(model.complaint == Trouble(.busy))
        #expect(restarts.count == 0)
        service.refuse = nil
        #expect(await model.apply([.screenKeepAwake(false)]))
        #expect(model.complaint == nil, "下一次做成了，上一次的抱怨自己消失")
        service.refuse = busy
        await model.apply([.screenKeepAwake(true)])
        model.dismiss()
        #expect(model.complaint == nil)
    }

    /// 两处一前一后都在路上，前一处没改成，不能把后一处也带回去。
    @Test func 一处没改成不带走另一处() async {
        let service = FakeSettings(SampleStatus.deepseek.status), model = model(service)
        await model.load()
        service.hold = true
        let first = Task { await model.apply([.screenKeepAwake(false)]) }
        await until { service.held.count == 1 }
        let second = Task { await model.apply([.voiceSound(false)]) }
        await until { service.held.count == 2 }
        #expect(model.status?.settings.screenKeepAwake.using == false && model.status?.voice.sound == false, "两处都照改好的画着")
        service.refuse = busy
        service.release()
        #expect(await first.value == false)
        #expect(model.status?.settings.screenKeepAwake.using == true)
        #expect(model.status?.voice.sound == false, "后一处还在路上")
        service.refuse = nil
        service.release()
        #expect(await second.value)
        #expect(model.status?.voice.sound == false)
    }

    @Test func 连着改几下只重启一次() async throws {
        let service = FakeSettings(SampleStatus.deepseek.status), model = model(service)
        await model.load()
        for on in [false, true, false] { await model.apply([.screenKeepAwake(on)]) }
        #expect(restarts.count == 0, "静一会儿再说")
        await until { restarts.count > 0 }
        try await Task.sleep(for: .milliseconds(80))
        #expect(restarts.count == 1)
        service.restart = false
        await model.apply([.voiceSound(false)])
        try await Task.sleep(for: .milliseconds(80))
        #expect(restarts.count == 1, "那头说不用重启的就不重启")
    }

    @Test func 等久了才说在忙() async {
        let service = FakeSettings(SampleStatus.deepseek.status), model = model(service, patience: .milliseconds(200))
        await model.load()
        #expect(!model.working, "马上答的不闪一下")
        service.hold = true
        let asking = Task { await model.apply([.screenKeepAwake(false)]) }
        await until { service.held.count == 1 }
        #expect(!model.working)
        await until { model.working }
        #expect(model.working)
        service.release()
        _ = await asking.value
        #expect(!model.working)
    }

    @Test func 问不到现状() async {
        let service = FakeSettings(SampleStatus.deepseek.status), model = model(service)
        service.failure = SettingsClient.Failure.broken("起不来")
        model.change(.screenKeepAwake(false)) // 还什么都不知道就点了，不能崩
        await model.load()
        #expect(model.status == nil)
        #expect(model.unreadable != nil)
        service.failure = nil
        await model.load()
        #expect(model.status != nil)
        #expect(model.unreadable == nil)
    }

    @Test func 还原和移除() async {
        let service = FakeSettings(SampleStatus.three.status), model = model(service)
        await model.load()
        #expect(await model.remove(connection: "moss"))
        #expect(model.status?.connections.contains { $0.id == "moss" } == false, "移除以后重新问了一次")
        service.failure = SettingsClient.Failure.refused(.inUse, message: "")
        #expect(await model.remove(connection: "openai") == false)
        #expect(model.complaint == Trouble(.inUse))
        service.failure = nil
        #expect(await model.reset([.settings, .keys]))
        #expect(model.status?.connections.isEmpty == true)
        #expect(service.asked.last == #"reset ["keys", "settings"]"#)
        await until { restarts.count == 1 }
        #expect(restarts.count == 1)
    }

    @Test func 关窗时停下不当成出错() async throws {
        let service = FakeSettings(SampleStatus.deepseek.status), model = model(service)
        await model.load()
        service.delay = .seconds(30)
        model.change(.screenKeepAwake(false))
        await until { service.asked.count == 2 }
        model.close()
        await until { model.status?.settings.screenKeepAwake.using == true }
        #expect(model.status?.settings.screenKeepAwake.using == true)
        #expect(model.complaint == nil)
        await until { service.closed == 1 }
        #expect(service.closed == 1)
    }

    /// 先画的样子要和那头存完以后说的差不多，不然画面会闪一下。
    @Test func 每一项改了大概什么样() {
        var now = SampleStatus.three.status
        for change: SettingsChange in [
            .screenProfile("gpt-6.2-astra"), .screenCarefulProfile("off"), .screenStandbyProfile("deepseek-flash"), .voiceProfile("gemini-live"), .voiceLocale("en-US"), .voiceSound(false),
            .screenHiddenApps(["com.example.a"]), .screenSearchUrl("https://example.com/?q=%s"), .systemProxy(true), .systemCertificates(true), .checkUpdates(false),
        ] { now.expect(change) }
        #expect(now.roles.hands.using == "gpt-6.2-astra" && now.roles.hands.from == .config)
        #expect(now.roles.careful.using == nil && now.roles.careful.why == .off)
        #expect(now.roles.standby.why == .chosen)
        #expect(now.voice.mode == .live && now.voice.using == "gemini-live" && now.voice.locale == "en-US" && !now.voice.sound)
        #expect(now.settings.screenHiddenApps.using == ["com.example.a"])
        #expect(now.settings.screenSearchUrl.using == "https://example.com/?q=%s")
        #expect(now.settings.systemProxy.using && now.settings.systemCertificates.using && !now.settings.checkUpdates.using)
        now.expect(.voiceProfile("on-device"))
        #expect(now.voice.mode == .ear)
        now.expect(.voiceProfile("off"))
        #expect(now.voice.mode == .off && now.voice.using == nil)
        now.expect(.screenSearchUrl(nil))
        #expect(now.settings.screenSearchUrl.using == nil && now.settings.screenSearchUrl.from == .default, "没写就是用必应")
        now.expect(.screenProfile(nil))
        #expect(now.roles.hands.from == .default && now.roles.hands.using == "gpt-6.2-astra", "缺省是哪个要等那边说，先不乱猜")
    }
}

@Suite("添加服务商")
@MainActor
struct ConnectingTests {
    private let service: FakeSettings, home: SettingsModel

    private init() async {
        service = FakeSettings(SampleStatus.deepseek.status)
        home = SettingsModel(service: service, restart: {}, calm: .zero)
        await home.load()
    }

    @Test func 填够了才能试() {
        let one = home.connecting(.model, to: "openai")
        #expect(!one.ready)
        one.key = "  "
        #expect(!one.ready, "光有空格不算填了")
        one.key = "fake-openai-key"
        #expect(one.ready)
        #expect(one.choice?.id == "gpt-6.1-terra", "没挑模型就用它先推荐的那个")

        one.vendor = "deepseek"
        #expect(one.key.isEmpty, "换一家，上一家的密钥不能带过去")
        #expect(one.ready, "接过的不用再填密钥")

        one.vendor = "compatible"
        #expect(!one.ready)
        one.baseUrl = "http://127.0.0.1:1234/v1"
        #expect(!one.ready, "还不知道用哪个模型")
        #expect(one.needsModel)
        one.model = "qwen3-vl"
        #expect(one.ready, "本机的不用密钥")
    }

    @Test func 没有现成模型的要他自己挑() async {
        let one = home.connecting(.model, to: "moonshot")
        one.key = "fake-kimi-key"
        #expect(one.needsModel && !one.ready)
        one.model = "kimi-k2"
        #expect(one.ready && one.choice == nil)
        #expect(!home.connecting(.ear, to: "moss").needsModel)
        #expect(home.connecting(.ear, to: "moss").choice?.id == "moss-ear", "推荐的那个是看屏幕用的，听写用它自带的听写")

        service.now = SampleStatus.own.status
        await home.load()
        let own = home.connecting(.model, editing: home.status!.connections.first { $0.id == "c_1" })
        #expect(!own.needsModel && own.choice?.id == "m_1", "编辑添加过的，就拿它已经有的模型测")
        #expect(own.ready)
    }

    @Test func 有的家要多填一格() {
        let one = home.connecting(.live, to: "qwen")
        one.key = "fake-qwen-key"
        #expect(one.neededFields.map(\.id) == ["workspace"])
        #expect(!one.ready)
        one.fields["workspace"] = "ws-0000"
        #expect(one.ready)
        let other = home.connecting(.model, to: "qwen")
        #expect(other.neededFields.isEmpty, "这种用法不要的就不问")
    }

    @Test func 一步一步试再存() async {
        service.hold = true
        let one = home.connecting(.model, to: "openai")
        one.key = "fake-openai-key"
        one.model = "gpt-6.2-astra"
        var seen: [Int] = [], stored: (String, String?)?
        one.tryAndSave { stored = ($0.id, $1) }
        for step in service.steps {
            await until { !service.held.isEmpty }
            guard case .trying(let steps) = one.phase, !service.held.isEmpty else { Issue.record("停在 \(one.phase)"); return }
            seen.append(steps.count)
            service.hold = step != service.steps.last
            service.release()
        }
        await until { stored != nil }
        #expect(seen == [0, 1, 2], "走一步说一步，最后一步和结果一起到")
        #expect(stored?.0 == "openai")
        #expect(stored?.1 == "gpt-6.2-astra", "自带的模型不另存一份")
        #expect(one.key.isEmpty, "存完就从内存里清掉")
        #expect(one.phase == .idle)
        #expect(service.drafts.map(\.key) == ["fake-openai-key", "fake-openai-key"], "试的和存的是同一把")
        #expect(!service.asked.joined().contains("fake-openai-key"), "记下来的话里没有密钥")
        #expect(home.status?.connections.contains { $0.id == "openai" } == true)
    }

    @Test func 试不通就不存() async {
        service.result = FakeSettings.passed(ok: false, code: "bad_key")
        let one = home.connecting(.model, to: "openai")
        one.key = "fake-openai-key"
        one.tryAndSave { _, _ in Issue.record("没通过") }
        await until { if case .failed = one.phase { true } else { false } }
        #expect(one.phase == .failed(Trouble(.badKey, who: "OpenAI")))
        #expect(one.key == "fake-openai-key", "留着让他改")
        #expect(!service.asked.contains { $0.hasPrefix("connection.save") })
        one.key = "fake-openai-key-2"
        #expect(one.phase == .idle, "改过了，刚才的结果不算了")
    }

    @Test func 半路取消() async throws {
        service.hold = true
        let one = home.connecting(.model, to: "openai")
        one.key = "fake-openai-key"
        one.tryAndSave { _, _ in Issue.record("取消了") }
        await until { !service.held.isEmpty }
        service.release()
        await until { !service.held.isEmpty }
        guard case .trying(let steps) = one.phase, steps.count == 1, !service.held.isEmpty else { Issue.record("停在 \(one.phase)"); return }
        one.cancel()
        #expect(one.phase == .idle)
        service.release()
        try await Task.sleep(for: .milliseconds(250))
        #expect(one.phase == .idle, "晚到的结果不算")
        #expect(one.key == "fake-openai-key", "取消的是这一次试，填的还在")
        one.forget()
        #expect(one.key.isEmpty)
    }

    @Test func 自己填地址的连模型一起存() async {
        service.remote = [try! JSONDecoder().decode(RemoteModel.self, from: Data(#"{"id":"qwen3-vl","vision":true}"#.utf8))]
        let one = home.connecting(.model, to: "compatible")
        one.name = "本机的"
        one.baseUrl = " http://127.0.0.1:1234/v1 "
        one.listModels()
        await until { one.offered != nil }
        #expect(one.offered?.map(\.id) == ["qwen3-vl"])
        one.model = "qwen3-vl"
        var stored: String?
        one.save { stored = $1 }
        await until { stored != nil }
        #expect(stored == "m_1")
        #expect(service.drafts.last?.baseUrl == "http://127.0.0.1:1234/v1", "两头的空格去掉")
        #expect(service.asked.contains("model.save c_1 qwen3-vl"))
    }

    @Test func 编辑添加过的只送改过的() async throws {
        var now = SampleStatus.live.status
        now.connections = try JSONDecoder().decode([SettingsStatus.Connection].self, from: Data(#"[{"id":"qwen","vendor":"qwen","name":"阿里云百炼","hasKey":true,"tail":"77aa","from":"credentials","fields":{"workspace":"ws-0000"}}]"#.utf8))
        service.now = now
        await home.load()
        let one = home.connecting(.live, editing: home.status!.connections[0])
        #expect(one.fields == ["workspace": "ws-0000"])
        #expect(one.ready, "密钥存着，不用再填")
        one.tryOut()
        await until { if case .passed = one.phase { true } else { false } }
        #expect(service.drafts.last == ConnectionDraft(connection: "qwen"), "什么都没改就什么都不送")
        one.fields["workspace"] = " ws-1111 "
        one.tryOut()
        await until { service.drafts.count == 2 }
        #expect(service.drafts.last == ConnectionDraft(connection: "qwen", fields: ["workspace": "ws-1111"]))
        one.fields["workspace"] = ""
        #expect(!one.ready, "这一格不能空")
    }
}
}
