import CoreGraphics
import Foundation

// 确认卡的逻辑（规格第 6 节“确认”）：
// - 倒计时走完等于取消，不是默认同意。
// - 它自己发出的点击和按键不能触发确认。
// - 确认卡出现后的前 0.5 秒不接受任何输入，防止你正在敲的回车误触。

/// 一次输入是从哪里来的。
public enum InputOrigin: Sendable, Equatable {
    /// 硬件事件（事件源进程号为 0）。
    case physical
    /// 辅助功能的“按下”动作（旁白、语音控制）。
    case accessibility
    /// 别的进程合成的事件，例如驱动派发的点击和按键。
    case synthetic(pid: Int32)
    /// 回放脚本或演示里模拟的人手操作。只在 --demo / --replay 下出现。
    case scripted
    /// 来源不明。
    case unknown
}

/// 判断输入来源的规则（纯函数，AppKit 那边把事件的字段读出来交给它）。
public enum InputOriginRule {
    /// 驱动发出的每个输入事件都在 eventSourceUserData 里带这个标签（"HAMMOCK1"），见 host/core/contract.mjs 的“外壳”一段。
    public static let agentInputTag: Int64 = 0x4841_4D4D_4F43_4B31

    /// 它自己发的。
    public static func isAgent(userData: Int64) -> Bool { userData == agentInputTag }

    /// 带标签的一定是它自己发的；事件源进程号为 0 的是硬件；其余是别的进程合成的。
    public static func origin(sourcePID: Int64, userData: Int64) -> InputOrigin {
        if isAgent(userData: userData) { return .synthetic(pid: Int32(truncatingIfNeeded: sourcePID)) }
        if sourcePID == 0 { return .physical }
        return .synthetic(pid: Int32(truncatingIfNeeded: sourcePID))
    }
}

public struct ConfirmInputGuard: Sendable, Equatable {
    /// 出现后多少秒内不接受任何输入。
    public var settle: Double

    public init(settle: Double) {
        self.settle = settle
    }

    public func accepts(origin: InputOrigin, at now: Double, shownAt: Double) -> Bool {
        guard now - shownAt >= settle else { return false }
        switch origin {
        case .physical, .accessibility, .scripted: return true
        case .synthetic, .unknown: return false
        }
    }
}

public struct ConfirmCountdown: Sendable, Equatable {
    public var shownAt: Double
    public var timeout: Double

    public init(shownAt: Double, timeout: Double) {
        self.shownAt = shownAt
        self.timeout = max(0, timeout)
    }

    public var deadline: Double { shownAt + timeout }

    /// 剩余比例，1 是刚出现，0 是走完。
    public func fraction(at now: Double) -> Double {
        guard timeout > 0 else { return 0 }
        return max(0, deadline - now) / timeout
    }

    public func isExpired(at now: Double) -> Bool {
        now >= deadline
    }
}

/// 事实清单的一行：“收件人：张三”。只写从界面上读到的事实。
public struct ConfirmFact: Sendable, Equatable {
    public var label: String?
    public var value: String

    public init(label: String?, value: String) {
        self.label = label
        self.value = value
    }
}

public enum ConfirmPhase: Sendable, Equatable {
    case pending
    case answered(ConfirmDecision)
    case expired
}

public struct ConfirmModel: Sendable, Equatable {
    public var id: String
    public var title: String
    /// 为什么要先问你。
    public var reason: String
    public var facts: [ConfirmFact]
    public var countdown: ConfirmCountdown
    public var approveLabel: String
    public var denyLabel: String
    public var phase: ConfirmPhase

    public init(message: ConfirmMessage, shownAt: Double) {
        id = message.id
        title = message.title
        facts = message.facts
        countdown = ConfirmCountdown(shownAt: shownAt, timeout: Double(message.timeoutMs) / 1000)
        // 主按钮写动作本身，次按钮是取消。主机给了就用它给的。
        approveLabel = message.primary ?? Copy.confirmVerb(title: message.title)
        denyLabel = message.secondary ?? Copy.confirmDeny(verb: approveLabel)
        reason = message.reason ?? Copy.confirmReasonDefault
        phase = .pending
    }

    public var isPending: Bool { phase == .pending }
}
