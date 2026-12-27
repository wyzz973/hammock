import AppUISamples
import SwiftUI
import Testing
@testable import AppUI

/// 一条会变的状态行。
@MainActor @Observable
private final class Doing {
    var words = "正在连接…"
    var kind = StateLine.Kind.wait
}

private struct Line: View {
    let doing: Doing
    var body: some View { StateLine(doing.words, doing.kind).padding(40) }
}

extension Screens {
@Suite("读屏")
@MainActor
struct ReaderTests {
    @Test func 每个能按能填的都有名字() {
        let window = TestWindow.open(PartsSheet())
        defer { window.close() }
        let controls = Reader.read(window).filter(\.isControl)
        #expect(controls.count > 30)
        for control in controls { #expect(!control.name.trimmingCharacters(in: .whitespaces).isEmpty, "\(control)") }
    }

    @Test func 念得出是什么现在怎么样() {
        let window = TestWindow.open(VStack {
            Tiles("服务商", [("a", "甲", "一"), ("b", "乙", "二")], chosen: "b") { _ in }
            KeyField(text: .constant(""), tail: "4f2a")
            LineField("地址", text: .constant("http://localhost"))
            Switch("声音", isOn: true) { _ in }
            CheckTile("导入已有设置", isOn: true) { _ in }
            CheckTile("不导入", isOn: false) { _ in }
            Popup("语音识别", [Popup.Item(1, "本机识别"), Popup.Item(2, "MOSS")], chosen: 2) { _ in }
            StepDots(.hear, done: [.think])
            StateLine("密钥无效", .no)
        })
        defer { window.close() }
        let heard = Reader.read(window)
        func named(_ name: String) -> Reader.Heard? { heard.first { $0.name.hasPrefix(name) } }
        #expect(named("甲")?.selected == false && named("甲")?.name.contains("一") == true, "底下的小字也念")
        #expect(named("乙")?.selected == true)
        #expect(named("API 密钥")?.role == "AXTextField")
        #expect(named("API 密钥")?.hint.hasSuffix("4f2a") == true, "念得出存着的是哪一把")
        #expect(named("地址")?.value == "http://localhost")
        #expect(named("声音")?.role == "AXCheckBox" && named("声音")?.value == "1")
        #expect(named("导入已有设置")?.role == "AXCheckBox" && named("导入已有设置")?.value == "1" && named("不导入")?.value == "0")
        for _ in 0..<4 where Reader.read(window).first(where: \.focused)?.name != "声音" { Pretend.press(.tab, in: window) }
        #expect(Reader.read(window).first(where: \.focused)?.name == "声音", "键盘走到开关上，读屏也得知道")
        #expect(named("语音识别")?.value == "MOSS")
        #expect(named("第 2 步")?.name == "第 2 步，共 4 步")
        #expect(heard.contains { ($0.name + $0.value).contains("密钥无效") })
    }

    @Test func 小窗开着时不念下面的() async {
        let stage = await SettingsScene.Stage.ready(.model)
        defer { stage.window.close() }
        func names() -> [String] { Reader.read(stage.window).filter(\.isControl).map(\.name) }
        #expect(names().contains("通用") && names().contains("编辑 DeepSeek"))
        stage.picking.connect("compatible", .model)
        await stage.until { names().contains("保存") }
        #expect(names().contains("保存"))
        #expect(!names().contains("通用"), "侧栏在小窗底下")
        #expect(!names().contains("编辑 DeepSeek"))
    }

    @Test func 左边的画面说得出还差哪几项() {
        #expect(Stage.told(given: [], caption: "未启动", menu: nil) == "示意图，未完成：模型、语音、屏幕、控制，未启动")
        #expect(Stage.told(given: Set(Gift.allCases), caption: "正在聆听", menu: Stage.menu("Hammock", typed: false)) == "示意图，正在聆听，“更多”菜单：静音、输入指令…、更换模型…、设置…、隐藏胶囊、退出 Hammock")
        #expect(Stage.menu("Hammock", typed: true).joined().first == "输入指令…", "不用语音的，菜单里没有“静音”")
    }

    @Test func 成了没成各念一次等着的不念() async {
        var said: [String] = []
        let before = Aloud.say
        Aloud.say = { said.append($0) }
        defer { Aloud.say = before }
        let doing = Doing(), window = TestWindow.open(Line(doing: doing))
        defer { window.close() }
        func turn(_ words: String, _ kind: StateLine.Kind) async {
            (doing.words, doing.kind) = (words, kind)
            await TestWindow.pass(0.05)
        }
        await turn("正在检查图像支持…", .wait)
        #expect(said.isEmpty, "等着的时候一直在变，念了就一直打断他")
        await turn("密钥无效", .no)
        await turn("密钥无效", .no)
        #expect(said == ["密钥无效"])
        await turn("正在连接…", .wait)
        await turn("连接成功", .ok)
        #expect(said == ["密钥无效", "连接成功"])
    }
}
}
