import AppCore
import AppKit
import AppUISamples
import SwiftUI
import Testing
@testable import AppUI

extension Screens {
/// 引导整条路，用假的门走。真的系统设置、麦克风、访达一样都不碰，窗口也不上屏。
@Suite("引导")
@MainActor
struct OnboardingTests {
    private static let agreed = FirstRun.Record(state: .started, consent: .init(at: Date(timeIntervalSince1970: 0)))
    private static let all = Permissions(mic: .granted, control: .all, screenRecording: true)
    private static let none = Permissions(mic: .notAsked, control: .none, screenRecording: false)

    private func stand(_ start: OnboardingFlow.Start = .guide(resume: false), _ sample: SampleStatus = .fresh, permissions: Permissions? = OnboardingTests.none,
                       system: OperatingSystemVersion = OperatingSystemVersion(majorVersion: 26, minorVersion: 1, patchVersion: 0), before: FirstRun.Record? = nil,
                       prepare: @escaping (FakeSettings, FakeDoors) -> Void = { _, _ in }) -> GuideStand {
        Offscreen.prepare()
        return GuideStand(start, sample.status, permissions: permissions, system: system, before: before) { settings, door in
            door.waits = .quick
            prepare(settings, door)
        }
    }

    /// “想”已经过了，停在“听”。
    private func hear(_ sample: SampleStatus = .deepseek, ear: FirstRun.Facts.Ear = .ready, permissions: Permissions? = OnboardingTests.none, prepare: @escaping (FakeSettings, FakeDoors) -> Void = { _, _ in }) async -> GuideStand {
        let it = stand(.guide(resume: false), sample, permissions: permissions, before: Self.agreed) { settings, door in
            door.dictation.ear = ear
            prepare(settings, door)
        }
        await it.start()
        #expect(it.flow.screen == .hear)
        return it
    }

    /// 停在“看”。
    private func see(_ permissions: Permissions? = Permissions(mic: .granted, control: .none, screenRecording: false), system: OperatingSystemVersion = OperatingSystemVersion(majorVersion: 26, minorVersion: 1, patchVersion: 0)) async -> GuideStand {
        let it = stand(.guide(resume: false), .deepseek, permissions: permissions, system: system, before: Self.agreed) { _, door in door.microphone.allowed = .granted }
        await it.start()
        return it
    }

    /// 停在最后一屏，主机好了，正听着。窗口开着（没有上屏），所以让开、回来都记得到。
    private func ready(_ voice: VoiceStatus = OnboardingTests.live, skipped: Set<FirstRun.Step> = [], permissions: Permissions = OnboardingTests.all) async -> (it: GuideStand, flow: OnboardingFlow) {
        var before = Self.agreed
        before.skipped = skipped
        let it = stand(.guide(resume: true), .deepseek, permissions: permissions, before: before)
        it.onboarding.show(resume: true, launcher: it.launcher)
        let flow = it.onboarding.flow!
        await it.until { flow.screen == .ready }
        it.onboarding.hostChanged(.ready)
        it.onboarding.hostSaid(.voice(voice))
        #expect(flow.screen == .ready)
        return (it, flow)
    }

    private static let live = VoiceStatus(available: true, state: "live", muted: false)

    private func sets(_ it: GuideStand) -> [String] { it.settings.asked.filter { $0.hasPrefix("set ") } }

    /// 这扇窗里念得到这句话。
    private func says(_ words: String, in window: NSWindow) -> Bool { Reader.read(window).contains { $0.name.contains(words) || $0.value.contains(words) } }

    // MARK: 整条路

    @Test func 头一次打开从头走到尾() async {
        let it = stand(), flow = it.flow
        #expect(flow.screen == .welcome && flow.given.isEmpty)
        await it.start()
        #expect(flow.screen == .think && flow.caption == "未连接模型" && flow.soft)

        let joining = flow.thinking.joining!
        #expect(joining.chosen == "deepseek" && !joining.page.ready, "没填密钥不能试")
        joining.page.key = "sk-test-not-a-key"
        joining.go()
        await it.until { joining.done != nil }
        #expect(flow.given == [.think] && flow.caption == "已连接", "一接通左边就亮起来，等他看完再往下走")
        #expect(joining.page.key.isEmpty, "存好了，密钥从内存里清掉")
        #expect(it.record.read()?.consent == nil, "还没点头")
        flow.agree()
        #expect(it.record.read()?.consent != nil)
        #expect(sets(it).isEmpty, "缺省用的就是它，不用改设置")

        #expect(flow.screen == .hear)
        #expect(!it.door.microphone.listening && it.door.microphone.asked == 0, "没点之前不碰麦克风")
        flow.hearing.go()
        await it.until { flow.hearing.stage == .heard }
        #expect(sets(it) == ["set \([SettingsChange.voiceProfile("on-device")])"], "选这台 Mac 也要明写下来")
        #expect(flow.given == [.think, .hear] && flow.caption == "正在聆听")
        it.door.microphone.sound(0.8)
        #expect(flow.level == 0.8 && flow.hearing.ears == .clear)
        flow.advance()
        #expect(!it.door.microphone.listening, "走开就不听了")

        #expect(flow.screen == .see)
        flow.openSettings(.screenRecording)
        #expect(it.outside.opened.map(\.absoluteString) == [flow.page(.screenRecording).link])
        #expect(it.door.bars.count == 1)
        it.give(.screenRecording)
        await it.until { flow.given.contains(.see) }
        #expect(it.door.bars[0].closed && flow.tray == nil, "浮条打完勾先收掉，左边再醒")
        #expect(flow.screen == .see && flow.caption == "已授权", "停一会儿让他看见")
        await it.until { flow.screen == .act }

        flow.openSettings(.control)
        it.give(.control)
        #expect(!it.launcher.told.contains("startHost"), "没到最后一步，主机不起")
        await it.until { flow.screen == .ready }
        #expect(flow.given == Set(Gift.allCases) && flow.missing.isEmpty)
        #expect(it.launcher.told.filter { $0 == "startHost" }.count == 1)
        #expect(it.record.read()?.skipped == [] && it.record.read()?.state == .started)
        #expect(Offscreen.onScreen == 0)
    }

    @Test func 只用键盘走得完() async {
        let it = stand(), flow = it.flow, window = it.onboarding.make(flow)
        flow.finish = { [weak window] in window?.close() }
        window.contentView?.layoutSubtreeIfNeeded()
        Pretend.front(window)
        await it.until { flow.known }

        func enter() async {
            await it.pass(0.45) // 等新的一屏进来
            Pretend.press(.enter, in: window)
        }
        await enter()
        await it.until { flow.screen == .think }
        await it.pass(0.45)
        // 头一站是左上角的返回，下一站是那几块，再下一站是密钥
        Pretend.press(.tab, in: window)
        #expect(Finger.focus(in: window)?.name == "返回")
        Pretend.press(.tab, in: window)
        Pretend.press(.right, in: window)
        #expect(flow.thinking.joining?.page.vendor == "openai", "方向键换一家")
        Pretend.press(.left, in: window)
        Pretend.press(.tab, in: window)
        Pretend.write("sk-test-not-a-key", in: window)
        #expect(flow.thinking.joining?.page.key == "sk-test-not-a-key")
        Pretend.press(.enter, in: window)
        await it.until { flow.thinking.joining?.done != nil }
        await enter()
        await it.until { flow.screen == .hear }
        await enter()
        await it.until { flow.hearing.stage == .heard }
        await enter()
        await it.until { flow.screen == .see }
        await enter()
        #expect(it.outside.opened.count == 1, "回车打开系统设置")
        it.give(.screenRecording)
        await it.until { flow.screen == .act }
        await enter()
        it.give(.control)
        await it.until { flow.screen == .ready }
        await enter()
        await it.until { window.contentView == nil }
        #expect(it.launcher.told.last == "finishOnboarding")
        #expect(it.launcher.told.contains("startHost"))
        #expect(Offscreen.onScreen == 0)
    }

    /// Esc 是返回，不是跳过：跳过会记下来，不能一不小心就按到。
    @Test func Esc回上一步跳过要自己点() async {
        let it = await see(), window = it.onboarding.make(it.flow)
        defer { window.close() }
        window.contentView?.layoutSubtreeIfNeeded()
        Pretend.front(window)
        await it.pass(0.2)
        Pretend.press(.escape, in: window)
        #expect(it.flow.screen == .hear && it.record.read()?.skipped == [])
        await it.pass(0.45)
        it.flow.advance()
        #expect(it.flow.screen == .see)
        await it.pass(0.45)
        #expect(Finger.press("跳过", in: window))
        #expect(it.flow.screen == .act)
        #expect(it.record.read()?.skipped == [.see])
    }

    // MARK: 返回

    @Test func 每一屏都回得到上一步第一屏没有() async {
        let (it, flow) = await ready()
        defer { it.onboarding.close() }
        let window = it.outside.presented[0]
        for before in [OnboardingFlow.Screen.act, .see, .hear, .think, .welcome] {
            await it.pass(0.45)
            #expect(Finger.press("返回", in: window), "从 \(flow.screen) 回 \(before)")
            #expect(flow.screen == before && flow.returning)
        }
        await it.pass(0.45)
        #expect(flow.back == nil && !Finger.press("返回", in: window))
        #expect(it.record.read()?.skipped == [] && it.record.read()?.consent != nil, "只是回去看看，什么都没改")

        // 再往下走：哪几样都有了，只用在模型那一屏再点一次头
        flow.go()
        #expect(flow.screen == .think && !flow.returning)
        flow.agree()
        #expect(flow.screen == .ready)

        let move = stand(.move(.diskImage))
        #expect(move.flow.back == nil, "请他挪走的那一屏，没有上一步")
    }

    /// 回来看的时候已经授权了：停在这一屏等他点“继续”，不自己往下走，也不再去问。
    @Test func 回来看授权过的不自己往下走() async {
        let (it, flow) = await ready()
        defer { it.onboarding.close() }
        flow.back?()
        let asked = it.outside.asked
        await it.pass(0.2)
        #expect(flow.screen == .act && flow.caption == "已授权" && it.outside.asked == asked)
        flow.back?()
        await it.pass(0.2)
        #expect(flow.screen == .see && it.outside.asked == asked)
        flow.advance()
        #expect(flow.screen == .ready)
    }

