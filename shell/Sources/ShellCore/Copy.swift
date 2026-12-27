import Foundation

// 外壳上所有给人看的文字都在这里，写法照 docs/dev/writing.md：默认只有标题、状态和按钮，不写说明。

/// 界面上叫它什么。启动器写在环境里，主机起外壳时原样带过来；没有（例如直接从终端起）就是 Hammock。
public enum Product {
    public static let name = named(in: ProcessInfo.processInfo.environment)

    static func named(in environment: [String: String]) -> String {
        let given = environment["HAMMOCK_PRODUCT_NAME"]?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return given.isEmpty ? "Hammock" : given
    }
}

public enum Copy {
    // MARK: 胶囊
    public static let planningTitle = "正在读取屏幕"
    public static let yieldedTitle = "已暂停：检测到你在操作"
    /// 停下的原因（主机给的一段话）拆成标题和第二行：第一个句号之前是发生了什么，之后是下一步做什么。
    public static func pauseParts(_ message: String) -> (title: String, detail: String?) {
        let text = message.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let dot = text.firstIndex(of: "。") else { return (text, nil) }
        let title = String(text[..<dot]).trimmingCharacters(in: .whitespaces)
        let next = String(text[text.index(after: dot)...]).trimmingCharacters(in: .whitespaces)
        return (title.isEmpty ? text : title, next.isEmpty ? nil : next.hasSuffix("。") ? next : next + "。")
    }
    public static let stoppedTitle = "已停止"
    public static let confirmExpired = "超时，已取消"
    public static let confirmApproved = "已确认"
    public static let confirmDenied = "已取消"
    public static let confirmReasonDefault = "此操作需要确认。"
    public static func guideTitle(_ goal: String) -> String { "指引：\(goal)" }
    public static func idleLabel(_ hotkey: String) -> String { "\(Product.name)，按 \(hotkey) 输入指令" }

    // MARK: 按钮
    public static let stop = "停止"
    public static let resume = "继续"
    public static let retry = "重试"
    public static let cancel = "取消"
    /// 卡片上只有它一个钮时。
    public static let close = "关闭"
    public static let switchToAct = "执行"
    public static let more = "更多"

    // MARK: 菜单
    public static let menuListen = "开始聆听"
    public static let menuMute = "静音"
    public static let menuUnmute = "取消静音"
    public static let menuType = "输入指令…"
    public static let menuModel = "更换模型…"
    public static let menuSettings = "设置…"
    public static let menuHide = "隐藏胶囊"
    public static var menuQuit: String { "退出 \(Product.name)" }
    /// 隐藏时写一下怎么叫回来。快捷键没登记上就不能叫用户去按它。
    public static func hiddenNotice(_ hotkey: String?) -> String { hotkey.map { "已隐藏，按 \($0) 显示" } ?? "已隐藏，可从菜单栏显示" }

    // MARK: 输入
    public static let placeholderAct = "输入指令"
    public static let placeholderGuide = "指引模式，输入指令"
    /// 在等回答、胶囊还没有键盘时的占位文字：写怎么接着说。
    public static func placeholderReply(_ hotkey: String) -> String { "点按回答，或按 \(hotkey)" }
    public static let awaitingReply = "等待回答"
    public static let inputLabel = "指令"
    public static let start = "开始"

    // MARK: 读屏播报（规格第 12 节：开始、需要确认、暂停、停止、完成）
    public static func announceStarted(_ title: String?) -> String {
        guard let title, !title.isEmpty else { return "正在执行" }
        return title
    }
    public static func announceConfirm(_ title: String) -> String { "需要确认：\(title)" }
    public static let announceYielded = yieldedTitle
    public static let announceStopped = "已停止"
    public static func announceDone(_ summary: String) -> String { saysNothing(summary) ? justDone : "\(justDone)：\(summary)" }
    /// 做完了，没有别的可说。
    public static let justDone = "已完成"
    /// 结果里只说了做完了，或者什么都没说。“好了”是模型常这么说。
    public static func saysNothing(_ summary: String) -> Bool {
        let words = summary.trimmingCharacters(in: CharacterSet(charactersIn: "。！!.，, ").union(.whitespacesAndNewlines))
        return words.isEmpty || [justDone, "完成", "好了"].contains(words)
    }
    public static func announceFail(_ message: String) -> String { "无法完成：\(message)" }

