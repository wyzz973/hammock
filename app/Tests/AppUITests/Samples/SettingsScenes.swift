import AppCore
import AppKit
import AppUI
import ServiceManagement

/// 设置窗口的每一页、每种小窗、每个状态，出图和测试都从这儿拿。名字用 - 隔开，前面是哪一页。
@MainActor
public struct SettingsScene {
    public let name: String
    /// 建好、走到这一步的窗口，没有上屏。
    public let make: (Look) -> NSWindow

    private init(_ name: String, _ make: @escaping (Look) -> NSWindow) {
        self.name = name
        self.make = make
    }

    /// 开着的一扇设置窗，和它周围的假东西。
    @MainActor package struct Stage {
        package let settings: SettingsWindow
        package let window: RoomWindow
        package let service: FakeSettings
        package let launcher: FakeLauncher
        package let outside: FakeOutside
        package let own: FakeOwn
        package let door: FakeDoors

        package var picking: Picking { settings.picking! }
        /// 正在添加的那个服务商。
        package var filling: Connecting? { if case .connecting(let one) = picking.slip { one } else { nil } }
        package func press(_ name: String) { precondition(Finger.press(name, in: window), "没有叫“\(name)”的按钮") }
        package func wait(_ seconds: TimeInterval = 0.15) { Offscreen.spin(seconds) }
    }

    package static func open(_ page: SettingsPage, _ sample: SampleStatus = .deepseek, look: Look = Look(), clock: Clock? = .still(0), permissions: Permissions? = Permissions(mic: .granted, control: .all, screenRecording: true), system: Int = 26, minor: Int = 1,
                             updates: Updates? = nil, login: any LoginService = FakeLogin(), voice: VoiceStatus? = VoiceStatus(available: true, state: "live", muted: false), own: FakeOwn = FakeOwn(), door: FakeDoors = FakeDoors(), change: (FakeSettings) -> Void = { _ in }) -> Stage {
        let service = FakeSettings(sample.status), launcher = FakeLauncher(), outside = FakeOutside(permissions: permissions, system: OperatingSystemVersion(majorVersion: system, minorVersion: minor, patchVersion: 0))
        change(service)
        let settings = SettingsWindow(service: service, outside: outside.outside, own: own.own, launcher: launcher, updates: updates, showLog: { launcher.note("showLog") }, guideAgain: { launcher.note("guideAgain") }, login: LoginItem(login), doors: door.doors)
        settings.around.page = page
        settings.hostChanged(.ready)
        if let voice { settings.hostSaid(.voice(voice)) }
        let window = settings.make(look: look, clock: clock)
        window.contentView?.layoutSubtreeIfNeeded()
        Offscreen.spin(0.2)
        return Stage(settings: settings, window: window, service: service, launcher: launcher, outside: outside, own: own, door: door)
    }

    // MARK: 一张一张

    public static let all: [SettingsScene] = general + model + sheets + voice + access + privacy + about + around

    private static let general: [SettingsScene] = [
        SettingsScene("general") { open(.general, look: $0).window },
        SettingsScene("general-fixed") { open(.general, .environment, look: $0).window },
        SettingsScene("general-login") { look in
            let login = FakeLogin()
            login.status = .requiresApproval
            return open(.general, look: look, login: login).window
        },
        SettingsScene("general-changed") { look in
            open(.general, look: look) {
                $0.now.shell.hotkey = "option+cmd+k"
                $0.now.shell.reduceMotion = true
                $0.now.expect(.screenSearchUrl("https://search.example.com/?q=%s"))
            }.window
        },
        SettingsScene("general-recording") { look in
            let stage = open(.general, look: look)
            stage.press("打开输入框")
            return stage.window
        },
        SettingsScene("general-taken") { look in
            let stage = open(.general, look: look)
            stage.press("打开输入框")
            stage.wait()
            type(49, .control, in: stage.window)
            return stage.window
        },
        SettingsScene("general-search") { look in
            let stage = open(.general, look: look) { $0.now.expect(.screenSearchUrl("https://search.example.com/?q=%s")) }
            Finger.choose("自定义…", from: "默认搜索引擎", in: stage.window)
            stage.wait(0.5)
            return stage.window
        },
        SettingsScene("general-search-wrong") { look in
            let stage = open(.general, look: look) { $0.now.expect(.screenSearchUrl("https://search.example.com/")) }
            Finger.choose("自定义…", from: "默认搜索引擎", in: stage.window)
            stage.wait(0.5)
            return stage.window
        },
    ]