    /// 跳过了又回来的，还没授权：照样问着，授权了自己往下走。
    @Test func 跳过了又回来的还能授权() async {
        let it = await see(), flow = it.flow
        flow.later()
        #expect(flow.screen == .act)
        flow.back?()
        #expect(flow.screen == .see && !flow.given.contains(.see))
        it.give(.screenRecording)
        await it.until { flow.screen == .act }
        #expect(flow.screen == .act && flow.given.contains(.see))
    }

    /// 发给谁可能要变：回到模型那一屏，走的时候再点一次头；换了服务商就关窗的，下次还要问。
    @Test func 回到模型换了服务商要重新点头() async {
        let it = stand(.guide(resume: false), .three, permissions: Self.all, before: Self.agreed), flow = it.flow
        await it.start()
        #expect(flow.screen != .think)
        while flow.screen != .think, let back = flow.back { back() }
        #expect(flow.screen == .think && flow.thinking.listing && it.record.read()?.consent != nil)
        flow.advance()
        #expect(flow.screen == .think, "没点“继续”，走不掉")
        flow.thinking.use("gpt-6.1-terra")
        await it.until { flow.thinking.settled }
        #expect(it.record.read()?.consent == nil)
        flow.agree()
        #expect(flow.screen != .think && it.record.read()?.consent != nil)
    }

    /// 一步里又进去了一层的：先退出这一层，不是回到更前面。
    @Test func 里面那一层先退出来() async {
        let it = stand(.guide(resume: false), .three), flow = it.flow
        await it.start()
        #expect(flow.screen == .think && flow.thinking.listing)
        flow.thinking.another(true)
        #expect(flow.leaf == "think")
        flow.back?()
        #expect(flow.screen == .think && flow.thinking.listing && flow.leaf == "think.held")
        flow.back?()
        #expect(flow.screen == .welcome)

        let two = await hear()
        two.flow.hearing.choose(.cloud)
        two.flow.hearing.go()
        #expect(two.flow.leaf == "hear.joining")
        two.flow.back?()
        #expect(two.flow.screen == .hear && two.flow.hearing.stage == .choosing && two.flow.hearing.way == .cloud)
        two.flow.back?()
        #expect(two.flow.screen == .think)
    }

    /// 设好了又回来看的，没有“跳过”：那是不用语音，会把设好的关掉。
    @Test func 语音设好了再回来没有跳过() async {
        let (it, flow) = await ready()
        defer { it.onboarding.close() }
        let window = it.outside.presented[0]
        while flow.screen != .hear, let back = flow.back { back() }
        await it.pass(0.5)
        #expect(flow.given.contains(.hear) && says("设置语音", in: window) && !says("跳过", in: window))
        flow.hearing.go()
        await it.until { flow.hearing.stage == .heard }
        flow.advance()
        #expect(flow.screen == .ready && sets(it).isEmpty)
    }

    /// 导入过了的，回到第一屏不再问。
    @Test func 导入过了回到第一屏不再问() async {
        let it = old(), flow = it.flow
        await flow.begin()
        flow.go()
        await it.until { flow.screen == .think }
        flow.back?()
        #expect(flow.screen == .welcome && !flow.offering)
        flow.go()
        #expect(flow.screen == .think && it.settings.asked.filter { $0 == "import" }.count == 1)
    }

    /// 底下那几点：设置好的填满，跳过的灰着；念得出走到第几步。
    @Test func 步骤点说得出走到哪儿() async {
        let it = await see(), window = it.onboarding.make(it.flow)
        defer { window.close() }
        window.contentView?.layoutSubtreeIfNeeded()
        await it.pass(0.2)
        #expect(says("第 3 步，共 4 步", in: window))
        it.flow.later()
        await it.pass(0.5)
        #expect(says("第 4 步，共 4 步", in: window))
        it.flow.later()
        await it.pass(0.5)
        #expect(it.flow.screen == .ready && says("已完成 2 步，共 4 步", in: window), "跳过的不算")
    }

    /// 旁白跟着键盘的焦点走。不开旁白的，标题占不到 Tab。
    @Test func 开着旁白时每换一屏先念标题() async {
        for spoken in [true, false] {
            let it = await see(), window = it.onboarding.make(it.flow, look: Look(spoken: spoken))
            defer { window.close() }
            window.contentView?.layoutSubtreeIfNeeded()
            Pretend.front(window)
            func at() -> String? { Reader.read(window).first(where: \.focused).map { $0.name.isEmpty ? $0.value : $0.name } }
            await it.pass(0.3)
            #expect(at() == (spoken ? "允许录制屏幕" : nil))
            it.flow.later()
            await it.pass(0.6)
            #expect(it.flow.screen == .act && at() == (spoken ? "允许控制电脑" : nil))
            it.flow.later()
            await it.pass(0.6)
            #expect(it.flow.screen == .ready && at() == (spoken ? "设置未完成" : nil))
        }
    }

    // MARK: 导入以前的设置

    /// 头一次打开，改名以前的设置还在。
    private func old(_ start: OnboardingFlow.Start = .guide(resume: false), _ sample: SampleStatus = .fresh, permissions: Permissions? = OnboardingTests.none, before: FirstRun.Record? = FirstRun.Record(state: .started), prepare: @escaping (FakeSettings, FakeDoors) -> Void = { _, _ in }) -> GuideStand {
        stand(start, sample, permissions: permissions, before: before) { settings, door in
            settings.now.importable = true
            settings.old.voice.locale = "en-US"
            prepare(settings, door)
        }
    }

    private static let row = "导入已有设置", failed = "导入失败，请重试或取消勾选", start = "开始设置"

    @Test func 有以前的设置缺省先带过来想和听点一下就过() async {
        let it = old(), flow = it.flow
        await flow.begin()
        #expect(flow.screen == .welcome && flow.offered && flow.bringing && !flow.waiting)
        #expect(it.settings.asked == ["status"], "他没点之前不带")

        it.settings.hold = true
        flow.go()
        await it.until { it.settings.held.count == 1 }
        flow.go()
        flow.bring(false)
        #expect(flow.waiting && flow.bringing && flow.screen == .welcome && it.settings.asked == ["status", "import"], "正带着，再点没有用")
        it.settings.hold = false
        it.settings.release()
        await it.until { flow.screen == .think }
        #expect(it.door.dictation.asked == ["zh-CN", "en-US"], "带过来的说另一种话，听写装没装要重新问")

        #expect(flow.screen == .think && flow.thinking.listing && flow.thinking.using == "deepseek-flash" && flow.thinking.settled)
        #expect(it.record.read()?.consent == nil, "会发给谁，还是要他点头")
        flow.agree()
        #expect(flow.screen == .hear && flow.hearing.way == .cloud && flow.hearing.service?.id == "moss-ear")
        flow.hearing.go()
        await it.until { flow.hearing.stage == .heard }
        flow.advance()
        #expect(flow.screen == .see && it.door.microphone.asked == 1, "权限照常从头给")
        #expect(it.settings.drafts.isEmpty && sets(it).isEmpty, "密钥没有重填，设置也没有改")
    }

    @Test func 去掉勾就从头填以后不再问() async {
        let it = old(), flow = it.flow
        await flow.begin()
        flow.bring(false)
        #expect(it.record.read()?.skipped == [], "没点“开始设置”，还不算说了")
        flow.go()
        #expect(flow.screen == .think && flow.thinking.joining != nil && !flow.thinking.listing)
        await it.pass(0.05)
        #expect(it.settings.asked == ["status"] && it.record.read()?.skipped == [.bring])

        let next = old(.guide(resume: true), before: it.record.read())
        await next.flow.begin()
        #expect(!next.flow.offered && next.flow.screen == .think)
    }

    /// 没点过“开始设置”就关了窗、退了应用：再打开是完整的第一屏，等着他点，不是“继续设置”。
    @Test func 没点过开始的再打开还是完整的第一屏() async {
        let it = old(.guide(resume: true)), flow = it.flow, window = it.onboarding.make(flow)
        defer { window.close() }
        window.contentView?.layoutSubtreeIfNeeded()
        await it.until { flow.known }
        await it.pass(0.1)
        #expect(flow.screen == .welcome && flow.offered && flow.bringing && !flow.waiting)
        #expect(says("欢迎使用 Hammock", in: window) && says(Self.row, in: window) && !says("继续设置", in: window))
        #expect(Finger.press(Self.start, in: window))
        await it.until { flow.screen == .think }
        #expect(flow.screen == .think && flow.thinking.listing && it.settings.asked.contains("import"))
    }

    @Test func 重新走的和没得带的都不问() async {
        let again = FirstRun.Record(state: .finished, again: true), started = FirstRun.Record(state: .started)
        for it in [old(before: again), old(.guide(resume: true), before: again), stand(before: started), stand(.guide(resume: true), before: started)] {
            await it.start()
            #expect(!it.flow.offered && it.flow.screen == .think && !it.settings.asked.contains("import"))
        }
    }

    /// 上次已经在“想”那一步点过头的：带过来以后会发给谁可能变了，要重新看一遍；不带的，点过的还算。
    @Test func 带过来的可能换了一家上次点的头不算() async {
        for yes in [true, false] {
            let it = old(.guide(resume: true), .deepseek, before: Self.agreed), flow = it.flow
            await flow.begin()
            #expect(flow.screen == .welcome && flow.offered)
            flow.bring(yes)
            flow.go()
            await it.until { flow.screen != .welcome }
            #expect(flow.screen == (yes ? .think : .hear) && (it.record.read()?.consent == nil) == yes)
        }
    }

    /// 正带着就关了窗：设置带过来了，下次还是要他点头，不能直接用上新的那家。
    @Test func 正带着就关了窗下次还是要他点头() async {
        let it = old(.guide(resume: true), .deepseek, before: Self.agreed), window = it.onboarding.make(it.flow)
        window.contentView?.layoutSubtreeIfNeeded()
        await it.until { it.flow.known }
        it.settings.hold = true
        it.flow.go()
        await it.until { it.settings.held.count == 1 }
        window.close()

        let next = stand(.guide(resume: true), .deepseek, before: it.record.read())
        await next.flow.begin()
        #expect(next.flow.screen == .think && !next.flow.offered)
    }

