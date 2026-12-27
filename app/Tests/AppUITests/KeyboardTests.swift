import AppCore
import AppKit
import AppUISamples
import SwiftUI
import Testing
@testable import AppUI

/// 每样能按的各放一个，记着按到了谁。
@MainActor @Observable
private final class Hands {
    var did: [String] = []
    var maker = "a"
    var key = ""
    var on = false
    var checked = true
}

private struct Everything: View {
    @Bindable var hands: Hands
    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Tiles("厂商", [("a", "甲", "一"), ("b", "乙", "二"), ("c", "丙", "三")], chosen: hands.maker) { hands.maker = $0 }
            KeyField(text: $hands.key, size: .big) { LinkButton("怎么拿密钥", kind: .blue) { hands.did.append("链接") } }
            Switch("声音", isOn: hands.on) { hands.on = $0 }
            CheckTile("带过来", isOn: hands.checked) { hands.checked = $0 }
            SmallButton("编辑") { hands.did.append("编辑") }
            SmallButton("按不了") { hands.did.append("按不了") }.disabled(true)
            SayLine("把音量调到百分之三十") { hands.did.append("念") }
            LinkButton("稍后", slot: .cancel) { hands.did.append("稍后") }
            GoButton("继续") { hands.did.append("继续") }
        }
        .padding(60)
    }
}

extension Screens {
/// 真的按键送进真的窗口，窗口没有上屏。
@Suite("只用键盘")
@MainActor
struct KeyboardTests {
    @Test func Tab能走完一圈再回到开头() {
        let hands = Hands(), window = TestWindow.open(Everything(hands: hands))
        defer { window.close() }
        Pretend.press(.tab, in: window)
        Pretend.press(.right, in: window)
        #expect(hands.maker == "b", "第一站是那几块，方向键换")
        Pretend.press(.down, in: window)
        #expect(hands.maker == "b", "底下没有了就不动")
        Pretend.press(.left, in: window)
        Pretend.press(.down, in: window)
        #expect(hands.maker == "c")

        Pretend.press(.tab, in: window)
        Pretend.write("fake-key", in: window)
        #expect(hands.key == "fake-key", "第二站是密钥框")

        for _ in 0..<7 {
            Pretend.press(.tab, in: window)
            Pretend.press(.space, in: window)
        }
        #expect(hands.did == ["链接", "编辑", "念", "稍后", "继续"], "一站一站都按得到，按不了的跳过去")
        #expect(hands.on && !hands.checked)

        Pretend.press(.tab, in: window)
        Pretend.press(.up, in: window)
        #expect(hands.maker == "a", "又回到第一站")
        Pretend.press(.backTab, in: window)
        Pretend.press(.enter, in: window)
        #expect(hands.did.last == "继续", "⇧Tab 倒着走")
    }

    /// 挑一张就会改设置、弹小窗，所以方向键只移焦点：不然没有实时语音服务商的人，永远走不到“关闭”。
    @Test func 从语音识别走到关闭中途什么都不改() async {
        let stage = await SettingsScene.Stage.ready(.voice)
        defer { stage.window.close() }
        await stage.until { Finger.controls(in: stage.window).contains { $0.name.hasPrefix("关闭") } }
        var said: [String] = []
        let before = Aloud.say
        Aloud.say = { said.append($0) }
        defer { Aloud.say = before }
        for _ in 0..<2 { Pretend.press(.tab, in: stage.window) } // 头一站是侧栏
        #expect(Finger.focus(in: stage.window)?.name.hasPrefix("语音识别") == true)
        let asked = stage.service.asked
        for (n, name) in ["实时语音", "关闭"].enumerated() {
            Pretend.press(.right, in: stage.window)
            #expect(stage.service.asked == asked && stage.picking.slip == nil, "走到“\(name)”，还没挑")
            #expect(Finger.focus(in: stage.window)?.name.hasPrefix(name) == true, "圈跟着走")
            #expect(said.count == n + 1 && said.last?.hasPrefix(name) == true, "焦点还是整组的，走到哪张要念给他听")
        }
        Pretend.press(.right, in: stage.window)
        #expect(said.count == 2, "到头了，不动")
        Pretend.press(.space, in: stage.window)
        await stage.until { stage.service.now.voice.mode == .off }
        #expect(stage.sets.count == 1 && stage.service.now.voice.mode == .off)
    }

    @Test func 谁都没焦点时回车往下走Esc取消() {
        let hands = Hands(), window = TestWindow.open(Everything(hands: hands))
        defer { window.close() }
        Pretend.press(.enter, in: window)
        Pretend.press(.escape, in: window)
        #expect(hands.did == ["继续", "稍后"])
    }

    @Test func 在输入框里也一样() {
        let hands = Hands(), window = TestWindow.open(Everything(hands: hands))
        defer { window.close() }
        Pretend.press(.tab, in: window)
        Pretend.press(.tab, in: window)
        Pretend.write("fake-key", in: window)
        Pretend.press(.enter, in: window)
        #expect(hands.did == ["继续"])
        #expect(hands.key == "fake-key")
        Pretend.press(.escape, in: window)
        #expect(hands.did == ["继续", "稍后"])
        #expect(Offscreen.onScreen == 0)
    }
}
}