    // MARK: 组合

    public static func joined(_ parts: [String?]) -> String {
        parts.compactMap { $0?.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }.joined(separator: " · ")
    }

    /// 去掉开头的“正在”：步骤标题“正在填写抄送人”→“填写抄送人”。
    public static func stripDoing(_ title: String) -> String {
        var t = title.trimmingCharacters(in: .whitespaces)
        if t.hasPrefix("正在") { t.removeFirst(2) }
        return t.trimmingCharacters(in: .whitespaces)
    }

    /// 确认卡的主按钮写动作本身。会话没给字时从问话“要……吗”里取两个字的动词。
    public static func confirmVerb(title: String) -> String { verbFromQuestion(title) ?? "继续" }

    /// 确认卡的次按钮。要确认的那件事本身就是取消（退订、撤单）时，再写“取消”分不清是哪一个。
    public static func confirmDeny(verb: String) -> String { verb.hasPrefix(cancel) ? "不" + verb : cancel }

    static func verbFromQuestion(_ title: String) -> String? {
        var t = title.trimmingCharacters(in: .whitespaces)
        guard t.hasPrefix("要") else { return nil }
        t.removeFirst()
        if t.hasSuffix("吗") { t.removeLast() }
        let verb = String(t.prefix(2))
        guard verb.count == 2, verb.unicodeScalars.allSatisfy({ (0x4E00...0x9FFF).contains($0.value) }) else { return nil }
        return verb
    }

    /// 确认卡底部、倒计时细条旁边的一句话：倒计时走完等于不做。
    public static func confirmHint(verb: String) -> String { "超时不会\(verb)" }

    // MARK: 对话（不说“语音模式”“通话”“录音”）

    /// 对话条上还没开口时的那一行。
    public static let talkListening = "正在聆听"
    public static let talkMuted = "已静音"
    public static let talkConnecting = "正在连接"
    /// 暂时不听（它在说话、回声消不掉）而你还没开口时的那一行。
    public static let talkGated = "正在回答"
    public static let talkEnded = "对话已结束"
    /// 满了上限自己停下的（上限是主机的 maxConversationMinutes）。
    public static let talkTimeUp = "已聆听 30 分钟"
    public static let talkTimeUpDetail = "为避免持续计费已自动停止。"
    /// 只听不说时的小胶囊没有字，这几句是给读屏的。
    public static let earOff = "已停止聆听"
    public static func openInput(_ shortcut: String) -> String { "输入指令，快捷键 \(shortcut)" }
    public static func youSaid(_ text: String) -> String { "你说：\(text)" }
    /// 边说边做时那一行的读屏名称：说了什么、做到哪（“你说：……。已完成两段”）。一段都没做完时就只说说了什么。
    public static func youSaid(_ text: String, doneClauses: Int, allDone: Bool) -> String {
        guard doneClauses > 0 else { return youSaid(text) }
        // 话尾的标点换成句号，不念成“。。”。
        var said = text.trimmingCharacters(in: .whitespacesAndNewlines)
        while let last = said.last, "，。；！？、,.;!? ".contains(last) { said.removeLast() }
        return youSaid(said) + "。" + (allDone ? "已全部完成" : "已完成\(countWord(doneClauses))段")
    }

    /// 量词前面的数：“两段”，不是“二段”。十以上用数字。
    static func countWord(_ n: Int) -> String {
        let words = ["零", "一", "两", "三", "四", "五", "六", "七", "八", "九", "十"]
        return words.indices.contains(n) ? words[n] : String(n)
    }