    @Test func 没带成说一声按钮还是开始再试就成() async {
        let it = old { settings, _ in settings.refuse = SettingsClient.Failure.refused(.notSaved, message: "") }, flow = it.flow, window = it.onboarding.make(flow)
        defer { window.close() }
        window.contentView?.layoutSubtreeIfNeeded()
        var said: [String] = []
        let before = Aloud.say
        Aloud.say = { said.append($0) }
        defer { Aloud.say = before }
        await it.until { flow.known }
        await it.pass(0.1)
        #expect(!says(Self.failed, in: window))
        #expect(Finger.press(Self.start, in: window))
        await it.until { flow.unbrought }
        await it.pass(0.1)
        #expect(flow.screen == .welcome && says(Self.failed, in: window) && said == [Self.failed])
        #expect(Finger.controls(in: window).first { $0.name == Self.start }?.enabled == true)

        Finger.press(Self.row, in: window)
        #expect(!flow.bringing && !flow.unbrought && !says(Self.failed, in: window), "去掉勾，那一句就收走")
        Finger.press(Self.row, in: window)
        it.settings.refuse = nil
        #expect(flow.bringing && Finger.press(Self.start, in: window))
        await it.until { flow.screen == .think }
        #expect(flow.screen == .think && flow.thinking.listing && flow.model.complaint == nil, "带没带成是欢迎那一屏的事，不带到下一屏去说")
    }

    /// 有一份读不懂、没带：如实说一句，他看过了点“继续”才往下走。那一份还在原处，可说过了就不再问。
    @Test(arguments: [(SampleStatus.three, "设置文件已损坏，仅导入了密钥。隐藏的应用需重新添加"), (.fresh, "设置文件已损坏，无法导入")])
    func 没带成的如实说点了继续才走(_ brought: SampleStatus, _ words: String) async {
        let it = old { settings, _ in
            settings.old = brought.status
            settings.old.left = [.init("config.json", .broken)]
            settings.old.importable = true
        }, flow = it.flow, window = it.onboarding.make(flow)
        defer { window.close() }
        window.contentView?.layoutSubtreeIfNeeded()
        var said: [String] = []
        let before = Aloud.say
        Aloud.say = { said.append($0) }
        defer { Aloud.say = before }
        await it.until { flow.known }
        await it.pass(0.1)
        #expect(Finger.press(Self.start, in: window))
        await it.until { says(words, in: window) && !said.isEmpty }
        await it.pass(0.3)
        #expect(says(words, in: window) && said == [words], "\(said)")
        #expect(flow.screen == .welcome && !flow.waiting && it.record.read()?.skipped == [])
        #expect(says(Self.row, in: window) && !says(Self.failed, in: window) && !Finger.controls(in: window).contains { $0.name == Self.start })
        #expect(!Finger.press(Self.row, in: window) && flow.bringing, "带过了，这时候去掉勾也退不回去")

        #expect(Finger.press("继续", in: window))
        await it.until { flow.screen == .think }
        #expect(flow.screen == .think && flow.thinking.listing == (brought == .three))
        #expect(it.settings.asked.filter { $0 == "import" }.count == 1 && it.record.read()?.skipped == [.bring])

        let next = old(.guide(resume: true), before: it.record.read())
        await next.flow.begin()
        #expect(!next.flow.offered && next.flow.screen == .think)
    }

    /// 带是带过来了，回答在路上丢了：再叫他带一次，永远带不成。
    @Test func 其实带过来了的不叫他再来一次() async {
        let it = old { settings, _ in settings.refuse = SettingsClient.Failure.broken("假的") }, flow = it.flow
        await flow.begin()
        it.settings.now = it.settings.old
        flow.go()
        await it.until { flow.screen == .think }
        #expect(flow.screen == .think && flow.thinking.listing && !flow.unbrought)
    }

    @Test func 手快先点了开始也让他看见了再说() async {
        let it = old { settings, door in
            settings.hold = true
            door.dictation.silent = true
        }, flow = it.flow
        async let begun: Void = flow.begin()
        await it.until { it.settings.held.count == 1 }
        flow.go()
        #expect(flow.waiting && !flow.offered)
        it.settings.hold = false
        it.settings.release()
        await it.until { flow.offered }
        #expect(!flow.waiting && flow.screen == .welcome && it.settings.asked == ["status"], "还没问过他，不能替他带")
        // 看见了再点，别的还没问齐也算数
        flow.go()
        #expect(flow.waiting && it.settings.asked == ["status"])
        it.door.dictation.silent = false
        await begun
        await it.until { flow.screen == .think }
        #expect(flow.screen == .think && it.settings.asked == ["status", "import"])
    }

    @Test func 头一回没问出现状再问出来的也回去问他() async {
        let it = old(permissions: Self.all) { settings, _ in settings.failure = SettingsClient.Failure.broken("假的") }, flow = it.flow
        await it.start()
        #expect(flow.screen == .think && !flow.offered && !flow.given.isEmpty)
        it.settings.failure = nil
        flow.retry()
        await it.until { flow.screen == .welcome }
        #expect(flow.screen == .welcome && flow.offered && !flow.waiting && flow.given.isEmpty, "回到第一屏，左边也重新睡着")
        flow.go()
        await it.until { flow.thinking.listing }
        #expect(flow.screen == .think && flow.thinking.listing)
    }

    /// 键盘走到了按空格勾，回车留给“开始设置”；旁白念得出是什么、勾没勾。
    @Test func 只用键盘也勾得上去得掉() async {
        let it = old(), flow = it.flow, window = it.onboarding.make(flow)
        defer { window.close() }
        window.contentView?.layoutSubtreeIfNeeded()
        Pretend.front(window)
        await it.until { flow.known }
        await it.pass(0.45)
        func row() -> Reader.Heard? { Reader.read(window).first { $0.name == Self.row } }
        #expect(row()?.role == "AXCheckBox" && row()?.value == "1" && row()?.focused == false)
        Pretend.press(.tab, in: window)
        #expect(Finger.focus(in: window)?.name == Self.row && Finger.focus(in: window)?.shown == true && row()?.focused == true, "头一站就是它")
        Pretend.press(.space, in: window)
        #expect(!flow.bringing && row()?.value == "0")
        Pretend.press(.space, in: window)
        #expect(flow.bringing && row()?.value == "1")
        Pretend.press(.space, in: window)
        Pretend.press(.enter, in: window)
        #expect(!flow.bringing && flow.screen == .think && it.settings.asked == ["status"], "回车是“开始设置”，不是再勾一下")
    }

    /// 字放到最大，没导入成的那一句也在眼前，不然点了像没点：这一屏东西少，不用滚。
    @Test func 字再大没带成的那句也在眼前() async {
        let it = old { settings, _ in settings.refuse = SettingsClient.Failure.refused(.notSaved, message: "") }, window = it.onboarding.make(it.flow, look: Look(scale: 1.35))
        defer { window.close() }
        window.contentView?.layoutSubtreeIfNeeded()
        await it.until { it.flow.known }
        func page(_ view: NSView) -> NSScrollView? { view as? NSScrollView ?? view.subviews.lazy.compactMap(page).first }
        await it.pass(0.1)
        #expect(window.contentView.flatMap(page) == nil, "没失败时一屏放得下")
        it.flow.go()
        await it.until { it.flow.unbrought }
        await it.pass(0.5)
        #expect(says(Self.failed, in: window) && window.contentView.flatMap(page) == nil)
    }

    // MARK: 从一半接着走

    @Test func 上次走到一半接着来直接到那一步() async {
        let it = stand(.guide(resume: true), .deepseek, permissions: Permissions(mic: .granted, control: .none, screenRecording: true), before: Self.agreed), flow = it.flow
        let window = it.onboarding.make(flow)
        defer { window.close() }
        window.contentView?.layoutSubtreeIfNeeded()
        await it.until { flow.screen == .act }
        #expect(flow.screen == .act, "不用再点开始")
        #expect(flow.given == [.think, .hear, .see])
        #expect(it.door.microphone.asked == 0)
    }

    @Test func 系统重开过应用以后从看那步接着走() async {
        // 录屏给了，系统把应用重开了一次：记录还是“开始了”，现状里已经有录屏
        let it = await see()
        it.flow.openSettings(.screenRecording)
        let again = stand(.guide(resume: true), .deepseek, permissions: Permissions(mic: .granted, control: .none, screenRecording: true), before: it.record.read())
        it.flow.closed()
        #expect(!it.launcher.told.contains("finishOnboarding"), "没走完就关了，下次接着来")
        await again.flow.begin()
        #expect(again.flow.screen == .act)
    }

    @Test func 重新走的那一遍自己关了窗就算了应用退了的下次接着走() async {
        let before = FirstRun.Record(state: .finished, consent: .init(at: Date(timeIntervalSince1970: 0)), again: true)
        for quits in [false, true] {
            let it = stand(.guide(resume: true), .deepseek, permissions: Permissions(mic: .granted, control: .none, screenRecording: true), before: before)
            it.onboarding.show(resume: true, launcher: it.launcher)
            await it.until { it.onboarding.flow?.screen == .act }
            if quits { it.onboarding.close() } else { it.outside.presented.last?.performClose(nil) }
            var after = before
            after.again = quits
            #expect(it.onboarding.flow == nil && it.record.read() == after)
            #expect(!it.launcher.told.contains("finishOnboarding"))
        }

        // 还在请他挪走，引导没开始走，关了不算
        let it = stand(before: before)
        it.onboarding.showMove(.diskImage, launcher: it.launcher)
        it.outside.presented.last?.performClose(nil)
        #expect(it.onboarding.flow == nil && it.record.read() == before)
    }

    @Test func 跳过的和已经给过的都不再问() async {
        let it = stand(.guide(resume: true), .deepseek, permissions: Permissions(mic: .granted, control: .none, screenRecording: true), before: FirstRun.Record(state: .started, skipped: [.act], consent: .init(at: .now)))
        await it.flow.begin()
        #expect(it.flow.screen == .ready)
        it.flow.hostChanged(.ready)
        #expect(it.flow.missing == [.act] && it.flow.caption == "需要授权")
    }

    @Test func 问得久了说一声() async {
        let it = stand(.guide(resume: true)) { settings, _ in settings.hold = true }, window = it.onboarding.make(it.flow)
        defer { window.close() }
        window.contentView?.layoutSubtreeIfNeeded()
        Pretend.front(window)
        await it.pass(0.2)
        #expect(!says("继续设置", in: window) && !says("正在检查…", in: window), "一般眨眼就好，不闪一下")
        await it.pass(0.7)
        #expect(says("继续设置", in: window) && says("正在检查…", in: window))
        it.settings.hold = false
        it.settings.release()
        await it.until { it.flow.screen == .think }
        #expect(it.flow.screen == .think)
    }

