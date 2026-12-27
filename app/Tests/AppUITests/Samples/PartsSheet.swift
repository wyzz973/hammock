import AppUI
import SwiftUI

/// 零件总览：每种零件的每个样子都在一张图上。
public struct PartsSheet: View {
    @State private var name = "我的服务"
    @State private var key = "sk-not-a-real-key-4f2a"
    @State private var empty = ""

    public init() {}

    public var body: some View {
        HStack(alignment: .top, spacing: 28) {
            column {
                part("大按钮、只有字的") {
                    HStack(spacing: 18) {
                        GoButton("开始设置") {}
                        GoButton("继续") {}.disabled(true)
                        LinkButton("跳过") {}
                        LinkButton("获取密钥", kind: .blue) {}
                    }
                }
                part("小按钮") {
                    HStack(spacing: 9) {
                        SmallButton("编辑") {}
                        SmallButton("保存", kind: .tint) {}
                        SmallButton("还原…", kind: .danger) {}
                        SmallButton("编辑") {}.disabled(true)
                        SmallButton("保存", kind: .tint) {}.disabled(true)
                    }
                }
                part("开关、弹出选择") {
                    HStack(spacing: 14) {
                        Switch("开着", isOn: true) { _ in }
                        Switch("关着", isOn: false) { _ in }
                        Switch("按不了", isOn: true) { _ in }.disabled(true)
                    }
                    HStack(spacing: 14) {
                        Popup("主模型", [.init("a", "DeepSeek Flash")], chosen: "a") { _ in }
                        Popup("视觉模型", [.init("a", "GPT-6.1 Terra")], chosen: "a") { _ in }.disabled(true)
                    }
                }
                part("能挑的块") {
                    Tiles("服务商", [("a", "DeepSeek", ""), ("b", "OpenAI", "GPT"), ("c", "Anthropic", "Claude"), ("d", "其他", "更多服务商")], chosen: "a") { _ in }
                }
                part("能勾的块") {
                    CheckTile("勾上的", isOn: true) { _ in }
                    CheckTile("没勾的", isOn: false) { _ in }
                }
                part("输入框、密钥框") {
                    KeyField(text: $key, size: .big) { LinkButton("获取密钥", kind: .blue) {} }
                    KeyField(text: $empty, tail: "4f2a")
                    HStack(spacing: 10) { LineField("名称", text: $name); LineField("地址", text: $empty, prompt: "http://localhost:11434/v1") }
                }
            }
            column {
                part("并排的卡") {
                    Ways("语音", [("a", "语音识别", .words), ("b", "实时语音", .wave), ("c", "关闭", .mute)], chosen: "a") { _ in }
                }
                CardGroup("服务商") {
                    Row("DeepSeek") { Tag("已连接", .ok); SmallButton("编辑") {} }
                    Row("OpenAI") { Tag("密钥无效", .no); SmallButton("编辑") {} }
                    Row("服务地址", "音频会发送给 OpenAI") { Text("跟随系统").lettering(.row, Tone.text2) }
                    Row("登录时启动") { Switch("登录时启动", isOn: false) { _ in } }
                }
                part("到哪儿了") {
                    HStack(spacing: 22) { Meter(level: 0.95); Spinner(); DoneMark() }
                    StateLine("等待授权…", .wait)
                    StateLine("连接成功，0.6 秒", .ok)
                    StateLine("密钥无效。从 OpenAI 重新复制完整密钥", .no)
                }
            }
            column {
                part("胶囊、光珠") {
                    VStack(alignment: .leading, spacing: 18) {
                        CapsuleFace("未启动", soft: true, bead: Bead(lit: 0), mic: MicButton(hearing: 0, sweep: 0))
                        CapsuleFace("正在执行", soft: false)
                    }
                    .padding(24)
                    .background(LinearGradient(colors: [Color(hex: 0xB4F2DF), Color(hex: 0xB5DAFB)], startPoint: .topLeading, endPoint: .bottomTrailing), in: RoundedRectangle(cornerRadius: 16))
                }
                part("画出来的系统设置") {
                    SystemSwitch(page: "录屏与系统录音", app: "Hammock", isOn: false) {}
                    SystemList(page: "系统与 App 保护覆盖", app: "Hammock", state: .absent) {}
                    SystemList(page: "系统与 App 保护覆盖", app: "Hammock", state: .some) {}
                }
                part("示例指令") {
                    SayLine("把音量调到30%") {}
                    SayLine("把音量调到30%", said: true) {}.disabled(true)
                }
                part("图标") {
                    let glyphs = Array(Glyph.allCases.enumerated())
                    ForEach([glyphs.prefix(8), glyphs.dropFirst(8)], id: \.first?.offset) { line in HStack(spacing: 20) { ForEach(Array(line), id: \.offset) { Icon($0.element, size: 20) } } }
                }
                part("字") {
                    Text("设置语音").lettering(.title)
                    Text("选择语音识别方式。").lettering(.lead, Tone.text2)
                    Text("模型 Hammock").lettering(.heading)
                    Text("版本 1.0.0").lettering(.intro, Tone.text2)
                }
            }
        }
        .padding(32)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(Tone.bg)
    }

    private func column(@ViewBuilder _ content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 24, content: content).frame(width: 400, alignment: .topLeading)
    }

    private func part(_ name: String, @ViewBuilder _ content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(name).lettering(.group, Tone.text3)
            content()
        }
    }
}
