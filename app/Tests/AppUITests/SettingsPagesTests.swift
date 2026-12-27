import AppCore
import AppKit
import AppUISamples
import Foundation
import ServiceManagement
import Testing
@testable import AppUI

extension Screens {
@Suite("设置的六页")
@MainActor
struct SettingsPagesTests {
    private typealias Stage = SettingsScene.Stage

    // MARK: 通用

    @Test func 录一个新的快捷键() async {
        let stage = await Stage.ready(.general)
        defer { stage.window.close() }
        await stage.tap("打开输入框")
        #expect(stage.says("请按下组合键，按 Esc 取消"))
        SettingsScene.type(49, .control, in: stage.window)
        await TestWindow.pass(0.05)
        #expect(stage.says("⌃ 空格 已被系统用于切换输入法") && stage.launcher.told.isEmpty, "说清楚为什么，接着等他按")
        stage.service.now.shell.hotkey = "shift+cmd+k" // 外壳换上了
        SettingsScene.type(40, [.command, .shift], in: stage.window)
        await TestWindow.pass(0.1)
        #expect(stage.launcher.told == [ShellPref.hotkey("shift+cmd+k").line])
        #expect(stage.value(of: "打开输入框") == "Shift Command K" && stage.settings.model.complaint == nil)

        await stage.tap("打开输入框")
        SettingsScene.type(53, [], in: stage.window)
        await TestWindow.pass(0.05)
        #expect(stage.control("打开输入框") != nil && stage.launcher.told.count == 1, "Esc 是取消")
        await stage.tap("打开输入框")
        await stage.tap("取消") // 用鼠标的也退得出来
        #expect(stage.control("打开输入框") != nil && stage.launcher.told.count == 1)

        await stage.tap("恢复默认") // 这回外壳没换成：别的应用占着
        await stage.until { stage.settings.model.complaint != nil }
        #expect(stage.launcher.told.last == ShellPref.hotkey(nil).line)
        #expect(stage.settings.model.complaint == .taken(.standard))
        #expect(stage.value(of: "打开输入框") == "Shift Command K", "没换成就照旧写着原来的")
    }

    /// 只用键盘改快捷键的：录好了、取消了，再按 Tab 都接着往下走，不从头来。
    @Test func 录完快捷键焦点还在那儿() async {
        for (code, flags) in [(UInt16(53), NSEvent.ModifierFlags()), (38, [.control, .option])] {
            let stage = await Stage.ready(.general), window = stage.window
            await stage.tab(to: "打开输入框")
            Pretend.press(.space, in: window)
            await stage.until { stage.says("按 Esc 取消") && Finger.focus(in: window) == nil } // 键盘归它了
            stage.service.now.shell.hotkey = code == 53 ? nil : "ctrl+alt+j"
            SettingsScene.type(code, flags, in: window)
            await stage.until { Finger.focus(in: window)?.name == "打开输入框" }
            #expect(Finger.focus(in: window)?.name == "打开输入框")
            Pretend.press(.tab, in: window)
            await TestWindow.pass(0.05)
            #expect(Finger.focus(in: window)?.name == "执行时保持屏幕常亮", "不是侧栏里的“通用”")
            window.close()
        }
    }

    /// 等着他按的时候，他用鼠标去点了别处：不等了，也不把焦点抢回来。
    @Test func 录到一半去点别处不抢焦点() async {
        let stage = await Stage.ready(.general), window = stage.window
        defer { window.close() }
        await stage.tap("打开输入框")
        window.makeFirstResponder(nil)
        await stage.until { !stage.says("按 Esc 取消") }
        await TestWindow.pass(0.1)
        #expect(stage.control("打开输入框") != nil && Finger.focus(in: window)?.name != "打开输入框")
    }

    @Test func 减少动画打开发真关掉发空() async {
        let stage = await Stage.ready(.general)
        defer { stage.window.close() }
        #expect(stage.value(of: "减少动画") == "0")
        stage.service.now.shell.reduceMotion = true
        await stage.tap("减少动画")
        #expect(stage.launcher.told == [#"{"reduceMotion":true,"type":"prefs"}"#])
        #expect(stage.value(of: "减少动画") == "1")
        stage.service.now.shell.reduceMotion = nil
        await stage.tap("减少动画")
        #expect(stage.launcher.told.last == #"{"reduceMotion":null,"type":"prefs"}"#)
        #expect(stage.sets.isEmpty && stage.settings.model.complaint == nil, "不写进设置文件")
    }

    private final class Stubborn: LoginService {
        let status = SMAppService.Status.notRegistered
        func register() throws { throw CocoaError(.featureUnsupported) }
        func unregister() throws {}
    }

    @Test func 登录时启动() async {
        let login = FakeLogin(), stage = await Stage.ready(.general, login: login)
        await stage.tap("登录时启动")
        #expect(login.status == .enabled && stage.value(of: "登录时启动") == "1")
        await stage.tap("登录时启动")
        #expect(login.status == .notRegistered)
        stage.window.close()

        login.status = .requiresApproval
        let refused = await Stage.ready(.general, login: login)
        #expect(refused.says("已在系统设置中关闭"))
        await refused.tap("打开系统设置")
        #expect(refused.own.did == ["openLoginItems"], "他自己关掉的，只能去系统设置里开")
        refused.window.close()

        let failed = await Stage.ready(.general, login: Stubborn())
        await failed.tap("登录时启动")
        #expect(failed.value(of: "登录时启动") == "0" && failed.settings.model.complaint == .login)
        failed.window.close()
    }

    @Test func 默认搜索引擎() async {
        let stage = await Stage.ready(.general), window = stage.window
        defer { window.close() }
        Finger.choose("百度", from: "默认搜索引擎", in: window)
        await TestWindow.pass(0.1)
        #expect(stage.value(of: "默认搜索引擎") == "百度")
        Finger.choose("必应", from: "默认搜索引擎", in: window)
        await TestWindow.pass(0.1)
        Finger.choose("自定义…", from: "默认搜索引擎", in: window)
        await TestWindow.pass(0.4)
        #expect(stage.control("保存")?.enabled == false && !stage.says("应为") && !stage.says("应以"), "还没填，先不说哪儿不对")
        Pretend.write("search.example.com", in: window)
        #expect(stage.says("网址应以 https:// 开头"))
        (window.firstResponder as? NSTextView)?.selectAll(nil)
        Pretend.write("https://search.example.com/?q=", in: window)
        #expect(stage.control("保存")?.enabled == false && stage.says("请用 %s 代替搜索词"))
        Pretend.write("%s", in: window)
        await stage.tap("保存")
        #expect(stage.sets == [#"screenSearchUrl(Optional("https://www.baidu.com/s?wd=%s"))"#, "screenSearchUrl(nil)", #"screenSearchUrl(Optional("https://search.example.com/?q=%s"))"#])
        #expect(stage.value(of: "默认搜索引擎") == "search.example.com")
    }

