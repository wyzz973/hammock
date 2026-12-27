import Testing
@testable import ShellCore

// 外壳上给人看的字照 docs/dev/writing.md 写。

@Suite("文案")
struct CopyTests {
    static let hotkey = Shortcut.summonDefault.display
    static let codes: [VoiceErrorCode?] = [nil, .micDenied, .micUnavailable, .audio, .noKey, .badKey, .noMoney, .region, .noAccess, .noModel, .busy, .offline,
                                           .certificate, .down, .connect, .dropped, .earMissing, .earUnsupported, .other("x")]
    /// 胶囊和卡片上的标题、状态。
    static let titles = [Copy.planningTitle, Copy.yieldedTitle, Copy.stoppedTitle, Copy.confirmExpired, Copy.confirmApproved, Copy.confirmDenied, Copy.justDone,
                         Copy.awaitingReply, Copy.placeholderAct, Copy.placeholderGuide, Copy.talkListening, Copy.talkMuted, Copy.talkConnecting, Copy.talkGated,
                         Copy.talkEnded, Copy.talkTimeUp, Copy.earOff] + codes.map { Copy.voiceFailure($0).title }
    static let buttons = [Copy.stop, Copy.resume, Copy.retry, Copy.cancel, Copy.close, Copy.switchToAct, Copy.more, Copy.start, Copy.endTalk, Copy.openSettings,
                          Copy.openAppSettings]
    static let menu = [Copy.stop, Copy.menuListen, Copy.menuMute, Copy.menuUnmute, Copy.menuType, Copy.menuModel, Copy.menuSettings, Copy.menuHide, Copy.menuQuit]
    /// 标题以外的那一句：默认没有，留下的只有出错怎么办、会花钱、会中断。
    static let details = [Copy.confirmReasonDefault, Copy.talkTimeUpDetail, Copy.earMissingElsewhere] + codes.compactMap { Copy.voiceFailure($0).detail }
    static let hints = [Copy.hiddenNotice(hotkey), Copy.hiddenNotice(nil), Copy.placeholderReply(hotkey), Copy.confirmHint(verb: "发送"), Copy.idleLabel(hotkey),
                        Copy.openInput(hotkey), Copy.startTalkLabel(hotkey), Copy.guideTitle("导出为 PDF"), Copy.hotkeyConflictTitle(hotkey), Copy.useHotkey(hotkey),
                        Copy.hotkeyChanged(hotkey), Copy.announceStarted(nil), Copy.announceDone(""), Copy.announceFail("x"), Copy.announceConfirm("x"),
                        Copy.announceQuiet, Copy.announceSpeaking, Copy.quietLabel(true), Copy.quietLabel(false)]
        + BarScene.Voice.Mic.allCases.map(Copy.micLabel) + BarScene.Voice.Screen.allCases.map(Copy.screenLabel)
    static let all = titles + buttons + menu + details + hints

    @Test("不拟人、不聊天，用通行的叫法", arguments: all)
    func plain(_ text: String) {
        for word in ["我", "它", "替你", "帮你", "一下", "就行", "好了", "顺便", "免得", "算了", "知道了", "不用", "一家", "拿掉", "动手", "细看", "顶班", "听写", "召唤",
                     "在听", "没在", "聊", "接通", "起不来", "掉了", "画面", "录音", "录屏", "监控", "日志", "！", "!"] {
            #expect(!text.contains(word), "\(text)")
        }
    }

    @Test("短：标题 12 个字以内，钮 6 个字以内，多写的那一句 20 个字以内")
    func short() {
        for text in Self.titles { #expect(text.count <= 12, "\(text)") }
        for text in Self.buttons { #expect(text.count <= 6, "\(text)") }
        for text in Self.details { #expect(text.count <= 20 && text.hasSuffix("。") && text.filter { $0 == "。" }.count == 1, "\(text)") }
    }

    @Test("定稿点名的字")
    func required() {
        #expect(Copy.yieldedTitle == "已暂停：检测到你在操作")
        #expect(Copy.hiddenNotice("⌥Space") == "已隐藏，按 ⌥Space 显示")
        #expect(Copy.talkTimeUp == "已聆听 30 分钟" && Copy.talkTimeUpDetail == "为避免持续计费已自动停止。")
        #expect(Copy.more == "更多")
        #expect([Copy.menuType, Copy.menuModel, Copy.menuSettings, Copy.menuHide, Copy.menuQuit] == ["输入指令…", "更换模型…", "设置…", "隐藏胶囊", "退出 Hammock"])
    }
}
