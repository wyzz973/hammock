import CoreGraphics
import ShellCore

/// 快照里的每个场景都由真实的状态机走出来（喂消息、按按钮），而不是手写 BarScene，
/// 这样快照同时检查了状态机到场景的那一段。
enum SnapshotScenes {
    struct BarSample {
        var id: String
        var title: String
        var scene: BarScene
        /// 对话的音量（你的、它的）：快照里光珠鼓起多少、细环和音量弧画多少。
        var levels: (input: Double, output: Double) = (0, 0)
        /// 挂在胶囊下方的气泡（它说的话）；`captionSpoken` 为 false 是只写不念的。
        var caption: String?
        var captionSpoken = true
    }

    /// 从空模型开始喂一串事件，在 `at` 时刻取场景。
    static func scene(_ events: [ShellEvent], at time: Double) -> BarScene {
        var model = ShellModel()
        let reducer = ShellReducer()
        for event in events { _ = reducer.reduce(&model, event) }
        return BarSceneBuilder.build(model, now: time)
    }

    static func acting(_ t: Double, title: String = "正在填写抄送人") -> [ShellEvent] {
        [
            .inbound(.state(StateMessage(state: .planning)), at: t),
            .inbound(.state(StateMessage(state: .acting)), at: t + 0.5),
            .inbound(.step(StepMessage(title: title)), at: t + 1),
        ]
    }

    static func bar() -> [BarSample] {
        let confirm = ConfirmMessage(id: "c_1", title: "要发送这封邮件吗？", reason: "发送后无法撤回。",
                                     facts: [ConfirmFact(label: "收件人", value: "张三"), ConfirmFact(label: "抄送", value: "李四"),
                                             ConfirmFact(label: "主题", value: "转发：Q4 评审材料")],
                                     primary: "发送", secondary: "取消", timeoutMs: 30_000)
        let notice = HotkeyNotice(shortcut: Shortcut.summonDefault.display, reasons: ["已被其他应用占用"],
                                  suggestion: Shortcut.summonFallbacks[0].display, suggestionConfig: Shortcut.summonFallbacks[0].configString)
        return [
            BarSample(id: "idle", title: "待命", scene: scene([], at: 0)),
            BarSample(id: "listening", title: "输入（打字）", scene: scene([.summon(at: 0), .inputChanged("把这封邮件转发给张三，抄送李四")], at: 1)),
            BarSample(id: "planning", title: "规划", scene: scene([.inbound(.state(StateMessage(state: .planning)), at: 0)], at: 1)),
            BarSample(id: "acting", title: "执行", scene: scene(acting(0), at: 5)),
            BarSample(id: "guiding", title: "指引", scene: scene([
                .summon(at: 0), .toggleMode, .inputChanged("导出为 PDF"), .submit(at: 1),
                .inbound(.state(StateMessage(state: .acting)), at: 1.2),
                .inbound(.step(StepMessage(title: "点“PDF…”")), at: 1.3),
            ], at: 2)),
            BarSample(id: "confirm-card", title: "等待确认", scene: scene(acting(0, title: "正在发送") + [.inbound(.confirm(confirm), at: 10)], at: 16)),
            BarSample(id: "confirm-compact", title: "等待确认（无清单）", scene: scene(acting(0, title: "正在发送") + [
                .inbound(.confirm(ConfirmMessage(id: "c_2", title: "要删除这个文件吗？", reason: "删除后可能无法恢复。", primary: "删除", secondary: "取消")), at: 10),
            ], at: 16)),
            BarSample(id: "yielded", title: "暂停：检测到你在操作", scene: scene(acting(0) + [.inbound(.state(StateMessage(state: .yielded)), at: 6)], at: 7)),
            BarSample(id: "paused-model", title: "暂停：模型未响应", scene: scene(acting(0) + [
                .inbound(.state(StateMessage(state: .yielded, pauseMessage: "模型未响应")), at: 6),
            ], at: 7)),
            BarSample(id: "paused-permission", title: "暂停：需要辅助功能权限", scene: scene(acting(0) + [
                .inbound(.state(StateMessage(state: .yielded, pauseMessage: "需要“辅助功能”权限",
                                             pauseForPermission: true)), at: 6),
            ], at: 7)),
            BarSample(id: "failed", title: "无法完成", scene: scene(acting(0) + [
                .inbound(.fail(FailMessage(message: "未找到目标，已停止。请换个说法重试")), at: 9),
            ], at: 9)),
            BarSample(id: "stopped", title: "已停止", scene: scene(acting(0, title: "正在找联系人") + [.action(.stop, origin: .physical, at: 4)], at: 4.2)),
            BarSample(id: "notice", title: "快捷键不可用", scene: scene([.hotkeyConflict(notice, at: 0)], at: 0)),
            BarSample(id: "hidden", title: "刚隐藏", scene: scene([.command(.hide, origin: .physical, at: 0)], at: 0.1)),
            BarSample(id: "hidden-no-hotkey", title: "刚隐藏，快捷键不可用", scene: scene([.hotkeyApplied(Shortcut.summonDefault, works: false), .command(.hide, origin: .physical, at: 0)], at: 0.1)),
            BarSample(id: "hidden-mic", title: "刚隐藏，麦克风正在关闭", scene: scene([
                .inbound(.voice(VoiceMessage(available: true, state: .live, local: true)), at: 0), .command(.hide, origin: .physical, at: 1),
            ], at: 1.1)),
        ] + voice()
    }