    private static let model: [SettingsScene] = [
        SettingsScene("model") { open(.model, .three, look: $0).window },
        SettingsScene("model-fresh") { open(.model, .fresh, look: $0).window },
        // 只添加了语音的服务商，主模型还没有
        SettingsScene("model-unchosen") { look in open(.model, .fresh, look: look) { $0.now.connections = SampleStatus.three.status.connections.filter { $0.id == "moss" } }.window },
        SettingsScene("model-lost") { open(.model, .lostKey, look: $0).window },
        SettingsScene("model-fixed") { open(.model, .environment, look: $0).window },
        SettingsScene("model-own") { open(.model, .own, look: $0).window },
        SettingsScene("model-odd") { look in
            open(.model, .three, look: look) {
                $0.now.roles.hands.value = "m_9"
                ($0.now.roles.hands.using, $0.now.roles.hands.why) = ("m_9", .missing)
                ($0.now.roles.careful.using, $0.now.roles.careful.why) = (nil, .otherSpace)
                $0.now.roles.standby = $0.now.roles.careful
                ($0.now.roles.standby.value, $0.now.roles.standby.why) = ("deepseek-flash", .same)
            }.window
        },
        SettingsScene("model-passed") { look in
            let stage = open(.model, .three, look: look)
            stage.press("编辑 DeepSeek")
            stage.wait()
            stage.filling?.tryOut()
            stage.wait()
            stage.picking.close()
            stage.wait(0.5)
            return stage.window
        },
        SettingsScene("model-tried") { look in
            let stage = open(.model, .three, look: look)
            stage.service.result = FakeSettings.passed(ok: false, code: "bad_key")
            stage.press("编辑 OpenAI")
            stage.wait()
            stage.filling?.tryOut()
            stage.wait()
            stage.picking.close()
            stage.wait(0.5)
            return stage.window
        },
        // 没通过，他说“仍然保存”
        SettingsScene("model-kept") { look in
            let stage = open(.model, look: look)
            stage.service.result = FakeSettings.passed(ok: false, code: "bad_key")
            stage.picking.connect("openai", .model)
            stage.wait()
            stage.filling?.key = "sk-not-a-real-key-0015"
            stage.filling?.tryOut()
            stage.wait(0.5)
            stage.press("仍然保存")
            stage.wait(0.6)
            return stage.window
        },
        SettingsScene("model-network") { look in open(.model, look: look, own: proxied()) { $0.now.expect(.systemProxy(true)) }.window },
        SettingsScene("model-script") { look in
            let own = FakeOwn()
            own.proxy = .automatic
            return open(.model, look: look, own: own) { $0.now.expect(.systemCertificates(true)) }.window
        },
    ]

