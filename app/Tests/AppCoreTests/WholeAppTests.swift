import AppKit
import AppUISamples
import Testing
@testable import AppCore
@testable import AppUI
@testable import HammockApp

extension WholeApps {
/// 整个启动器真的开起来（见 WholeApp）。
@Suite("把应用打开", .enabled(if: node != nil, "PATH 里没有 node"), .timeLimit(.minutes(2)))
@MainActor
struct WholeAppTests {
    /// 老用户自己写的两种文件，里面的密钥是假的。
    private static let written = ["config.json": #"{ "api_key": "sk-fake-from-an-old-config" }"#, "secrets.env": "OPENAI_API_KEY=sk-fake-from-an-old-secrets-file\n"]
    private func anOldUser(of it: WholeApp, _ file: String = "config.json") throws { try it.settings(file, Self.written[file]!) }

    // MARK: 先做什么：docs/dev/product-contract.md 第 7 节的表，一格一格来

    @Test func aNewUserStartsFromTheFirstScreen() async throws {
        let it = try WholeApp()
        it.open()
        #expect(it.windows == ["onboarding"] && it.flow?.screen == .welcome)
        #expect(it.record == FirstRun.Record(state: .started), "一打开就记下来")
        #expect(await it.until { it.flow?.known == true }, "现状是从真的设置命令问来的")
        #expect(it.flow?.unanswered == false && it.flow?.model.unreadable == nil)
        #expect(await it.stays { it.isQuiet && it.flow?.screen == .welcome })

        // 关了窗还在菜单栏上，点哪儿都是接着走引导
        it.app.onboarding.close()
        #expect(it.menu == ["设置未完成", "继续设置…", "退出 Hammock"] && it.flow == nil)
        it.choose("继续设置…")
        #expect(it.windows.count == 2 && it.flow != nil)
        it.app.onboarding.close()
        it.app.showSettings(nil)
        #expect(it.windows == ["onboarding", "onboarding", "onboarding"], "设置窗口要等主机起来以后才有用")
        #expect(it.isQuiet && Offscreen.onScreen == 0)
        #expect(it.app.applicationShouldTerminate(NSApp) == .terminateNow, "什么都没起过，不用等谁")
        await it.close()
    }

    @Test(arguments: [true, false])
    func someoneWhoLeftHalfwayGoesOnFromThere(hasKey: Bool) async throws {
        let it = try WholeApp()
        if hasKey { try anOldUser(of: it) }
        try it.remember(FirstRun.Record(state: .started, consent: .init(at: Date(timeIntervalSince1970: 0))))
        it.doors.dictation.ear = .ready
        it.open()
        #expect(await it.until { it.flow?.screen == (hasKey ? .hear : .think) }, "现在停在 \(String(describing: it.flow?.screen))")
        #expect(await it.stays { it.isQuiet })
        #expect(it.record?.state == .started && it.windows == ["onboarding"])
        await it.close()
    }

    /// 改名以前的设置不算这一份的：没有带过来，就还是从头走引导。没点过“开始”就关了窗、退了应用的，再打开还问；说了不带，以后都不问。
    @Test func settingsFromBeforeTheRenameAreOfferedUntilHeSaysNo() async throws {
        let home = TempDir()
        func asks(_ it: WholeApp) async -> Bool { await it.until { it.flow?.known == true } && it.flow?.offered == true && it.flow?.bringing == true && it.flow?.screen == .welcome }
        /// 出去以后那一份就没了，锁也放开了。回它的标识。
        func onlyLooking() async throws -> String {
            let it = try WholeApp(home: home)
            for (name, text) in Self.written { try it.settings(name, text, in: WholeApp.oldConfig) }
            try it.settings("secrets.env", "MOSS_API_KEY=sk-fake-left-behind", in: WholeApp.config + "/.import-aB3dE9") // 上次带到一半被强行结束的
            it.open()
            #expect(it.windows == ["onboarding"] && it.flow?.screen == .welcome && it.record == FirstRun.Record(state: .started))
            #expect(await asks(it))
            #expect(await it.stays { it.isQuiet && it.files.isEmpty && it.flow?.screen == .welcome }, "他没点之前什么都不带；上次留下的也清掉了")

            it.app.onboarding.close()
            it.choose("继续设置…")
            #expect(await asks(it), "关了窗，再打开")
            it.flow?.bring(false) // 只是去掉了勾，没点“开始”
            #expect(it.app.applicationShouldTerminate(NSApp) == .terminateNow)
            await it.close()
            return it.product.identifier
        }
        let identifier = try await onlyLooking()

        let it = try WholeApp(home: home, identifier: identifier)
        #expect(await it.until { !SingleInstance.isHeld(it.paths.lockFile) })
        it.open()
        #expect(await asks(it), "退了应用，再打开")
        #expect(it.record == FirstRun.Record(state: .started))
        it.flow?.bring(false)
        it.flow?.go()
        #expect(it.flow?.screen == .think && it.record == FirstRun.Record(state: .started, skipped: [.bring]))

        it.app.onboarding.close()
        it.choose("继续设置…")
        #expect(await it.until { it.flow?.screen == .think } && it.flow?.offered == false, "说过不带了")
        it.app.onboarding.close()
        try it.remember(FirstRun.Record(state: .finished))
        it.app.settings.around.guideAgain()
        #expect(await it.until { it.flow?.known == true } && it.flow?.screen == .welcome && it.flow?.offered == false, "从设置里重新走的也不问")
        #expect(it.files.isEmpty && !it.log.contains("sk-fake"))
        await it.close()
    }

    /// 改名以前的 config.json 写坏了：它不带，密钥照带。第一屏上说清楚，点了“继续”才走。
    /// 他挑过让谁来听也跟着它丢了：先只用这台 Mac，“想”和“听”说的都是；密钥带来了的云端那家，要他自己挑。
    @Test func aBrokenOldFileStaysBehindAndHeIsTold() async throws {
        let it = try WholeApp(), broken = #"{ "voiceProfile": "moss-ear", }"#
        try it.settings("config.json", broken, in: WholeApp.oldConfig)
        try it.settings("credentials.json", #"{ "keys": { "deepseek": { "key": "sk-fake-old-deepseek" }, "moss": { "key": "sk-fake-old-moss" } } }"#, in: WholeApp.oldConfig)
        it.doors.dictation.ear = .ready
        it.open()
        var flow = try #require(it.flow)
        #expect(await it.until { flow.known } && flow.offered)
        flow.go()
        #expect(await it.until { flow.leftOut != nil })
        #expect(flow.leftOut == "设置文件已损坏，仅导入了密钥。隐藏的应用需重新添加")
        #expect(flow.screen == .welcome && !flow.waiting && it.files.contains("credentials.json"))
        flow.go()
        #expect(flow.screen == .think && flow.thinking.settled && flow.model.status?.broken == nil)
        #expect(Wording.leaving(flow.model.status?.sees ?? []) == "屏幕内容和指令会发送给 DeepSeek", "声音还没有发给谁")
        flow.agree()
        #expect(flow.screen == .hear && flow.hearing.way == .mac && it.isQuiet)

        // 走到这儿关了窗，再打开还是这样
        it.app.onboarding.close()
        it.choose("继续设置…")
        flow = try #require(it.flow)
        #expect(await it.until { flow.screen == .hear } && flow.hearing.way == .mac)
        flow.hearing.choose(.cloud)
        #expect(flow.hearing.next == .service, "不拿 MOSS 当他挑过的")
        flow.hearing.go()
        #expect(flow.hearing.joining?.flat.contains { $0.id == "moss" } == true && flow.model.status?.connections.contains { $0.vendor == "moss" && $0.hasKey } == true)
        flow.hearing.back()

        flow.hearing.choose(.mac)
        flow.hearing.go()
        #expect(await it.until { flow.hearing.stage == .heard }, "\(String(describing: flow.hearing.trouble))")
        #expect(it.dir.read(WholeApp.config + "/config.json").contains("on-device") && it.dir.read(WholeApp.oldConfig + "/config.json") == broken)
        #expect(it.log.contains("config.json（读不懂）") && !it.log.contains("sk-fake") && !it.log.contains("moss-ear"), "哪一份没带、为什么，日志里也有；里面写了什么没有")
        await it.close()
    }

    /// 权限总得重新给，所以还是走一遍；以前写的密钥认得出来，不用重填。
    @Test(arguments: ["config.json", "secrets.env"])
    func anOldUserNeedNotTypeTheKeyAgain(_ file: String) async throws {
        let it = try WholeApp()
        try anOldUser(of: it, file)
        it.open()
        #expect(it.flow?.screen == .welcome && it.record?.state == .started)
        let flow = try #require(it.flow)
        flow.go()
        #expect(await it.until { flow.screen == .think })
        #expect(flow.thinking.listing && flow.thinking.held.map(\.vendor) == [file == "config.json" ? "deepseek" : "openai"])
        if file == "config.json" { #expect(flow.thinking.settled, "缺省用的就是它，点一下就过") } else {
            #expect(!flow.thinking.settled, "缺省的那个没有密钥，先点一下接好的这家")
            flow.thinking.use(flow.thinking.held[0].id)
            #expect(await it.until { flow.thinking.settled })
        }
        #expect(await it.stays { it.isQuiet })
        flow.agree()
        #expect(flow.screen == .hear && it.record?.consent != nil && it.record?.state == .started && it.isQuiet)
        #expect(it.dir.read(".config/hammock/\(file)") == Self.written[file] && !it.log.contains("sk-fake"), "他写的文件原样留着")
        await it.close()
    }

    @Test(arguments: [true, false])
    func someoneWhoIsDoneGoesStraightIn(hasKey: Bool) async throws {
        let it = try WholeApp()
        if hasKey { try anOldUser(of: it) }
        try it.remember(FirstRun.Record(state: .finished, skipped: [.see]))
        it.open()
        #expect(await it.until { it.menu.first == (hasKey ? "正在聆听" : "未连接模型") })
        #expect(it.starts == 1 && it.windows.isEmpty && it.record == FirstRun.Record(state: .finished, skipped: [.see]))
        #expect(it.menu == (hasKey ? ["正在聆听", "静音", "隐藏胶囊", "更换模型…", "设置…", "退出 Hammock"] : ["未连接模型", "连接模型…", "静音", "隐藏胶囊", "设置…", "退出 Hammock"]))
        // 点那一行，就到该去的那一页
        it.choose(hasKey ? "更换模型…" : "连接模型…")
        #expect(it.windows == ["settings"] && it.app.settings.around.page == .model)
        await it.close()
    }

    @Test(arguments: [nil, .started, .finished] as [FirstRun.Record.State?])
    func aCopyThatMustMoveStartsNothing(_ before: FirstRun.Record.State?) async throws {
        let it = try WholeApp(translocated: true)
        try anOldUser(of: it)
        if let before { try it.remember(FirstRun.Record(state: before)) }
        it.open()
        #expect(it.windows == ["onboarding"] && it.flow?.screen == .move && it.menu == ["无法在此位置运行", "移到“应用程序”…", "退出 Hammock"])
        it.app.startHost()
        it.app.send(.hotkey(nil))
        it.app.showSettings(nil)
        #expect(await it.stays { it.isQuiet && it.windows.allSatisfy { $0 == "onboarding" } })
        #expect(it.record?.state == before && !SingleInstance.isHeld(it.paths.lockFile) && it.asked == 0, "不记、不占锁、不问设置")
        it.flow?.move()
        #expect(it.outside.opened == [URL(fileURLWithPath: "/Applications")] && it.doors.revealed.isEmpty, "原来放在哪儿系统不说")
        it.app.onboarding.close()
        it.choose("移到“应用程序”…")
        #expect(it.flow?.screen == .move, "关了那一屏，从菜单里再打开")

        // 他挪好了、打开了那一份，这一份自己退
        #expect(it.quits == 0)
        let moved = try SingleInstance.acquire(lockFile: it.paths.lockFile, as: .init(version: "9.9.9", path: "/Applications/Hammock.app"))
        #expect(await it.until { it.quits == 1 })
        #expect(it.app.applicationShouldTerminate(NSApp) == .terminateNow)
        withExtendedLifetime(moved) {}
        await it.close()
    }

    /// 改名以前的那个应用开着：两份会一起听、一起动鼠标。
    @Test(arguments: [true, false])
    func theOldAppMustQuitFirst(done: Bool) async throws {
        let it = try WholeApp()
        if done { try it.remember(FirstRun.Record(state: .finished)) }
        var old = try SingleInstance.acquire(lockFile: it.paths.lockFile(of: OldApp.name), as: .init(version: "0.0.1", path: "/Somewhere/Old.app"))
        #expect(old != nil)
        // 头一次没退就点“重试”，第二次退了：不用点，自己接着来
        it.answers = [{ #expect(it.isQuiet && it.windows.isEmpty && !it.over()); return true }, { old = nil; #expect(it.over()); return true }]
        it.open()
        #expect(it.questions.count == 2)
        #expect(it.questions[0].hasPrefix("请先退出 \(OldApp.name)\n") && it.questions[0].contains("0.0.1") && it.questions[0].contains("/Somewhere/Old.app"))
        if done { #expect(await it.until { it.starts == 1 }) } else { #expect(it.flow?.screen == .welcome && it.isQuiet) }
        #expect(it.quits == 0)
        await it.close()
    }

    @Test func orThisOneQuits() async throws {
        let it = try WholeApp()
        try it.remember(FirstRun.Record(state: .finished))
        let old = try SingleInstance.acquire(lockFile: it.paths.lockFile(of: OldApp.name), as: .init(version: "0.0.1", path: "/Somewhere.app"))
        it.answers = [{ false }]
        it.open()
        #expect(it.questions.count == 1 && it.quits == 1 && it.windows.isEmpty && it.app.menu == nil)
        #expect(await it.stays { it.isQuiet })
        #expect(it.app.applicationShouldTerminate(NSApp) == .terminateNow)
        withExtendedLifetime(old) {}
        await it.close()
    }

    /// 这一份先开着，改名以前的那个后开：和一开始就开着一样，主机先停下，请他退出那一份。他退了，不用点什么，主机自己起来。
    @Test func theOldAppOpenedLaterStopsTheHost() async throws {
        let it = try WholeApp()
        try anOldUser(of: it)
        try it.remember(FirstRun.Record(state: .finished))
        it.open()
        #expect(await it.until { it.menu.first == "正在聆听" })
        let host = it.host
        it.appsChanged() // 别的应用开了、退了
        #expect(await it.stays { it.questions.isEmpty && it.starts == 1 && kill(host, 0) == 0 })
        it.choose("设置…")
        let settings = try #require(it.outside.presented.last)
        /// 菜单和设置窗口左下角说的是在等他，不说“正在启动”；菜单上那一行点不了，没有什么要他去看的。
        func waitsForHim() -> Bool {
            let words = "请先退出 \(OldApp.name)", corner = Reader.read(settings).map { $0.name + $0.value }
            return it.menu.first == words && it.app.menu?.menu.items.first?.isEnabled == false && corner.contains { $0.hasPrefix(words) } && !corner.contains { $0.contains("正在启动") }
        }

        var queueRan = false
        it.answers = [{
            // 他还没答，主机已经停了；没停完的那一会儿，也不说“正在退出”
            #expect(it.gone(host) && it.starts == 1 && !it.over())
            #expect(waitsForHim())
            DispatchQueue.main.async { queueRan = true }
            Offscreen.spin(0.2)
            #expect(queueRan && waitsForHim(), "问着的时候，别的事照样往下走")
            return true // 没退就点了“重试”
        }, {
            #expect(waitsForHim())
            var old = try? SingleInstance.acquire(lockFile: it.paths.lockFile(of: OldApp.name), as: .init(version: "0.0.1", path: "/Somewhere/Old.app"))
            it.oldApp = nil
            #expect(old != nil && !it.over(), "名单里没了，锁还占着，就还没退干净")
            old = nil
            #expect(it.over() && it.starts == 1)
            return true
        }]
        it.oldApp = URL(fileURLWithPath: "/Somewhere/Old.app") // 刚开起来，锁还没占上
        it.appsChanged()
        it.appsChanged() // 又有动静，也只问这一轮
        try await Task.sleep(for: .milliseconds(300))
        #expect(await it.until { it.starts == 2 && it.menu.first == "正在聆听" }, "\(it.log)")
        #expect(it.questions.count == 2 && it.questions.allSatisfy { $0.hasPrefix("请先退出 \(OldApp.name)\n") && $0.contains("/Somewhere/Old.app") })
        #expect(it.quits == 0)
        await it.close()
    }

    @Test func orThisOneQuitsThen() async throws {
        let it = try WholeApp()
        try anOldUser(of: it)
        try it.remember(FirstRun.Record(state: .finished))
        it.open()
        #expect(await it.until { it.menu.first == "正在聆听" })
        it.answers = [{ false }]
        it.oldApp = URL(fileURLWithPath: "/Somewhere/Old.app")
        it.appsChanged()
        #expect(await it.until { it.quits == 1 })
        #expect(it.questions.count == 1 && it.app.applicationShouldTerminate(NSApp) == .terminateLater)
        #expect(await it.until { it.gone == 1 })
        #expect(it.starts == 1 && it.gone(it.host))
        await it.close()
    }

    /// 引导走到一半时开的：主机还没起，照样先请他退出那一份；引导停在原处。这会儿走到要起主机的，也等他退了再起。
    @Test func theOldAppOpenedDuringTheGuide() async throws {
        let it = try WholeApp()
        it.open()
        #expect(it.flow?.screen == .welcome)
        let waiting = "请先退出 \(OldApp.name)"
        it.answers = [{
            #expect(it.isQuiet && it.menu.first == waiting, "这会儿引导也接着不了")
            it.oldApp = nil
            return true
        }]
        it.oldApp = URL(fileURLWithPath: "/Somewhere/Old.app")
        it.appsChanged()
        #expect(await it.until { it.questions.count == 1 && it.menu.first == "设置未完成" })
        #expect(it.isQuiet && it.flow?.screen == .welcome && it.flow?.host == nil)

        it.answers = [{
            it.app.startHost()
            usleep(300_000)
            #expect(it.starts == 0 && it.menu.first == waiting, "旧的还开着，主机不起")
            it.oldApp = nil
            return true
        }]
        it.oldApp = URL(fileURLWithPath: "/Somewhere/Old.app")
        it.appsChanged()
        #expect(await it.until { it.starts == 1 })
        #expect(it.questions.count == 2 && it.quits == 0 && it.flow?.screen == .welcome)
        await it.close()
    }

    // MARK: 再打开一次，藏起来，退出

    /// 双击、启动台、程序坞：打开设置，停在上次那一页，藏着的胶囊也出来。引导没走完的接着走引导。
    @Test func openingItAgainShowsSettingsAndTheCapsule() async throws {
        let it = try await running()
        #expect(!it.app.applicationShouldHandleReopen(NSApp, hasVisibleWindows: false))
        #expect(it.windows == ["settings"] && it.app.settings.around.page == .general)
        #expect(await it.stays { it.heard.isEmpty }, "胶囊本来就在")
        try it.say(#"{"type":"capsule","hidden":true,"listening":"live"}"#)
        #expect(await it.until { it.menu.contains("显示胶囊") })
        it.app.settings.around.page = .privacy
        #expect(!it.app.applicationShouldHandleReopen(NSApp, hasVisibleWindows: true))
        #expect(it.windows == ["settings", "settings"] && it.app.settings.around.page == .privacy)
        #expect(await it.until { it.heard == [#"{"type":"capsule","hidden":false}"#] })
        await it.close()

        let new = try WholeApp()
        new.open()
        new.app.onboarding.close()
        #expect(!new.app.applicationShouldHandleReopen(NSApp, hasVisibleWindows: false))
        #expect(new.windows == ["onboarding", "onboarding"] && new.isQuiet)
        await new.close()
    }

    /// 同一个应用开了第二份：第二份什么都不做就退，头一份就当又打开了它一次。
    @Test func aSecondCopyOnlyWavesAtTheFirst() async throws {
        let first = try WholeApp()
        try first.remember(FirstRun.Record(state: .finished))
        first.open()
        #expect(await first.until { first.menu.first == "未连接模型" })
        let second = try WholeApp(home: first.dir, identifier: first.product.identifier)
        second.open()
        #expect(second.quits == 1 && second.app.supervisor == nil && second.windows.isEmpty && second.app.menu == nil)
        #expect(await first.until { first.windows == ["settings"] })
        #expect(first.starts == 1 && first.quits == 0)
        await second.close()
        await first.close()
    }

    /// 藏没藏由外壳说了算，这边只传话、记着。主机重起时带给它：胶囊不会自己又冒出来，也记得藏之前在不在听。
    @Test func aHiddenCapsuleStaysHiddenWhenTheHostComesBack() async throws {
        let it = try await running()
        it.choose("隐藏胶囊")
        #expect(await it.until { it.heard == [#"{"type":"capsule","hidden":true}"#] })
        #expect(it.menu.contains("隐藏胶囊"), "它照做了才算")
        try it.say(#"{"type":"capsule","hidden":true,"listening":"muted"}"#)
        #expect(await it.until { it.menu.contains("显示胶囊") && !it.menu.contains("隐藏胶囊") })

        kill(it.host, SIGKILL) // 自己没了的，和改了设置要换一个的，都接着藏
        #expect(await it.until { it.starts == 2 && it.menu.first == "正在聆听" })
        it.app.restartHost()
        #expect(await it.until { it.starts == 3 && it.menu.first == "正在聆听" })
        #expect(it.capsules == ["shown", "muted", "muted"] && it.menu.contains("显示胶囊"))

        it.choose("显示胶囊")
        #expect(it.menu.contains("隐藏胶囊"))
        #expect(await it.until { it.heard.last == #"{"type":"capsule","hidden":false}"# })
        try it.say(#"{"type":"capsule","hidden":false}"#)
        it.app.restartHost()
        #expect(await it.until { it.starts == 4 && it.menu.first == "正在聆听" })
        #expect(it.capsules.last == "shown" && it.menu.contains("隐藏胶囊") && it.windows.isEmpty)
        await it.close()
    }

    /// 主机正好掉着的时候要它出来：重起的那一份不藏，也再对它说一声，正在起的那一份可能已经带着“藏着”去了。
    @Test func showingItWhileTheHostIsDown() async throws {
        let it = try await running()
        try it.say(#"{"type":"capsule","hidden":true,"listening":"live"}"#)
        #expect(await it.until { it.menu.contains("显示胶囊") })
        kill(it.host, SIGKILL)
        #expect(await it.until { it.menu.first != "正在聆听" })
        it.choose("显示胶囊")
        #expect(!it.menu.contains("显示胶囊") && !it.menu.contains("隐藏胶囊"), "胶囊还没起来，没有什么可藏")
        #expect(await it.until { it.starts == 2 && it.heard == [#"{"type":"capsule","hidden":false}"#] })
        #expect(it.menu.contains("隐藏胶囊"))
        it.app.restartHost()
        #expect(await it.until { it.starts == 3 && it.menu.first == "正在聆听" })
        #expect(it.capsules.last == "shown" && it.heard.count == 1, "只说一回")
        await it.close()
    }

    /// 胶囊的菜单里点了退出：和从菜单栏退出走同一条路，主机收干净了才走。
    @Test func quittingFromTheCapsule() async throws {
        let it = try await running(), host = it.host
        try it.say(#"{"type":"quit"}"#)
        #expect(await it.until { it.quits == 1 })
        #expect(it.app.applicationShouldTerminate(NSApp) == .terminateLater)
        #expect(await it.until { it.gone == 1 })
        #expect(it.gone(host) && it.starts == 1)
    }

    /// 胶囊的菜单里点“设置…”没说是哪一页：停在上次那一页。
    @Test func openingSettingsFromTheCapsule() async throws {
        let it = try await running()
        try it.say(#"{"type":"open","page":"model"}"#)
        #expect(await it.until { it.windows == ["settings"] && it.app.settings.around.page == .model })
        it.app.settings.close()
        try it.say(#"{"type":"open"}"#)
        #expect(await it.until { it.windows == ["settings", "settings"] && it.app.settings.around.page == .model })
        await it.close()
    }

    /// 给开发者看的两样，按着 Option 点开菜单才有。
    @Test func theDeveloperItemsNeedOption() async throws {
        let it = try await running()
        #expect(!it.menu.contains("打开日志") && !it.menu.contains("点击精度测试…"))
        it.optionHeld = true
        #expect(it.menu == ["正在聆听", "静音", "隐藏胶囊", "更换模型…", "设置…", "打开日志", "点击精度测试…", "退出 Hammock"])
        it.choose("打开日志")
        it.choose("点击精度测试…")
        #expect(it.outside.opened == [it.paths.logFile, URL(string: "http://127.0.0.1:1/aim.html")!])
        await it.close()
    }

    // MARK: 从头走到尾：设置命令是真的，连的服务在这台电脑自己身上

    /// 填密钥、试一下、存、用上，到最后一步主机才起，起来用的就是刚接的那个。
    @Test func aNewUserGetsAllTheWayToTheEnd() async throws {
        let models = try FakeModels(), it = try WholeApp()
        it.doors.dictation.ear = .ready
        it.open()
        let flow = try #require(it.flow)
        flow.go()
        #expect(await it.until { flow.screen == .think })

        let joining = try #require(flow.thinking.joining)
        joining.choose(Joining.others)
        let filling = try #require(joining.sheet)
        (filling.baseUrl, filling.key, filling.model) = (models.url, "sk-fake-but-wrong", FakeModels.model)
        joining.go()
        #expect(await it.until { joining.trouble != nil })
        #expect(filling.code == .badKey && joining.done == nil && !flow.given.contains(.think))
        #expect(!it.dir.read(".config/hammock/credentials.json").contains("wrong"), "没试通的不存")

        filling.key = FakeModels.key
        filling.model = nil
        filling.listModels()
        #expect(await it.until { filling.offered?.map(\.id) == [FakeModels.model] })
        filling.model = FakeModels.model
        joining.go()
        #expect(await it.until { joining.done != nil })
        #expect(joining.done?.result.ok == true && joining.done?.result.precise == true && flow.given == [.think])
        #expect(it.isQuiet && it.record == FirstRun.Record(state: .started))
        flow.agree()

        #expect(flow.screen == .hear && it.isQuiet, "没点之前不碰麦克风")
        flow.hearing.go()
        #expect(await it.until { flow.hearing.stage == .heard })
        #expect(it.doors.microphone.asked == 1 && it.app.supervisor == nil, "这时开着麦的是引导自己，只量声音大小")
        flow.advance()
        #expect(flow.screen == .see && !it.doors.microphone.listening)
        it.outside.permissions?.screenRecording = true
        #expect(await it.until { flow.screen == .act })
        #expect(await it.stays { it.app.supervisor == nil && it.starts == 0 })
        it.outside.permissions?.control = .all
        #expect(await it.until { flow.screen == .ready })
        #expect(it.record?.state == .started, "还没说完")
        #expect(await it.until { flow.host == .ready && flow.voice?.state == "live" })
        #expect(it.starts == 1 && it.uses == ["\(FakeModels.model) \(models.url) \(FakeModels.key)"])

        try it.say(#"{"type":"activity","busy":true}"#)
        #expect(await it.until { flow.busy })
        try it.say(#"{"type":"done"}"#)
        #expect(await it.until { flow.tried })
        flow.done()
        #expect(it.flow == nil && it.record?.state == .finished && it.record?.skipped == [])
        #expect(await it.stays { it.starts == 1 }, "接着跑，不重起")
        #expect(!models.asked.contains { $0.contains("不认得") && $0.contains("POST") }, "密钥不对的，列表那一步就停了")

        // 密钥只在那一个文件和它的备份里，别人读不了
        let folder = it.dir.file(".config/hammock"), files = try FileManager.default.contentsOfDirectory(atPath: folder.path).sorted()
        let secret = files.filter { it.dir.read(".config/hammock/\($0)").contains(FakeModels.key) }
        #expect(secret == ["credentials.json", "credentials.json.bak"])
        for file in secret { #expect(try FileManager.default.attributesOfItem(atPath: folder.appendingPathComponent(file).path)[.posixPermissions] as? Int == 0o600) }
        #expect(!it.log.contains(FakeModels.key))
        await it.close()
    }

    /// 在设置里接一家、换上它：会多发给谁先问一句，点了头才写下来，主机才换。
    @Test func aKeyTypedInSettingsReachesTheHost() async throws {
        let models = try FakeModels(), it = try await running()
        #expect(it.uses == ["deepseek-flash"])
        it.choose("设置…")
        let settings = it.app.settings
        #expect(it.windows == ["settings"])
        #expect(await it.until { settings.model.status != nil })
        let picking = try #require(settings.picking)
        try await connect(models, in: it)
        #expect(await it.until { picking.slip == nil && !settings.model.working })
        #expect(it.uses.count == 1, "先放着，动手的没换")

        let mine = try #require(settings.model.status?.choices.model.first { $0.model == FakeModels.model })
        picking.pick(mine.id, for: .hands)
        #expect(await it.until { picking.isAsking })
        #expect(await it.stays { !it.dir.read(".config/hammock/config.json").contains(mine.id) && it.uses.last == "deepseek-flash" }, "他没点头之前，什么都没写")
        picking.agree()
        #expect(await it.until { it.uses.last == "\(FakeModels.model) \(models.url) \(FakeModels.key)" })
        #expect(await it.until { it.menu.first == "正在聆听" })
        #expect(it.dir.read(".config/hammock/config.json").contains("sk-fake-from-an-old-config"), "他自己写的那把还在")
        #expect(!it.log.contains(FakeModels.key))
        await it.close()
    }

    /// 问着“会多发给谁”、他还没答就退出：什么都没写过。
    @Test func quittingBeforeAnsweringLeavesNothing() async throws {
        let models = try FakeModels(), it = try await running()
        it.choose("设置…")
        #expect(await it.until { it.app.settings.model.status != nil })
        let picking = try #require(it.app.settings.picking)
        try await connect(models, in: it)
        #expect(await it.until { picking.slip == nil })
        picking.pick(try #require(it.app.settings.model.status?.choices.model.first { $0.model == FakeModels.model }).id, for: .hands)
        #expect(await it.until { picking.isAsking })
        let starts = it.starts
        #expect(it.app.applicationShouldTerminate(NSApp) == .terminateLater)
        #expect(await it.until { it.gone == 1 })
        #expect(!it.dir.read(".config/hammock/config.json").contains("screenProfile"))
        #expect(it.starts == starts && it.menu.first == "正在退出…")
    }

    /// 有了那把密钥，主机自己就会用上它的：点头之前，密钥一个字都没落到磁盘上。连着中途崩掉也一样，文件里从来没有过。
    @Test func aKeyIsNotWrittenBeforeHeAgrees() async throws {
        let key = "fake-moss-key-not-real-0001"
        let it = try await running()
        it.choose("设置…")
        #expect(await it.until { it.app.settings.model.status != nil })
        let picking = try #require(it.app.settings.picking)
        func ask() async throws {
            picking.connect("moss", .ear)
            let filling = try #require(picking.filling)
            filling.key = key
            picking.save(filling)
            #expect(await it.until { picking.isAsking })
        }
        func written() -> Bool { ((try? FileManager.default.contentsOfDirectory(atPath: it.dir.file(".config/hammock").path)) ?? []).contains { it.dir.read(".config/hammock/\($0)").contains(key) } }
        try await ask()
        #expect(await it.stays { !written() })
        picking.takeBack()
        #expect(await it.stays { !written() && it.app.settings.model.status?.voice.using == "on-device" })
        try await ask()
        picking.agree()
        #expect(await it.until { it.app.settings.model.status?.voice.value == "moss-ear" })
        #expect(written() && it.dir.read(".config/hammock/credentials.json").contains(key) && !it.log.contains(key))
        await it.close()
    }

    // MARK: 设置窗口和主机之间

    /// 菜单上写的是真原因，下面那一行就去改得了它的地方。
    @Test func aBrokenVoiceTakesHimToItsPage() async throws {
        let it = try await running()
        try it.say(#"{"type":"voice","available":true,"state":"ended","muted":false,"reason":"error","code":"no_money"}"#)
        #expect(await it.until { it.menu.prefix(3) == ["服务商额度已用尽", "打开语音设置…", "开始聆听"] })
        it.choose("打开语音设置…")
        #expect(it.windows == ["settings"] && it.app.settings.around.page == .voice)
        try it.say(#"{"type":"voice","available":true,"state":"ended","muted":false,"reason":"error","code":"mic_denied"}"#)
        #expect(await it.until { it.menu.prefix(3) == ["麦克风未授权", "打开系统设置…", "开始聆听"] })
        it.choose("打开系统设置…")
        #expect(it.outside.opened.map(\.absoluteString) == [PermissionPage.of(.microphone).link], "麦克风的权限直接带到系统设置")
        await it.close()
    }

    /// 设置里补权限：浮条带着，给了自己收掉，主机换一个新的去用它。
    @Test func grantingFromSettingsBringsAFreshHost() async throws {
        let it = try await running()
        it.outside.permissions?.control = Permissions.Control.none
        it.choose("设置…")
        #expect(await it.until { it.app.settings.around.permissions != nil })
        it.app.settings.around.grant(.control)
        #expect(it.outside.opened.map(\.absoluteString) == [PermissionPage.of(.control, on: it.outside.outside.system).link])
        #expect(it.doors.bars.count == 1 && it.starts == 1)
        it.outside.permissions?.control = .all
        #expect(await it.until { it.starts == 2 && it.menu.first == "正在聆听" })
        #expect(it.doors.bars[0].closed)
        await it.close()
    }

    /// 从没起来过的不说“重新连接”：他会以为刚才已经连上过。起来过又掉的才说。
    @Test func onlyAHostThatWasUpHasFallen() async throws {
        let broken = try WholeApp()
        try anOldUser(of: broken)
        try broken.remember(FirstRun.Record(state: .finished))
        try Data("#!/bin/sh\necho x >> '\(broken.dir.file("tries").path)'\nexit 1\n".utf8).write(to: broken.paths.node) // 不换文件，能执行的那一位还在
        broken.open()
        var said: Set<String> = []
        #expect(await broken.until {
            said.formUnion(broken.menu.prefix(1))
            return said.contains("启动失败")
        })
        #expect(said == ["正在启动…", "启动失败"])
        // 不用干等着它自己再试
        let tries = broken.dir.read("tries").count
        broken.choose("重试")
        #expect(await broken.until(2) { broken.dir.read("tries").count > tries })
        await broken.close()

        let it = try await running()
        kill(it.host, SIGKILL)
        #expect(await it.until { it.menu.first == "正在重新连接…" })
        #expect(await it.until { it.starts == 2 && it.menu.first == "正在聆听" })
        await it.close()
    }

    /// 引导最后一屏等着它起来：没起来、正在再试的，照实说，不一直写“马上就好”。
    @Test func theGuideSaysWhenTheHostNeedsAnotherTry() async throws {
        let it = try WholeApp()
        try Data("#!/bin/sh\nexit 1\n".utf8).write(to: it.paths.node)
        it.open()
        it.app.startHost()
        var said: [Trying.Now] = []
        #expect(await it.until {
            if let now = it.flow?.trying.now, now != said.last { said.append(now) }
            return said.last == .down
        })
        #expect(said == [.waking, .retrying, .down])
        await it.close()
    }

    @Test func aBusyHostFinishesFirst() async throws {
        let it = try await running(), settings = it.app.settings
        it.app.showSettings(nil)
        #expect(await it.until { settings.model.status != nil })
        try it.say(#"{"type":"activity","busy":true}"#)
        #expect(await it.until { settings.around.busy })
        settings.model.change(.screenKeepAwake(false))
        #expect(await it.until { settings.around.waiting }, "窗口里说一声，它做完再换")
        #expect(await it.stays { it.starts == 1 })
        try it.say(#"{"type":"activity","busy":false}"#)
        #expect(await it.until { it.starts == 2 && it.menu.first == "正在聆听" })
        #expect(!settings.around.waiting)

        // 召唤键和动画当场就换，不重启
        settings.around.tell(.hotkey("cmd+shift+k"), settings.model)
        settings.around.tell(.reduceMotion(true), settings.model)
        #expect(await it.until { it.heard.suffix(2) == [ShellPref.hotkey("cmd+shift+k").line, ShellPref.reduceMotion(true).line] })
        #expect(it.starts == 2)
        await it.close()
    }

    /// 引导最后一屏点一句，就替他说出去。主机没起来、手上有事的时候说不了，要当场知道。
    @Test func sayingSomethingForHim() async throws {
        let it = try WholeApp()
        it.open()
        #expect(!it.app.say("打开备忘录"), "主机还没起")
        it.app.startHost()
        #expect(!it.app.say("打开备忘录"), "正在起")
        #expect(await it.until { it.flow?.voice?.state == "live" })
        #expect(it.app.say("打开备忘录"))
        #expect(await it.until { it.heard == [Saying.line("打开备忘录")] })
        #expect(!it.app.say(String(repeating: "字", count: 201)))

        try it.say(#"{"type":"activity","busy":true}"#)
        #expect(await it.until { it.flow?.busy == true })
        #expect(!it.app.say("再来一句"), "手上那件还没做完")
        try it.say(#"{"type":"activity","busy":false}"#)
        #expect(await it.until { it.flow?.busy == false })
        #expect(it.app.say("再来一句"))
        #expect(await it.until { it.heard.count == 2 })
        #expect(!it.log.contains("备忘录") && !it.log.contains("再来一句"), "说了什么不进日志")

        // 做到一半主机换了一个，那件事也就没了
        try it.say(#"{"type":"activity","busy":true}"#)
        #expect(await it.until { it.flow?.busy == true })
        it.app.supervisor?.restart(now: true)
        #expect(await it.until { it.starts == 2 && it.flow?.voice?.state == "live" })
        #expect(it.app.say("接着来"))
        await it.close()
    }

    @Test(arguments: SettingsPage.allCases)
    func aCardOpensItsPage(_ page: SettingsPage) async throws {
        let it = try await running()
        try it.say(#"{"type":"open","page":"\#(page.rawValue)"}"#)
        #expect(await it.until { it.windows == ["settings"] })
        #expect(it.app.settings.around.page == page)
        await it.close()
    }

    /// 外壳存的两样，主机没起来时先记着，起来了按先后送。
    @Test func shellPreferencesWaitForTheHost() async throws {
        let it = try WholeApp()
        it.open()
        it.app.send(.hotkey("cmd+shift+k"))
        it.app.send(.hotkey(nil))
        #expect(await it.stays { it.isQuiet }, "引导没走完，不为这个起主机")
        it.app.startHost()
        #expect(await it.until { it.heard == [ShellPref.hotkey("cmd+shift+k").line, ShellPref.hotkey(nil).line] })
        it.app.send(.reduceMotion(true))
        #expect(await it.until { it.heard.last == ShellPref.reduceMotion(true).line })
        #expect(it.heard.count == 3)
        await it.close()
    }

    @Test func walkingThroughItAgainKeepsTheHost() async throws {
        let it = try await running()
        try it.remember(FirstRun.Record(state: .finished, skipped: [.see], consent: .init(at: .now)))
        it.choose("设置…")
        it.app.settings.around.guideAgain()
        #expect(it.windows == ["settings", "onboarding"] && it.flow?.screen == .welcome)
        #expect(it.record == FirstRun.Record(state: .finished, again: true), "跳过的、点过头的都重新问")
        let flow = try #require(it.flow)
        #expect(flow.host == .ready && flow.voice?.state == "live", "主机早就跑着，它不会再说一遍")
        flow.go()
        #expect(await it.until { flow.screen == .think })
        it.outside.presented.last?.performClose(nil)
        #expect(it.flow == nil && it.record == FirstRun.Record(state: .finished), "他自己关了，就还是走完过的，下次不再出来")
        #expect(await it.stays { it.starts == 1 })
        await it.close()
    }

    /// 走完过的人重新走到“看”，录屏给了要重新打开应用才有：主机照常起，引导也接着出来，停在下一样。
    @Test func walkingThroughItAgainGoesOnAfterReopening() async throws {
        let home = TempDir()
        /// 出去以后那一份就没了，锁也放开了。回它的标识。
        func upToSeeing() async throws -> String {
            let it = try WholeApp(home: home, permissions: Permissions(mic: .granted, control: .none, screenRecording: false))
            try anOldUser(of: it)
            try it.remember(FirstRun.Record(state: .finished))
            it.doors.dictation.ear = .ready
            it.open()
            #expect(await it.until { it.menu.first == "正在聆听" } && it.windows.isEmpty)
            it.choose("设置…")
            it.app.settings.around.guideAgain()
            let flow = try #require(it.flow)
            flow.go()
            #expect(await it.until { flow.screen == .think && flow.thinking.settled })
            flow.agree()
            #expect(flow.screen == .see)
            #expect(it.app.applicationShouldTerminate(NSApp) == .terminateLater, "系统设置里点“退出并重新打开”，走的也是这里")
            #expect(await it.until { it.gone == 1 })
            return it.product.identifier
        }
        let identifier = try await upToSeeing()

        let it = try WholeApp(home: home, identifier: identifier, permissions: Permissions(mic: .granted, control: .none, screenRecording: true))
        #expect(await it.until { !SingleInstance.isHeld(it.paths.lockFile) })
        it.doors.dictation.ear = .ready
        it.open()
        #expect(await it.until { it.flow?.screen == .act }, "现在停在 \(String(describing: it.flow?.screen))")
        #expect(await it.until { it.menu.first == "正在聆听" } && it.starts == 2 && it.windows == ["onboarding"])
        #expect(it.record?.state == .finished && it.record?.again == true)

        it.outside.permissions?.control = .all
        #expect(await it.until { it.flow?.screen == .ready })
        it.flow?.done()
        #expect(it.flow == nil && it.record?.state == .finished && it.record?.again == false, "走完了，下次直接进")
        await it.close()
    }

    /// 走到最后一屏，没点“开始用”就退出：也算走完了，下次直接进。
    @Test func quittingOnTheLastScreenCountsAsDone() async throws {
        let it = try WholeApp(permissions: Permissions(mic: .granted, control: .all, screenRecording: true))
        try anOldUser(of: it)
        try it.remember(FirstRun.Record(state: .started, consent: .init(at: .now)))
        it.doors.dictation.ear = .ready
        it.open()
        #expect(await it.until { it.flow?.screen == .ready && it.menu.first == "正在聆听" })
        #expect(it.record?.state == .started)
        #expect(it.app.applicationShouldTerminate(NSApp) == .terminateLater)
        #expect(await it.until { it.gone == 1 })
        #expect(it.record?.state == .finished && it.flow == nil)
    }

    // MARK: 里面

    /// 走完过引导、主机已经在听的一份。密钥写在 config.json 里。
    private func running() async throws -> WholeApp {
        let it = try WholeApp()
        try anOldUser(of: it)
        try it.remember(FirstRun.Record(state: .finished))
        it.open()
        #expect(await it.until { it.menu.first == "正在聆听" })
        return it
    }

    /// 在设置里接上那家假的服务：问它有哪些、试一下、存。
    private func connect(_ models: FakeModels, in it: WholeApp) async throws {
        let picking = try #require(it.app.settings.picking)
        picking.connect(Joining.others, .model)
        let filling = try #require(picking.filling)
        (filling.name, filling.baseUrl, filling.key) = ("书房那台", models.url, FakeModels.key)
        filling.listModels()
        #expect(await it.until { filling.offered?.map(\.id) == [FakeModels.model] })
        filling.model = FakeModels.model
        filling.tryOut()
        #expect(await it.until { filling.passed?.ok == true })
        picking.save(filling)
    }
}
}

extension Picking {
    /// 正在接的那一家。
    fileprivate var filling: Connecting? { if case .connecting(let one) = slip { one } else { nil } }
    /// 正问着他“会多发给谁”。
    fileprivate var isAsking: Bool { if case .leaving = slip { true } else { false } }
}