    @Test func 环境变量定住的只能看() async {
        let stage = await Stage.ready(.general, .environment)
        #expect(stage.control("执行时保持屏幕常亮")?.enabled == false && stage.says(Wording.fixedByEnvironment))
        #expect(stage.control("减少动画")?.enabled == true)
        stage.settings.around.page = .model
        await TestWindow.pass(0.1)
        #expect(stage.control("主模型")?.enabled == false && stage.control("视觉模型")?.enabled == true)
        #expect(stage.says("经 gateway.example  ••••91bc（环境变量）"), "发到哪儿、密钥写在哪儿")
        stage.window.close()
    }

    // MARK: 模型

    @Test func 能用的摊开没密钥的收着() async {
        let stage = await Stage.ready(.model), window = stage.window
        defer { window.close() }
        let menu = Finger.choose("", from: "视觉模型", in: window), held = menu.firstIndex(of: "添加密钥后可用")!
        #expect(menu.first == "关闭" && menu.last == "添加服务商…")
        #expect(menu.firstIndex(of: "DeepSeek Flash")! < held && menu.firstIndex(of: "OpenAI")! > held)
        #expect(menu.firstIndex(of: "更多模型…")! < held && menu.count { $0 == "更多模型…" } == 1, "连着的才问得到还有哪些")
        #expect(!Finger.choose("", from: "主模型", in: window).contains("关闭"), "主模型不能没有")
        Finger.choose("GPT-6.1 Terra", from: "视觉模型", in: window)
        await TestWindow.pass(0.1)
        #expect(stage.filling?.vendor == "openai" && stage.sets.isEmpty, "没密钥的，在原地填")
    }

    /// 我想换个模型，三种情形各走一遍：从打开这一页，到真的换好。
    @Test func 换个模型_有密钥的挑了就换() async {
        let stage = await Stage.ready(.model, .three)
        defer { stage.window.close() }
        Finger.choose("GPT-6.1 Terra", from: "主模型", in: stage.window)
        await stage.until { !stage.sets.isEmpty }
        #expect(stage.sets == [#"screenProfile(Optional("gpt-6.1-terra"))"#] && stage.value(of: "主模型") == "GPT-6.1 Terra")
        #expect(stage.picking.slip == nil && !stage.launcher.told.contains("guideAgain"))
    }

    @Test func 换个模型_没密钥的填完就换() async {
        let stage = await Stage.ready(.model)
        defer { stage.window.close() }
        Finger.choose("Claude Haiku 5.5", from: "主模型", in: stage.window)
        await stage.write("sk-not-a-real-key-0005", into: "API 密钥")
        #expect(stage.says("添加 Anthropic") && stage.value(of: "模型") == "Claude Haiku 5.5", "刚才挑的那个已经摆好了")
        await stage.tap("保存")
        await stage.until { stage.service.now.roles.hands.value != nil }
        #expect(stage.service.now.roles.hands.value == "claude-haiku-5-5" && stage.picking.slip == nil)
        #expect(stage.service.asked.contains { $0.hasPrefix("connection.check") }, "存之前测过")
        #expect(stage.value(of: "主模型") == "Claude Haiku 5.5")
    }

    @Test func 换个模型_密钥失效的换一把() async {
        let stage = await Stage.ready(.model, .three)
        defer { stage.window.close() }
        stage.service.result = FakeSettings.passed(ok: false, code: "bad_key")
        await stage.tap("编辑 DeepSeek")
        await TestWindow.pass(0.3)
        await stage.tap("测试连接")
        await stage.until { stage.says("密钥无效") }
        await stage.tap("取消")
        await TestWindow.pass(0.3)
        #expect(stage.says("密钥无效"), "列表里那一行跟着变")
        stage.service.result = FakeSettings.passed()
        await stage.tap("编辑 DeepSeek")
        await stage.until { stage.filling != nil }
        await TestWindow.pass(0.3)
        stage.filling?.key = "sk-not-a-real-key-0009"
        await stage.tap("保存")
        await stage.until { stage.picking.slip == nil }
        await TestWindow.pass(0.2)
        #expect(!stage.says("密钥无效") && stage.says("••••0009") && stage.picking.tried["deepseek"] == .good)
    }

    /// 什么都没设置过：这一页只有一件事可做。添加的头一个服务商就是主模型，不用回头再挑。
    @Test func 换个模型_什么都没有的只有一个按钮() async {
        let stage = await Stage.ready(.model, .fresh)
        defer { stage.window.close() }
        #expect(stage.says("尚未添加服务商") && stage.control("主模型") == nil)
        await stage.tap("添加服务商")
        await TestWindow.pass(0.3)
        await stage.tap("添加 DeepSeek")
        await stage.write("sk-not-a-real-key-0010", into: "API 密钥")
        await stage.tap("保存")
        await stage.until { stage.service.now.roles.hands.value != nil }
        await TestWindow.pass(0.3)
        #expect(stage.service.now.roles.hands.value == "deepseek-flash" && stage.value(of: "主模型") == "DeepSeek Flash" && stage.says("已连接"))
    }

    /// 只添加过语音的服务商：主模型那一行请他选，不摆一个用不了的。
    @Test func 主模型没挑过的写选择模型() async {
        let stage = await Stage.ready(.model, .fresh) { $0.now.connections = SampleStatus.three.status.connections.filter { $0.id == "moss" } }
        defer { stage.window.close() }
        #expect(stage.value(of: "主模型") == "选择模型" && stage.value(of: "视觉模型") == "关闭")
        #expect(!stage.says("缺少密钥"), "他还没挑过，谈不上缺")
    }

    /// 新填的密钥，按“保存”先测一次，通过了接着存；没通过的停在那儿，他说“仍然保存”才存。
    @Test func 保存之前先测一次() async throws {
        for anyway in [false, true] {
            let stage = await Stage.ready(.model)
            defer { stage.window.close() }
            stage.picking.connect("openai", .model)
            await TestWindow.pass(0.4)
            let filling = try #require(stage.filling)
            filling.key = "sk-not-a-real-key-0004"
            stage.service.result = FakeSettings.passed(ok: false, code: "bad_key")
            await stage.tap("保存")
            await stage.until { filling.code == .badKey }
            await TestWindow.pass(0.3)
            #expect(!stage.service.asked.contains { $0.hasPrefix("connection.save") }, "没通过，先不存")
            #expect(stage.says(Trouble(.badKey, who: "OpenAI").line) && stage.control("测试连接") == nil)
            if anyway { await stage.tap("仍然保存") } else {
                stage.service.result = FakeSettings.passed()
                await stage.tap("重试") // 本来就是要存的，通过了接着存
            }
            await stage.until { stage.picking.slip == nil }
            await TestWindow.pass(0.3)
            #expect(stage.settings.model.status?.connections.map(\.id) == ["deepseek", "openai"] && stage.says("••••0004"))
            #expect(stage.says("已连接") != anyway && stage.says("密钥无效") == anyway, "测通过的才写“已连接”；他说仍然保存的，写着刚测出的错")
        }
    }