    // MARK: 对话

    static func voiceStatus(_ t: Double, state: VoiceState = .live, muted: Bool? = nil, gated: Bool? = nil, screen: VoiceScreen? = nil, quiet: Bool? = nil) -> ShellEvent {
        .inbound(.voice(VoiceMessage(available: true, state: state, muted: muted, gated: gated, screen: screen, quiet: quiet)), at: t)
    }

    /// 它在看屏幕时的对话条（屏幕边缘淡流光那张图里也用它）。
    static func watchingConversation() -> BarScene {
        let summoned: [ShellEvent] = [voiceStatus(0, state: .off, screen: .off), .summon(at: 0.2)]
        return scene(summoned + [.action(.startVoice, origin: .physical, at: 0.5), voiceStatus(0.9, screen: .on)], at: 1.2)
    }

    static func voiceEnded(_ t: Double, code: String) -> ShellEvent {
        .inbound(.voice(VoiceMessage(available: true, state: .ended, reason: .error, error: VoiceError(code: VoiceErrorCode(raw: code)))), at: t)
    }

    /// 对话的各个画面（docs/UX.md 第 6 节“对话”）。
    static func voice() -> [BarSample] {
        // 连接了语音服务（hello 之后主机先发一条 voice），按快捷键，点麦克风钮开始对话。
        let summoned: [ShellEvent] = [voiceStatus(0, state: .off), .summon(at: 0.2)]
        let started = summoned + [.action(.startVoice, origin: .physical, at: 0.5)]
        let live = started + [voiceStatus(0.9)]
        let said = live + [.inbound(.voiceText(text: "帮我把这封邮件转发给张三，抄送李四", final: true), at: 1.6)]
        // 说完 2 秒还没做完，对话条变成状态条。
        let task = said + [
            .inbound(.voiceIntent(text: "把这封邮件转发给张三，抄送李四", mode: .act), at: 1.7),
            .inbound(.state(StateMessage(state: .acting)), at: 2),
            .inbound(.step(StepMessage(title: "正在填写收件人")), at: 2.1),
            .timer(.talkHold, at: 3.7),
        ]
        let confirm = ConfirmMessage(id: "c_9", title: "要发送这封邮件吗？", reason: "发送后无法撤回。",
                                     facts: [ConfirmFact(label: "收件人", value: "张三"), ConfirmFact(label: "抄送", value: "李四"),
                                             ConfirmFact(label: "主题", value: "转发：Q4 评审材料")],
                                     primary: "发送", secondary: "取消", timeoutMs: 30_000)
        return [
            BarSample(id: "voice-connecting", title: "对话：正在连接（光珠转快，麦克风钮灰色转圈）", scene: scene(started, at: 0.6)),
            BarSample(id: "voice-live", title: "对话条：还没开口", scene: scene(live, at: 1.2)),
            BarSample(id: "voice-you-speaking", title: "对话：你在说（前半句定稿，后半句还没定稿）", scene: scene(live + [
                .inbound(.voiceText(text: "把这封邮件转发给张三，", final: true), at: 1.4),
                .inbound(.voiceText(text: "把这封邮件转发给张三，抄送李四", final: false), at: 1.8),
            ], at: 1.9), levels: (0.7, 0)),
            BarSample(id: "voice-it-speaking", title: "对话：它在说（话在气泡里，光珠放细环）", scene: scene(said + [
                .inbound(.caption(CaptionMessage(text: "好，我把这封邮件转发给张三，抄送李四。", final: false, spoken: true)), at: 2),
            ], at: 2.4), levels: (0, 0.8), caption: "好，我把这封邮件转发给张三，抄送李四。"),
            BarSample(id: "voice-muted", title: "对话：已静音", scene: scene(live + [.action(.muteVoice, origin: .physical, at: 1.5), voiceStatus(1.6, muted: true)], at: 1.7)),
            BarSample(id: "voice-gated", title: "对话：暂停聆听（正在回答、回声消不掉）", scene: scene(said + [voiceStatus(2, gated: true)], at: 2.2), levels: (0, 0.6),
                      caption: "好，我把这封邮件转发给张三。"),
            BarSample(id: "voice-status-mic", title: "对话开着时的状态条：停止钮左边多一个小麦克风", scene: scene(task, at: 4), levels: (0.5, 0)),
            BarSample(id: "voice-confirm-mic", title: "对话开着时的确认卡：右上角小麦克风", scene: scene(task + [.inbound(.confirm(confirm), at: 4)], at: 10)),
            BarSample(id: "voice-mic-denied", title: "麦克风未授权", scene: scene(started + [voiceStatus(0.6, state: .connecting), voiceEnded(3, code: "mic_denied")], at: 3)),
            BarSample(id: "voice-not-connected", title: "无法连接语音服务", scene: scene(started + [voiceEnded(2, code: "connect")], at: 2)),
            BarSample(id: "voice-ended", title: "对话已结束", scene: scene(live + [.action(.endVoice, origin: .physical, at: 3)], at: 3.1)),
            BarSample(id: "voice-time-up", title: "满 30 分钟自动停止：不是出错，点麦克风继续", scene: scene(live + [
                .inbound(.voice(VoiceMessage(available: true, state: .ended, reason: .limit)), at: 1800),
            ], at: 1800.1)),
            BarSample(id: "voice-ask-mic", title: "连接了语音服务时的输入条：开始钮左边有“⋯”和麦克风钮", scene: scene(summoned, at: 0.4)),
            BarSample(id: "voice-typing", title: "对话开着时打字：那一行变成输入框，麦克风不关", scene: scene(live + [.summon(at: 2), .inputChanged("顺便把附件也存到桌面")], at: 2.5)),
            BarSample(id: "voice-yielded-mic", title: "对话开着时的暂停：小麦克风在最右边", scene: scene(task + [.inbound(.state(StateMessage(state: .yielded)), at: 4)], at: 4.5)),
            BarSample(id: "voice-failed-mic", title: "对话开着时的无法完成：右上角小麦克风", scene: scene(task + [
                .inbound(.fail(FailMessage(message: "未找到目标，已停止。请换个说法重试")), at: 5),
            ], at: 5)),
            BarSample(id: "voice-mic-missing", title: "未找到可用的麦克风", scene: scene(started + [voiceEnded(1, code: "mic_unavailable")], at: 1)),
            BarSample(id: "voice-no-key", title: "语音服务缺少密钥", scene: scene(started + [voiceEnded(1, code: "no_key")], at: 1)),
            BarSample(id: "voice-reconnecting", title: "对话：断开后正在重新连接（麦克风钮转圈）", scene: scene(said + [voiceStatus(3, state: .connecting)], at: 3.2)),
            BarSample(id: "voice-status-muted", title: "对话开着时的状态条：小麦克风静音", scene: scene(task + [.action(.muteVoice, origin: .physical, at: 4)], at: 4.1)),
            // 它在看屏幕（接的语音模型能看屏幕时）。
            BarSample(id: "voice-screen-on", title: "正在读取屏幕：麦克风钮左边的屏幕钮是薄荷色", scene: watchingConversation()),
            BarSample(id: "voice-screen-off", title: "已停止读取屏幕：屏幕钮灰色加斜线", scene: scene(live + [
                voiceStatus(1.0, screen: .on), .action(.screenOff, origin: .physical, at: 1.5),
            ], at: 1.6)),
            BarSample(id: "voice-screen-paused", title: "暂停读取屏幕（正在输入密码）：屏幕钮半亮", scene: scene(live + [voiceStatus(1.0, screen: .paused)], at: 1.2)),
            BarSample(id: "voice-screen-status", title: "正在读取屏幕时的状态条：小屏幕在小麦克风左边", scene: scene(task + [voiceStatus(3.8, screen: .on)], at: 4), levels: (0.4, 0)),
            BarSample(id: "voice-screen-confirm", title: "正在读取屏幕时的确认卡：右上角小屏幕和小麦克风", scene: scene(task + [voiceStatus(3.8, screen: .on), .inbound(.confirm(confirm), at: 4)], at: 10)),
        ]
    }

