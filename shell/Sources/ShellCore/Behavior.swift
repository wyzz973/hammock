import Foundation

/// 行为上的时间和限度（不是外观）：勾留多久、停止显示多久、确认卡的防误触时间等。
/// 都来自 docs/UX.md 第 6 节、第 11 节。
public struct Behavior: Sendable, Equatable {
    /// 只写不念的一句，按长短留够读完的时间：先看到它要一会儿，再一个字一个字读。
    public var answerNotice: Double = 1.2
    public var answerPerChar: Double = 0.16
    /// “已停止”显示多久再回到待命。
    public var stoppedDisplay: Double = 1.5
    /// 确认卡出现后多久之内不接受任何输入。
    public var confirmSettle: Double = 0.5
    /// 确认卡回答后（或倒计时走完后）等主机 confirm_clear 的时间；过了就自己收起。
    public var confirmLinger: Double = 1.0
    /// 它说完话在等你回答（主机发来的 listening，不是你自己召唤的）：这么久没有动静就收回待命，并告诉主机不用等了。
    public var replyTimeout: Double = 60.0
    /// 聆听时按 esc 取消后，这段时间里收到的 stopped 不显示“已停止”。
    public var listeningCancelSuppression: Double = 2.0
    /// 本地先行切换的显示（发出意图后先显示规划、点继续后先显示规划）最多保持多久等主机确认。
    public var optimisticTimeout: Double = 4.0
    /// 气泡逐字出现，每个字的间隔。
    public var captionCharInterval: Double = 0.035
    /// 气泡最后一个字出现后多久消失（规格第 6 节“气泡”）。只写不念的长话按 `answerPerChar` 留够读完的时间，最多 `captionReadMax`。
    public var captionLinger: Double = 4.0
    public var captionReadMax: Double = 30.0
    /// 还没说完的半句最多挂多久（主机没发完整的一句时兜底）。
    public var captionPartialLinger: Double = 8.0
    /// 召唤键冲突的提示显示多久。
    public var noticeDuration: Double = 20
    /// 按下召唤键到胶囊出现的预算。
    public var summonBudget: Double = 0.080
    /// 隐藏胶囊时，“已隐藏”那一句写多久再淡出。
    public var hiddenNotice: Double = 1.6

    // MARK: 对话（规格第 6 节“对话”、第 10 节）
    /// 按住召唤键这么久还没松开，就开始对话。
    public var summonHold: Double = 0.35
    /// 发出 voice start 之后这么久没有任何回音（connecting、live 或 ended），就按没接通处理。
    /// 主机先回了 connecting（例如在等你回答系统的麦克风授权）就一直等，不再计时。
    public var voiceConnectTimeout: Double = 8.0
    /// “对话已结束”显示多久再回到待命。
    public var voiceEndedDisplay: Double = 1.5
    /// “已聆听 30 分钟”那张显示多久：读完，再留出去点麦克风的工夫。
    public var voiceTimeUpDisplay: Double = 12.0
    /// 你说完一句之后，光珠“在想”（流光转快）最多转多久；它开口了就立刻停。
    public var voiceThinkingLimit: Double = 10.0

    // MARK: 边说边做（规格第 6 节“边说边做”）
    /// 你说完一句之后，胶囊还保持对话条多久；到时还没做完，就变成状态条。
    public var talkHold: Double = 2.0
    /// 没说完的一句这么久没有动静，就不再当作你还在说。主机也是这时候作废这一句（host/voice/front/clause-dispatch.mjs）。
    public var talkStale: Double = 15.0
    /// 在对话条上就做完了：最后一个勾画好之后，那一行再停多久淡掉。
    public var talkDoneLinger: Double = 1.4
    /// 最右边的钮刚从停止变成“⋯”，这么久之内点它不算，esc 也不结束对话：那多半是想停手上的事。
    public var endGuard: Double = 0.5
    /// 画一个勾多久。和 GlassStyle 里的是同一个数，状态机靠它算“最后一个勾画好”是什么时候。
    public var tickDraw: Double = 0.3

    // MARK: 只听不说（voice 的 local）
    /// 你说完一句、手上又没有事：对话条再停多久缩回小胶囊。
    public var earHold: Double = 2.5

    // MARK: 做完
    /// 光珠上那个勾留多久。
    public var tickHold: Double = 1.6
    /// 做完了的一句写在字幕上，打完字再留多久；长的照字幕的规则留够读完的时间。
    public var doneWords: Double = 3.0

    // MARK: 在屏幕上画
    /// 没写 ttlMs 的留多久；写得再短也至少留这么久，让它画完。
    public var inkLifetime: Double = 12
    public var inkShortest: Double = 1.2
    /// 到时间化掉多久、被擦掉化多久。
    public var inkFade: Double = 0.5
    public var inkClear: Double = 0.25
    /// 最多同时留几样，多了最早的先化掉。
    public var inkLimit = 24

    public init() {}

    public static let standard = Behavior()
}
