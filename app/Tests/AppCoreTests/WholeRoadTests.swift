import AppKit
import AppUISamples
import Testing
@testable import AppCore
@testable import AppUI
@testable import HammockApp

extension WholeApps {
/// 启动器、设置命令、主机、规划器都是真的，从接上一家走到做完一件事。假的只剩两头：模型服务在这台电脑自己身上，屏幕、胶囊、麦克风是编的。
/// 编的那块屏上，一开始最前面的总是启动器自己的窗口。
@Suite("整条路", .enabled(if: node != nil, "PATH 里没有 node"), .timeLimit(.minutes(2)))
@MainActor
struct WholeRoadTests {
    /// 前半句主机自己会做，后半句问模型：编的那块屏上，每个应用里都有“置顶”。
    private static let words = "打开计算器，把它置顶", answers = ["click \"置顶\"#4\ndone \"勾上了\""]

    /// 从第一屏走到最后一屏，点一句替他说：主机看不见引导，照样去别的应用里做；做完了，窗自己回来。
    /// 改名以前有过一份设置、可是不带的，走的是同一条路：从头填，那一份没人碰。
    @Test(arguments: [false, true]) func aNewUserHasItDoSomething(leavingOldSettings: Bool) async throws {
        let models = try FakeModels(answers: Self.answers), it = try WholeApp(.real()), before = try FakeModels(), left = #"{ "api_key": "\#(FakeModels.key)", "base_url": "\#(before.url)" }"#
        if leavingOldSettings { try it.settings("config.json", left, in: WholeApp.oldConfig) }
        it.doors.dictation.ear = .ready
        it.doors.waits.answer = 5 // 真的主机没有那么快
        it.open()
        let flow = try #require(it.flow)
        #expect(await it.until { flow.known } && flow.offered == leavingOldSettings)
        flow.bring(false)
        flow.go()
        #expect(flow.screen == .think && !flow.thinking.listing)
        let joining = try #require(flow.thinking.joining)
        joining.choose(Joining.others)
        let filling = try #require(joining.sheet)
        (filling.baseUrl, filling.key, filling.model) = (models.url, FakeModels.key, FakeModels.model)
        joining.go()
        #expect(await it.until { joining.done != nil })
        flow.agree()
        flow.hearing.go()
        #expect(await it.until { flow.hearing.stage == .heard })
        flow.advance()
        it.outside.permissions?.screenRecording = true
        #expect(await it.until { flow.screen == .act })
        it.outside.permissions?.control = .all
        #expect(await it.until { flow.screen == .ready && it.starts == 1 })
        #expect(await it.until { flow.trying.now == .listening }, "\(flow.trying.now)")

        flow.trying.say(Self.words)
        #expect(await it.until { it.doors.asides == [true, false] }, "\(flow.trying.now)\n\(it.log)")
        #expect(flow.trying.now == .done)
        #expect(it.asked(of: "openForward").map { $0["app"] as? String } == ["计算器"] && it.clicks == 1)
        #expect(models.told.first?.contains(Self.words) == true)
        #expect(!it.log.contains(Self.words) && !it.log.contains(FakeModels.key))

        flow.done()
        #expect(it.record?.state == .finished && it.starts == 1 && it.menu.first == "正在聆听")
        if leavingOldSettings { #expect(it.dir.read(WholeApp.oldConfig + "/config.json") == left && before.asked.isEmpty) }
        await it.close()
    }

    /// 老用户的密钥写在他自己的文件里，谁来听从来没写过，主机替他用的是 MOSS：引导走完还是它，他写的文件一个字不变。
    /// 写在改名以前的目录里的，头一屏点“开始”就带过来了，后面一样：密钥不用重填，做事的还是原来那两家。
    @Test(arguments: [WholeApp.config, WholeApp.oldConfig]) func anOldUserKeepsHisEar(_ place: String) async throws {
        let models = try FakeModels(answers: Self.answers), moss = try FakeMoss(hears: Self.words), it = try WholeApp(.real(said: "打开计算器把它治顶"))
        let written = ["config.json": #"{ "api_key": "\#(FakeModels.key)", "base_url": "\#(models.url)" }"#, "secrets.env": "MOSS_API_KEY=\(FakeMoss.key)\nMOSS_API_ORIGIN=\(moss.url)\n"]
        for (name, text) in written { try it.settings(name, text, in: place) }
        it.open()
        let flow = try #require(it.flow)
        if place == WholeApp.oldConfig { #expect(await it.until { flow.offered } && it.files.isEmpty) }
        flow.go()
        #expect(await it.until { flow.screen == .think && flow.thinking.settled })
        flow.agree()
        #expect(flow.screen == .hear && flow.hearing.way == .cloud && flow.hearing.service?.id == "moss-ear")
        flow.hearing.go()
        #expect(await it.until { flow.hearing.stage == .heard })
        flow.advance()
        #expect(flow.screen == .see)
        it.outside.permissions = Permissions(mic: .granted, control: .all, screenRecording: true)
        #expect(await it.until { flow.screen == .ready && flow.trying.now == .done }, "\(flow.trying.now)\n\(it.log)")
        #expect(models.told.first?.contains(Self.words) == true && it.clicks == 1, "他开口说的，做的是 MOSS 听成的那一句")
        flow.done()
        #expect(flow.model.status?.voice.using == "moss-ear" && it.record?.state == .finished)
        for (name, text) in written { #expect(it.dir.read("\(WholeApp.config)/\(name)") == text && it.dir.read("\(place)/\(name)") == text) }
        #expect(!it.files.contains("credentials.json") && !it.log.contains("sk-fake"), "没有哪把密钥是在这儿填的")
        await it.close()
    }

    /// 带到一半没带成：新目录里一份都没有，人还在第一屏。弄好了再点一次，接着走。
    @Test func whatCannotAllBeBroughtIsNotBroughtAtAll() async throws {
        let it = try WholeApp(), files = FileManager.default, old = it.dir.file(WholeApp.oldConfig), new = it.dir.file(WholeApp.config)
        for (name, text) in ["config.json": #"{ "api_key": "\#(FakeModels.key)" }"#, "secrets.env": "MOSS_API_KEY=\(FakeMoss.key)\n", "shell.json": "{}"] { try it.settings(name, text, in: WholeApp.oldConfig) }
        func allow(_ mode: Int, _ url: URL) throws { try files.setAttributes([.posixPermissions: mode], ofItemAtPath: url.path) }
        it.open()
        let flow = try #require(it.flow)
        #expect(await it.until { flow.known } && flow.offered)

        // 有一份读不出来，别的拷好了也不留
        try allow(0, old.appendingPathComponent("shell.json"))
        flow.go()
        #expect(await it.until { flow.unbrought })
        #expect(flow.screen == .welcome && !flow.waiting && flow.bringing && !files.fileExists(atPath: new.path))
        try allow(0o600, old.appendingPathComponent("shell.json"))
        // 新目录写不进去
        try files.createDirectory(at: new, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o500])
        flow.go()
        #expect(!flow.unbrought && flow.waiting)
        #expect(await it.until { flow.unbrought })
        #expect(flow.screen == .welcome && it.files.isEmpty)

        try allow(0o700, new)
        flow.go()
        #expect(await it.until { flow.screen == .think })
        #expect(flow.thinking.listing && it.files == ["config.json", "config.json.bak", "secrets.env", "shell.json"])
        #expect(!it.log.contains("sk-fake") && it.isQuiet)
        await it.close()
    }

    /// 设置文件写坏了，“稍后”存不进去：照样往下走，可他说了先不听，主机起来就不开麦。他把文件弄好、在设置里挑了怎么听，才听。
    @Test func laterKeepsTheMicrophoneShutEvenUnsaved() async throws {
        let it = try WholeApp(.real(), permissions: Permissions(mic: .notAsked, control: .all, screenRecording: true))
        try it.settings("credentials.json", #"{ "keys": { "deepseek": { "key": "sk-fake-never-used" } } }"#)
        try it.settings("config.json", "{ 写坏了")
        try it.remember(FirstRun.Record(state: .started))
        it.doors.dictation.ear = .ready
        it.open()
        let flow = try #require(it.flow)
        #expect(await it.until { flow.screen == .think && flow.thinking.settled })
        flow.agree()
        #expect(flow.screen == .hear)
        flow.later()
        #expect(await it.until { flow.screen == .ready })
        #expect(await it.until { flow.trying.now == .typing }, "\(flow.trying.now)")
        #expect(flow.voice?.reason == "disabled" && flow.missing == [.hear] && it.dir.read(WholeApp.config + "/config.json") == "{ 写坏了")
        #expect(it.menu.first == "仅文字输入")
        flow.done()

        try it.settings("config.json", "{}")
        it.choose("设置…")
        #expect(await it.until { it.app.settings.model.status != nil })
        let picking = try #require(it.app.settings.picking)
        picking.none(for: .voice)
        #expect(await it.until { it.dir.read(WholeApp.config + "/config.json").contains("off") })
        picking.talk(by: .ear)
        #expect(await it.until { it.starts > 1 && it.app.settings.around.voice?.available == true }, "\(it.log)")
        await it.close()
    }

    /// 在胶囊的菜单里藏起来、退出，从外壳一路走到启动器：麦克风跟着关，主机没了重起来的接着藏，叫回来接着听；退出时起过的一个不剩。
    @Test func hidingAndQuittingFromTheCapsule() async throws {
        let it = try WholeApp(.real())
        try it.settings("credentials.json", #"{ "keys": { "deepseek": { "key": "sk-fake-never-used" } } }"#)
        try it.remember(FirstRun.Record(state: .finished))
        it.open()
        #expect(await it.until { it.menu.first == "正在聆听" }, "\(it.log)")

        it.choose("隐藏胶囊")
        #expect(await it.until { it.menu.contains("显示胶囊") && it.menu.first == "未聆听" }, "\(it.menu)\n\(it.log)")
        kill(it.host, SIGKILL)
        #expect(await it.until { it.starts == 2 && it.app.settings.around.voice != nil })
        #expect(await it.stays { it.menu.contains("显示胶囊") && it.menu.first == "未聆听" }, "藏着的时候不开麦克风")
        #expect(it.capsules == ["shown", "live"] && it.dir.read("capsule-arguments").split(separator: "\n").map { $0.contains("--hidden") } == [false, true])

        // 又打开了一次应用
        #expect(!it.app.applicationShouldHandleReopen(NSApp, hasVisibleWindows: false))
        #expect(await it.until { it.menu.first == "正在聆听" && it.menu.contains("隐藏胶囊") }, "\(it.menu)\n\(it.log)")
        #expect(it.sent(to: "shell").compactMap { $0["type"] as? String == "capsule" ? $0["hidden"] as? Bool : nil } == [true, false])

        try it.onCapsule(#"{"type":"open","page":"model"}"#)
        #expect(await it.until { it.app.settings.around.page == .model })
        let host = it.host
        try it.onCapsule(#"{"type":"quit"}"#)
        #expect(await it.until { it.quits == 1 }, "\(it.log)")
        #expect(it.app.applicationShouldTerminate(NSApp) == .terminateLater)
        #expect(await it.until { it.gone == 1 })
        #expect(it.gone(host) && it.starts == 2)
        await it.close()
    }

    /// 在设置里换动手的：点头之前什么都不写、主机也不换；点了头，换一个新的主机，下一句问的就是新的那家，设置窗口开着也照样做。
    @Test func theOneAgreedToInSettingsDoesTheNextThing() async throws {
        let old = try FakeModels(answers: Self.answers), new = try FakeModels(answers: Self.answers), it = try WholeApp(.real())
        try it.settings("models.json", #"{ "connections": { "c_old": { "vendor": "compatible", "name": "旧的", "baseUrl": "\#(old.url)" }, "c_new": { "vendor": "compatible", "name": "新的", "baseUrl": "\#(new.url)" } }, "models": [{ "id": "m_old", "kind": "model", "connection": "c_old", "model": "a" }, { "id": "m_new", "kind": "model", "connection": "c_new", "model": "b" }] }"#)
        try it.settings("credentials.json", #"{ "keys": { "c_old": { "key": "\#(FakeModels.key)", "baseUrl": "\#(old.url)" }, "c_new": { "key": "\#(FakeModels.key)", "baseUrl": "\#(new.url)" } } }"#)
        try it.settings("config.json", #"{ "screenProfile": "m_old" }"#)
        try it.remember(FirstRun.Record(state: .finished))
        it.open()
        #expect(await it.until { it.menu.first == "正在聆听" })
        it.choose("设置…")
        #expect(await it.until { it.app.settings.model.status != nil })
        let picking = try #require(it.app.settings.picking), before = it.dir.read(".config/hammock/config.json")

        picking.pick("m_new", for: .hands)
        #expect(await it.until { if case .leaving = picking.slip { true } else { false } })
        #expect(await it.stays { it.starts == 1 && it.dir.read(".config/hammock/config.json") == before })
        #expect(it.app.say(Self.words), "问着的时候照样能用，用的还是旧的")
        #expect(await it.until { it.clicks == 1 && it.app.settings.around.busy == false })
        let asked = old.told.count
        #expect(asked > 0 && new.told.isEmpty)

        picking.agree()
        #expect(await it.until { it.starts == 2 && it.menu.first == "正在聆听" })
        #expect(it.dir.read(".config/hammock/config.json").contains("m_new"))
        #expect(await it.until { it.app.say(Self.words) })
        #expect(await it.until { it.clicks == 2 }, "\(it.log)")
        #expect(old.told.count == asked && !new.told.isEmpty)
        await it.close()
    }
}
}

extension WholeApp {
    /// 主机叫驱动做过的这一种事。
    fileprivate func asked(of method: String) -> [[String: Any]] { sent(to: "screen").filter { $0["method"] as? String == method } }
    fileprivate var clicks: Int { asked(of: "screenInput").count { $0["do"] as? String == "click" } }
}