    @Test func 现状问不出来能再问一次() async {
        let it = stand { settings, _ in settings.failure = SettingsClient.Failure.broken("假的") }, flow = it.flow, window = it.onboarding.make(flow)
        defer { window.close() }
        window.contentView?.layoutSubtreeIfNeeded()
        await it.start()
        #expect(flow.screen == .think && flow.thinking.joining == nil && flow.model.unreadable != nil)
        await it.pass(0.4)
        #expect(says("无法读取设置，请重试", in: window) && Finger.press("打开日志", in: window) && it.door.logs == 1, "再试也不行的，得有处可看")
        it.settings.failure = nil
        flow.retry()
        #expect(flow.asking)
        await it.until { flow.thinking.joining != nil }
        #expect(flow.thinking.joining != nil && !flow.asking && flow.model.unreadable == nil)
    }

    // MARK: 模型

    /// 格子上只有服务商和模型系列，不标别的；挑了哪个，底下就写发给哪个。
    @Test func 发给谁跟着挑的服务商换() async {
        let it = stand(), flow = it.flow, window = it.onboarding.make(flow)
        defer { window.close() }
        window.contentView?.layoutSubtreeIfNeeded()
        await it.start()
        await it.pass(0.4)
        let names = Finger.controls(in: window).map(\.name)
        #expect(names.contains("DeepSeek") && names.contains { $0.hasPrefix("OpenAI") && $0.hasSuffix("GPT") } && names.contains { $0.hasPrefix("Anthropic") && $0.hasSuffix("Claude") }, "\(names)")
        #expect(!says("验证", in: window))
        #expect(says("屏幕内容和指令会发送给 DeepSeek", in: window) && says("密钥仅保存在本机", in: window))
        flow.thinking.joining!.choose("openai")
        await it.pass(0.4)
        #expect(says("屏幕内容和指令会发送给 OpenAI", in: window) && !says("会发送给 DeepSeek", in: window), "发给谁跟着换")
        flow.thinking.joining!.page.key = "sk-test-not-a-key"
        await it.pass(0.4)
        #expect(says("屏幕内容和指令会发送给 OpenAI", in: window) && says("密钥仅保存在本机", in: window))
    }

    @Test func 已经接好的点一下就过() async {
        let it = stand(.guide(resume: false), .three), flow = it.flow
        await it.start()
        #expect(flow.screen == .think && flow.thinking.listing && flow.caption == "已添加", "存着密钥，这次没测过，不能说已连接")
        #expect(flow.thinking.held.map(\.id) == ["deepseek-flash", "gpt-6.1-terra"], "一家一个：正在用的，或者先推荐的")
        #expect(flow.thinking.using == "deepseek-flash" && flow.thinking.settled)
        flow.thinking.use("gpt-6.1-terra")
        #expect(!flow.thinking.settled, "还没写进去，先不放行")
        await it.until { flow.thinking.settled }
        #expect(sets(it) == ["set \([SettingsChange.screenProfile("gpt-6.1-terra")])"])
        #expect(flow.caption == "已添加")
        flow.agree()
        #expect(flow.screen == .hear)
        #expect(it.settings.drafts.isEmpty, "不用重填密钥")
    }

    @Test func 用着的那家用不了了要他挑() async {
        var status = SampleStatus.three.status
        for n in status.choices.model.indices where status.choices.model[n].connection == "deepseek" { status.choices.model[n].ready = false }
        let it = GuideStand(.guide(resume: false), status)
        await it.start()
        #expect(it.flow.thinking.listing && it.flow.thinking.using == nil && !it.flow.thinking.settled)
        #expect(it.flow.thinking.held.map(\.id) == ["gpt-6.1-terra"])
    }

    @Test func 用哪家被环境变量定死了就不叫他挑() async {
        let it = stand(.guide(resume: false), .environment)
        await it.start()
        let window = it.onboarding.make(it.flow)
        defer { window.close() }
        window.contentView?.layoutSubtreeIfNeeded()
        func says(_ words: String) -> Bool { Reader.read(window).contains { $0.name.contains(words) || $0.value.contains(words) } }
        await it.until { says(Wording.fixedByEnvironment) }
        #expect(says(Wording.fixedByEnvironment) && !says("添加其他服务商"))
        it.flow.thinking.use("deepseek-flash")
        #expect(it.flow.thinking.settled && sets(it).isEmpty)
        it.flow.agree()
        #expect(it.flow.screen == .hear)
    }

    @Test func 另接一家以后用上它() async {
        let it = stand(.guide(resume: false), .deepseek), flow = it.flow
        await it.start()
        flow.thinking.another(true)
        let joining = flow.thinking.joining!
        joining.choose("openai")
        await it.join()
        #expect(joining.done?.name == "OpenAI")
        #expect(sets(it) == ["set \([SettingsChange.screenProfile("gpt-6.1-terra")])"], "接的不是正在用的，要写进设置")
        #expect(flow.caption == "已连接")
        flow.agree()
        #expect(flow.screen == .hear)
        // 回来看：刚才测过的还算数，换成只是存着的就不算
        flow.back?()
        #expect(flow.screen == .think && flow.thinking.listing && flow.caption == "已连接")
        flow.thinking.use("deepseek-flash")
        await it.until { flow.thinking.settled }
        #expect(flow.caption == "已添加")
    }

    @Test func 没试通说清楚改一个字就重来() async {
        let it = stand { settings, _ in settings.result = FakeSettings.passed(ok: false, code: "bad_key") }, flow = it.flow
        await it.start()
        await it.join()
        let joining = flow.thinking.joining!
        #expect(joining.trouble == Trouble(.badKey, who: "DeepSeek") && joining.done == nil && flow.given.isEmpty)
        #expect(it.settings.now.connections.isEmpty, "没通就不存")
        joining.page.key += "x"
        #expect(joining.trouble == nil)
        joining.choose("openai")
        #expect(joining.page.key.isEmpty, "换一家，刚才填的不算了")
    }

    @Test func 连不上时替他打开代理再试() async {
        let it = stand { settings, door in
            settings.result = FakeSettings.passed(ok: false, code: "offline")
            door.proxy = .manual(url: "http://proxy.example:8080", bypass: [])
        }
        await it.start()
        let joining = it.flow.thinking.joining!
        await it.join()
        #expect(joining.remedy?.change == .systemProxy(true) && joining.remedy?.title == "\(Wording.proxy)并重试")
        it.settings.result = FakeSettings.passed()
        joining.goAgain(with: .systemProxy(true))
        await it.until { joining.done != nil }
        #expect(sets(it).first == "set \([SettingsChange.systemProxy(true)])")
        #expect(joining.done != nil && it.settings.drafts.last?.key == "sk-test-not-a-key", "密钥不用再填一遍")
        // 已经开着了，就不再说“打开它”
        it.settings.result = FakeSettings.passed(ok: false, code: "offline")
        joining.choose("openai")
        await it.join()
        #expect(joining.trouble != nil && joining.remedy == nil)
        // 证书也是一样
        it.settings.result = FakeSettings.passed(ok: false, code: "certificate")
        await it.join()
        #expect(joining.remedy?.change == .systemCertificates(true))
    }

    @Test func 系统没配代理的不叫他打开() async {
        let it = stand { settings, _ in settings.result = FakeSettings.passed(ok: false, code: "offline") }
        await it.start()
        await it.join()
        #expect(it.flow.thinking.joining?.remedy == nil)
        #expect(it.flow.thinking.joining?.trouble?.next == "检查网络后重试")
    }

    @Test func 试到一半能取消() async {
        let it = stand { settings, _ in settings.delay = .seconds(0.3) }
        await it.start()
        let joining = it.flow.thinking.joining!
        joining.page.key = "sk-test-not-a-key"
        joining.go()
        await it.until { joining.busy }
        #expect(joining.busy)
        joining.cancel()
        await it.pass(0.05)
        #expect(!joining.busy && joining.trouble == nil && joining.done == nil)
        #expect(joining.page.key == "sk-test-not-a-key", "取消了还能接着试，不用重填")
    }

    @Test func 设置文件坏了不叫他去还原() async {
        let it = await hear { settings, _ in
            settings.now.voice.value = nil
            settings.refuse = SettingsClient.Failure.refused(.settingsBroken, message: "")
        }
        it.flow.hearing.go()
        await it.until { it.flow.hearing.trouble != nil }
        #expect(it.flow.hearing.trouble == Trouble(.settingsBroken).inGuide() && it.flow.hearing.trouble?.next == "修复该文件后重试")
    }

    /// 模型、语音两步里，没存进去、原因是文件坏了的每一处：写明是哪个文件，点一下在访达里指给他。字放到最大要滚才看得全的，自己滚到眼前。
    @Test(arguments: [1, 1.35]) func 设置文件坏了说得出是哪个还能去打开(_ scale: CGFloat) async {
        let file = NSHomeDirectory() + "/.config/hammock/config.json", refuse = SettingsClient.Failure.refused(.settingsBroken, message: "", path: file)
        func check(_ it: GuideStand, _ what: String, _ go: (OnboardingFlow) async -> Void) async {
            let window = it.onboarding.make(it.flow, look: Look(scale: scale))
            defer { window.close() }
            window.contentView?.layoutSubtreeIfNeeded()
            await go(it.flow)
            await it.until { says("已损坏", in: window) }
            await it.pass(scale > 1 ? 0.5 : 0.1)
            #expect(says("文件 ~/.config/hammock/config.json 已损坏，未保存更改。修复该文件后重试", in: window), "\(what)")
            func page(_ view: NSView) -> NSScrollView? { view as? NSScrollView ?? view.subviews.lazy.compactMap(page).first }
            if it.flow.thinking.joining?.sheet == nil, let scroll = window.contentView.flatMap(page), let all = scroll.documentView {
                #expect(scale > 1 && scroll.documentVisibleRect.maxY > all.frame.height - 45, "\(what)：话在最底下，没滚过去")
            }
            #expect(Finger.press(Wording.reveal, in: window) && it.door.revealed.map(\.path) == [file], "\(what)")
        }
        let held = stand(.guide(resume: false), .three) { settings, _ in settings.refuse = refuse }
        await held.start()
        await check(held, "模型：换服务商") { $0.thinking.use("gpt-6.1-terra") }

        let new = stand { settings, _ in settings.refuse = refuse }
        await new.start()
        await check(new, "模型：添加服务商") { _ in await new.join() }

        let sheet = stand { settings, _ in settings.refuse = refuse }
        await sheet.start()
        await check(sheet, "模型：在小窗里添加") { flow in
            flow.thinking.joining?.choose(Joining.others)
            flow.thinking.joining?.sheet?.baseUrl = "http://localhost:11434/v1"
            flow.thinking.joining?.sheet?.model = "qwen3-vl:32b"
            await sheet.join()
        }

        let mac = await hear { settings, _ in (settings.now.voice.value, settings.refuse) = (nil, refuse) }
        await check(mac, "语音：本机识别") { $0.hearing.go() }

        let cloud = await hear { settings, _ in settings.refuse = refuse }
        await check(cloud, "语音：添加服务商") { flow in
            flow.hearing.choose(.cloud)
            flow.hearing.go()
            await cloud.join()
        }
    }