    private static let sheets: [SettingsScene] = [
        SettingsScene("add") { sheet(.model, .three, $0) { $0.picking.list(.model) } },
        SettingsScene("add-first") { sheet(.model, .fresh, $0) { $0.press("添加服务商") } },
        SettingsScene("add-key") { sheet(.model, .deepseek, $0) { $0.picking.connect("openai", .model) } },
        SettingsScene("add-trying") { look in
            sheet(.model, .deepseek, look) { stage in
                (stage.service.steps, stage.service.stuck) = ([.connect, .key], true)
                fill(stage, "openai")
            }
        },
        SettingsScene("add-ok") { look in sheet(.model, .deepseek, look) { fill($0, "openai") } },
        SettingsScene("add-wrong") { look in
            sheet(.model, .deepseek, look) { stage in
                stage.service.result = FakeSettings.passed(ok: false, code: "bad_key")
                fill(stage, "openai")
            }
        },
        SettingsScene("add-offline") { look in
            sheet(.model, .deepseek, look, own: proxied()) { stage in
                stage.service.result = FakeSettings.passed(ok: false, code: "offline")
                fill(stage, "openai")
            }
        },
        SettingsScene("add-own") { look in
            sheet(.model, .deepseek, look) { stage in
                stage.picking.connect("compatible", .model)
            }
        },
        SettingsScene("add-own-ok") { look in
            sheet(.model, .three, look) { stage in
                stage.service.remote = FakeSettings.remote([("qwen3-vl:32b", true), ("llama4:8b", false)])
                stage.picking.connect("compatible", .model)
                stage.wait(0.3)
                stage.filling?.name = "我的服务"
                stage.filling?.baseUrl = "http://localhost:11434/v1"
                stage.filling?.listModels()
                stage.wait()
                stage.filling?.tryOut()
            }
        },
        SettingsScene("add-field") { sheet(.voice, .deepseek, $0) { $0.picking.connect("qwen", .ear) } },
        SettingsScene("edit") { look in
            sheet(.model, .three, look) { $0.press("编辑 OpenAI") }
        },
        // 选单里点“更多模型…”：打开这个服务商，当场去问还有哪些
        SettingsScene("edit-more") { look in
            sheet(.model, .deepseek, look) { stage in
                stage.service.remote = FakeSettings.remote([("deepseek-v4-flash", true), ("deepseek-v4-pro", false)])
                Finger.choose("更多模型…", from: "主模型", in: stage.window)
            }
        },
        SettingsScene("edit-more-offline") { look in
            sheet(.model, .deepseek, look) { stage in
                stage.service.failure = SettingsClient.Failure.refused(.offline, message: "")
                Finger.choose("更多模型…", from: "主模型", in: stage.window)
            }
        },
        SettingsScene("edit-fixed") { look in
            sheet(.model, .environment, look) { $0.press("编辑 OpenAI") }
        },
        SettingsScene("edit-own") { look in
            sheet(.model, .own, look) { $0.press("编辑本机的") }
        },
        SettingsScene("remove") { look in
            sheet(.model, .own, look) { stage in
                stage.press("编辑阿里云百炼")
                stage.wait(0.3)
                stage.press("移除…")
            }
        },
        SettingsScene("remove-kept") { look in
            sheet(.model, .three, look) { stage in
                stage.press("编辑 OpenAI")
                stage.wait(0.3)
                stage.press("移除…")
            }
        },
        SettingsScene("leaving") { look in
            sheet(.model, .live, look, change: { $0.now.choices.model = SampleStatus.three.status.choices.model }) { stage in
                stage.service.after = { status, _ in
                    status.sees.append(contentsOf: SampleStatus.three.status.sees.filter { $0.who == "OpenAI" })
                }
                stage.picking.pick("gpt-6.1-terra", for: .careful)
            }
        },
        // 本机识别换成实时语音：多出来的是音频和执行进度
        SettingsScene("leaving-voice") { look in
            let more = SampleStatus.live.status.sees.filter { $0.who == "Google" }
            return sheet(.voice, .live, look, change: {
                $0.now.expect(.voiceProfile("on-device"))
                $0.now.sees.removeAll(where: more.contains)
            }) { stage in
                stage.service.after = { status, _ in status.sees += more }
                stage.picking.pick("gemini-live", for: .voice)
            }
        },
    ]

