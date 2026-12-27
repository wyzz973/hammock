import AppCore
import AppKit
import AppUISamples
import Testing
@testable import AppUI

/// 到运行循环里去做一件事，这边等它做完。SettingsScene 是一边转运行循环一边等的，测试函数自己占着主线程，直接叫的话别的任务都轮不到。
@MainActor func onRunLoop<Value: Sendable>(_ work: @escaping @MainActor () -> Value) async -> Value {
    await withCheckedContinuation { done in RunLoop.main.perform { done.resume(returning: MainActor.assumeIsolated(work)) } }
}

extension SettingsScene.Stage: CustomTestReflectable {
    /// 断言没过时不把整扇窗都印出来。
    package nonisolated var customTestMirror: Mirror { Mirror(self, children: [:]) }
}

extension SettingsScene.Stage {
    /// 开着的一扇设置窗，键盘在它这儿；菜单不会真的弹出来。
    static func ready(_ page: SettingsPage, _ sample: SampleStatus = .deepseek, permissions: Permissions? = Permissions(mic: .granted, control: .all, screenRecording: true), system: Int = 26, minor: Int = 1, updates: Updates? = nil,
                      login: any LoginService = FakeLogin(), voice: VoiceStatus? = nil, own: FakeOwn = FakeOwn(), change: @escaping (FakeSettings) -> Void = { _ in }) async -> Self {
        Finger.keepMenusShut()
        let stage = await onRunLoop { SettingsScene.open(page, sample, clock: nil, permissions: permissions, system: system, minor: minor, updates: updates, login: login, voice: voice, own: own, change: change) }
        stage.settings.around.tellWaits = [.milliseconds(5), .milliseconds(5)]
        Pretend.front(stage.window)
        await TestWindow.pass(0.05)
        return stage
    }

    /// 等它按得了，按一下。
    func tap(_ name: String) async {
        await until { control(name)?.enabled == true }
        if !Finger.press(name, in: window) { Issue.record("没有能按的“\(name)”") }
        await TestWindow.pass(0.08)
    }

    /// 等到这样为止，最多三秒。
    func until(_ done: () -> Bool) async { await Offscreen.wait(3, done) }

    /// 窗口里写着、念得出这几个字。
    func says(_ words: String) -> Bool { Reader.read(window).contains { $0.name.contains(words) || $0.value.contains(words) || $0.hint.contains(words) } }
    func control(_ name: String) -> Finger.Control? { Finger.controls(in: window).first { $0.name == name } }
    func value(of name: String) -> String? { Reader.read(window).first { $0.name == name && $0.isControl }?.value }

    /// 等光标进了叫这个名字的那一格，打进去。
    func write(_ text: String, into name: String) async {
        await until { window.firstResponder is NSTextView && Finger.focus(in: window)?.name == name }
        Pretend.write(text, in: window)
        await TestWindow.pass(0.05)
    }

    /// 改了哪几项，按先后。
    var sets: [String] { service.asked.filter { $0.hasPrefix("set ") }.map { $0.dropFirst(5).dropLast().replacingOccurrences(of: "AppCore.SettingsChange.", with: "") } }

    /// 按 Tab 走到叫这个名字的那个。
    func tab(to name: String) async {
        for _ in 0..<30 {
            Pretend.press(.tab, in: window)
            if Finger.focus(in: window)?.name == name { return }
        }
        Issue.record("Tab 走不到“\(name)”")
    }
}

extension Screens {
@Suite("设置窗口")
@MainActor
struct SettingsWindowTests {
    // MARK: 键盘和读屏