    // MARK: 只听不说

    private static func local(_ t: Double, _ state: VoiceState = .live, muted: Bool? = nil) -> ShellEvent {
        .inbound(.voice(VoiceMessage(available: true, state: state, muted: muted, local: true)), at: t)
    }

    /// 只听不说时的各个样子：平时的小胶囊、一开口的对话条、手上有事。
    static func ears() -> [BarSample] {
        let said: [ShellEvent] = [local(0), .inbound(.voiceText(text: "把这份周报导出来", final: false), at: 1)]
        return [
            BarSample(id: "ear-live", title: "正在聆听", scene: scene([local(0)], at: 1)),
            BarSample(id: "ear-muted", title: "已静音", scene: scene([local(0, muted: true)], at: 1)),
            BarSample(id: "ear-connecting", title: "正在连接麦克风", scene: scene([local(0, .connecting)], at: 1)),
            BarSample(id: "ear-talk", title: "正在说话", scene: scene(said, at: 1.1), levels: (0.6, 0)),
            BarSample(id: "ear-working", title: "正在执行", scene: scene([local(0)] + acting(1), at: 5)),
            BarSample(id: "ear-typing", title: "输入指令", scene: scene([local(0), .summon(at: 1)], at: 2)),
        ]
    }

    // MARK: 要去设置里补一样