    private static let voice: [SettingsScene] = [
        SettingsScene("voice") { open(.voice, look: $0).window },
        SettingsScene("voice-tried") { tried(.deepseek, FakeSettings.passed(text: "打开日历"), $0) },
        SettingsScene("voice-tried-missing") { tried(.deepseek, FakeSettings.passed(ok: false, code: "ear_missing"), $0) },
        SettingsScene("voice-cloud") { open(.voice, .three, look: $0).window },
        SettingsScene("voice-live") { open(.voice, .live, look: $0).window },
        SettingsScene("voice-off") { look in open(.voice, look: look, voice: VoiceStatus(available: false, state: "off", muted: false, reason: "disabled")) { $0.now.expect(.voiceProfile("off")) }.window },
        SettingsScene("voice-lost") { open(.voice, .lostKey, look: $0).window },
        SettingsScene("voice-live-lost") { look in
            open(.voice, .live, look: look, voice: .ended("no_key")) {
                $0.now.connections.removeAll { $0.id == "gemini" }
                $0.now.recount()
                ($0.now.voice.using, $0.now.voice.why) = (nil, .noKey)
            }.window
        },
        SettingsScene("voice-field") { open(.voice, .halfway, look: $0, voice: .ended("no_key")).window },
        SettingsScene("voice-ear-field") { look in open(.voice, .halfway, look: look) { ($0.now.voice.mode, $0.now.voice.value, $0.now.voice.using) = (.ear, "qwen-ear", "on-device") }.window },
        SettingsScene("voice-down") { open(.voice, look: $0, voice: VoiceStatus(available: false, state: "off", muted: false)).window },
        SettingsScene("voice-no-money") { open(.voice, .three, look: $0, voice: .ended("no_money")).window },
        SettingsScene("voice-fixed") { look in open(.voice, .environment, look: look) { $0.now.voice.from = .env }.window },
        SettingsScene("voice-gone") { look in
            open(.voice, look: look, voice: VoiceStatus(available: false, state: "off", muted: false, reason: "unknown")) { ($0.now.voice.mode, $0.now.voice.value, $0.now.voice.using, $0.now.voice.why) = (.off, "old-ear", nil, .unknown) }.window
        },
        SettingsScene("voice-missing") { open(.voice, look: $0, voice: .ended("ear_missing")).window },
        SettingsScene("voice-installing") { look in
            let own = FakeOwn()
            own.installing = .seconds(600)
            let stage = open(.voice, look: look, voice: .ended("ear_missing"), own: own)
            stage.press("下载语音组件")
            stage.wait()
            return stage.window
        },
        SettingsScene("voice-denied") { open(.voice, look: $0, permissions: Permissions(mic: .denied, control: .all, screenRecording: true), voice: .ended("mic_denied")).window },
        SettingsScene("voice-bad-key") { open(.voice, .three, look: $0, voice: .ended("bad_key")).window },
        SettingsScene("voice-live-offline") { open(.voice, .live, look: $0, voice: .ended("offline"), own: proxied()).window },
        SettingsScene("voice-live-certificate") { open(.voice, .live, look: $0, voice: .ended("certificate")).window },
        SettingsScene("voice-trying") { look in
            let stage = open(.voice, .three, look: look)
            (stage.service.steps, stage.service.stuck) = ([.connect, .key], true)
            stage.press("测试")
            stage.wait(0.3)
            return stage.window
        },
        SettingsScene("voice-ok") { tried(.three, FakeSettings.passed(text: "打开日历"), $0) },
        SettingsScene("voice-live-ok") { tried(.live, FakeSettings.passed(text: "打开日历", taskMs: 1240), $0) },
        SettingsScene("voice-wrong") { tried(.three, FakeSettings.passed(ok: false, code: "bad_key"), $0) },
        SettingsScene("voice-unreached") { tried(.three, FakeSettings.passed(ok: false, code: "offline"), $0, own: proxied()) },
        SettingsScene("ear") { sheet(.voice, .three, $0) { $0.picking.list(.ear) } },
        SettingsScene("ear-more") { look in
            sheet(.voice, .three, look) { stage in
                stage.picking.list(.ear)
                stage.wait(0.3)
                stage.press("更多")
            }
        },
        SettingsScene("live") { sheet(.voice, .live, $0) { $0.picking.list(.live) } },
        // 密钥存着，还差一格的
        SettingsScene("live-field") { sheet(.voice, .halfway, $0) { $0.picking.list(.live) } },
    ]

    private static let access: [SettingsScene] = [
        SettingsScene("access") { open(.access, look: $0, permissions: Permissions(mic: .granted, control: .none, screenRecording: true)).window },
        SettingsScene("access-all") { open(.access, look: $0).window },
        SettingsScene("access-new") { open(.access, look: $0, permissions: Permissions(mic: .notAsked, control: .some, screenRecording: false), system: 27, minor: 3).window },
        SettingsScene("access-going") { look in
            let stage = open(.access, look: look, permissions: Permissions(mic: .granted, control: .none, screenRecording: false))
            stage.press("打开系统设置，录屏与系统录音")
            return stage.window
        },
        SettingsScene("access-managed") { open(.access, look: $0, permissions: Permissions(mic: .restricted, control: .all, screenRecording: true), system: 27, minor: 0).window },
        SettingsScene("access-unknown") { open(.access, look: $0, permissions: nil).window },
    ]

    private static let privacy: [SettingsScene] = [
        SettingsScene("privacy") { open(.privacy, .three, look: $0).window },
        SettingsScene("privacy-live") { open(.privacy, .live, look: $0).window },
        SettingsScene("privacy-changed") { look in
            let own = FakeOwn()
            own.installed["com.example.diary"] = "日记"
            return open(.privacy, look: look, own: own) { $0.now.expect(.screenHiddenApps(["com.apple.Passwords", "com.1password.1password", "com.example.diary"])) }.window
        },
        SettingsScene("privacy-none") { look in open(.privacy, look: look) { $0.now.expect(.screenHiddenApps([])) }.window },
    ]

