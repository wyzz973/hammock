import AppCore
import SwiftUI

/// 完成，运行一条试试：照着念，或者点一条。到这一步主机才起，所以先等它起来。
struct ReadyStep: View {
    let flow: OnboardingFlow
    @Environment(\.look) private var look

    /// 数字和字之间不空格：空了，本机认得的那几句就认不出来，要多等模型半秒。
    private static let lines = ["打开计算器，计算320乘12", "把音量调到30%", "新建一条备忘录，写上明天买牛奶"]

    var body: some View {
        let trying = flow.trying, missing = flow.missing, typing = flow.typing
        // 屏幕、控制少一样就做不了事；不用语音可以打字，不算没设置完
        StepPage(missing.contains { $0 != .hear } ? "设置未完成" : "设置完成", dots: StepDots(nil, done: flow.given), back: flow.back) {
            Text(typing ? "试试输入" : "试试说").lettering(.group, Tone.text2).padding(.top, 22).padding(.leading, 2)
            VStack(spacing: 9) {
                ForEach(Self.lines, id: \.self) { words in SayLine(words, typed: typing, said: trying.saying == words) { trying.say(words) }.disabled(!trying.ready) }
            }
            .padding(.top, 9)
            now.padding(.top, 16).animation(look.motion(Pace.settle), value: trying.now)
            if let first = missing.first {
                Hint("未设置：\(missing.compactMap { Self.names[$0] }.joined(separator: "、"))", link: ("继续设置", { flow.fetch(first) }))
            }
        } buttons: {
            GoButton("完成") { flow.done() }
        }
    }

    private static let names: [FirstRun.Step: String] = [.hear: Gift.hear.name, .see: Gift.see.name, .act: Gift.act.name]

    // MARK: 现在怎么样

    @ViewBuilder private var now: some View {
        switch flow.trying.now {
        case .waking: StateLine("正在启动…", .wait)
        case .retrying: StateLine("启动失败，正在重试…", .wait)
        case .restarting(let dropped): StateLine(dropped ? "正在重新连接…" : "正在重新启动…", .wait)
        case .down: Stuck("启动失败，将自动重试", log: flow.doors.log)
        case .held: StateLine(OldApp.waiting, .wait)
        case .quitting: StateLine("正在退出…", .wait)
        case .working: StateLine("正在执行…", .wait)
        case .unsaid: StateLine("发送失败，请重试", .no)
        case .done: StateLine("已完成", .ok)
        case .connecting: StateLine("正在连接麦克风…", .wait)
        case .listening:
            HStack(spacing: 9) {
                Circle().fill(Dye.mintDeep).frame(width: 9, height: 9)
                Text("正在聆听").lettering(Lettering(size: 14, weight: .medium), Tone.done)
            }
            .tells("正在聆听", .ok)
        case .typing: Shortcut(key: SummonKey(flow.model.status?.shell.hotkey).shown)
        case .muted: ask("已静音，点按胶囊上的麦克风恢复")
        case .resting: ask("点按胶囊上的麦克风开始")
        case .trouble(let code): StateLine((flow.model.status?.trouble(code) ?? Trouble(voice: code)).inGuide().line, .no)
        }
    }

    /// 要他做点什么，不是在等，也不是出错。
    private func ask(_ words: String) -> some View { Text(words).lettering(Lettering(size: 14, weight: .medium)).fixedSize(horizontal: false, vertical: true) }
}

/// 打字用的快捷键，照现在设的画成一个键。
private struct Shortcut: View {
    let key: String

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 7)
        HStack(spacing: 10) {
            Text("输入指令").lettering(Lettering(size: 14, weight: .medium))
            Text(key).lettering(Lettering(size: 13, weight: .medium), Tone.text2)
                .padding(.horizontal, 9)
                .padding(.vertical, 4)
                .background(Tone.tile, in: shape)
                .ring(Tone.fieldLine, 1, in: shape)
        }
        .accessibilityElement(children: .combine)
    }
}

/// 没成，底下跟着一个点得开的：为什么要到日志里才看得到的，是日志；坏了哪个文件的，是那个文件。
struct Stuck: View {
    private let words: String
    private let link: (title: String, act: () -> Void)?

    init(_ words: String, log: @escaping () -> Void) { (self.words, link) = (words, ("打开日志", log)) }

    /// 说的不是哪个文件坏了的，就只有这一句。
    init(_ trouble: Trouble, reveal: @escaping ([URL]) -> Void) { (words, link) = (trouble.line, trouble.file.map { file in (Wording.reveal, { reveal([file]) }) }) }

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            StateLine(words, .no)
            if let link { LinkButton(link.title, kind: .blue, action: link.act).padding(.leading, 30) }
        }
    }
}
