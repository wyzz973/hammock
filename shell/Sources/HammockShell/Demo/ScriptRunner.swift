import AppKit
import ShellCore

/// 回放脚本：普通行当作主机发来的消息，带 "$" 的行模拟人手（见 ShellCore/Script.swift）。
/// 外壳发出的消息照常写到标准输出，便于对照。
@MainActor final class ScriptRunner {
    private let steps: [ScriptStep]
    private let controller: ShellController
    private var index = 0
    var onFinish: (() -> Void)?
    /// 脚本里的等待都乘这个倍数（配合 --slow）。
    var timeScale = 1.0
    /// 截图：给名字，截下演示区域。
    var onCapture: ((String) -> Void)?

    init(steps: [ScriptStep], controller: ShellController) {
        self.steps = steps
        self.controller = controller
    }

    func start() {
        index = 0
        next()
    }

    private func next() {
        guard index < steps.count else {
            onFinish?()
            return
        }
        let step = steps[index]
        index += 1
        DispatchQueue.main.asyncAfter(deadline: .now() + Double(step.delayMs) / 1000 * timeScale) { [weak self] in
            MainActor.assumeIsolated { self?.run(step) }
        }
    }

    private func run(_ step: ScriptStep) {
        switch step.item {
        case .message(let message):
            if message.typeName != "voice_level" { Log.write("回放：第 \(step.line) 行 \(message.typeName)") }
            // 和标准输入来的一样走：音量只交给绘制层做动画。
            controller.receive(message)
            next()
        case .directive(let directive):
            perform(directive, line: step.line)
        }
    }

    private func perform(_ d: ScriptDirective, line: Int) {
        switch d {
        case .wait(let ms):
            DispatchQueue.main.asyncAfter(deadline: .now() + Double(ms) / 1000 * timeScale) { [weak self] in
                MainActor.assumeIsolated { self?.next() }
            }
        case .summon:
            Log.write("回放：第 \(line) 行 按召唤键")
            controller.summon(eventTime: Clock.now)
            next()
        case .type(let text):
            Log.write("回放：第 \(line) 行 打字“\(text)”")
            typeOut(Array(text), typed: "")
        case .key(let key):
            Log.write("回放：第 \(line) 行 按 \(key)")
            pressKey(key)
            next()
        case .click(let action):
            Log.write("回放：第 \(line) 行 点 \(action.rawValue)")
            if action == .summon {
                controller.summon(eventTime: Clock.now)
            } else {
                controller.dispatch(.action(action, origin: .scripted, at: Clock.now))
            }
            next()
        case .note(let text):
            Log.write("回放：\(text)")
            next()
        case .capture(let name):
            onCapture?(name)
            next()
        }
    }

    /// 一个字一个字地打进输入框，像人打字一样。
    private func typeOut(_ remaining: [Character], typed: String) {
        guard let first = remaining.first else {
            next()
            return
        }
        let text = typed + String(first)
        controller.bar.input.stringValue = text
        // 像真的打字一样，插入点停在最后，不留选中。
        if let editor = controller.bar.input.currentEditor() as? NSTextView {
            editor.setSelectedRange(NSRange(location: (text as NSString).length, length: 0))
        }
        controller.dispatch(.inputChanged(text))
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.045 * timeScale) { [weak self] in
            MainActor.assumeIsolated { self?.typeOut(Array(remaining.dropFirst()), typed: text) }
        }
    }

    /// 按键和胶囊有键盘焦点时一样：回车是当前场景的默认按钮，esc 是取消按钮（聆听时是提交和取消）。
    private func pressKey(_ key: String) {
        let model = controller.model
        let scene = BarSceneBuilder.build(model, now: Clock.now, behavior: controller.reducer.behavior)
        switch key {
        case "return":
            if model.listening != nil {
                controller.dispatch(.submit(at: Clock.now))
            } else if let action = scene.defaultAction {
                controller.dispatch(.action(action, origin: .scripted, at: Clock.now))
            }
        case "escape":
            if model.listening != nil {
                controller.dispatch(.cancel(at: Clock.now))
            } else if let action = scene.cancelAction {
                controller.dispatch(.action(action, origin: .scripted, at: Clock.now))
            }
        case "tab":
            controller.dispatch(.toggleMode)
        default:
            break
        }
    }
}