    /// 每一页、每种小窗各挑一两种样子。
    @Test(arguments: ["general-recording", "model-own", "model-network", "voice-cloud", "voice-live", "voice-missing", "voice-field", "voice-unreached", "voice-down", "access-new", "privacy-changed", "about-found", "add", "add-own", "add-field", "edit-own", "remove", "leaving", "ear-more", "about-licenses", "about-reset", "waiting"])
    func 能按能填的都有名字(_ name: String) async throws {
        let scene = try #require(SettingsScene.all.first { $0.name == name })
        let window = await onRunLoop { scene.make(Look()) }
        defer { window.close() }
        let controls = Finger.controls(in: window)
        #expect(controls.count > 1)
        for one in controls { #expect(!one.name.trimmingCharacters(in: .whitespaces).isEmpty, "\(one.role) \(one.frame)") }
    }

    /// 从头走到尾再回到开头：能按能填的一样不落，走到哪儿焦点都露在外面，读屏也知道。
    @Test(arguments: SettingsPage.allCases) func 只用键盘走得完(_ page: SettingsPage) async {
        let stage = await SettingsScene.Stage.ready(page, .three)
        defer { stage.window.close() }
        let all = Set(Finger.controls(in: stage.window).filter(\.enabled).map(\.name))
        var first: String?, seen: Set<String> = []
        for _ in 0..<30 {
            Pretend.press(.tab, in: stage.window)
            await stage.until { Finger.focus(in: stage.window)?.shown == true } // 在一页里露不出来的地方，要滚一会儿
            guard let stop = Finger.focus(in: stage.window) else { Issue.record("焦点走丢了，前面走过 \(seen)"); break }
            #expect(stop.shown, "\(stop.name) 有焦点，可是看不见")
            if stop.name == first { break }
            first = first ?? stop.name
            seen.formUnion([stop.name] + stop.told)
        }
        #expect(seen == all)
        #expect(first == page.name, "第一站是侧栏里这一页")
    }

    @Test func 只用键盘添加得了服务商() async {
        let stage = await SettingsScene.Stage.ready(.model), window = stage.window
        defer { window.close() }
        await stage.tab(to: "添加服务商…")
        Pretend.press(.space, in: window)
        await TestWindow.pass(0.4)
        #expect(!Finger.controls(in: window).map(\.name).contains("主模型"), "小窗开着，底下的都够不着")
        await stage.tab(to: "添加 OpenAI")
        Pretend.press(.space, in: window)
        await TestWindow.pass(0.4)
        Pretend.write("sk-not-a-real-key-0001", in: window) // 光标一出来就在密钥那一格
        #expect(stage.filling?.key == "sk-not-a-real-key-0001")
        Pretend.press(.enter, in: window) // 回车就是“保存”：先测，通过了接着存
        await stage.until { stage.picking.slip == nil }
        #expect(stage.settings.model.status?.connections.map(\.id) == ["deepseek", "openai"] && stage.picking.tried["openai"] == .good)

        stage.picking.list(.model)
        await TestWindow.pass(0.4)
        Pretend.press(.escape, in: window)
        #expect(stage.picking.slip == nil, "Esc 收起来")
    }

    /// 点底下的按钮开的小窗，光标也要自己进到第一格，不用再点一下。
    @Test func 小窗一开光标就在第一格() async {
        let stage = await SettingsScene.Stage.ready(.model), window = stage.window
        defer { window.close() }
        await stage.tap("添加服务商…")
        for (button, field) in [("添加 OpenAI", "API 密钥"), ("添加自定义", "名称")] {
            await stage.tap(button)
            await stage.until { Finger.focus(in: window)?.name == field }
            #expect(Finger.focus(in: window)?.name == field, "点的是“\(button)”")
            await stage.tap("取消") // 退回列表
        }
        stage.picking.close()
        stage.settings.around.page = .general
        await TestWindow.pass(0.3)
        Finger.choose("自定义…", from: "默认搜索引擎", in: window)
        await stage.until { Finger.focus(in: window)?.name == "网址" }
        #expect(Finger.focus(in: window)?.name == "网址")
    }

    @Test func 焦点走到底下那一页跟着滚() async throws {
        let stage = await SettingsScene.Stage.ready(.model, .three)
        defer { stage.window.close() }
        // 多摆几个服务商，最后一行就在窗口外面
        for i in 1...4 {
            var one = stage.service.now.connections[0]
            (one.id, one.vendor, one.name) = ("c_\(i)", "compatible", "服务 \(i)")
            stage.service.now.connections.append(one)
        }
        await stage.settings.model.load()
        await stage.until { stage.control(Wording.certificates).map { $0.frame.minY < 0 } == true }
        #expect(try #require(stage.control(Wording.certificates)).frame.minY < 0, "一开始在窗口外面")
        await stage.tab(to: Wording.certificates)
        await stage.until { Finger.focus(in: stage.window)?.shown == true }
        #expect(try #require(stage.control(Wording.certificates)).frame.minY > 20, "焦点到了，那一行跟着滚上来")
    }

    /// 接了鼠标的 Mac 缺省是占地方的灰槽，会把卡片挤窄一截。
    @Test func 滚动条叠在内容上() async throws {
        let stage = await SettingsScene.Stage.ready(.model, .three)
        defer { stage.window.close() }
        func scroll(_ view: NSView) -> NSScrollView? { view as? NSScrollView ?? view.subviews.lazy.compactMap(scroll).first }
        let page = try #require(scroll(stage.window.contentView!))
        #expect(page.scrollerStyle == .overlay)
        page.scrollerStyle = .legacy // 内容一变，SwiftUI 会照系统的缺省改回去
        #expect(page.scrollerStyle == .overlay)
    }

    // MARK: 整扇窗

    @Test func 读不出设置时日志和还原还够得着() async {
        let stage = await SettingsScene.Stage.ready(.general) { $0.failure = SettingsClient.Failure.broken("起不来") }
        defer { stage.window.close() }
        await stage.tap("打开日志")
        #expect(stage.launcher.told == ["showLog"])
        stage.settings.around.page = .about
        await TestWindow.pass(0.1)
        #expect(stage.control("还原所有设置…") != nil && stage.control("打开日志") != nil)
        stage.settings.around.page = .access
        await TestWindow.pass(0.1)
        #expect(stage.says("录屏与系统录音"))
        stage.settings.around.page = .general
        await TestWindow.pass(0.1)
        stage.service.failure = nil
        await stage.tap("重试")
        #expect(stage.control("打开输入框") != nil)
    }

    /// 左下角那两行：有事要他处理的，是个按钮，点了就到那一页；没事的不能点，也不装成能点的样子。
    @Test func 左下角有事要处理的点得动() async {
        let stage = await SettingsScene.Stage.ready(.general, permissions: Permissions(mic: .granted, control: .none, screenRecording: true), voice: VoiceStatus(available: true, state: "live", muted: false))
        await stage.tap("需要授权，辅助功能")
        #expect(stage.settings.around.page == .access)
        stage.window.close()

        let bare = await SettingsScene.Stage.ready(.general, .fresh, voice: VoiceStatus(available: true, state: "live", muted: false))
        await bare.tap("未连接模型，正在聆听")
        #expect(bare.settings.around.page == .model && bare.control("添加服务商") != nil)
        bare.window.close()

        let fine = await SettingsScene.Stage.ready(.general, voice: VoiceStatus(available: true, state: "live", muted: false))
        #expect(fine.says("正在聆听") && !Finger.controls(in: fine.window).contains { $0.name.contains("正在聆听") })
        fine.window.close()
    }

    @Test func 设置文件坏了每一页顶上都说() async {
        let stage = await SettingsScene.Stage.ready(.general, .broken)
        defer { stage.window.close() }
        for page in [SettingsPage.general, .privacy] {
            stage.settings.around.page = page
            await TestWindow.pass(0.1)
            #expect(stage.says("正在使用上次的备份") && stage.says("已保存的密钥不可用") && stage.says("修复或还原之前，无法更改设置"))
        }
        // 顶上那个“还原…”不只是带他过去，问他的小窗也打开了；关掉以后不再自己弹
        await stage.tap("还原…")
        await stage.until { stage.says("还原所有设置？") }
        #expect(stage.settings.around.page == .about && stage.says("还原所有设置？") && !stage.settings.around.resetting)
        #expect(!stage.service.asked.contains { $0.hasPrefix("reset") })
        await stage.tap("取消")
        await stage.until { !stage.says("还原所有设置？") }
        stage.settings.around.page = .general
        await TestWindow.pass(0.1)
        stage.settings.around.page = .about
        await TestWindow.pass(0.2)
        #expect(!stage.says("还原所有设置？"))
    }

    /// 写明是哪个文件，旁边点一下就在访达里指给他：窗口顶上那条、底下冒出来的、添加服务商的小窗里，都一样。
    @Test func 坏的是哪个文件说得出也打得开() async throws {
        func file(_ name: String) -> String { NSHomeDirectory() + "/.config/hammock/" + name }
        let top = await SettingsScene.Stage.ready(.general, .broken)
        defer { top.window.close() }
        #expect(top.says("设置文件已损坏（~/.config/hammock/config.json）") && top.says("密钥文件已损坏（~/.config/hammock/credentials.json）"))
        await top.tap(Wording.reveal)
        #expect(top.door.revealed.map(\.path) == [file("config.json"), file("credentials.json")])
        #expect(top.control("还原…") != nil)

        let bottom = await SettingsScene.Stage.ready(.general) { $0.refuse = SettingsClient.Failure.refused(.settingsBroken, message: "", path: file("config.json")) }
        defer { bottom.window.close() }
        await bottom.tap("执行时保持屏幕常亮")
        await bottom.until { bottom.settings.model.complaint != nil }
        await TestWindow.pass(0.3)
        #expect(bottom.says("文件 ~/.config/hammock/config.json 已损坏，未保存更改。修复该文件，或在“关于”中还原"))
        await bottom.tap(Wording.reveal)
        #expect(bottom.door.revealed.map(\.path) == [file("config.json")])

        let sheet = await SettingsScene.Stage.ready(.model) { $0.refuse = SettingsClient.Failure.refused(.settingsBroken, message: "", path: file("credentials.json")) }
        defer { sheet.window.close() }
        sheet.picking.connect("openai", .model)
        let filling = try #require(sheet.filling)
        filling.key = "sk-not-a-real-key-0003"
        sheet.picking.save(filling)
        await sheet.until { sheet.says("已损坏") }
        #expect(sheet.says("文件 ~/.config/hammock/credentials.json 已损坏，未保存更改"))
        await sheet.tap(Wording.reveal)
        #expect(sheet.door.revealed.map(\.path) == [file("credentials.json")])
    }

    @Test func 正在执行时改的说什么时候生效() async {
        let stage = await SettingsScene.Stage.ready(.general), later = "已保存，当前任务完成后生效"
        defer { stage.window.close() }
        await stage.tap("执行时保持屏幕常亮")
        await stage.until { stage.launcher.told == ["restartHost"] }
        #expect(!stage.says(later), "闲着的时候马上就换了")

        stage.settings.hostSaid(.activity(busy: true))
        await stage.tap("执行时保持屏幕常亮")
        await stage.until { stage.launcher.told.count == 2 }
        await TestWindow.pass(0.1)
        #expect(stage.says(later))
        stage.settings.hostChanged(.starting) // 做完了，正在换
        await TestWindow.pass(0.4)
        #expect(!stage.says(later))
    }

    /// 正问着“会多发给谁”就退出：他没点头，什么都没写过。
    @Test func 正问着就退出什么都没写() async {
        let stage = await SettingsScene.Stage.ready(.model) { service in
            service.now.choices.model = SampleStatus.three.status.choices.model
            service.after = { status, _ in
                status.sees.removeAll { $0.who == "OpenAI" }
                if status.roles.careful.using == "gpt-6.1-terra" { status.sees += SampleStatus.three.status.sees.filter { $0.who == "OpenAI" } }
            }
        }
        stage.picking.pick("gpt-6.1-terra", for: .careful)
        await stage.until { if case .leaving = stage.picking.slip { true } else { false } }
        // 真的用时开着窗的是 show()，会上屏；这里窗口是 make 出来的，自己关
        stage.window.close()
        stage.settings.close()
        await stage.until { stage.service.closed == 1 }
        #expect(stage.sets.isEmpty && stage.service.now.roles.careful.value == nil && !stage.launcher.told.contains("restartHost"))
    }

    @Test func 关窗什么都不留() async throws {
        let own = FakeOwn()
        own.installing = .seconds(60)
        let stage = await SettingsScene.Stage.ready(.voice, voice: .ended("ear_missing"), own: own)
        await stage.tap("下载语音组件")
        #expect(stage.settings.around.installing && own.did == ["installEar zh-CN"])
        stage.picking.connect("openai", .ear)
        let filling = try #require(stage.filling)
        filling.key = "sk-not-a-real-key-0002"
        (stage.service.steps, stage.service.stuck) = ([.connect], true)
        filling.model = "gpt-6.1-ear"
        filling.tryOut()
        await TestWindow.pass(0.1)
        #expect(filling.phase.isBusy)

        stage.window.close()
        await stage.until { stage.service.closed == 1 && !stage.settings.around.installing }
        #expect(filling.key.isEmpty && !filling.phase.isBusy, "填到一半的密钥清掉，正在试的停下")
        #expect(!stage.settings.around.installing && stage.launcher.told.isEmpty, "没下载完，不用重启主机")
        #expect(stage.settings.picking == nil && stage.settings.model.complaint == nil, "他自己关的窗，不算没做成")
        #expect(Offscreen.onScreen == 0)
    }
}
}
