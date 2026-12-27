import AppKit
import ShellCore
import Testing

@testable import HammockShell

/// 停下的原因画成卡片（两行字加“继续”“停止”），检测到你在操作时仍然是一条状态条。只算版式，不上屏。
@MainActor
@Suite("停下的原因怎么画")
struct PauseCardLayoutTests {
    private func scene(_ message: StateMessage) -> BarScene {
        var model = ShellModel()
        let reducer = ShellReducer()
        _ = reducer.reduce(&model, .inbound(.state(StateMessage(state: .acting)), at: 0))
        _ = reducer.reduce(&model, .inbound(.state(message), at: 1))
        return BarSceneBuilder.build(model, now: 2)
    }

    @Test func takeoverStaysAStatusBar() {
        let s = scene(StateMessage(state: .yielded))
        #expect(GlassBarLayoutEngine.form(of: s) == .status)
    }

    @Test func pausedForAReasonIsACardWithBothLinesAndBothButtons() {
        let s = scene(StateMessage(state: .yielded, pauseMessage: "DeepSeek 额度已用尽。请充值后继续"))
        #expect(GlassBarLayoutEngine.form(of: s) == .card)
        let layout = GlassBarLayoutEngine(theme: .standard).layout(s)
        #expect(layout.form == .card)
        #expect(layout.texts.count == 2, "标题一行、说明一行")
        #expect(layout.buttons.map(\.action).contains(.resume))
        #expect(layout.buttons.map(\.action).contains(.end))
        // 两行字都在卡片里面，按钮不压字。
        let textBottom = layout.texts.map { $0.1.y + $0.2 }.max() ?? 0
        let buttonTop = layout.buttons.filter { $0.action == .resume || $0.action == .end }.map(\.rect.minY).min() ?? 0
        #expect(textBottom <= buttonTop)
        #expect(layout.size.height > 0 && layout.size.height < 200)
    }

    /// 没有第二句的画成一行的卡片：钮跟着上移，不留一行空的。
    @Test func aCardWithoutADetailIsShorter() throws {
        let engine = GlassBarLayoutEngine(theme: .standard)
        let one = engine.layout(scene(StateMessage(state: .yielded, pauseMessage: "需要“辅助功能”权限", pauseForPermission: true)))
        let two = engine.layout(scene(StateMessage(state: .yielded, pauseMessage: "需要“辅助功能”权限。授权后自动继续", pauseForPermission: true)))
        #expect(one.form == .card && one.caution == two.caution && one.texts.count == 1 && two.texts.count == 2)
        let line = try #require(two.texts.last).height
        #expect(two.size == CGSize(width: one.size.width, height: one.size.height + line))
        #expect(one.buttons.map(\.rect) == two.buttons.map { $0.rect.offsetBy(dx: 0, dy: -line) })
        #expect(one.buttons.map(\.action) == [.openPermissionSettings, .end])
    }

    /// 停下的几张卡，第二行最长的几句（host/screen/trouble.mjs、host/native/permissions.mjs）都只占一行，不省略。
    @Test(arguments: ["点按“+”选择 Hammock，再选“绕过系统保护”", "请移除后重新添加，选择“绕过系统保护”", "请检查网络，或打开“使用系统代理”", "请重新打开 Hammock"])
    func whatToDoNextFitsOnOneLine(next: String) throws {
        let layout = GlassBarLayoutEngine(theme: .standard).layout(scene(StateMessage(state: .yielded, pauseMessage: "需要“辅助功能”权限。\(next)", pauseForPermission: true)))
        #expect(layout.texts.count == 2)
        let line = try #require(layout.texts.last), engine = GlassBarLayoutEngine(theme: .standard)
        let short = engine.layout(scene(StateMessage(state: .yielded, pauseMessage: "需要“辅助功能”权限。短", pauseForPermission: true)))
        #expect(line.2 == short.texts.last?.2, "和一个字的一样高")
    }

    /// “已聆听 30 分钟”不是出错：没有感叹号，左边一颗灰的光珠，右边一个麦克风钮，都和两行字居中对齐；字放得下，不省略。
    @Test func timeUpCardIsCalm() throws {
        let ended = flowScene([
            .inbound(.voice(VoiceMessage(available: true, state: .live)), at: 0),
            .inbound(.voice(VoiceMessage(available: true, state: .ended, reason: .limit)), at: 1800),
        ], at: 1800)
        #expect(ended.title == "已聆听 30 分钟" && ended.subtitle == "为避免持续计费已自动停止。")
        let layout = GlassBarLayoutEngine(theme: .standard).layout(ended)
        #expect(layout.form == .card && layout.caution == nil)
        #expect(layout.texts.count == 2)
        let bead = try #require(layout.bead), mic = try #require(layout.micButton)
        #expect(layout.buttons.map(\.action) == [.startVoice] && mic.rect.width == 34)
        #expect(bead.midY == layout.size.height / 2 && mic.rect.midY == layout.size.height / 2)
        let left = layout.texts.map(\.origin.x)
        #expect(left[0] == left[1] && left[0] > bead.maxX, "两行字左边对齐，在光珠右边")
        #expect(layout.texts.allSatisfy { $0.origin.x + $0.line.width <= mic.rect.minX }, "字不压到麦克风钮")
    }

    /// 要去我们自己的设置里补一样的几张、不支持本机识别的那张，和“麦克风未授权”是同一种：一样宽，标题只占一行，钮在同样的地方；
    /// 多写了一句的，只多出那一行。
    @Test func settingsCardsLookLikeTheMicrophoneCard() throws {
        let engine = GlassBarLayoutEngine(theme: .standard)
        let microphone = engine.layout(flowScene([
            .inbound(.voice(VoiceMessage(available: true, state: .connecting)), at: 0),
            .inbound(.voice(VoiceMessage(available: true, state: .ended, reason: .error, error: VoiceError(code: .micDenied))), at: 1),
        ], at: 1))
        #expect(microphone.buttons.map(\.action) == [.openMicSettings, .dismissVoice] && microphone.texts.count == 1)
        for sample in SnapshotScenes.settings() {
            let card = engine.layout(sample.scene)
            #expect(card.form == .card && card.caution != nil && card.caution == microphone.caution, "\(sample.id)")
            #expect(card.texts.count == (sample.scene.subtitle == nil ? 1 : 2) && card.texts.first?.origin == microphone.texts.first?.origin, "\(sample.id)")
            let extra = card.texts.dropFirst().map(\.height).reduce(0, +)
            #expect(card.size == CGSize(width: microphone.size.width, height: microphone.size.height + extra), "\(sample.id)")
            #expect(card.buttons.map(\.action) == sample.scene.actions.map(\.id), "\(sample.id)")
            let first = try #require(card.buttons.first).rect, reference = microphone.buttons[0].rect
            #expect(first.origin == reference.origin.applying(CGAffineTransform(translationX: 0, y: extra)), "\(sample.id)")
            #expect(card.buttons.allSatisfy { $0.rect.height == reference.height && $0.rect.maxX < card.size.width }, "\(sample.id)")
        }
    }
}