    private static let about: [SettingsScene] = [
        SettingsScene("about") { open(.about, look: $0, updates: FakeUpdates.make()).window },
        SettingsScene("about-nowhere") { open(.about, look: $0).window },
        SettingsScene("about-found") { open(.about, look: $0, updates: FakeUpdates.make(found: "1.2.0")).window },
        SettingsScene("about-latest") { checked(.latest, $0) },
        SettingsScene("about-newer") { checked(.newer("1.2.0"), $0) },
        SettingsScene("about-failed") { checked(.down, $0) },
        SettingsScene("about-licenses") { look in
            let stage = open(.about, look: look)
            stage.press("查看开源许可")
            stage.wait(0.5)
            return stage.window
        },
        SettingsScene("about-reset") { look in
            let stage = open(.about, look: look)
            stage.press("还原所有设置…")
            stage.wait(0.5)
            return stage.window
        },
        SettingsScene("about-reset-secrets") { look in
            let stage = open(.about, look: look) { $0.now.connections[0].from = .secrets }
            stage.press("还原所有设置…")
            stage.wait(0.5)
            return stage.window
        },
        SettingsScene("about-reset-done") { look in
            let stage = open(.about, look: look)
            stage.press("还原所有设置…")
            stage.wait(0.5)
            stage.press("还原")
            stage.wait(0.5)
            return stage.window
        },
    ]

    /// 整扇窗的几种样子。
    private static let around: [SettingsScene] = [
        SettingsScene("needs-access") { open(.general, look: $0, permissions: Permissions(mic: .denied, control: .none, screenRecording: true)).window },
        SettingsScene("muted") { open(.general, look: $0, voice: VoiceStatus(available: true, state: "live", muted: true)).window },
        SettingsScene("waiting") { look in
            let stage = open(.general, look: look)
            stage.settings.hostSaid(.activity(busy: true))
            stage.press("执行时保持屏幕常亮")
            stage.wait(1.2)
            return stage.window
        },
        SettingsScene("held") { look in
            let stage = open(.general, look: look)
            stage.settings.hostChanged(.yielding)
            stage.wait(0.5)
            return stage.window
        },
        SettingsScene("broken") { open(.model, .broken, look: $0).window },
        SettingsScene("broken-refused") { look in
            let stage = open(.general, look: look) { $0.refuse = broken("config.json") }
            stage.press("执行时保持屏幕常亮")
            stage.wait(0.5)
            return stage.window
        },
        SettingsScene("broken-adding") { look in
            sheet(.model, .deepseek, look, change: { $0.refuse = broken("credentials.json") }) { stage in
                fill(stage, "openai")
                stage.wait(0.5)
                stage.press("保存")
            }
        },
    ]

    // MARK: 走到那一步

    /// 这个设置文件写坏了，存不进去。
    private static func broken(_ file: String) -> SettingsClient.Failure { .refused(.settingsBroken, message: "", path: NSHomeDirectory() + "/.config/hammock/" + file) }

    /// 添加这个服务商：等小窗出来、光标进了格子，填上假密钥，按“测试连接”。
    private static func fill(_ stage: Stage, _ vendor: String) {
        stage.picking.connect(vendor, .model)
        stage.wait(0.3)
        stage.filling?.key = "sk-not-a-real-key91bc"
        stage.filling?.tryOut()
    }

    private static func sheet(_ page: SettingsPage, _ sample: SampleStatus, _ look: Look, own: FakeOwn = FakeOwn(), change: (FakeSettings) -> Void = { _ in }, _ go: (Stage) -> Void) -> NSWindow {
        let stage = open(page, sample, look: look, own: own, change: change)
        go(stage)
        stage.wait(0.6)
        return stage.window
    }

    /// 系统里设了代理。
    package static func proxied() -> FakeOwn {
        let own = FakeOwn()
        own.proxy = .manual(url: "http://127.0.0.1:7890", bypass: [])
        return own
    }

    private static func tried(_ sample: SampleStatus, _ result: CheckResult, _ look: Look, own: FakeOwn = FakeOwn()) -> NSWindow {
        let stage = open(.voice, sample, look: look, own: own)
        stage.service.result = result
        stage.press("测试")
        stage.wait(0.4)
        return stage.window
    }

    private static func checked(_ site: FakeUpdates.Site, _ look: Look) -> NSWindow {
        let stage = open(.about, look: look, updates: FakeUpdates.make(site))
        stage.press("检查更新")
        stage.wait(0.8)
        return stage.window
    }

    /// 按下一个组合键，直接送给占着键盘的那个。
    package static func type(_ code: UInt16, _ flags: NSEvent.ModifierFlags, in window: NSWindow) {
        let event = NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: flags, timestamp: 0, windowNumber: window.windowNumber, context: nil, characters: " ", charactersIgnoringModifiers: " ", isARepeat: false, keyCode: code)!
        window.firstResponder?.keyDown(with: event)
        Offscreen.spin(0.1)
    }
}