    @Test func 接通了没存上也说() async {
        let it = stand { settings, _ in settings.refuse = SettingsClient.Failure.refused(.notSaved, message: "") }
        await it.start()
        it.flow.thinking.joining!.choose("openai")
        await it.join()
        #expect(it.flow.thinking.joining?.trouble == Trouble(.notSaved) && it.flow.thinking.joining?.done == nil)
        #expect(it.flow.given.isEmpty)
    }

    @Test func 其他那一块开小窗自己填地址() async {
        let remote = try! JSONDecoder().decode([RemoteModel].self, from: Data(#"[{"id":"qwen3:32b","vision":false},{"id":"qwen3-vl:32b","vision":true}]"#.utf8))
        let it = stand { settings, _ in settings.remote = remote }, flow = it.flow
        await it.start()
        let joining = flow.thinking.joining!
        joining.choose(Joining.others)
        let sheet = joining.sheet!
        #expect(sheet.isCompatible && joining.chosen == Joining.others && !sheet.ready)
        #expect(joining.rest.first?.id == Joining.others && joining.rest.contains { $0.id == "zhipu" } && !joining.rest.contains { $0.id == "moss" }, "只会听的不在里面")
        joining.closeSheet()
        #expect(joining.sheet == nil && joining.chosen == "deepseek", "关掉小窗，还在原来那家")

        joining.choose(Joining.others)
        let again = joining.sheet!
        again.baseUrl = "http://localhost:11434/v1"
        #expect(again.canList, "本机的不用密钥")
        again.listModels()
        await it.until { again.offered != nil }
        again.model = "qwen3-vl:32b"
        joining.go()
        await it.until { joining.done != nil }
        #expect(joining.sheet == nil && joining.done?.chosen == Joining.others)
        #expect(sets(it) == ["set \([SettingsChange.screenProfile("m_1")])"])
        flow.agree()
        #expect(flow.screen == .hear)
    }

    /// 语音的示例不能写本机跑模型的那个地址，照着填一定接不上。发给谁照实写，名字还没有，就说是这个服务。
    @Test func 自己填地址时示例按种类给() async {
        let thinking = stand(), hearing = await hear()
        await thinking.start()
        hearing.flow.hearing.choose(.cloud)
        hearing.flow.hearing.join()
        for (it, joining, example, sends) in [(thinking, thinking.flow.thinking.joining!, "http://localhost:11434/v1", "屏幕内容和指令会发送给此服务"), (hearing, hearing.flow.hearing.joining!, "https://…/v1", "音频会发送给此服务")] {
            let window = it.onboarding.make(it.flow)
            defer { window.close() }
            window.contentView?.layoutSubtreeIfNeeded()
            joining.choose(Joining.others)
            await it.pass(0.4)
            #expect(Reader.read(window).first { $0.name == "地址" }?.hint == example)
            #expect(says(sends, in: window))
        }
    }

    // MARK: 语音

    @Test func 点了稍后先存成不听再往下走() async {
        let it = await hear()
        it.flow.later()
        #expect(it.flow.screen == .hear, "还没存好，先不走")
        await it.until { it.flow.screen == .see }
        #expect(sets(it) == ["set \([SettingsChange.voiceProfile("off")])"])
        #expect(it.record.read()?.skipped == [.hear])
        #expect(it.door.microphone.asked == 0)
        #expect(!it.flow.given.contains(.hear), "不听不算有了")
    }

    /// 存不进去是文件的事，不能把他困在这一步。可他说了先不听：主机这一回起来不许开麦，最后一屏也照打字的说。
    @Test(arguments: [SettingsCode.notSaved, .settingsBroken]) func 存不进去也能稍后(_ code: SettingsCode) async {
        let it = await hear { settings, _ in
            settings.now.voice.value = nil
            settings.refuse = SettingsClient.Failure.refused(code, message: "")
        }, flow = it.flow
        flow.later()
        await it.until { flow.screen != .hear }
        #expect(flow.screen == .see && it.record.read()?.skipped == [.hear])
        #expect(!flow.given.contains(.hear) && flow.model.complaint == nil, "不听不算有了；没存上的话不带到下一步去说")
        flow.later()
        flow.later()
        #expect(flow.screen == .ready && it.launcher.told == ["startHost quiet"])
        let window = it.onboarding.make(flow)
        defer { window.close() }
        window.contentView?.layoutSubtreeIfNeeded()
        await it.pass(0.1)
        #expect(says("试试输入", in: window) && says("设置未完成", in: window) && says("未设置：语音、屏幕、控制", in: window))

        // 文件弄好了，回来补上：换一个会听的
        it.settings.refuse = nil
        it.onboarding.hostChanged(.ready)
        flow.hostChanged(.ready)
        flow.fetch(.hear)
        flow.hearing.go()
        await it.until { flow.hearing.stage == .heard }
        flow.advance()
        #expect(flow.screen == .ready && it.launcher.told.last == "restartHost" && !flow.missing.contains(.hear))
    }

    @Test func 没存成就不去要麦克风() async {
        let it = await hear { settings, _ in
            settings.now.voice.value = nil
            settings.refuse = SettingsClient.Failure.refused(.notSaved, message: "")
        }
        it.flow.hearing.go()
        await it.until { it.flow.hearing.trouble != nil }
        await it.pass(0.1)
        #expect(it.flow.screen == .hear && it.flow.hearing.trouble == Trouble(.notSaved) && it.door.microphone.asked == 0)
    }

    @Test func 没装听写先装上再要麦克风() async {
        let it = await hear(ear: .missing), hearing = it.flow.hearing
        #expect(hearing.next == .install)
        it.door.dictation.pending = true
        hearing.go()
        await it.until { hearing.installing == 1 }
        #expect(hearing.installing == 1 && it.door.microphone.asked == 0)
        hearing.cancelInstall()
        await it.until { it.door.dictation.cancelled == 1 }
        #expect(it.door.dictation.cancelled == 1 && hearing.installing == nil && hearing.trouble == nil, "自己取消的不算出错")
        it.door.dictation.pending = false
        it.door.dictation.failure = CocoaError(.featureUnsupported)
        hearing.go()
        await it.until { hearing.trouble != nil }
        #expect(hearing.trouble == Trouble.ear.inGuide() && it.door.microphone.asked == 0)
        it.door.dictation.failure = nil
        hearing.go()
        await it.until { hearing.stage == .heard }
        #expect(hearing.stage == .heard && hearing.ear == .ready && it.door.dictation.installs == ["zh-CN", "zh-CN", "zh-CN"])
        #expect(it.flow.given.contains(.hear))
    }

    @Test func 请云端来听先接上那一家() async {
        let it = await hear(ear: .missing) { settings, _ in settings.result = FakeSettings.passed(text: "打开日历") }, hearing = it.flow.hearing
        hearing.choose(.cloud)
        #expect(hearing.next == .service)
        hearing.go()
        #expect(hearing.stage == .joining && it.flow.leaf == "hear.joining")
        let joining = hearing.joining!
        #expect(joining.flat.map(\.id) == ["moss", "openai", "doubao", "siliconflow"], "平铺的是没收进“更多”的")
        #expect(joining.rest.first?.id == Joining.others && joining.rest.contains { $0.id == "groq" } && !joining.rest.contains { $0.id == "anthropic" })
        hearing.back()
        #expect(hearing.stage == .choosing && hearing.joining == nil && hearing.way == .cloud)
        hearing.go()
        await it.join()
        #expect(hearing.joining?.done?.name == "MOSS")
        #expect(sets(it) == ["set \([SettingsChange.voiceProfile("moss-ear")])"], "写那一份档案")
        hearing.joined()
        await it.until { hearing.stage == .heard }
        #expect(it.door.dictation.installs.count == 1, "断句和喊停都靠自带的听写，云端听也要装")
        #expect(sets(it).count == 1, "不改回这台 Mac")
    }

    @Test func 实时对话头一次先不出声也不用装听写() async {
        let it = await hear(ear: .unsupported) { settings, _ in settings.result = FakeSettings.passed(text: "打开日历", taskMs: 900) }, hearing = it.flow.hearing
        #expect(hearing.unsupported)
        hearing.choose(.live)
        #expect(!hearing.unsupported)
        hearing.go()
        #expect(hearing.joining!.flat.map(\.id) == ["moss", "gemini", "openai", "qwen"])
        await it.join()
        #expect(sets(it) == ["set \([SettingsChange.voiceProfile("moss-live"), .voiceSound(false)])"])
        hearing.joined()
        await it.until { hearing.stage == .heard }
        #expect(it.door.dictation.installs.isEmpty && it.flow.given.contains(.hear))
        // 声音他自己设过的，换一家也不动它
        hearing.leave()
        hearing.enter()
        #expect(hearing.way == .live && hearing.service?.id == "moss-live", "照现在设的先挑好")
        hearing.join()
        hearing.joining!.choose("gemini")
        await it.join()
        #expect(sets(it).last == "set \([SettingsChange.voiceProfile("gemini-live")])")
    }

    /// 密钥写在 secrets.env 里、没进过设置的老用户：没写过谁来听，主机替他挑的是 MOSS。
    @Test func 正用着的那一家不悄悄换掉() async {
        let old: (FakeSettings, FakeDoors) -> Void = { settings, _ in (settings.now.voice.value, settings.now.voice.from, settings.now.voice.why) = (nil, .default, .default) }
        let it = await hear(.three, prepare: old), hearing = it.flow.hearing, window = it.onboarding.make(it.flow)
        defer { window.close() }
        window.contentView?.layoutSubtreeIfNeeded()
        #expect(it.settings.now.voice.using == "moss-ear", "这条测试才有意义")
        #expect(hearing.way == .cloud && hearing.service?.id == "moss-ear" && hearing.next == .permission)
        #expect(says("服务商：MOSS", in: window) && says("更换", in: window))
        hearing.go()
        await it.until { hearing.stage == .heard }
        #expect(hearing.stage == .heard && sets(it).isEmpty, "点了继续，照旧是它，什么都不用写")

        // 换一家时先停在它上面；他自己改成这台 Mac，才写
        let two = await hear(.three, prepare: old)
        two.flow.hearing.join()
        #expect(two.flow.hearing.joining?.chosen == "moss")
        two.flow.hearing.back()
        two.flow.hearing.choose(.mac)
        two.flow.hearing.go()
        await two.until { two.flow.hearing.stage == .heard }
        #expect(sets(two) == ["set \([SettingsChange.voiceProfile("on-device")])"])

        // 挑的是 MOSS，可密钥不在了：主机这会儿用的是这台 Mac 的听写，不算在用它
        let lost = await hear(prepare: { settings, _ in
            (settings.now.voice.value, settings.now.voice.from, settings.now.voice.using, settings.now.voice.why) = (nil, .default, "moss-ear", .default)
        })
        #expect(lost.settings.now.choice("moss-ear")?.ready == false)
        #expect(lost.flow.hearing.way == .mac && lost.flow.hearing.service == nil, "新用户照旧先选这台 Mac")
    }

    @Test func 要多填一格的填齐了才能试() async {
        let it = await hear(), hearing = it.flow.hearing
        hearing.choose(.live)
        hearing.go()
        let page = hearing.joining!.page
        hearing.joining!.choose("qwen")
        #expect(page.neededFields.map(\.id) == ["workspace"], "要哪几格由厂商目录说")
        page.key = "sk-test-not-a-key"
        #expect(!page.ready)
        page[field: "workspace"] = "ws-0000"
        #expect(page.ready)
    }

    @Test func 没给麦克风去系统设置里打开() async {
        let it = await hear { _, door in door.microphone.answer = .denied }, flow = it.flow
        flow.hearing.go()
        await it.until { flow.hearing.stage == .blocked(.denied) }
        #expect(!it.door.microphone.listening)
        #expect(it.flow.given == [.think] && it.flow.hushed, "胶囊上的麦克风还暗着")
        it.outside.permissions?.mic = .denied
        flow.openSettings(.microphone)
        #expect(it.outside.opened.map(\.absoluteString) == [flow.page(.microphone).link] && flow.tray?.scene.way == .toggle, "他已经在列表里了，只要打开开关")
        it.give(.microphone)
        await it.until { flow.hearing.stage == .heard }
        #expect(it.door.microphone.listening && it.door.bars[0].closed && flow.given.contains(.hear) && !flow.hearing.stale)
    }

    @Test func 自己去系统设置里打开了麦克风也认得出() async {
        let it = await hear { _, door in door.microphone.answer = .denied }, flow = it.flow
        var fronts = 0
        flow.front = { fronts += 1 }
        flow.hearing.go()
        await it.until { flow.hearing.stage == .blocked(.denied) }
        it.give(.microphone)
        await it.until { flow.hearing.stage == .heard }
        #expect(flow.hearing.stage == .heard && it.outside.opened.isEmpty && fronts == 0)
        flow.advance()
        let asked = it.outside.asked
        #expect(flow.screen == .see)
        await it.until { it.outside.asked > asked }
        #expect(it.outside.asked > asked, "换到“看”那一屏，问的是录屏")
    }

    @Test func 打开了可要重开才用得上也不卡住() async {
        let it = await hear { _, door in door.microphone.answer = .denied }, flow = it.flow
        flow.hearing.go()
        await it.until { flow.hearing.stage == .blocked(.denied) }
        it.outside.permissions?.mic = .denied
        flow.openSettings(.microphone)
        it.outside.permissions?.mic = .granted // 系统记下了，可这个进程里看还是没给
        await it.until { flow.hearing.stage == .heard }
        #expect(flow.hearing.stale && !it.door.microphone.listening && flow.given.contains(.hear))
        flow.advance()
        #expect(flow.screen == .see)
    }

    @Test func 管理员不让用就先打字() async {
        let it = await hear { _, door in door.microphone.answer = .restricted }
        it.flow.hearing.go()
        await it.until { it.flow.hearing.stage == .blocked(.restricted) }
        #expect(it.flow.hearing.stage == .blocked(.restricted))
        it.flow.later()
        await it.until { it.flow.screen == .see }
        #expect(it.settings.now.voice.mode == .off)
    }

    @Test func 没插麦克风和没声音都说一句() async {
        let it = await hear { _, door in door.microphone.device = nil }, hearing = it.flow.hearing
        hearing.go()
        await it.until { hearing.stage == .heard }
        #expect(hearing.device == nil && it.flow.caption == "未检测到麦克风" && it.flow.soft)
        #expect(it.flow.given.contains(.hear) && it.flow.hushed, "权限给了，可胶囊上的麦克风先别亮")
        it.door.microphone.device = "桌上的麦克风"
        it.door.microphone.sound(0.02)
        #expect(hearing.device == "桌上的麦克风" && it.flow.caption == "正在聆听" && !it.flow.hushed, "插上了自己认出来")
        await it.until { hearing.ears == .faint }
        #expect(hearing.ears == .faint)
        it.door.microphone.sound(0.6)
        #expect(hearing.ears == .clear)
        it.flow.chooseMicrophone()
        #expect(it.outside.opened.last?.absoluteString.contains("Sound") == true)
    }

    @Test func 被环境变量定死的不改() async {
        var status = SampleStatus.deepseek.status
        status.voice.from = .env
        let it = GuideStand(.guide(resume: false), status, before: Self.agreed)
        await it.start()
        it.flow.hearing.choose(.live)
        #expect(it.flow.hearing.fixed && it.flow.hearing.way == .mac)
        it.flow.hearing.go()
        await it.until { it.flow.hearing.stage == .heard }
        #expect(sets(it).isEmpty)
    }

    // MARK: 屏幕和控制

    @Test func 权限只在那一屏问走开就停() async {
        let it = await hear()
        #expect(it.outside.asked == 1, "一开始问一次")
        await it.pass(0.1)
        #expect(it.outside.asked == 1)
        it.flow.later()
        await it.until { it.flow.screen == .see }
        await it.until { it.outside.asked > 4 }
        #expect(it.outside.asked > 4, "在这一屏隔一会儿问一次")
        it.flow.closed()
        let asked = it.outside.asked
        await it.pass(0.1)
        #expect(it.outside.asked <= asked + 1, "窗口关了就不问了")
    }

    @Test func 关窗时全停下() async {
        let it = await see(), window = it.onboarding.make(it.flow)
        it.flow.openSettings(.screenRecording)
        it.door.finder.windows = [SettingsSpot(id: 7, frame: CGRect(x: 300, y: 250, width: 720, height: 560))]
        await it.until { it.door.bars[0].isUp }
        window.close()
        #expect(it.door.bars[0].closed && it.door.finder.following == nil && it.flow.tray == nil)
        await it.pass(0.05)
        let asked = it.outside.asked
        await it.pass(0.1)
        #expect(it.outside.asked == asked)
        await it.until { it.settings.closed == 1 }
        #expect(it.settings.closed == 1, "设置命令那个进程也收掉")

        let two = await hear()
        two.flow.hearing.go()
        await two.until { two.door.microphone.listening }
        two.onboarding.make(two.flow).close()
        #expect(!two.door.microphone.listening)

        let three = stand()
        await three.start()
        three.flow.thinking.joining!.page.key = "sk-test-not-a-key"
        let page = three.flow.thinking.joining!.page
        three.onboarding.make(three.flow).close()
        #expect(page.key.isEmpty, "没用上的密钥也清掉")
    }

    @Test func 问不出来也能往下走() async {
        let it = stand(.guide(resume: false), .deepseek, permissions: nil, before: Self.agreed) { _, door in door.microphone.allowed = .granted }
        await it.start()
        #expect(it.flow.screen == .see && it.flow.unanswered, "麦克风这个进程里就看得见，另两样当没给")
        it.outside.permissions = Permissions(mic: .granted, control: .none, screenRecording: false)
        await it.until { !it.flow.unanswered }
        #expect(!it.flow.unanswered)
        it.outside.permissions = nil
        it.flow.later()
        it.flow.later()
        #expect(it.flow.screen == .ready)
    }

    @Test func 只给了几个应用不算给了() async {
        let it = await see(Permissions(mic: .granted, control: .some, screenRecording: true), system: OperatingSystemVersion(majorVersion: 27, minorVersion: 3, patchVersion: 0))
        #expect(it.flow.screen == .act && it.flow.permissions.control == .some)
        it.flow.openSettings(.control)
        guard case .steps(let steps) = it.flow.tray?.scene.way else { return #expect(Bool(false), "27.3 起用一步一步的") }
        #expect(steps[0].contains("点按“−”") && steps[1].contains("点按“+”"), "先移除再加，才选得到全部应用")
        await it.pass(0.1)
        #expect(it.flow.screen == .act)
        it.give(.control)
        await it.until { it.flow.screen == .ready }
        #expect(it.flow.screen == .ready)
    }

    @Test func 那一页叫什么收不收拖动跟着系统走() async {
        let old = await see(Permissions(mic: .granted, control: .none, screenRecording: true))
        #expect(old.flow.page(.control).name == PermissionPage.of(.control, on: OperatingSystemVersion(majorVersion: 26, minorVersion: 1, patchVersion: 0)).name)
        old.flow.openSettings(.control)
        #expect(old.flow.tray?.scene.way == .drag)
        let new = await see(Permissions(mic: .granted, control: .none, screenRecording: true), system: OperatingSystemVersion(majorVersion: 27, minorVersion: 3, patchVersion: 0))
        #expect(new.flow.page(.control).name != old.flow.page(.control).name)
        new.flow.openSettings(.control)
        guard case .steps(let steps) = new.flow.tray?.scene.way else { return #expect(Bool(false), "27.3 起不收拖动") }
        #expect(steps.count == 3)
        // 录屏那一页还能拖
        let see = await see(system: OperatingSystemVersion(majorVersion: 27, minorVersion: 3, patchVersion: 0))
        see.flow.openSettings(.screenRecording)
        #expect(see.flow.tray?.scene.way == .drag)
    }

    @Test func 给了以后带回最前面() async {
        let it = await see()
        var fronts = 0
        it.flow.front = { fronts += 1 }
        it.door.finder.windows = [SettingsSpot(id: 7, frame: CGRect(x: 300, y: 250, width: 720, height: 560))]
        it.flow.openSettings(.screenRecording)
        let scene = it.flow.tray!.scene
        await it.until { scene.shown }
        scene.began()
        scene.ended(true)
        it.give(.screenRecording)
        await it.until { scene.stage == .done }
        #expect(fronts == 0 && it.flow.given.contains(.see) == false, "先在他眼前打勾")
        await it.until { it.flow.given.contains(.see) }
        #expect(fronts == 1)

        // 他从浮条上点了返回
        await it.until { it.flow.screen == .act }
        it.flow.openSettings(.control)
        it.flow.tray!.scene.back()
        #expect(fronts == 2 && it.flow.tray == nil && it.flow.screen == .act)
        // 再点一次，换一条新的
        it.flow.openSettings(.control)
        #expect(it.door.bars.count == 3)
        // 系统设置里自己关了窗：不抢到前面来
        await it.until { it.door.bars[2].isUp }
        it.door.finder.windows = []
        await it.until { it.flow.tray == nil }
        #expect(fronts == 2 && it.flow.opened, "底下还写着拖不了怎么办")
        it.flow.reveal()
        #expect(it.door.revealed == [FakeDoors.app])
    }

    @Test func 放的地方不对的要自己重新打开() async {
        for (shot, says, not) in [(GuideShot.seeOpened, "等待授权…", "点按“重新打开”"), (.seeReopen, "授权后，点按“重新打开”", "等待授权…")] {
            let (window, it) = await shot.window()
            defer { window.close() }
            #expect(self.says(says, in: window) && !self.says(not, in: window), "\(shot)")
            #expect(Finger.press("重新打开 Hammock", in: window) == (shot == .seeReopen))
            #expect(it.door.reopens == (shot == .seeReopen ? 1 : 0))
        }
        // 还没去开的，先叫他去开
        let (window, it) = await GuideShot.see.window()
        defer { window.close() }
        #expect(!it.flow.opened && Finger.controls(in: window).contains { $0.name == "打开系统设置" })
    }

    @Test func 点画出来的系统设置就是去打开() async {
        for (shot, picture, tells) in [(GuideShot.see, "系统设置，隐私与安全性，录屏与系统录音，Hammock，未授权", "听到说话、输入和执行时读取，发送给 DeepSeek"),
                                       (.actNew, "系统设置，隐私与安全性，系统与 App 保护覆盖，Hammock，未添加", "点按鼠标或键盘可中断"),
                                       (.actSome, "系统设置，隐私与安全性，系统与 App 保护覆盖，Hammock，仅部分应用", Trouble.onlySomeApps.line)] {
            let (window, it) = await shot.window(), permission: Permission = shot == .see ? .screenRecording : .control
            defer { window.close() }
            let heard = Reader.read(window)
            #expect(heard.first { $0.name == picture }?.hint == "打开系统设置", "\(shot) \(heard.map(\.name))")
            #expect(says(tells, in: window), "\(shot)")
            #expect(Finger.press(picture, in: window) && it.flow.opened)
            #expect(it.outside.opened.map(\.absoluteString) == [it.flow.page(permission).link])
        }
        let (window, _) = await GuideShot.actOK.window()
        defer { window.close() }
        #expect(!Finger.press("系统设置，隐私与安全性，辅助功能，Hammock，已授权", in: window), "给了就不用再点了")
    }

    /// 真的起那个等着的小脚本，只是最后不真的打开什么：把名字交给一个假的去记。
    @Test func 退出以后有人把它再打开() async throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("hammock-reopen-\(UUID().uuidString)"), note = folder.appendingPathComponent("note"), opener = folder.appendingPathComponent("opener")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        try "#!/bin/sh\nprintf '%s' \"$1\" > '\(note.path)'\n".write(to: opener, atomically: true, encoding: .utf8)
        try FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: opener.path)
        let old = Process()
        (old.executableURL, old.arguments) = (URL(fileURLWithPath: "/bin/sleep"), ["30"])
        try old.run()
        let app = URL(fileURLWithPath: "/Applications/带空格 'x'.app"), waiter = try Reopening.wait(for: old.processIdentifier, thenOpen: app, with: opener.path)
        await Offscreen.pass(0.4)
        #expect(!FileManager.default.fileExists(atPath: note.path) && waiter.isRunning, "旧的还没走，先不开")
        old.terminate()
        await Offscreen.wait(3) { (try? String(contentsOf: note, encoding: .utf8)) == app.path }
        #expect(try String(contentsOf: note, encoding: .utf8) == app.path)
    }

    @Test func 没去系统设置也认得出已经给了() async {
        let it = await see()
        var fronts = 0
        it.flow.front = { fronts += 1 }
        it.give(.screenRecording)
        await it.until { it.flow.screen == .act }
        #expect(it.flow.screen == .act && fronts == 0, "他人就在这一扇窗里，不用再带到前面")
    }

    // MARK: 试一句

    @Test func 回去补上再来要重启主机() async {
        let it = stand(.guide(resume: true), .deepseek, permissions: Permissions(mic: .granted, control: .all, screenRecording: false), before: FirstRun.Record(state: .started, skipped: [.see], consent: .init(at: .now))), flow = it.flow
        await flow.begin()
        #expect(flow.screen == .ready && flow.missing == [.see])
        flow.hostChanged(.ready)
        flow.fetch(.see)
        #expect(flow.screen == .see && it.record.read()?.skipped == [])
        it.give(.screenRecording)
        await it.until { flow.screen == .ready }
        #expect(it.launcher.told == ["startHost", "restartHost"], "跑着的那一份看不见新给的录屏权限")
        #expect(flow.missing.isEmpty && flow.caption != "正在聆听" && flow.hushed, "换上的那一份还没说它在听")
        flow.hostChanged(.ready)
        flow.hostSaid(.voice(Self.live))
        #expect(flow.caption == "正在聆听" && !flow.hushed)
    }

    @Test func 底下那一行和左边都跟着主机走() async {
        let it = stand(.guide(resume: true), .deepseek, permissions: Self.all, before: Self.agreed), flow = it.flow, window = it.onboarding.make(flow)
        defer { window.close() }
        window.contentView?.layoutSubtreeIfNeeded()
        Pretend.front(window)
        await it.until { flow.screen == .ready }
        func says(_ words: String) async -> Bool {
            await it.pass(0.05)
            return self.says(words, in: window)
        }
        #expect(await says("正在启动…"), "主机还在起，不能说在听了")
        #expect(await !says("正在聆听"))
        #expect(flow.caption == "正在启动…" && flow.soft && flow.hushed)
        flow.hostChanged(.waiting(1, failures: 1))
        flow.hostChanged(.starting)
        #expect(await says("启动失败，正在重试…"), "从来没起来过，不能说“重新连接”")
        flow.hostChanged(.waiting(30, failures: 5))
        #expect(await says("启动失败，将自动重试"), "秒数只报一次，写了就一直停在那儿")
        #expect(flow.caption == "启动失败")
        #expect(Finger.press("打开日志", in: window) && it.door.logs == 1)
        flow.hostChanged(.ready)
        #expect(await says("正在连接麦克风…"))
        #expect(flow.caption == "正在连接…" && flow.hushed, "麦克风还没接上")
        flow.hostSaid(.voice(Self.live))
        #expect(await says("正在聆听"))
        #expect(flow.caption == "正在聆听" && !flow.soft && !flow.hushed)
        flow.hostChanged(.waiting(1, failures: 1))
        #expect(await says("正在重新连接…"))
        flow.hostChanged(.ready)
        flow.hostChanged(.starting)
        #expect(await says("正在重新启动…"), "改了设置换一份，不是掉了")
        flow.hostChanged(.yielding)
        #expect(await says(OldApp.waiting))
        #expect(flow.caption == "未启动" && flow.soft && flow.hushed, "他不退就不会好，不说“正在启动”")
    }

    @Test func 点一句就替他说窗先让开做完再回来() async {
        let (it, flow) = await ready(), words = "把音量调到30%"
        defer { it.onboarding.close() }
        let window = it.outside.presented[0]
        #expect(Reader.read(window).first { $0.name == words }?.hint == "运行这条指令")
        #expect(Finger.press(words, in: window))
        #expect(it.launcher.told.last == "say \(words)" && flow.trying.saying == words && flow.caption == "正在执行" && !flow.soft)
        #expect(!Finger.press("打开计算器，计算320乘12", in: window), "手上有事，别的几句先按不了")
        #expect(it.launcher.told.count { $0.hasPrefix("say ") } == 1)
        flow.hostSaid(.activity(busy: true))
        #expect(it.door.asides.isEmpty, "先让他看清是哪一句")
        await it.until { !it.door.asides.isEmpty }
        #expect(it.door.asides == [true])
        flow.hostSaid(.activity(busy: false))
        flow.hostSaid(.done)
        #expect(it.door.asides == [true], "先留一会儿给他看结果")
        await it.until { it.door.asides.count == 2 }
        #expect(it.door.asides == [true, false] && flow.trying.now == .done && flow.caption == "已完成", "带着“已完成”回来")
        #expect(flow.trying.ready && flow.trying.saying == nil, "又能点了")
        await it.until { flow.trying.now == .listening }
        #expect(flow.trying.now == .listening, "亮几秒就收，接着请他说")
    }

    /// “没事了”和“做完了”谁先到都行；一眨眼就做完的，窗口不用让。
    @Test func 做得快的不让开先后都认() async {
        let (it, flow) = await ready()
        defer { it.onboarding.close() }
        for doneFirst in [true, false] {
            flow.trying.say("把音量调到30%")
            flow.hostSaid(.activity(busy: true))
            flow.hostSaid(doneFirst ? .done : .activity(busy: false))
            flow.hostSaid(doneFirst ? .activity(busy: false) : .done)
            await it.until { flow.trying.now == .done }
            #expect(flow.trying.now == .done && it.door.asides.isEmpty)
            await it.until { flow.trying.now == .listening }
        }
    }

    @Test func 没说出去就说一声还能再点() async {
        let (it, flow) = await ready()
        defer { it.onboarding.close() }
        it.launcher.canSay = false
        flow.trying.say("把音量调到30%")
        #expect(flow.trying.now == .unsaid && flow.trying.saying == nil && flow.trying.ready && flow.caption == "未发送")
        // 收下了，可一直没动静
        it.launcher.canSay = true
        flow.trying.say("把音量调到30%")
        #expect(flow.trying.now == .working(yielding: true))
        await it.until { flow.trying.now == .unsaid }
        #expect(flow.trying.now == .unsaid && it.door.asides.isEmpty)
        await it.until { flow.trying.now == .listening }
        #expect(flow.trying.now == .listening)
    }

    @Test func 他自己说的不让开() async {
        let (it, flow) = await ready()
        defer { it.onboarding.close() }
        flow.hostSaid(.activity(busy: true))
        #expect(flow.trying.now == .working(yielding: false) && flow.caption == "正在执行")
        await it.pass(0.2)
        #expect(it.door.asides.isEmpty, "他正照着这几句念")
        flow.hostSaid(.activity(busy: false))
        await it.until { flow.trying.now == .listening }
        #expect(flow.trying.now == .listening, "没做成的不说做好了")
    }

    @Test func 让开以后掉了主机也回来走开了就不回来() async {
        let (it, flow) = await ready()
        flow.trying.say("把音量调到30%")
        flow.hostSaid(.activity(busy: true))
        await it.until { it.door.asides == [true] }
        it.onboarding.hostChanged(.waiting(1, failures: 1))
        await it.until { it.door.asides.count == 2 }
        #expect(it.door.asides == [true, false] && flow.trying.now == .restarting(dropped: true), "不能让开了就再也不回来")

        it.onboarding.hostChanged(.ready)
        flow.trying.say("把音量调到30%")
        flow.hostSaid(.activity(busy: true))
        await it.until { it.door.asides.count == 3 }
        it.onboarding.close()
        flow.hostSaid(.activity(busy: false))
        await it.pass(0.2)
        #expect(it.door.asides == [true, false, true], "窗已经关了")
    }

    @Test func 做好了只亮几秒麦克风一变也让位() async {
        let (it, flow) = await ready()
        defer { it.onboarding.close() }
        func finish() async {
            flow.hostSaid(.activity(busy: true))
            flow.hostSaid(.done)
            flow.hostSaid(.activity(busy: false))
            await it.until { flow.trying.now == .done }
            #expect(flow.trying.now == .done)
        }
        await finish()
        flow.hostSaid(.voice(VoiceStatus(available: true, state: "live", muted: true)))
        #expect(flow.trying.now == .muted && flow.caption == "已静音" && flow.hushed, "静音了还写着“已完成”，他说什么都没反应")
        flow.hostSaid(.voice(Self.live))
        await finish()
        await it.until { flow.trying.now == .listening }
        #expect(flow.trying.now == .listening)
    }

    @Test func 缺的那一样一直写着能补() async {
        let (it, flow) = await ready(skipped: [.see], permissions: Permissions(mic: .granted, control: .all, screenRecording: false))
        defer { it.onboarding.close() }
        let window = it.outside.presented[0]
        #expect(says("设置未完成", in: window) && says("未设置：屏幕", in: window) && flow.caption == "需要授权")
        flow.trying.say("把音量调到30%")
        flow.hostSaid(.activity(busy: true))
        flow.hostSaid(.activity(busy: false))
        flow.hostSaid(.done)
        await it.until { flow.trying.now == .done }
        #expect(Finger.press("继续设置", in: window) && flow.screen == .see, "点过一句以后也还能补")
    }

    @Test func 主机跑着的时候再打开引导也知道它醒着() {
        let it = stand()
        it.onboarding.hostChanged(.ready)
        it.onboarding.hostSaid(.voice(VoiceStatus(available: true, state: "live", muted: false)))
        let again = it.onboarding.flow(.guide(resume: true), it.launcher)
        #expect(again.host == .ready && again.voice?.state == "live")
        it.onboarding.hostChanged(.starting)
        #expect(it.onboarding.flow(.guide(resume: true), it.launcher).voice == nil)
    }

    @Test func 最后一屏上关窗也算走完() async {
        let it = await GuideShot.ready.stand(), window = it.onboarding.make(it.flow)
        #expect(!it.launcher.told.contains("finishOnboarding"))
        window.close()
        #expect(it.launcher.told.last == "finishOnboarding")
    }

    @Test func 快捷键照现在设的写() async {
        var status = SampleStatus.deepseek.status
        status.shell.hotkey = "cmd+shift+k"
        status.expect(.voiceProfile("off"))
        let it = GuideStand(.guide(resume: false), status, permissions: Self.all, before: FirstRun.Record(state: .started, skipped: [.hear], consent: .init(at: .now)))
        await it.start()
        let window = it.onboarding.make(it.flow)
        defer { window.close() }
        window.contentView?.layoutSubtreeIfNeeded()
        #expect(it.flow.screen == .ready)
        it.flow.hostChanged(.ready)
        it.flow.hostSaid(.voice(VoiceStatus(available: false, state: "off", muted: false, reason: "disabled")))
        await it.pass(0.1)
        #expect(says("试试输入", in: window) && says("输入指令", in: window) && says("⇧⌘K", in: window))
    }

    /// 走引导的时候还没有设置窗口，出错的话不能叫他去那边的哪一页。
    @Test func 出错的话都是眼前做得到的() {
        let pages = SettingsPage.allCases.map(\.name) + ["网络"]
        let all = SettingsCode.allCases.map { Trouble($0, who: "OpenAI") } + Trouble.voiceCodes.map { Trouble(voice: $0) }
        #expect(all.contains { trouble in pages.contains { trouble.line.contains("在“\($0)") } }, "设置窗口里的话是指到那边去的，这条测试才有意义")
        // fix：底下有个按钮，写着打开什么并重试，下一步就是它
        for (trouble, fix) in all.flatMap({ [($0.inGuide(), false), ($0.inGuide(fix: true), true)] }) {
            #expect(!pages.contains { trouble.line.contains("在“\($0)") }, "\(trouble.line)")
            #expect(trouble.next != nil || trouble == Trouble(.cancelled) || fix && trouble.what.hasSuffix("证书不受信任"), "\(trouble.what) 没说接下来怎么办")
        }
    }

    // MARK: 移到“应用程序”

    @Test func 放的地方不对只有这一屏() async {
        for why in [Place.Reason.translocated, .diskImage] {
            let it = stand(.move(why)), window = it.onboarding.make(it.flow)
            window.contentView?.layoutSubtreeIfNeeded()
            Pretend.front(window)
            await it.pass(0.2)
            #expect(it.flow.screen == .move && it.settings.asked.isEmpty && it.outside.asked == 0, "别的什么都不问、不起")
            Pretend.press(.enter, in: window)
            #expect(it.launcher.told == ["revealForMoving"])
            window.close()
            #expect(it.launcher.told == ["revealForMoving"], "关了也不算走完")
        }
    }

    /// 旧的那份开着，访达不让换掉：先请他退出它，退了这一句自己收走。
    @Test func 旧的那份还开着先请他退出() async {
        let it = stand(.move(.diskImage)) { _, door in door.waits = .quick }
        it.launcher.olderIsOpen = true
        let window = it.onboarding.make(it.flow)
        defer { window.close() }
        window.contentView?.layoutSubtreeIfNeeded()
        func says() -> Bool { self.says("旧版本正在运行，请从菜单栏退出", in: window) }
        await it.until(says)
        #expect(says())
        it.launcher.olderIsOpen = false
        await it.until { !says() }
        #expect(!says())
    }
}

@Suite("引导每一屏的每一种样子")
@MainActor
struct GuideShotTests {
    @Test(arguments: GuideShot.allCases) func 读屏念得出名字也不上屏(_ shot: GuideShot) async {
        Offscreen.prepare()
        let (window, stand) = await shot.window()
        defer { window.close() }
        Pretend.front(window)
        await stand.pass(0.05)
        let heard = Reader.read(window)
        #expect(heard.filter { $0.isControl && $0.name.isEmpty && $0.value.isEmpty } == [], "每个能按能填的都要有名字")
        #expect(heard.count > 2)
        #expect(!heard.contains { $0.name.contains("sk-test") || $0.value.contains("sk-test") }, "密钥念不出来")
        #expect(Offscreen.onScreen == 0)
    }

    /// 平常的字号，每一种都一屏放得下，不用滚；左边的画面不被挤窄。
    @Test(arguments: GuideShot.allCases) func 平常的字号一屏放得下(_ shot: GuideShot) async {
        Offscreen.prepare()
        let (window, _) = await shot.window()
        defer { window.close() }
        #expect(!scrolls(window), "\(shot.rawValue) 放不下，要滚")
    }

    @Test(arguments: [GuideShot.welcome, .welcomeImport, .welcomeImportFailed, .welcomeImportKeys, .welcomeImportNone, .welcomeImportUnreadable, .think, .thinkNoted, .thinkTyped, .thinkOK, .thinkHeldBroken, .hear, .hearCloudJoin, .see, .seeOK, .act, .actNew, .ready, .readyMissing, .readyWaiting, .readyHeld, .move, .moveOlder]) func 字放大一档也放得下(_ shot: GuideShot) async {
        Offscreen.prepare()
        let (window, _) = await shot.window(Look(scale: 1.15))
        defer { window.close() }
        #expect(!scrolls(window), "\(shot.rawValue) 放不下，要滚")
    }

    private func scrolls(_ window: NSWindow) -> Bool {
        func any(_ view: NSView) -> Bool { view is NSScrollView && view.frame.height > 200 || view.subviews.contains(where: any) }
        return window.contentView.map(any) ?? false
    }

    @Test(.enabled(if: Offscreen.available, "没有显卡，画不了"), arguments: [1, 1.15, 1.35]) func 右边放不下也不挤左边(_ scale: CGFloat) async {
        Offscreen.prepare()
        for shot in [GuideShot.welcome, .welcomeImportFailed, .welcomeImportKeys, .think, .thinkBroken, .hear, .hearBroken, .hearLiveField, .hearNotInstalled, .seeOpened, .actSome, .readyMissing, .move] {
            let (window, _) = await shot.window(Look(scale: scale)), image = Offscreen.image(of: window, dark: false, scale: 1)
            let data = image.dataProvider!.data! as Data
            func pixel(_ x: Int, _ y: Int) -> [UInt8] { Array(data[(y * image.bytesPerRow + x * 4)..<(y * image.bytesPerRow + x * 4 + 3)]) }
            let pane = pixel(Int(Stage.width) + 20, 40)
            for y in [20, 300, 580] {
                #expect(pixel(Int(Stage.width) + 1, y) == pane, "\(shot) 的右边不在它该在的地方")
                #expect(pixel(Int(Stage.width) - 2, y) != pane, "\(shot) 的左边被挤窄了")
            }
        }
    }
}
}