    // 出错的卡片：标题说清发生了什么，按钮就是下一步；按钮说不清下一步的才多写一句。
    public static let micDenied = "麦克风未授权"
    public static let openSettings = "打开系统设置"
    /// 打开我们自己的设置窗口，不是系统设置。
    public static let openAppSettings = "打开设置"

    /// 对话出错的卡片上写什么。nil 是发出之后一直没有回音。
    public static func voiceFailure(_ code: VoiceErrorCode?) -> (title: String, detail: String?) {
        switch code {
        case .micDenied?: (micDenied, nil)
        case .micUnavailable?: ("未找到可用的麦克风", nil)
        case .audio?: ("无法使用麦克风", nil)
        case .noKey?: ("语音服务缺少密钥", nil)
        case .badKey?: ("语音服务的密钥无效", nil)
        case .noMoney?: ("语音服务的额度已用尽", nil)
        case .region?: ("语音服务不支持当前地区", nil)
        case .noAccess?: ("密钥无权使用此语音模型", nil)
        case .noModel?: ("语音模型不存在", nil)
        case .busy?: ("语音服务繁忙", nil)
        case .offline?: ("无法连接语音服务", "请检查网络。")
        case .certificate?: ("语音服务的证书不受信任", nil)
        case .down?: ("语音服务异常", nil)
        case .connect?, nil: ("无法连接语音服务", nil)
        case .dropped?: ("语音连接已断开", nil)
        case .earMissing?: ("未安装语音组件", nil)
        case .earUnsupported?: ("本机识别不可用", nil)
        default: ("语音连接失败", nil)
        }
    }
    /// 没有设置窗口可以打开时（从仓库里直接跑的），卡片上没有能按的，说清怎么办。
    public static let earMissingElsewhere = "请在应用的设置中下载。"
    public static let earUnsupportedElsewhere = "请更换语音服务，或输入文字。"

    /// 读屏名称（规格第 12 节）。
    public static func micLabel(_ mic: BarScene.Voice.Mic) -> String {
        switch mic {
        case .off: menuListen
        case .connecting: "麦克风，正在连接"
        case .live: "麦克风，正在聆听"
        case .muted: "麦克风，已静音"
        case .gated: "麦克风，已暂停聆听"
        }
    }
    public static let micButton = "麦克风"
    /// 看屏幕相关的读屏名称（规格第 11 节；不说“录屏”“监控”“共享”）。
    public static func screenLabel(_ screen: BarScene.Voice.Screen) -> String {
        switch screen {
        case .on: "屏幕，正在读取"
        case .off: "屏幕，已停止读取"
        case .paused: "屏幕，已暂停读取"
        }
    }
    public static let screenButton = "屏幕"
    public static let endTalk = "结束对话"
    public static func startTalkLabel(_ hotkey: String) -> String { "\(menuListen)，或按住 \(hotkey)" }

    /// 只有图标的钮，鼠标停上去的提示：写的是点下去会怎样。
    public static func tip(_ action: BarAction) -> String? {
        switch action {
        case .more: more
        case .stop: stop
        case .startVoice: menuListen
        case .muteVoice: menuMute
        case .unmuteVoice: menuUnmute
        case .endVoice: endTalk
        case .screenOn: "读取屏幕"
        case .screenOff: "停止读取屏幕"
        case .quietOn, .quietOff: quietLabel(action == .quietOff)
        default: nil
        }
    }

    public static let announceMuted = talkMuted
    public static let announceUnmuted = talkListening

    /// 光珠的读屏名称：写的是点下去会怎样。
    public static func quietLabel(_ quiet: Bool) -> String { quiet ? "打开声音" : "关闭声音" }
    public static let announceQuiet = "已关闭声音"
    public static let announceSpeaking = "已打开声音"

    // MARK: 快捷键冲突

    public static func hotkeyConflictTitle(_ shortcut: String) -> String { "\(shortcut) 不可用" }
    public static func useHotkey(_ shortcut: String) -> String { "改用 \(shortcut)" }
    public static func hotkeyChanged(_ shortcut: String) -> String { "快捷键已改为 \(shortcut)" }
}
