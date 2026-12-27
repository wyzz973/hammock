import AppCore
import AppUI
import Foundation

/// 引导每一屏的每一种样子。都是把真的流程用假的门走到那儿，不是摆出来的；出图、查读屏的名字、查放不放得下，都用这一份。
package enum GuideShot: String, CaseIterable, Sendable {
    case welcome, welcomeWaiting = "welcome-waiting", resume
    case welcomeImport = "welcome-import", welcomeImportOff = "welcome-import-off", welcomeImporting = "welcome-importing", welcomeImportFailed = "welcome-import-failed"
    case welcomeImportKeys = "welcome-import-keys", welcomeImportNone = "welcome-import-none", welcomeImportUnreadable = "welcome-import-unreadable", welcomeBack = "welcome-back"

    case think, thinkNoted = "think-noted", thinkTyped = "think-typed", thinkTrying = "think-trying", thinkBadKey = "think-bad-key", thinkUnsaved = "think-unsaved", thinkBroken = "think-broken", thinkOK = "think-ok"
    case thinkHeld = "think-held", thinkHeldTwo = "think-held-two", thinkHeldLost = "think-held-lost", thinkHeldBroken = "think-held-broken", thinkFixed = "think-fixed"
    case thinkBack = "think-back", thinkAnother = "think-another"
    case thinkLoading = "think-loading", thinkUnreadable = "think-unreadable", thinkOffline = "think-offline"
    case thinkOther = "think-other", thinkOtherPicked = "think-other-picked", thinkOtherBad = "think-other-bad"

    case hear, hearCloud = "hear-cloud", hearCloudJoin = "hear-cloud-join", hearCloudOK = "hear-cloud-ok", hearCloudOther = "hear-cloud-other", hearCloudReady = "hear-cloud-ready", hearCloudMissing = "hear-cloud-missing"
    case hearLive = "hear-live", hearLiveJoin = "hear-live-join", hearLiveField = "hear-live-field", hearLiveOK = "hear-live-ok"
    case hearMissing = "hear-missing", hearInstalling = "hear-installing", hearNotInstalled = "hear-not-installed", hearUnsupported = "hear-unsupported", hearFixed = "hear-fixed"
    case hearBroken = "hear-broken", hearAsking = "hear-asking", hearDenied = "hear-denied", hearDeniedOpened = "hear-denied-opened", hearRestricted = "hear-restricted"
    case hearQuiet = "hear-quiet", hearOK = "hear-ok", hearFaint = "hear-faint", hearNoMicrophone = "hear-no-microphone", hearReopen = "hear-reopen", hearBack = "hear-back"

    case see, seeOpened = "see-opened", seeReopen = "see-reopen", seeUnanswered = "see-unanswered", seeOK = "see-ok", seeBack = "see-back"
    case act, actNew = "act-new", actOpened = "act-opened", actNewOpened = "act-new-opened", actSome = "act-some", actOK = "act-ok"

    case readyStarting = "ready-starting", ready, readyMuted = "ready-muted", readyLive = "ready-live", readyTyping = "ready-typing", readyMissing = "ready-missing"
    case readySaying = "ready-saying", readyUnsaid = "ready-unsaid", readyBusy = "ready-busy", readyDone = "ready-done"
    case readyTrouble = "ready-trouble", readyRetrying = "ready-retrying", readyDropped = "ready-dropped", readyWaiting = "ready-waiting", readyHeld = "ready-held"

    case move, moveImage = "move-image", moveOlder = "move-older"

    private static let none = Permissions(mic: .notAsked, control: .none, screenRecording: false)
    private static let agreed = FirstRun.Record(state: .started, consent: .init(at: .now))
    /// 设置文件写坏了，存不进去。
    private static let broken = SettingsClient.Failure.refused(.settingsBroken, message: "", path: NSHomeDirectory() + "/.config/hammock/config.json")
    /// 27.3 起换了名字，也不收拖动了。
    private static let new = OperatingSystemVersion(majorVersion: 27, minorVersion: 3, patchVersion: 0)

    /// 把引导走到这个样子。
    @MainActor package func stand() async -> GuideStand {
        switch self {
        case .welcome: return GuideStand()
        case .welcomeWaiting:
            let it = GuideStand { settings, _ in settings.delay = .seconds(60) }
            it.flow.go()
            return it
        case .resume: return GuideStand(.guide(resume: true)) { settings, _ in settings.delay = .seconds(60) }

        case .welcomeImport, .welcomeImportOff, .welcomeImporting, .welcomeImportFailed, .welcomeImportKeys, .welcomeImportNone, .welcomeImportUnreadable:
            let it = GuideStand { settings, _ in
                settings.now.importable = true
                if self == .welcomeImportFailed { settings.refuse = SettingsClient.Failure.refused(.notSaved, message: "") }
                if self == .welcomeImportNone { settings.old = SampleStatus.fresh.status }
                settings.old.left = [.init("config.json", self == .welcomeImportUnreadable ? .unreadable : .broken)]
            }
            await it.flow.begin()
            if self == .welcomeImportOff { it.flow.bring(false) }
            if self == .welcomeImporting { it.settings.delay = .seconds(60) }
            if self != .welcomeImport, self != .welcomeImportOff { it.flow.go() }
            if self != .welcomeImport, self != .welcomeImportOff, self != .welcomeImporting { await it.until { !it.flow.waiting } }
            return it

        case .welcomeBack:
            let it = await think()
            it.flow.back?()
            return it

        // MARK: 模型
        case .think: return await think()
        case .thinkNoted: // 这一家有话要先说：免费档的内容拿去做什么
            let it = await think()
            it.flow.thinking.joining?.choose("gemini")
            return it
        case .thinkTyped:
            let it = await think()
            it.flow.thinking.joining?.page.key = "sk-test-not-a-key"
            return it
        case .thinkTrying:
            let it = await think { settings, _ in settings.delay = .seconds(0.5) }
            it.flow.thinking.joining?.page.key = "sk-test-not-a-key"
            it.flow.thinking.joining?.go()
            await it.pass(0.75)
            return it
        case .thinkBadKey:
            let it = await think { settings, _ in settings.result = FakeSettings.passed(ok: false, code: "bad_key") }
            await it.join()
            return it
        case .thinkOffline:
            let it = await think { settings, door in
                settings.result = FakeSettings.passed(ok: false, code: "offline")
                door.proxy = .manual(url: "http://proxy.example:8080", bypass: [])
            }
            it.flow.thinking.joining?.choose("openai")
            await it.join()
            return it
        case .thinkUnsaved, .thinkBroken:
            let it = await think { settings, _ in settings.refuse = self == .thinkBroken ? Self.broken : SettingsClient.Failure.refused(.notSaved, message: "") }
            it.flow.thinking.joining?.choose("openai")
            await it.join()
            return it
        case .thinkOK:
            let it = await think()
            it.settings.now.sees = SampleStatus.deepseek.status.sees
            await it.join()
            return it
        case .thinkHeld: return await think(.deepseek)
        case .thinkHeldTwo: return await think(.three)
        case .thinkHeldLost:
            var status = SampleStatus.three.status
            status.connections.removeAll { $0.id == "deepseek" }
            for n in status.choices.model.indices where status.choices.model[n].connection == "deepseek" { status.choices.model[n].ready = false }
            return await think(status)
        case .thinkHeldBroken:
            let it = await think(.three) { settings, _ in settings.refuse = Self.broken }
            it.flow.thinking.use("gpt-6.1-terra")
            await it.until { it.flow.thinking.model.complaint != nil }
            return it
        case .thinkFixed: return await think(.environment)
        case .thinkBack: // 连接好了、到了下一步，又回来看
            let it = await hear()
            it.flow.back?()
            return it
        case .thinkAnother:
            let it = await think(.deepseek)
            it.flow.thinking.another(true)
            return it
        case .thinkLoading, .thinkUnreadable:
            let it = await think { settings, _ in settings.failure = SettingsClient.Failure.broken("假的") }
            if self == .thinkLoading {
                it.settings.failure = nil
                it.settings.delay = .seconds(60)
                it.flow.retry()
                await it.pass(0.05)
            }
            return it
        case .thinkOther, .thinkOtherPicked, .thinkOtherBad:
            let it = await think { settings, _ in
                settings.remote = Self.remote
                settings.result = self == .thinkOtherBad ? FakeSettings.passed(ok: false, code: "no_vision") : FakeSettings.passed()
            }
            it.flow.thinking.joining?.choose(Joining.others)
            guard self != .thinkOther, let sheet = it.flow.thinking.joining?.sheet else { return it }
            sheet.baseUrl = "http://localhost:11434/v1"
            sheet.listModels()
            await it.until { sheet.offered != nil }
            sheet.model = "qwen3-vl:32b"
            if self == .thinkOtherBad {
                it.flow.thinking.joining?.go()
                await it.until { !sheet.phase.isBusy }
            }
            return it

        // MARK: 语音
        case .hear: return await hear()
        case .hearCloud, .hearLive:
            let it = await hear()
            it.flow.hearing.choose(self == .hearLive ? .live : .cloud)
            return it
        case .hearCloudJoin, .hearLiveJoin, .hearLiveField, .hearCloudOK, .hearLiveOK, .hearCloudOther:
            let it = await hear { settings, _ in settings.result = FakeSettings.passed(text: "打开日历", taskMs: self == .hearLiveOK ? 1100 : nil) }
            let live = [.hearLiveJoin, .hearLiveField, .hearLiveOK].contains(self)
            it.flow.hearing.choose(live ? .live : .cloud)
            it.flow.hearing.go()
            if self == .hearLiveField { it.flow.hearing.joining?.choose("qwen") }
            if self == .hearCloudOther { it.flow.hearing.joining?.choose(Joining.others) }
            if self == .hearCloudOK { it.settings.now.sees = SampleStatus.three.status.sees }
            if self == .hearCloudOK || self == .hearLiveOK { await it.join() }
            return it
        case .hearCloudReady: return await hear(.three)
        case .hearCloudMissing: return await hear(.three, ear: .missing)
        case .hearMissing: return await hear(.deepseek, ear: .missing)
        case .hearInstalling, .hearNotInstalled:
            let it = await hear(ear: .missing) { _, door in
                door.dictation.steps = self == .hearInstalling ? [0.1, 0.42] : [0.1]
                door.dictation.pending = self == .hearInstalling
                door.dictation.failure = CocoaError(.featureUnsupported)
            }
            it.flow.hearing.go()
            if self == .hearInstalling { await it.until { it.flow.hearing.installing == 0.42 } } else { await it.until { it.flow.hearing.trouble != nil } }
            return it
        case .hearBroken:
            let it = await hear { settings, _ in (settings.now.voice.value, settings.refuse) = (nil, Self.broken) }
            it.flow.hearing.go()
            await it.until { it.flow.hearing.trouble != nil }
            return it
        case .hearUnsupported: return await hear(ear: .unsupported)
        case .hearFixed: return await hear { settings, _ in settings.now.voice.from = .env }
        case .hearAsking, .hearDenied, .hearDeniedOpened, .hearRestricted:
            let it = await hear { _, door in
                door.microphone.pending = self == .hearAsking
                door.microphone.answer = self == .hearRestricted ? .restricted : .denied
            }
            it.flow.hearing.go()
            let hearing = it.flow.hearing
            await it.until { if case .blocked = hearing.stage { true } else { self == .hearAsking && hearing.stage == .asking } }
            if self == .hearDeniedOpened {
                it.outside.permissions?.mic = .denied
                it.flow.openSettings(.microphone)
            }
            return it
        case .hearQuiet, .hearOK, .hearFaint, .hearNoMicrophone, .hearReopen:
            let it = await hear(.deepseek) { _, door in
                door.waits.quiet = self == .hearFaint ? 0.05 : 60
                door.waits.ask = 0.05
                if self == .hearNoMicrophone { door.microphone.device = nil }
            }
            if self == .hearReopen {
                it.door.microphone.answer = .denied
                it.flow.hearing.go()
                await it.until { it.flow.hearing.stage == .blocked(.denied) }
                it.outside.permissions?.mic = .granted
                it.flow.openSettings(.microphone)
                await it.until { it.flow.hearing.stage == .heard }
                return it
            }
            it.flow.hearing.go()
            await it.until { it.flow.hearing.stage == .heard }
            if self == .hearOK { it.door.microphone.sound(0.72) }
            if self == .hearFaint { await it.until { it.flow.hearing.ears == .faint } }
            return it
        case .hearBack: // 授权过了，又回来看
            let it = await see()
            it.flow.back?()
            return it

        // MARK: 屏幕、控制
        case .see: return await see()
        case .seeUnanswered: return await see(nil)
        case .seeOpened, .seeReopen:
            let it = await see { door in door.mustReopen = self == .seeReopen }
            it.flow.openSettings(.screenRecording)
            return it
        case .seeOK:
            let it = await see()
            it.give(.screenRecording)
            await it.until { it.flow.given.contains(.see) }
            return it
        case .seeBack:
            let it = await act()
            it.flow.back?()
            return it
        case .act: return await act()
        case .actNew: return await act(system: Self.new)
        case .actSome: return await act(.some, system: Self.new)
        case .actOpened, .actNewOpened:
            let it = await act(system: self == .actNewOpened ? Self.new : nil)
            it.flow.openSettings(.control)
            return it
        case .actOK:
            let it = await act()
            it.give(.control)
            await it.until { it.flow.given.contains(.act) }
            return it

        // MARK: 完成
        case .readyStarting: return await reached()
        case .readyRetrying, .readyDropped, .readyWaiting:
            let it = self == .readyDropped ? await ready() : await reached()
            it.flow.hostChanged(.waiting(30, failures: self == .readyWaiting ? 5 : 1))
            return it
        case .readyHeld:
            let it = await ready()
            it.flow.hostChanged(.yielding)
            return it
        case .readyLive: return await ready(.live, voice: VoiceStatus(available: true, state: "off", muted: false))
        case .readyTyping: return await ready(.deepseek, skipped: [.hear], off: true, voice: VoiceStatus(available: false, state: "off", muted: false, reason: "disabled"))
        case .readyMissing: return await ready(skipped: [.see, .act], permissions: Permissions(mic: .granted, control: .none, screenRecording: false))
        case .readyTrouble: return await ready(voice: VoiceStatus(available: false, state: "off", muted: false, reason: "error", code: "mic_unavailable"))
        case .ready, .readyMuted, .readySaying, .readyUnsaid, .readyBusy, .readyDone:
            let it = await ready(voice: VoiceStatus(available: true, state: "live", muted: self == .readyMuted))
            it.launcher.canSay = self != .readyUnsaid
            if self == .readySaying || self == .readyUnsaid { it.flow.trying.say("把音量调到30%") }
            if self == .readyBusy || self == .readyDone { it.flow.hostSaid(.activity(busy: true)) }
            if self == .readyDone {
                it.flow.hostSaid(.activity(busy: false))
                it.flow.hostSaid(.done)
                await it.until { it.flow.trying.now == .done }
            }
            return it

        case .move: return GuideStand(.move(.translocated))
        case .moveImage: return GuideStand(.move(.diskImage))
        case .moveOlder:
            let it = GuideStand(.move(.diskImage))
            it.launcher.olderIsOpen = true
            return it
        }
    }

    /// 走到这个样子的窗口，没有上屏。
    @MainActor package func window(_ look: Look = Look()) async -> (window: RoomWindow, stand: GuideStand) {
        let it = await stand(), window = it.onboarding.make(it.flow, look: look, clock: .still(0))
        window.contentView?.layoutSubtreeIfNeeded()
        await it.pass(0.12)
        return (window, it)
    }

    // MARK: 走到哪一步

    private static let remote = try! JSONDecoder().decode([RemoteModel].self, from: Data(#"[{"id":"qwen3:32b","vision":false},{"id":"qwen3-vl:32b","vision":true},{"id":"gemma4:27b","vision":true}]"#.utf8))

    @MainActor private func think(_ sample: SampleStatus = .fresh, _ prepare: @escaping (FakeSettings, FakeDoors) -> Void = { _, _ in }) async -> GuideStand { await think(sample.status, prepare) }
    @MainActor private func think(_ status: SettingsStatus, _ prepare: @escaping (FakeSettings, FakeDoors) -> Void = { _, _ in }) async -> GuideStand {
        let it = GuideStand(.guide(resume: false), status, prepare: prepare)
        await it.start()
        return it
    }

    /// 前面的都弄好了。
    @MainActor private func hear(_ sample: SampleStatus = .deepseek, ear: FirstRun.Facts.Ear = .ready, _ prepare: @escaping (FakeSettings, FakeDoors) -> Void = { _, _ in }) async -> GuideStand {
        let it = GuideStand(.guide(resume: false), sample.status, before: Self.agreed) { settings, door in
            door.dictation.ear = ear
            prepare(settings, door)
        }
        await it.start()
        return it
    }

    @MainActor private func see(_ permissions: Permissions? = Permissions(mic: .granted, control: .none, screenRecording: false), _ prepare: @escaping (FakeDoors) -> Void = { _ in }) async -> GuideStand {
        let it = GuideStand(.guide(resume: false), SampleStatus.deepseek.status, permissions: permissions, before: Self.agreed) { _, door in
            door.microphone.allowed = .granted
            door.waits.ask = 0.05
            prepare(door)
        }
        await it.start()
        await it.pass(0.1)
        return it
    }

    @MainActor private func act(_ control: Permissions.Control = .none, system: OperatingSystemVersion? = nil) async -> GuideStand {
        let it = GuideStand(.guide(resume: false), SampleStatus.deepseek.status, permissions: Permissions(mic: .granted, control: control, screenRecording: true), system: system ?? OperatingSystemVersion(majorVersion: 26, minorVersion: 1, patchVersion: 0),
                            before: Self.agreed) { _, door in door.waits.ask = 0.05 }
        await it.start()
        await it.pass(0.1)
        return it
    }

    /// 四样都过了，或者跳过了。
    @MainActor private func reached(_ sample: SampleStatus = .deepseek, skipped: Set<FirstRun.Step> = [], off: Bool = false, permissions: Permissions = Permissions(mic: .granted, control: .all, screenRecording: true)) async -> GuideStand {
        var status = sample.status, before = Self.agreed
        if off { status.expect(.voiceProfile("off")) }
        before.skipped = skipped
        let it = GuideStand(.guide(resume: false), status, permissions: permissions, before: before)
        await it.start()
        return it
    }

    @MainActor private func ready(_ sample: SampleStatus = .deepseek, skipped: Set<FirstRun.Step> = [], off: Bool = false, permissions: Permissions = Permissions(mic: .granted, control: .all, screenRecording: true),
                                  voice: VoiceStatus = VoiceStatus(available: true, state: "live", muted: false)) async -> GuideStand {
        let it = await reached(sample, skipped: skipped, off: off, permissions: permissions)
        it.flow.hostChanged(.ready)
        it.flow.hostSaid(.voice(voice))
        return it
    }
}