    /// 没通过也要存的，那一行一直写着刚测出的错，不管中间有没有一次没存上；测通过了才换成“已连接”。
    @Test func 仍然保存的写着刚测出的错() async throws {
        let stage = await Stage.ready(.model)
        defer { stage.window.close() }
        stage.picking.connect("openai", .model)
        await TestWindow.pass(0.4)
        try #require(stage.filling).key = "sk-not-a-real-key-0015"
        stage.service.result = FakeSettings.passed(ok: false, code: "bad_key")
        await stage.tap("保存")
        await stage.until { stage.control("仍然保存") != nil }
        await TestWindow.pass(0.3)
        stage.service.refuse = SettingsClient.Failure.refused(.notSaved, message: "")
        await stage.tap("仍然保存")
        await stage.until { stage.says(Trouble(.notSaved).what) }
        await TestWindow.pass(0.3)
        stage.service.refuse = nil
        await stage.tap("重试")
        await stage.until { stage.picking.slip == nil }
        await TestWindow.pass(0.3)
        #expect(stage.says("••••0015") && stage.says("密钥无效") && !stage.says("已连接") && !stage.says(Trouble(.notSaved).what) && stage.control("编辑 OpenAI") != nil)

        stage.service.result = FakeSettings.passed()
        await stage.tap("编辑 OpenAI")
        await TestWindow.pass(0.3)
        await stage.tap("测试连接")
        await stage.until { stage.says("连接成功") }
        await stage.tap("取消")
        await TestWindow.pass(0.3)
        #expect(stage.says("已连接") && !stage.says("密钥无效"))
    }

    /// 测试通过了、存的时候没存上：再试是再存一次，不再测，也没有“仍然保存”。毛病不在服务商那边，那一行不算它的错。
    @Test func 没存上的重试就是再存() async throws {
        let stage = await Stage.ready(.model)
        defer { stage.window.close() }
        stage.picking.connect("openai", .model)
        await TestWindow.pass(0.4)
        try #require(stage.filling).key = "sk-not-a-real-key-0011"
        stage.service.refuse = SettingsClient.Failure.refused(.notSaved, message: "")
        await stage.tap("保存")
        await stage.until { stage.says(Trouble(.notSaved).what) }
        await TestWindow.pass(0.3)
        #expect(stage.says(Trouble(.notSaved).what) && stage.control("仍然保存") == nil && stage.control("测试连接") == nil && stage.control("重试")?.enabled == true)
        #expect(stage.picking.tried["openai"] == nil)
        stage.service.refuse = nil
        await stage.tap("重试")
        await stage.until { stage.picking.slip == nil }
        #expect(stage.settings.model.status?.connections.map(\.id) == ["deepseek", "openai"] && stage.picking.tried["openai"] == .good)
        #expect(stage.service.asked.count { $0.hasPrefix("connection.check") } == 1, "只测过一次")
    }

    @Test func 测试连接只测不存() async throws {
        let stage = await Stage.ready(.model)
        defer { stage.window.close() }
        stage.picking.connect("openai", .model)
        await TestWindow.pass(0.4)
        #expect(stage.control("测试连接")?.enabled == false && stage.control("保存")?.enabled == false && stage.says("测试会消耗少量额度"))
        try #require(stage.filling).key = "sk-not-a-real-key-0011"
        await stage.tap("测试连接")
        await stage.until { stage.says("连接成功，0.6 秒") }
        #expect(stage.says("连接成功，0.6 秒") && !stage.service.asked.contains { $0.hasPrefix("connection.save") })
        let checks = stage.service.asked.count { $0.hasPrefix("connection.check") }
        await stage.tap("保存")
        await stage.until { stage.picking.slip == nil }
        #expect(stage.service.asked.count { $0.hasPrefix("connection.check") } == checks, "刚测过的不再测一遍")
    }

    /// 从“更多模型…”进来的：正在问、问到几个、没问到，都写出来。
    @Test func 更多模型问来了给他挑() async {
        let stage = await Stage.ready(.model), window = stage.window
        defer { window.close() }
        stage.service.remote = FakeSettings.remote([("deepseek-flash", true), ("deepseek-next", true), ("deepseek-text", false)])
        Finger.choose("更多模型…", from: "主模型", in: window)
        await stage.until { stage.says("找到 3 个模型") }
        #expect(stage.says("编辑 DeepSeek") && stage.says("找到 3 个模型"))
        let menu = Finger.choose("deepseek-next", from: "模型", in: window)
        #expect(menu.contains("不支持图像") && menu.contains("deepseek-text"), "看不了图的收到一边，不藏起来")
        await stage.tap("保存")
        await stage.until { stage.service.now.roles.hands.value == "m_1" }
        #expect(stage.service.now.roles.hands.value == "m_1" && stage.picking.slip == nil)

        stage.service.failure = SettingsClient.Failure.refused(.offline, message: "")
        stage.picking.more(of: stage.service.now.connections[0], for: .hands)
        await stage.until { stage.says("无法连接 DeepSeek") }
        stage.service.failure = nil
        await stage.tap("重试")
        await stage.until { stage.says("找到 3 个模型") }
        #expect(stage.says("找到 3 个模型"), "重试是再问一次有哪些，不是去测试")
    }