    /// 没装语音组件、没填密钥这几张，还有语音服务出了别的事的几张。单独一组，上面那些图的编号不动。
    static func settings() -> [BarSample] {
        func ended(_ error: VoiceError, local: Bool = false) -> BarScene {
            scene([
                .inbound(.voice(VoiceMessage(available: true, state: .connecting, local: local)), at: 0),
                .inbound(.voice(VoiceMessage(available: true, state: .ended, local: local, reason: .error, error: error)), at: 1),
            ], at: 1)
        }
        return [
            BarSample(id: "ear-missing", title: "未安装语音组件", scene: ended(VoiceError(code: .earMissing, page: .voice), local: true)),
            BarSample(id: "ear-unsupported", title: "本机识别不可用", scene: ended(VoiceError(code: .earUnsupported, page: .voice), local: true)),
            BarSample(id: "voice-no-key", title: "语音服务缺少密钥，去设置里填", scene: ended(VoiceError(code: .noKey, page: .voice))),
            BarSample(id: "voice-bad-key", title: "语音服务的密钥无效", scene: ended(VoiceError(code: .badKey, page: .voice))),
            BarSample(id: "paused-no-key", title: "暂停：模型缺少密钥", scene: scene(acting(0) + [
                .inbound(.state(StateMessage(state: .yielded, pauseMessage: "DeepSeek 无法连接。请检查网络，或打开“使用系统代理”", pausePage: .model)), at: 6),
            ], at: 7)),
            BarSample(id: "ear-missing-elsewhere", title: "未安装语音组件，从仓库里直接跑的", scene: ended(VoiceError(code: .earMissing), local: true)),
            BarSample(id: "voice-no-money", title: "语音服务的额度已用尽", scene: ended(VoiceError(code: .noMoney, page: .voice))),
            BarSample(id: "voice-region", title: "语音服务不支持当前地区", scene: ended(VoiceError(code: .region, page: .voice))),
            BarSample(id: "voice-no-access", title: "密钥无权使用此语音模型", scene: ended(VoiceError(code: .noAccess, page: .voice))),
            BarSample(id: "voice-no-model", title: "语音模型不存在", scene: ended(VoiceError(code: .noModel, page: .voice))),
            BarSample(id: "voice-offline", title: "无法连接语音服务，去设置里改网络", scene: ended(VoiceError(code: .offline, page: .model))),
            BarSample(id: "voice-certificate", title: "语音服务的证书不受信任", scene: ended(VoiceError(code: .certificate, page: .model))),
            BarSample(id: "voice-busy", title: "语音服务繁忙", scene: ended(VoiceError(code: .busy))),
            BarSample(id: "voice-down", title: "语音服务异常", scene: ended(VoiceError(code: .down))),
        ]
    }
}
