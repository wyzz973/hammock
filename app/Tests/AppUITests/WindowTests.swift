import AppCore
import AppKit
import AppUISamples
import SwiftUI
import Testing
@testable import AppUI

/// 让开、回来碰到屏幕的那几下，换成记一笔：真的 stepAside、comeBack 走得完，窗口还是没有上屏。
@MainActor
private final class Desk {
    /// 做过什么，按先后。
    var did: [String] = []
    var visible = false, hidden = false
    private var undo: [() -> Void] = []

    init() {
        let app: AnyClass = object_getClass(NSApp)!
        swap(RoomWindow.self, #selector(getter: NSWindow.isVisible), "B@:", { [unowned self] _ in MainActor.assumeIsolated { visible } } as @convention(block) (AnyObject) -> Bool)
        swap(RoomWindow.self, #selector(NSWindow.orderOut(_:)), "v@:@", { [unowned self] _, _ in MainActor.assumeIsolated { note("orderOut", visible: false) } } as @convention(block) (AnyObject, AnyObject?) -> Void)
        swap(RoomWindow.self, #selector(NSWindow.makeKeyAndOrderFront(_:)), "v@:@", { [unowned self] _, _ in MainActor.assumeIsolated { note("front", visible: true) } } as @convention(block) (AnyObject, AnyObject?) -> Void)
        swap(RoomWindow.self, #selector(NSWindow.orderFrontRegardless), "v@:", { _ in } as @convention(block) (AnyObject) -> Void)
        swap(RoomWindow.self, #selector(NSWindow.order(_:relativeTo:)), "v@:qq", { [unowned self] _, _, _ in MainActor.assumeIsolated { note("below", visible: true) } } as @convention(block) (AnyObject, Int, Int) -> Void)
        swap(app, #selector(NSApplication.hide(_:)), "v@:@", { [unowned self] _, _ in MainActor.assumeIsolated { (hidden, did) = (true, did + ["hide"]) } } as @convention(block) (AnyObject, AnyObject?) -> Void)
        swap(app, #selector(NSApplication.unhideWithoutActivation), "v@:", { [unowned self] _ in MainActor.assumeIsolated { (hidden, did) = (false, did + ["unhide"]) } } as @convention(block) (AnyObject) -> Void)
        swap(app, #selector(getter: NSApplication.isHidden), "B@:", { [unowned self] _ in MainActor.assumeIsolated { hidden } } as @convention(block) (AnyObject) -> Bool)
        swap(app, #selector(NSApplication.activate(ignoringOtherApps:)), "v@:B", { _, _ in } as @convention(block) (AnyObject, Bool) -> Void)
        swap(app, #selector(NSApplication.setActivationPolicy(_:)), "B@:q", { _, _ in true } as @convention(block) (AnyObject, Int) -> Bool)
    }

    private func note(_ what: String, visible: Bool) { (self.visible, did) = (visible, did + [what]) }

    private func swap(_ kind: AnyClass, _ method: Selector, _ types: String, _ instead: Any) {
        let before = class_getMethodImplementation(kind, method)!
        class_replaceMethod(kind, method, imp_implementationWithBlock(instead), types)
        undo.append { class_replaceMethod(kind, method, before, types) }
    }

    func restore() { undo.forEach { $0() } }
}

extension Screens {
@Suite("两扇窗")
@MainActor
struct WindowTests {
    private func settings(_ service: FakeSettings, _ launcher: FakeLauncher = FakeLauncher(), outside: FakeOutside = FakeOutside(), door: FakeDoors = FakeDoors(), updates: Updates? = nil) -> SettingsWindow {
        Offscreen.prepare()
        return SettingsWindow(service: service, outside: outside.outside, own: FakeOwn().own, launcher: launcher, updates: updates, showLog: {}, guideAgain: {}, login: LoginItem(FakeLogin()), doors: door.doors)
    }

    @Test func 录屏里看不见也不上屏() {
        let guide = GuideStand()
        for window in [settings(FakeSettings(SampleStatus.deepseek.status)).make(), guide.onboarding.make(guide.flow)] {
            defer { window.close() }
            #expect(window.sharingType == .none, "密钥会填在里面")
            #expect(window.frame.size == RoomWindow.size)
            #expect(!window.isVisible)
            #expect(!window.styleMask.contains(.resizable))
        }
        #expect(Offscreen.onScreen == 0)
    }

    @Test func 打开就问现状和权限关了就都停下() async {
        let service = FakeSettings(SampleStatus.deepseek.status), outside = FakeOutside(permissions: nil), room = settings(service, outside: outside)
        let window = room.make()
        window.contentView?.layoutSubtreeIfNeeded()
        Pretend.front(window)
        await TestWindow.wait { room.model.status != nil && outside.asked > 0 }
        #expect(service.asked == ["status"])
        #expect(room.model.status?.connections.map(\.id) == ["deepseek"])

        window.close()
        #expect(window.contentView == nil, "里面整个拆掉，动画和轮询跟着停")
        await TestWindow.wait { service.closed == 1 }
        #expect(service.closed == 1, "设置命令那个进程也收掉")
        let asked = outside.asked
        await TestWindow.pass(0.3)
        #expect(outside.asked == asked)
    }

    @Test func 改了还没来得及重启就关窗会马上重启一次() async {
        let service = FakeSettings(SampleStatus.deepseek.status), launcher = FakeLauncher(), room = settings(service, launcher)
        let window = room.make()
        await room.model.load()
        await room.model.apply([.screenKeepAwake(false)])
        #expect(launcher.told.isEmpty)
        window.close()
        #expect(launcher.told == ["restartHost"])
    }

    @Test(.enabled(if: CGDisplayIsAsleep(CGMainDisplayID()) == 0, "屏幕熄着的时候系统不走窗口动画"))
    func 让到一边再回到原来的地方() async {
        let window = TestWindow.open(Text("试")), desk = Desk(), home = window.frame
        defer {
            window.close()
            desk.restore()
        }
        window.stepAside()
        #expect(desk.did.isEmpty, "没摆出来的不用让")
        desk.visible = true
        window.stepAside()
        #expect(desk.did.isEmpty, "先沉下去、淡掉")
        await TestWindow.wait { desk.hidden }
        #expect(desk.did == ["orderOut", "hide"] && window.frame == home && window.alphaValue == 1, "收好了，下次直接能用")

        window.comeBack()
        #expect(desk.did.suffix(2) == ["unhide", "front"] && window.alphaValue < 1 && window.frame.minY < home.minY, "从沉下去的地方浮上来")
        await TestWindow.wait { window.frame == home && window.alphaValue == 1 }
        #expect(window.frame == home && window.alphaValue == 1)
        let all = desk.did.count
        window.comeBack()
        #expect(desk.did.count == all, "已经回来了的，不再抢一次")

        // 还没走完就叫回来：不藏了
        window.stepAside()
        await TestWindow.pass(0.05)
        window.comeBack()
        await TestWindow.pass(0.5)
        #expect(!desk.hidden && desk.did.count == all + 1 && window.frame == home && window.alphaValue == 1)

        // 他从程序坞里点了它，也回来；这时候正用着另一扇，就排在那一扇后面
        window.stepAside()
        await TestWindow.wait { desk.hidden }
        let other = TestWindow.open(Text("另一扇")) // 这会儿它是最前面的那扇
        defer { other.close() }
        NotificationCenter.default.post(name: NSApplication.didUnhideNotification, object: NSApp)
        #expect(desk.did.last == "below")
        #expect(Offscreen.onScreen == 0)
    }

    /// 菜单栏里的“检查更新…”：不管停在哪一页，都到“关于”当场去问；开着的时候再点一次，再问一次。
    @Test func 菜单栏里点检查更新() async {
        let outside = FakeOutside(), room = settings(FakeSettings(SampleStatus.deepseek.status), outside: outside, updates: FakeUpdates.make(.newer("1.2.0")))
        room.show(.voice)
        guard let window = outside.presented.first else { Issue.record("该打开一扇窗"); return }
        defer { window.close() }
        func shows(_ name: String) -> Bool { Finger.controls(in: window).contains { $0.name == name } }
        #expect(!shows("下载…"))
        room.checkUpdates()
        await TestWindow.wait { shows("下载…") }
        #expect(room.around.page == .about && shows("下载…") && !room.around.checking && outside.presented.count == 2, "还是那一扇")

        room.around.page = .general
        await TestWindow.wait { !shows("下载…") }
        room.checkUpdates()
        await TestWindow.wait { shows("下载…") }
        #expect(room.around.page == .about && shows("下载…"))
    }

    /// 开了“减弱动态效果”的：直接切，不沉也不淡。
    @Test func 少动画的时候让开和回来都直接切() {
        Offscreen.prepare()
        let window = SampleWindows.room(Text("试"), look: Look(calm: true)), desk = Desk(), home = window.frame
        defer {
            window.close()
            desk.restore()
        }
        desk.visible = true
        window.stepAside()
        #expect(desk.did == ["orderOut", "hide"], "马上就让开了")
        window.comeBack()
        #expect(desk.did.suffix(2) == ["unhide", "front"] && window.alphaValue == 1 && window.frame == home)
    }

    /// 设置里补权限和引导里一样：旁边浮一条带他做，给了自己回来，重启主机去用它。
    @Test func 从设置里去给权限也有人带着() async throws {
        let outside = FakeOutside(permissions: Permissions(mic: .granted, control: .none, screenRecording: true)), launcher = FakeLauncher(), door = FakeDoors()
        door.waits = .quick
        door.finder.windows = [SettingsSpot(id: 7, frame: CGRect(x: 300, y: 250, width: 720, height: 560))]
        let room = settings(FakeSettings(SampleStatus.deepseek.status), launcher, outside: outside, door: door), around = room.around
        room.show(.access)
        await TestWindow.wait { around.permissions != nil }
        around.grant(.control)
        #expect(outside.opened.map(\.absoluteString) == [outside.outside.page(.control).link])
        #expect(around.granting.tray?.scene.way == .drag)
        let bar = try #require(door.bars.first)
        await TestWindow.wait { bar.isUp }
        #expect(launcher.told.isEmpty && outside.presented.count == 1)
        outside.permissions?.control = .all
        await TestWindow.wait { launcher.told == ["restartHost"] }
        #expect(launcher.told == ["restartHost"] && bar.closed && around.granting.permission == nil)
        #expect(outside.presented.count == 2 && around.permissions?.control == .all, "自己回到设置窗口")

        // 按了返回还没给的：窗回来，不再问；关窗，浮条跟着收
        outside.permissions?.control = .none
        around.grant(.control)
        around.granting.tray?.scene.back()
        #expect(outside.presented.count == 3)
        await TestWindow.wait { around.granting.permission == nil }
        #expect(around.granting.permission == nil && launcher.told == ["restartHost"])
        around.grant(.screenRecording)
        let last = try #require(door.bars.last)
        await TestWindow.wait { last.isUp }
        outside.presented[0].close()
        #expect(door.bars.count == 3 && last.closed && around.granting.tray == nil)
    }

    /// 横幅、底下那一条都不是他正在弄的那一处，不念，用旁白的人就不知道出了事。
    @Test func 设置文件坏了没存下来都念一声() async {
        var said: [String] = []
        let before = Aloud.say
        Aloud.say = { said.append($0) }
        defer { Aloud.say = before }
        let stage = await SettingsScene.Stage.ready(.model, .broken)
        defer { stage.window.close() }
        await stage.until { !said.isEmpty }
        #expect(said == [Wording.broken(SampleStatus.broken.status.broken!)])
        stage.settings.model.complain(.ear)
        await stage.until { said.count == 2 }
        #expect(said.count == 2 && said.last == Trouble.ear.line)
        stage.settings.around.page = .about
        await TestWindow.pass(0.3)
        #expect(said.count == 2, "换了一页，还是那条横幅，不再念一遍")
    }

    @Test func 命令W关窗() {
        var closed = 0
        let window = TestWindow.open(Text("试")) { closed += 1 }
        #expect(Pretend.press(.command("w"), in: window))
        #expect(closed == 1)
        #expect(window.contentView == nil)
    }

    @Test func 看不见的时候时钟停着() {
        let clock = RoomClock()
        #expect(clock.now == .running)
        clock.seen(false)
        #expect(clock.now == .paused)
        clock.seen(true)
        #expect(clock.now == .running)
        clock.now = .still(0) // 出图时定住的，不跟着变
        clock.seen(true)
        #expect(clock.now == .still(0))
    }

    @Test func 权限和主机的动静到了侧栏() async {
        let service = FakeSettings(SampleStatus.deepseek.status), room = settings(service, outside: FakeOutside(permissions: Permissions(mic: .granted, control: .all, screenRecording: false)))
        room.hostChanged(.ready)
        room.hostSaid(.voice(VoiceStatus(available: true, state: "live", muted: false)))
        let window = room.make()
        defer { window.close() }
        window.contentView?.layoutSubtreeIfNeeded()
        Pretend.front(window)
        await TestWindow.wait { room.around.permissions != nil && room.model.status != nil }
        await TestWindow.pass(0.1)
        let heard = Reader.read(window)
        #expect(heard.contains { $0.name.contains("需要授权") && $0.isControl }, "点了就到那一页")
        #expect(heard.contains { $0.name.contains("需要处理") }, "侧栏上的小点也念得出来")
        room.hostChanged(.starting)
        #expect(room.around.voice == nil, "主机掉了，刚才在听的不算数了")
    }

    @Test(.enabled(if: Offscreen.available, "没有显卡，画不了")) func 几种样子都画得出来() async {
        func colors(_ image: CGImage) -> Int { Set((image.dataProvider!.data! as Data).withUnsafeBytes { Array($0.bindMemory(to: UInt32.self)) }).count }
        Offscreen.prepare()
        for dark in [false, true] {
            for sample in SampleStatus.allCases {
                let window = SampleWindows.settings(sample)
                await TestWindow.pass(0.15)
                #expect(colors(Offscreen.image(of: window, dark: dark, scale: 1)) > 500, "\(sample)")
            }
            #expect(colors(Offscreen.image(of: await GuideShot.welcome.window().window, dark: dark, scale: 1)) > 5000, "左边是渐变，颜色很多")
        }
    }
}

@Suite("小窗和输入框")
@MainActor
struct SheetTests {
    @MainActor @Observable
    final class Log {
        var did: [String] = []
        var name = ""
        var open = true
    }

    struct Under: View {
        @Bindable var log: Log
        var body: some View {
            VStack {
                SmallButton("下面的") { log.did.append("下面的") }
                GoButton("继续") { log.did.append("继续") }
            }
            .innerSheet(log.open ? log : nil) { log in
                InnerSheet("添加服务商") {
                    FormLine("名字") { LineField("名字", text: Binding(get: { log.name }, set: { log.name = $0 }), prompt: "随便起一个") }
                } buttons: {
                    SmallButton("取消", slot: .cancel) { log.did.append("取消"); log.open = false }
                    SmallButton("保存", kind: .tint, slot: .go) { log.did.append("保存") }
                }
            }
        }
    }

    @Test func 开着时键盘只在小窗里() {
        let log = Log(), window = TestWindow.open(Under(log: log))
        defer { window.close() }
        Offscreen.spin(0.5)
        Pretend.press(.tab, in: window)
        Pretend.write("甲", in: window)
        #expect(log.name == "甲")
        for _ in 0..<3 {
            Pretend.press(.tab, in: window)
            if !(window.firstResponder is NSTextView) { Pretend.press(.space, in: window) }
            if !log.open { break }
        }
        #expect(log.did == ["取消"], "第二站就是取消，走不到下面去")

        Offscreen.spin(0.5)
        Pretend.press(.enter, in: window)
        #expect(log.did == ["取消", "继续"], "小窗收起来以后，回车又归下面")
    }

    @Test func 回车和Esc先归小窗() {
        let log = Log(), window = TestWindow.open(Under(log: log))
        defer { window.close() }
        Offscreen.spin(0.5)
        Pretend.press(.enter, in: window)
        #expect(log.did == ["保存"])
        Pretend.press(.escape, in: window)
        #expect(log.did == ["保存", "取消"])
    }

    /// 同一个框，一个有灰字一个没有，画出来一样就是灰字没露面。
    @Test func 拼音打到一半灰字让开() async {
        func drawn(_ prompt: String, pinyin: String?) async -> Data {
            let log = Log(), window = TestWindow.open(LineField("名字", text: Binding(get: { log.name }, set: { log.name = $0 }), prompt: prompt).frame(width: 240))
            defer { window.close() }
            Pretend.press(.tab, in: window)
            let editor = window.firstResponder as? NSTextView
            editor?.insertionPointColor = .clear // 光标会闪，别让它搅进来
            if let pinyin { editor?.setMarkedText(pinyin, selectedRange: NSRange(location: pinyin.count, length: 0), replacementRange: NSRange(location: NSNotFound, length: 0)) }
            await TestWindow.pass(0.1)
            #expect(log.name.isEmpty, "还没选字，不算填了")
            #expect(Offscreen.onScreen == 0, "输入法的小窗也没有冒出来")
            let view = window.contentView!, rep = view.bitmapImageRepForCachingDisplay(in: view.bounds)!
            view.cacheDisplay(in: view.bounds, to: rep)
            return rep.tiffRepresentation!
        }
        let (asked, blank) = (await drawn("随便起一个", pinyin: nil), await drawn("", pinyin: nil))
        #expect((asked == blank) == false, "只是点进来，灰字还在")
        let (typing, alone) = (await drawn("随便起一个", pinyin: "jia"), await drawn("", pinyin: "jia"))
        #expect((typing == alone) == true)
    }
}
}