    @Test func 每个服务商写着连的是哪儿哪把密钥() async {
        for (sample, lines) in [(SampleStatus.three, ["••••4f2a", "••••91bc", "••••07de"]), (.own, ["••••77aa", "localhost:11434"])] {
            let stage = await Stage.ready(.model, sample)
            for line in lines { #expect(stage.says(line), "\(sample) 里没有“\(line)”") }
            #expect(!stage.says("已连接"), "只是存着密钥，还没测过")
            stage.window.close()
        }
    }

    /// 测出来怎么样，写到关窗为止：再打开就不写了，只有名字和密钥。
    @Test(arguments: ["已连接", "密钥无效"]) func 测出来怎么样写到关窗为止(status: String) async {
        let stage = await Stage.ready(.model, .three), good = status == "已连接"
        if !good { stage.service.result = FakeSettings.passed(ok: false, code: "bad_key") }
        func rows(_ window: NSWindow) -> Int { Reader.read(window).count { $0.value == status } }
        await stage.tap("编辑 DeepSeek")
        await TestWindow.pass(0.3)
        await stage.tap("测试连接")
        await stage.until { stage.says(good ? "连接成功" : status) }
        await stage.tap("取消")
        await TestWindow.pass(0.3)
        #expect(rows(stage.window) == 1, "只有测过的那一个")
        stage.window.close()
        let again = stage.settings.make()
        defer { again.close() }
        again.contentView?.layoutSubtreeIfNeeded()
        await TestWindow.wait { Reader.read(again).contains { $0.value.contains("••••4f2a") } }
        #expect(Reader.read(again).contains { $0.value.contains("••••4f2a") } && rows(again) == 0)
    }

    /// 列表里存着密钥的写“已添加”：能不能用没测过。本机识别不用密钥，不写。
    @Test func 列表里存着密钥的写已添加() async {
        func added(_ page: SettingsPage, _ sample: SampleStatus, _ kind: ModelKind) async -> (Int, SettingsScene.Stage) {
            let stage = await Stage.ready(page, sample)
            stage.picking.list(kind)
            await TestWindow.pass(0.4)
            #expect(!stage.says("已连接"))
            return (Reader.read(stage.window).count { $0.value == "已添加" }, stage)
        }
        let (models, first) = await added(.model, .three, .model)
        #expect(models == 2 && first.control("添加 Anthropic") != nil && first.control("添加 OpenAI") == nil)
        first.window.close()
        let (ears, second) = await added(.voice, .three, .ear)
        #expect(ears == 1 && second.control("使用 OpenAI") != nil && second.control("使用本机识别") != nil && second.says("正在使用"))
        second.window.close()
        // 密钥存着、差一格的：填那一格
        let (lives, third) = await added(.voice, .halfway, .live)
        #expect(lives >= 1 && third.control("填写千问 Live") != nil && third.control("添加千问 Live") == nil)
        third.window.close()
    }

    /// 语音那边正报着的错，那个服务商的一行也写着，不能还说“已连接”。
    @Test func 语音报的错服务商那一行也写() async {
        let stage = await Stage.ready(.model, .three, voice: .ended("no_money"))
        #expect(stage.says("MOSS 额度已用尽"))
        stage.window.close()
        let other = await Stage.ready(.model, .three, voice: .ended("audio"))
        #expect(!other.says("MOSS \(Trouble(voice: "audio").what)") && !other.says("MOSS 额度已用尽") && other.says("••••07de"), "麦克风、音频的事和服务商没有关系")
        other.window.close()
    }

    /// 测的和报上来的，谁新照谁写。
    @Test func 测过以后又报错的照后来的写() async {
        let stage = await Stage.ready(.model, .three, voice: .ended("bad_key"))
        defer { stage.window.close() }
        func test() async {
            await stage.tap("编辑 MOSS")
            await TestWindow.pass(0.3)
            await stage.tap("测试连接")
            await stage.until { stage.says("识别为") || stage.says("连接成功") }
            await stage.tap("取消")
            await TestWindow.pass(0.3)
        }
        #expect(stage.says("密钥无效") && !stage.says("已连接"))
        await test()
        #expect(stage.says("已连接"), "测的比先前报的新")
        stage.settings.hostSaid(.voice(.ended("no_money")))
        await stage.until { stage.says("额度已用尽") }
        #expect(Reader.read(stage.window).contains { $0.value == "MOSS 额度已用尽" } && !stage.says("已连接"))
        stage.settings.hostSaid(.voice(.ended("audio")))
        await test()
        stage.settings.hostSaid(.voice(.ended("mic_denied")))
        await TestWindow.pass(0.1)
        #expect(stage.says("已连接"), "麦克风的事不碍着它")
    }

    @Test func 网络那两个开关走不通的不让开() async {
        let own = FakeOwn()
        own.proxy = .automatic
        let stage = await Stage.ready(.model, .fresh, own: own)
        #expect(stage.control(Wording.proxy)?.enabled == false && stage.says("不支持“自动代理配置”"))
        #expect(stage.says("公司网络或代理可能会读取通信内容"), "开了会怎样，写在前头")
        await stage.tap(Wording.certificates)
        #expect(stage.sets == ["systemCertificates(Optional(true))"])
        stage.window.close()

        own.proxy = .manual(url: "http://127.0.0.1:7890", bypass: [])
        let proxied = await Stage.ready(.model, .fresh, own: own)
        #expect(proxied.says("127.0.0.1:7890"))
        await proxied.tap(Wording.proxy)
        #expect(proxied.sets == ["systemProxy(Optional(true))"])
        proxied.window.close()
    }

    /// 连不上多半是要走代理：就在小窗里替他打开，不用退出去找，填好的密钥也还在。
    @Test func 连不上就地打开代理再试() async throws {
        let stage = await Stage.ready(.model, own: SettingsScene.proxied())
        defer { stage.window.close() }
        stage.picking.connect("openai", .model)
        await TestWindow.pass(0.4)
        let filling = try #require(stage.filling)
        filling.key = "sk-not-a-real-key-0001"
        stage.service.result = FakeSettings.passed(ok: false, code: "offline")
        filling.tryOut()
        await stage.until { filling.code == .offline }
        stage.service.result = FakeSettings.passed()
        await stage.tap("\(Wording.proxy)并重试")
        await stage.until { filling.passed != nil }
        #expect(stage.sets == ["systemProxy(Optional(true))"] && filling.passed != nil && filling.key == "sk-not-a-real-key-0001")
    }

    /// 自己填地址的没有网页可回，说他手边做得到的。
    @Test func 自定义服务商不行时说得贴切() async throws {
        let stage = await Stage.ready(.model, own: SettingsScene.proxied())
        defer { stage.window.close() }
        stage.picking.connect("compatible", .model)
        let filling = try #require(stage.filling)
        func trying(_ address: String, key: String = "", gives code: String) async -> Trouble? {
            (filling.name, filling.baseUrl, filling.key, filling.model) = ("机房那台", address, key, "eyes-7b")
            stage.service.result = FakeSettings.passed(ok: false, code: code)
            filling.tryOut()
            await stage.until { filling.code != nil }
            if case .failed(let trouble) = filling.phase { return trouble } else { return nil }
        }
        #expect(await trying("http://localhost:11434/v1", gives: "bad_key")?.line == "此服务需要 API 密钥。输入密钥后重试", "没填，那边说不对")
        #expect(filling.code == .noKey)
        #expect(await trying("http://localhost:11434/v1", key: "not-a-real-key-0001", gives: "bad_key")?.line == "密钥无效。检查密钥是否完整")
        #expect(await trying("http://localhost:11434/v1", gives: "offline")?.line == "无法连接机房那台。检查服务是否运行，地址是否正确")
        await TestWindow.pass(0.1)
        #expect(stage.control("\(Wording.proxy)并重试") == nil, "就在这台 Mac 上，和代理没有关系")
        _ = await trying("https://models.example.com/v1", gives: "offline")
        await stage.until { stage.control("\(Wording.proxy)并重试") != nil }
        #expect(stage.control("\(Wording.proxy)并重试") != nil)
    }

    /// 自己填地址的：示例按种类给，就在这台 Mac 上跑着的不说要花钱。
    @Test func 自己填地址的说法跟着种类走() async throws {
        let stage = await Stage.ready(.voice)
        defer { stage.window.close() }
        for kind in ModelKind.allCases {
            stage.picking.connect("compatible", kind)
            await TestWindow.pass(0.4)
            let filling = try #require(stage.filling)
            #expect(stage.says("https://example.com/v1") == (kind != .model) && stage.says("添加自定义服务商"), "Ollama 的地址做不了语音")
            #expect(stage.says("测试会消耗少量额度"))
            filling.baseUrl = "http://localhost:11434/v1"
            await TestWindow.pass(0.05)
            #expect(!stage.says("测试会消耗少量额度"))
            stage.picking.close()
        }
    }

    // MARK: 念给读屏听

    /// 只听读屏的：试得怎么样、这个组合能不能用、有没有新版本，不用自己一项项摸过去找。
    @Test func 做得怎么样都念出来() async {
        var said: [String] = []
        let before = Aloud.say
        Aloud.say = { said.append($0) }
        defer { Aloud.say = before }

        var stage = await Stage.ready(.voice, .three)
        stage.service.result = FakeSettings.passed(text: "打开日历")
        await stage.tap("测试")
        await stage.until { !said.isEmpty }
        #expect(said == ["识别为“打开日历”"], "试着的时候一直在变，不念")
        stage.service.result = FakeSettings.passed(ok: false, code: "bad_key")
        await stage.tap("重新测试")
        await stage.until { said.count == 2 }
        #expect(said.last == Trouble(.badKey, who: "MOSS").line)
        stage.window.close()

        said = []
        stage = await Stage.ready(.voice, .three, voice: .ended("no_money"))
        #expect(said == [Trouble(.noMoney, who: "MOSS").line], "一到这一页就该知道的")
        stage.window.close()

        said = []
        stage = await Stage.ready(.general)
        await stage.tap("打开输入框")
        SettingsScene.type(49, .control, in: stage.window)
        await stage.until { said.count == 2 }
        #expect(said == ["请按下组合键，按 Esc 取消", "⌃ 空格 已被系统用于切换输入法"])
        stage.window.close()

        said = []
        stage = await Stage.ready(.about, updates: FakeUpdates.make(.latest))
        await stage.tap("检查更新")
        await stage.until { !said.isEmpty }
        #expect(said == ["已是最新版本"])
        await stage.tap("还原所有设置…")
        await TestWindow.pass(0.3)
        await stage.tap("还原")
        await stage.until { said.count == 2 }
        #expect(said.last == "已还原所有设置")
        stage.window.close()

        said = []
        stage = await Stage.ready(.about, updates: FakeUpdates.make(.down))
        await stage.tap("检查更新")
        await stage.until { !said.isEmpty }
        #expect(said == [Trouble.updates.line], "只念一遍")
        stage.window.close()
    }

    // MARK: 语音

    @Test func 语音测试放一句给它识别() async throws {
        let stage = await Stage.ready(.voice, .three)
        defer { stage.window.close() }
        stage.service.result = FakeSettings.passed(text: "打开日历")
        #expect(stage.says("测试会消耗少量额度"))
        await stage.tap("测试")
        await stage.until { stage.control("重新测试") != nil }
        let sent = try #require(stage.service.drafts.last)
        #expect(sent.connection == "moss" && sent.key == nil, "用存着的那把密钥")
        #expect(stage.service.asked.last?.hasSuffix("ear moss-live-1.1") == true)
        #expect(stage.says("识别为“打开日历”"))
        stage.service.result = FakeSettings.passed(ok: false, code: "bad_key")
        await stage.tap("重新测试")
        await stage.until { stage.control("更换密钥…") != nil }
        await stage.tap("更换密钥…")
        #expect(stage.filling?.editing?.id == "moss" && stage.filling?.kind == .ear)
    }

    @Test func 服务商写名字也写音频发给谁() async {
        let stage = await Stage.ready(.voice, .three) { ($0.now.voice.value, $0.now.voice.using, $0.now.sees) = ("openai-ear", "openai-ear", Self.heard(by: "OpenAI")) }
        #expect(stage.value(of: "服务商") == "OpenAI" && stage.says("音频会发送给 OpenAI"))
        stage.window.close()

        let own = await Stage.ready(.voice, .own) { service in
            var one = service.now.choices.model.first(where: \.mine)!
            (one.id, one.label, one.model) = ("m_2", "大的那只", "whisper-large-v3")
            service.now.choices.ear.append(one)
            (service.now.voice.value, service.now.voice.using, service.now.sees) = ("m_2", "m_2", Self.heard(by: "本机的"))
        }
        defer { own.window.close() }
        #expect(own.value(of: "服务商") == "本机的" && own.says("音频会发送给本机的"))
        #expect(Reader.read(own.window).contains { $0.name == "模型" && $0.value == "whisper-large-v3" })
    }

    private static func heard(by who: String) -> [SettingsStatus.Seen] {
        try! JSONDecoder().decode([SettingsStatus.Seen].self, from: JSONSerialization.data(withJSONObject: [["who": who, "what": "audio", "when": ["listening"]]]))
    }

    /// 点“服务商”出来的是“选择服务商”，点“模型”出来的是“选择模型”。
    @Test(arguments: [(SampleStatus.three, ModelKind.ear, "服务商"), (.live, .live, "模型")]) func 列表的标题跟着点开它的那一行(sample: SampleStatus, kind: ModelKind, row: String) async {
        let stage = await Stage.ready(.voice, sample)
        defer { stage.window.close() }
        #expect(stage.value(of: row) != nil && !stage.says("选择\(row)"))
        stage.picking.list(kind) // 侧栏里也有一个“模型”，按名字点会点到那儿去
        await stage.until { stage.says("选择\(row)") }
        #expect(stage.says("选择\(row)"))
    }

    @Test func 没密钥的先填才能试() async {
        let stage = await Stage.ready(.voice, .lostKey)
        defer { stage.window.close() }
        #expect(stage.control("测试")?.enabled == false && stage.says("缺少密钥") && stage.says("正在使用本机识别"))
        await stage.tap("添加密钥…")
        #expect(stage.filling?.vendor == "moss")
    }

    /// 密钥填了，差业务空间 ID 的：说差的是这一格，带他去补，不说没有密钥。
    @Test(arguments: [true, false]) func 差一格的说差的是哪一格(live: Bool) async {
        let stage = await Stage.ready(.voice, .halfway, voice: .ended("no_key")) { if !live { ($0.now.voice.mode, $0.now.voice.value, $0.now.voice.using) = (.ear, "qwen-ear", "on-device") } }
        defer { stage.window.close() }
        #expect(stage.says("缺少业务空间 ID") && stage.says("正在使用本机识别") != live, "实时语音没有谁顶着")
        #expect(!stage.says("API 密钥") && !stage.says("缺少密钥") && !stage.says("添加密钥"))
        #expect(stage.control("测试")?.enabled == false)
        await stage.tap("填写…")
        #expect(stage.filling?.vendor == "qwen" && stage.filling?.neededFields.map(\.name) == ["业务空间 ID"])
        await TestWindow.pass(0.3)
        #expect(stage.says("以 llm- 或 ws- 开头"), "长什么样写在格子里")
    }

    /// 网络上的毛病，和添加服务商的小窗里一样，打开一个开关就好的当场给他打开。
    @Test func 语音连不上当场打开开关() async {
        for (code, name, set) in [("offline", Wording.proxy, "systemProxy(Optional(true))"), ("certificate", Wording.certificates, "systemCertificates(Optional(true))")] {
            let stage = await Stage.ready(.voice, .live, voice: .ended(code), own: SettingsScene.proxied())
            await stage.tap("\(name)并重试")
            #expect(stage.sets == [set], "\(code)")
            stage.window.close()
        }
        let bare = await Stage.ready(.voice, .live, voice: .ended("offline"))
        #expect(bare.says("无法连接 Google") && bare.control("\(Wording.proxy)并重试") == nil, "系统里没设代理，打开也没有用")
        bare.window.close()
    }

    @Test func 测试的时候连不上也当场打开() async {
        let stage = await Stage.ready(.voice, .three, own: SettingsScene.proxied())
        defer { stage.window.close() }
        stage.service.result = FakeSettings.passed(ok: false, code: "offline")
        await stage.tap("测试")
        await stage.until { stage.control("\(Wording.proxy)并重试") != nil }
        stage.service.result = FakeSettings.passed(text: "打开日历")
        await stage.tap("\(Wording.proxy)并重试")
        await stage.until { stage.says("识别为“打开日历”") }
        #expect(stage.sets == ["systemProxy(Optional(true))"] && stage.says("识别为“打开日历”"))
    }

    /// 听和说的那一半没起来：不是他设置错了，当场重来一次。
    @Test func 语音没启动的能当场重试() async {
        let stage = await Stage.ready(.voice, voice: VoiceStatus(available: false, state: "off", muted: false))
        defer { stage.window.close() }
        #expect(stage.says(Trouble.noVoice.line))
        await stage.tap("重试")
        #expect(stage.launcher.told == ["restartHost"])
    }

    /// 本机识别也测得了：没有密钥、没有哪个服务商，缺组件的当场下载。
    @Test func 本机识别也能测试() async throws {
        let own = FakeOwn(), stage = await Stage.ready(.voice, own: own)
        defer { stage.window.close() }
        #expect(!stage.says("额度"), "就在这台 Mac 上，不花钱")
        stage.service.result = FakeSettings.passed(text: "打开日历")
        await stage.tap("测试")
        await stage.until { stage.control("重新测试") != nil }
        let sent = try #require(stage.service.drafts.last)
        #expect(sent.vendor == SettingsStatus.onDevice && sent.key == nil && stage.service.asked.last?.contains(" ear ") == true)
        #expect(stage.says("识别为“打开日历”"))
        // 换一种语言，刚才识别得对不算数了
        stage.settings.model.change(.voiceLocale("en-US"))
        await stage.until { stage.control("测试") != nil }
        #expect(stage.control("测试") != nil)
        stage.service.result = FakeSettings.passed(ok: false, code: "ear_missing")
        await stage.tap("测试")
        await stage.until { stage.control("下载语音组件") != nil }
        #expect(stage.says(Trouble(voice: "ear_missing").line))
        await stage.tap("下载语音组件")
        await stage.until { !own.did.isEmpty }
        #expect(own.did == ["installEar en-US"])
        await stage.until { !stage.settings.around.installing }
        await stage.until { !stage.says("缺少语音组件") }
        #expect(!stage.says("缺少语音组件"), "下载好了，刚才那句就不算数了")
        stage.service.failure = SettingsClient.Failure.refused(.badRequest, message: "无法合成测试语音。请重试")
        await stage.tap("测试")
        await stage.until { stage.control("重试") != nil }
        #expect(stage.says("无法合成测试语音。请重试") && !stage.says("修改后重试"), "没有哪一格可改")
    }

    @Test func 缺语音组件的当场下载() async {
        let own = FakeOwn(), stage = await Stage.ready(.voice, voice: .ended("ear_missing"), own: own)
        defer { stage.window.close() }
        await stage.tap("下载语音组件")
        await stage.until { !stage.settings.around.installing }
        #expect(own.did == ["installEar zh-CN"] && stage.launcher.told == ["restartHost"], "下载好了，重启主机去用它")

        own.installing = .seconds(60)
        await stage.tap("下载语音组件")
        #expect(stage.says("正在下载语音组件") && stage.says("42%"), "看得到下载到几成了")
        await stage.tap("停止")
        await stage.until { !stage.settings.around.installing }
        #expect(!stage.settings.around.installing && stage.settings.model.complaint == nil, "他自己停的，不算没做成")

        (own.installing, own.installFails) = (.zero, true)
        await stage.tap("下载语音组件")
        await stage.until { stage.settings.model.complaint != nil }
        #expect(stage.settings.model.complaint == .ear && stage.launcher.told.count == 1)
    }

    @Test func 没有麦克风权限的带他去权限页() async {
        let stage = await Stage.ready(.voice, permissions: Permissions(mic: .denied, control: .all, screenRecording: true), voice: .ended("mic_denied"))
        defer { stage.window.close() }
        await stage.tap("打开“权限”")
        #expect(stage.settings.around.page == .access)
        await stage.tap("打开系统设置，麦克风")
        #expect(stage.outside.opened.map(\.absoluteString) == [PermissionPage.of(.microphone).link])
    }

    @Test func 不出声也收费的说在前头() async throws {
        for free in [true, false] {
            let stage = await Stage.ready(.voice, .live) { service in
                for i in service.now.choices.live.indices { service.now.choices.live[i].textOnly = free }
            }
            #expect(stage.says("关闭后仍按语音计费") != free)
            #expect(stage.says("聆听期间音频持续发送给 Google"))
            if free {
                await stage.tap("语音播报")
                #expect(stage.sets == ["voiceSound(Optional(true))"] && stage.control("语言") == nil)
            }
            stage.window.close()
        }
    }

    @Test func 换一种语言() async {
        let stage = await Stage.ready(.voice)
        defer { stage.window.close() }
        let menu = Finger.choose("粤语（香港）", from: "语言", in: stage.window)
        await TestWindow.pass(0.1)
        #expect(menu.prefix(4) == ["普通话", "粤语（香港）", "国语（台湾）", "英语（美国）"] && menu.contains("更多"))
        #expect(stage.sets == [#"voiceLocale(Optional("zh-HK"))"#] && stage.value(of: "语言") == "粤语（香港）")
    }

    @Test func 写着的名字不在了就说不在了() async {
        let stage = await Stage.ready(.voice) { ($0.now.voice.mode, $0.now.voice.value, $0.now.voice.using, $0.now.voice.why) = (.off, "old-ear", nil, .unknown) }
        defer { stage.window.close() }
        #expect(stage.says(Trouble.gone("old-ear").line))
        #expect(!Reader.read(stage.window).contains { $0.name.hasPrefix("关闭") && $0.selected }, "不能当成他自己选了关闭")
    }

    /// 语音关着也有路可走：输入框怎么打开，写在这儿。
    @Test func 语音关着时写着快捷键() async {
        let stage = await Stage.ready(.voice) { $0.now.expect(.voiceProfile("off")) }
        defer { stage.window.close() }
        #expect(stage.says("打开输入框") && stage.says("⌃⇧ 空格") && stage.control("测试") == nil)
    }

    // MARK: 权限

    @Test(arguments: [(26, 1, "辅助功能"), (27, 0, "设备控制和数据访问"), (27, 3, "系统与 App 保护覆盖")]) func 名字照系统的版本(_ major: Int, _ minor: Int, _ name: String) async {
        let stage = await Stage.ready(.access, permissions: Permissions(mic: .granted, control: .none, screenRecording: true), system: major, minor: minor)
        defer { stage.window.close() }
        #expect(stage.says(name))
        #expect(stage.says("未授权"))
        await stage.tap("打开系统设置，\(name)")
        #expect(stage.outside.opened.map(\.absoluteString) == [PermissionPage.of(.control).link])
        // 有浮条带着；拖不了的，那一行也写着怎么做
        #expect(stage.door.bars.count == 1 && stage.settings.around.granting.tray != nil)
        #expect(stage.says(minor == 3 ? "点按“+”添加应用，再选“绕过系统保护”" : "将应用拖入列表，或点按“+”添加"))
    }

    /// 只授权了几个应用的，再打开一次开关没有用：要先移除，再添加一次。
    @Test func 只授权了几个应用的说怎么改() async {
        let stage = await Stage.ready(.access, permissions: Permissions(mic: .granted, control: .some, screenRecording: true), system: 27, minor: 3)
        defer { stage.window.close() }
        #expect(stage.says("仅部分应用") && stage.says("请移除后重新添加，选择“绕过系统保护”"))
        await stage.tap("打开系统设置，系统与 App 保护覆盖")
        guard case .steps(let steps) = stage.door.bars.first?.scene.way else { Issue.record("该一步一步说"); return }
        #expect(steps == Granting.steps("Hammock", again: true) && steps != Granting.steps("Hammock", again: false))
    }

    @Test func 没问过麦克风的先问() async {
        let stage = await Stage.ready(.access, permissions: Permissions(mic: .notAsked, control: .all, screenRecording: true))
        defer { stage.window.close() }
        stage.outside.permissions?.mic = .granted
        await stage.tap("允许使用麦克风…")
        await stage.until { stage.control("允许使用麦克风…") == nil }
        #expect(stage.own.did == ["askMicrophone"] && stage.outside.opened.isEmpty && stage.control("允许使用麦克风…") == nil)
        await stage.tap("重新运行设置向导…")
        #expect(stage.launcher.told == ["guideAgain"])
    }

    @Test func 问不出来就请他自己去看() async {
        let stage = await Stage.ready(.access, permissions: nil)
        defer { stage.window.close() }
        await stage.until { stage.control("打开系统设置，录屏与系统录音") != nil }
        await stage.tap("打开系统设置，录屏与系统录音")
        #expect(stage.outside.opened.map(\.absoluteString) == [PermissionPage.of(.screenRecording).link] && stage.says("无法检测"))
    }

    // MARK: 隐私

    /// 只照主机算好的说，不从选了谁自己推。
    @Test func 发给谁只照现状里写的() async {
        let sees = #"[{"who": "某一家", "what": "screen", "when": ["always"]}, {"who": "另一家", "what": "audio", "when": ["listening"]}]"#
        let stage = await Stage.ready(.privacy, .three) { $0.now.sees = try! JSONDecoder().decode([SettingsStatus.Seen].self, from: Data(sees.utf8)) }
        let flows = Reader.read(stage.window).flatMap { [$0.name, $0.value] }.filter { $0.hasPrefix("屏幕内容") || $0.hasPrefix("指令内容") || $0.hasPrefix("语音音频") }
        #expect(flows.contains("屏幕内容（整个屏幕，不含隐藏的应用），发送给某一家，听到说话、输入和执行时") && flows.contains("语音音频，发送给另一家，听到说话时"), "一行念完：什么、给谁、什么时候")
        for who in ["DeepSeek", "OpenAI", "MOSS"] { #expect(!flows.contains { $0.contains(who) }, "选着 \(who)，可现状里没说会发给它") }
        stage.window.close()
    }

    @Test func 检查更新也写在那张表里() async {
        func says(_ updates: Updates?, _ on: Bool) async -> Bool {
            let stage = await Stage.ready(.privacy, updates: updates) { $0.now.expect(.checkUpdates(on)) }
            defer { stage.window.close() }
            return stage.says("检查更新（仅查询最新版本），发送给 127.0.0.1")
        }
        let updates = FakeUpdates.make()
        #expect(await says(updates, true))
        #expect(await !says(updates, false), "关了就不去看了")
        #expect(await !says(nil, true), "这一版没处看")
    }

    private func bundle(_ name: String, id: String?) throws -> URL {
        let app = FileManager.default.temporaryDirectory.appendingPathComponent("settings-\(UUID().uuidString)/\(name).app"), contents = app.appendingPathComponent("Contents")
        try FileManager.default.createDirectory(at: contents, withIntermediateDirectories: true)
        try PropertyListSerialization.data(fromPropertyList: id.map { ["CFBundleIdentifier": $0] } ?? [:], format: .xml, options: 0).write(to: contents.appendingPathComponent("Info.plist"))
        return app
    }

    @Test func 隐藏的应用能加能删() async throws {
        let own = FakeOwn(), apps = [try bundle("日记", id: "com.example.diary"), try bundle("没名没姓", id: nil), try bundle("密码", id: "com.apple.Passwords")]
        defer { for app in apps { try? FileManager.default.removeItem(at: app.deletingLastPathComponent()) } }
        own.picked = apps
        own.installed["com.example.diary"] = "日记"
        let stage = await Stage.ready(.privacy, own: own), before = stage.service.now.settings.screenHiddenApps.using
        defer { stage.window.close() }
        #expect(stage.control("恢复默认") == nil, "没改过就不出")
        #expect(stage.says("未安装"), "名单里自带的，没装的标一声")
        await stage.tap("添加应用…")
        await stage.until { stage.service.now.settings.screenHiddenApps.using != before }
        #expect(own.did == ["chooseApps"] && stage.service.now.settings.screenHiddenApps.using == before + ["com.example.diary"], "已经在里面的不重复")
        await TestWindow.pass(0.1)
        await stage.tap("移除日记")
        #expect(stage.service.now.settings.screenHiddenApps.using == before)
        await stage.tap("恢复默认")
        #expect(stage.sets.last == "screenHiddenApps(nil)")

        own.picked = [apps[1]]
        await stage.tap("添加应用…")
        await stage.until { stage.settings.model.complaint != nil }
        #expect(stage.settings.model.complaint == .nameless("没名没姓") && stage.sets.count == 3)
    }

    // MARK: 关于

    @Test func 检查更新() async {
        let stage = await Stage.ready(.about, updates: FakeUpdates.make(.newer("1.2.0")))
        await stage.tap("检查更新")
        await stage.until { stage.control("下载…") != nil }
        await stage.tap("下载…")
        #expect(stage.says("新版本 1.2.0") && stage.outside.opened.first?.path.hasSuffix("/releases/latest") == true)
        stage.window.close()

        for (site, says) in [(FakeUpdates.Site.latest, "已是最新版本"), (.down, Trouble.updates.line)] {
            let stage = await Stage.ready(.about, updates: FakeUpdates.make(site))
            await stage.tap("检查更新")
            await stage.until { stage.says(says) }
            #expect(stage.says(says) && stage.control(says == Trouble.updates.line ? "重试" : "检查更新") != nil)
            stage.window.close()
        }
        let nowhere = await Stage.ready(.about)
        #expect(nowhere.control("检查更新") == nil && nowhere.control("自动检查更新") == nil && nowhere.says("版本 1.0.0"), "没有写在哪儿发布的，不摆一个没用的按钮")
        nowhere.window.close()
    }

    @Test func 还原所有设置() async {
        let login = FakeLogin()
        login.status = .enabled
        let stage = await Stage.ready(.about, login: login) { ($0.now.shell.hotkey, $0.now.shell.reduceMotion) = ("cmd+shift+k", true) }
        defer { stage.window.close() }
        await stage.tap("还原所有设置…")
        await TestWindow.pass(0.3)
        for row in ["所有设置，包括隐藏的应用", "服务商和 API 密钥", "移到废纸篓", "系统授权", "保留"] { #expect(stage.says(row), "没写“\(row)”") }
        #expect(!stage.says("secrets.env"), "没写过那个文件的人看不懂")
        #expect(!stage.service.asked.contains { $0.hasPrefix("reset") }, "先说清楚，点了才做")
        await stage.tap("还原")
        await stage.until { stage.says("已还原所有设置") }
        #expect(stage.service.asked.contains(#"reset ["keys", "settings"]"#))
        #expect(stage.launcher.told.contains(ShellPref.hotkey(nil).line) && stage.launcher.told.contains(ShellPref.reduceMotion(false).line), "外壳存着的两样也回到原样")
        #expect(login.status == .notRegistered)
        await stage.tap("运行设置向导")
        #expect(stage.launcher.told.last == "guideAgain")
    }

    @Test func 自己写过密钥的还原时说一声留着它() async {
        let stage = await Stage.ready(.about) { $0.now.connections[0].from = .secrets }
        defer { stage.window.close() }
        await stage.tap("还原所有设置…")
        await TestWindow.pass(0.3)
        #expect(stage.says("secrets.env"))
    }

    @Test func 还原不了就说一声() async {
        let stage = await Stage.ready(.about)
        defer { stage.window.close() }
        await stage.tap("还原所有设置…")
        await TestWindow.pass(0.3)
        stage.service.failure = SettingsClient.Failure.refused(.busy, message: "")
        await stage.tap("还原")
        await stage.until { stage.settings.model.complaint != nil }
        await TestWindow.pass(0.3)
        #expect(stage.control("还原") == nil && stage.settings.model.complaint != nil && stage.launcher.told.isEmpty)
    }
}
}

@Suite("设置里的几句话")
struct SettingsWordsTests {
    @Test func 名字填进句子里中文之间不空() {
        #expect("换成 阿里云百炼 以后".snug == "换成阿里云百炼以后")
        #expect("接上 DeepSeek 以后".snug == "接上 DeepSeek 以后")
        #expect("会发给 DeepSeek、阿里云百炼 和 MOSS".snug == "会发给 DeepSeek、阿里云百炼和 MOSS")
    }

    private func steps(_ all: [CheckStep.Step]) -> [CheckStep] { all.map { try! JSONDecoder().decode(CheckStep.self, from: Data(#"{"step":"\#($0.rawValue)","ok":true}"#.utf8)) } }

    @Test func 测到哪一步写到哪一步() {
        #expect(Wording.trying([], .model) == "正在连接…")
        #expect(Wording.trying(steps([.connect]), .ear) == "正在验证密钥…")
        #expect(Wording.trying(steps([.connect, .key]), .model) == "正在检查图像支持…")
        #expect(Wording.trying(steps([.connect, .key]), .ear) == "正在识别语音…")
        #expect(Wording.trying(steps([.connect, .key, .words]), .live) == "正在等待指令…")
        #expect(Wording.trying(steps([.connect, .key, .vision]), .model).hasSuffix("…"), "最后一步过了、结果还没到")
    }

    @Test func 多发给谁一样一样写() {
        let flows = Wording.each(SampleStatus.live.status.sees + SampleStatus.three.status.sees.filter { $0.who == "OpenAI" })
        #expect(flows.map(\.what) == ["屏幕内容", "指令内容", "语音音频", "执行进度", "屏幕内容", "指令内容"])
        #expect(flows[2].when == "聆听期间持续发送" && flows[2].to == "Google")
        #expect(flows[4].when.hasSuffix("时") && flows[4].when != flows[0].when, "只在有些时候发的，写是什么时候")
    }

    /// 每个代号都有话，自己填地址的也一样；都不会叫人回一个没有的网页去开通、去复制。
    @Test func 自定义服务商的每个代号都有话() {
        for code in SettingsCode.allCases {
            let trouble = Trouble(code, who: "机房那台", own: true)
            #expect(!trouble.what.isEmpty && (trouble.next != nil || code == .cancelled), "\(code)")
            #expect(!trouble.line.contains("开通") && !trouble.line.contains("重新复制"), "\(code)")
        }
        #expect(Trouble(voice: "bad_key", who: "本机的", own: true) == Trouble(.badKey, own: true))
    }

    /// 主机比窗口新，说了一样窗口不认识的：不能当没有。
    @Test func 认不出的也不瞒着() throws {
        var status = SampleStatus.three.status
        status.sees.append(try JSONDecoder().decode(SettingsStatus.Seen.self, from: Data(#"{"who":"MOSS","what":"something-new","when":["listening"]}"#.utf8)))
        let row = try #require(Wording.flows(status).first { $0.what == "其他数据" })
        #expect(row.to == "MOSS" && row.when.contains("无法识别"))
        #expect(Wording.each(status.sees).last == row)
        #expect(!Wording.flows(SampleStatus.three.status).contains { $0.what == "其他数据" })
    }

    @Test func 听哪几种话排好了给他挑() {
        let parts = Spoken.parts(["fr-FR", "en-US", "zh-CN", "ja-JP", "de-DE", "yue-CN"], now: "yue-CN")
        #expect(parts[0].items.map(\.title) == ["普通话", "英语（美国）", "日语（日本）", "粤语"], "现在用的那种总在前面")
        #expect(parts[1].folded && parts[1].items.map(\.id) == ["de-DE", "fr-FR"])
        #expect(Spoken.parts([], now: "ko-KR")[0].items.map(\.id).contains("ko-KR"), "问不出系统支持哪些时也有得挑")
    }

    @MainActor @Test func 许可证从包里读折过的行接回去() throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("licenses-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        for (name, text) in ["node.txt": "甲", "cua-driver.txt": "乙", "another.txt": "丙", "README.md": "不是许可证"] { try Data(text.utf8).write(to: folder.appendingPathComponent(name)) }
        #expect(SettingsOutside.licenses(in: folder).map(\.name) == ["another", "Cua Driver", "Node.js"])
        #expect(SettingsOutside.licenses(in: nil).isEmpty)

        let text = """
        MIT License

        Copyright (c) 2026 Someone With A Rather Long Name, And Many Others Too
        Copyright (c) 2027 Someone Else

        Permission is hereby granted, free of charge, to any person obtaining a copy
        of this software. Some more words.
          1. The first condition runs on for quite a while, so it had to be folded
             right here.
          2. The second.
        """
        #expect(SettingsOutside.License(name: "", text: text).reflowed == """
        MIT License

        Copyright (c) 2026 Someone With A Rather Long Name, And Many Others Too
        Copyright (c) 2027 Someone Else

        Permission is hereby granted, free of charge, to any person obtaining a copy of this software. Some more words.
          1. The first condition runs on for quite a while, so it had to be folded right here.
          2. The second.
        """)
    }
}
