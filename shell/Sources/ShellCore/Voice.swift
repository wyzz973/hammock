import Foundation

// 对话（全双工语音）在外壳这边的状态。声音不经过外壳：收音和播放在单独的音频进程里，外壳只管界面、状态和几条控制消息
// （docs/UX.md 第 6 节“对话”，contract.mjs 的“外壳消息的增补”）。
// 以主机的 voice 消息为准；外壳本地只多做几件事：点麦克风钮、结束钮之后先行切换显示（optimistic），
// 接通超时、“对话已结束”的短暂停留、出错的卡片、你说的那一行怎么换句、勾打在哪（VoiceLine.swift）。

/// 对话在外壳这边的阶段。
public enum VoicePhase: Sendable, Equatable {
    case off
    /// 正在接通。confirmed 为 false 是外壳刚发出 start、主机还没回音（先行显示）；
    /// afterLive 为 true 是中途断了在重新接（麦克风钮转圈，你说的那一行不清）。
    case connecting(since: Double, confirmed: Bool, afterLive: Bool)
    case live(since: Double)
    /// 刚结束，停留一会儿自己回到没开的状态。timeUp 是满三十分钟自己停下的，多说一句为什么停。
    case ended(at: Double, timeUp: Bool = false)
}

/// 对话出错的卡片。
public struct VoiceFailure: Sendable, Equatable {
    public enum Kind: Sendable, Equatable {
        /// 用不了麦克风：系统没允许、找不到可用的麦克风、音频出了错。按钮“打开系统设置”“取消”。
        case microphone
        /// 没接通：连不上、断了接不回来，或者服务商那边出了别的事、主机没点明去哪一页。按钮“重试”“取消”。
        case connection
        /// 在我们自己的设置里补上就好，再试没有用：主机点明了去哪一页（error.open）。按钮“打开设置”“取消”。
        case settings(SettingsPage)
        /// 这儿没有能按的：本机识别用不了，又没有设置窗口可以打开（从仓库里直接跑的）。按钮只有“关闭”。
        case dismissOnly
    }

    /// 主机报的错；nil 是外壳自己判定的（发出 start 之后一直没有回音）。
    public var code: VoiceErrorCode?
    /// 主机点明的设置页（error.open）。
    public var page: SettingsPage?

    public init(code: VoiceErrorCode?, page: SettingsPage? = nil) {
        self.code = code
        self.page = page
    }

    public var kind: Kind {
        if code?.isMicrophone == true { return .microphone }
        if let page { return .settings(page) }
        return code == .earMissing || code == .earUnsupported ? .dismissOnly : .connection
    }
}

public struct VoiceModel: Sendable, Equatable {
    /// 接了语音模型（主机的 voice 消息里的 available）：输入条上画不画麦克风钮。
    public var available = false
    /// 本机听写、不出声（voice 的 local）：一直在听，要说的都写在气泡里。平常缩成一颗小胶囊，没有停嘴，也没有结束钮。
    public var local = false
    public var phase: VoicePhase = .off
    /// 主机报告的静音。
    public var muted = false
    /// 点了麦克风钮、主机还没确认的静音（先行显示）。
    public var pendingMuted: Bool?
    /// 暂时不听：没有回声消除、它在说话。
    public var gated = false
    /// 主机报告的“它看不看得到屏幕”。缺省是看不了（不画屏幕钮）。
    public var screen: VoiceScreen = .unavailable
    /// 点了屏幕钮、主机还没确认的样子（先行显示）。
    public var pendingScreen: VoiceScreen?
    /// 主机报告的“不出声”：你让它安静了（说了“先别说了”，或者点了光珠）。它照样听、照样做，要说的只写在气泡里。
    public var quiet = false
    /// 点了光珠、主机还没确认的样子（先行显示）。
    public var pendingQuiet: Bool?
    public var line = VoiceLine()
    /// 你说完一句、它还没开口：它在想（光珠的流光转快）。
    public var thinkingSince: Double?
    public var failure: VoiceFailure?
    /// 开始对话时输入框里已经打了的字：下次按召唤键打字时接着打，不丢。
    public var draft: String?
    /// 这次对话是你结束的：之后主机再报错也不出卡片。
    public var endedByUser = false
    /// 你正在说，或者说完还不到 2 秒（Behavior.talkHold）。到点由计时器关掉，不靠比较时间。
    public var talking = false

    public init() {}

    /// 对话开着（正在连接也算：麦克风开着或者正要开，屏幕上就一定要看得到麦克风钮）。
    public var isOpen: Bool {
        switch phase {
        case .connecting, .live: true
        case .off, .ended: false
        }
    }

    public var isEnded: Bool {
        if case .ended = phase { return true }
        return false
    }

    /// 刚因为满三十分钟停下。
    public var timeUp: Bool {
        if case .ended(_, true) = phase { return true }
        return false
    }

    public var isReconnecting: Bool {
        if case .connecting(_, _, true) = phase { return true }
        return false
    }

    /// 显示用的静音：先行切换的优先。
    public var effectiveMuted: Bool { pendingMuted ?? muted }

    /// 因为你在说话，胶囊要保持对话条，让你看得到自己的话。
    /// 静音了就不算：那时那一行写的是“已静音”。
    public var holdsBar: Bool { isOpen && talking && !line.isEmpty && !effectiveMuted }

    /// 显示用的“看不看屏幕”：先行切换的优先。
    public var effectiveScreen: VoiceScreen { pendingScreen ?? screen }

    /// 显示用的“不出声”：先行切换的优先。
    public var effectiveQuiet: Bool { pendingQuiet ?? quiet }

    /// 它此刻在看屏幕：对话开着、屏幕钮是“在看”。这时屏幕四边一定有那圈很淡的流光。
    public var watching: Bool { isOpen && effectiveScreen == .on }

    /// 屏幕钮现在是哪种样子；对话没开着、或者这个语音模型看不了屏幕时为 nil（不画）。
    public var screenLook: BarScene.Voice.Screen? {
        guard isOpen else { return nil }
        switch effectiveScreen {
        case .unavailable: return nil
        case .off: return .off
        case .on: return .on
        case .paused: return .paused
        }
    }

    /// 麦克风钮现在是哪种样子；对话没开着时为 nil。
    public var mic: BarScene.Voice.Mic? {
        switch phase {
        case .connecting: .connecting
        case .live: effectiveMuted ? .muted : gated ? .gated : .live
        case .off, .ended: nil
        }
    }
}

/// 按住召唤键开始对话（规格第 10 节）：按下照旧立刻召唤；接了语音模型、0.35 秒后键还没松开，就开始对话。
/// 只是规则：按下、松开、到点由调用方喂进来。到点时还要核对修饰键是不是真的还按着——
/// 松开的消息万一丢了，不能因此误开麦克风。
public struct SummonHold: Sendable, Equatable {
    public private(set) var pressedAt: Double?
    /// 每按一次加一；到点时核对是不是同一次按下。
    public private(set) var generation = 0

    public init() {}

    /// 按下。返回这次按下的编号，调用方在 hold 秒之后带着它来问 fire。
    /// 还没松开又按下（松开的消息丢了）也当作新的一次按下，召唤键不会因此失灵。
    public mutating func press(at t: Double) -> Int {
        generation += 1
        pressedAt = t
        return generation
    }

    public mutating func release() {
        pressedAt = nil
    }

    /// 到点：同一次按下、键没松开、修饰键也还按着，就该开始对话。每次按下最多回答一次 true。
    public mutating func fire(generation g: Int, at t: Double, hold: Double, modifiersHeld: Bool) -> Bool {
        guard g == generation, let pressed = pressedAt else { return false }
        guard modifiersHeld else {
            pressedAt = nil
            return false
        }
        guard t - pressed >= hold - 0.005 else { return false }
        pressedAt = nil
        return true
    }
}

/// 音量的包络（规格第 9 节：起 60 毫秒，落 220 毫秒）：从 0 到 1 最快用 attack 秒，从 1 到 0 最快用 release 秒。
public enum VoiceEnvelope {
    public static func step(_ current: Double, toward target: Double, dt: Double, attack: Double, release: Double) -> Double {
        let goal = min(1, max(0, target))
        guard dt > 0 else { return current }
        if goal > current {
            return attack <= 0 ? goal : min(goal, current + dt / attack)
        }
        return release <= 0 ? goal : max(goal, current - dt / release)
    }
}

/// 光珠在它说话时放出的细环（规格第 9 节）：每圈 0.9 秒，半径从 12 扩到 23，由实到虚；同时最多 3 圈，声音越大出得越密。
public struct VoiceRings: Sendable, Equatable {
    /// 还在扩的每一圈开始的时刻。
    public private(set) var starts: [Double] = []
    public private(set) var lastSpawn = -Double.infinity
    /// 低于这个音量不出环（底噪）。
    public static let threshold = 0.06

    public init() {}

    /// 两圈之间隔多久：最响时 period / maxRings（同时 maxRings 圈），刚出声时接近 period。
    public static func interval(level: Double, period: Double, maxRings: Int) -> Double {
        let l = min(1, max(0, level))
        return period / (1 + Double(max(1, maxRings) - 1) * l)
    }

    public mutating func step(now: Double, level: Double, period: Double, maxRings: Int) {
        starts.removeAll { now - $0 >= period }
        guard level > Self.threshold, starts.count < maxRings,
              now - lastSpawn >= Self.interval(level: level, period: period, maxRings: maxRings) - 0.0001 else { return }
        starts.append(now)
        lastSpawn = now
    }

    public mutating func clear() {
        starts = []
        lastSpawn = -Double.infinity
    }

    /// 一圈在 now 这一刻的半径和不透明度。
    public static func ring(start: Double, now: Double, period: Double, from: Double, to: Double) -> (radius: Double, opacity: Double) {
        let u = min(1, max(0, (now - start) / max(0.0001, period)))
        return (from + (to - from) * Motion.easeOut(u), 1 - u)
    }
}

/// 屏幕边缘的流光有两档亮度：动手（或等你确认）时那一档，会转、会呼吸；它在看屏幕时很淡的一档（0.18），静止。
/// 两档同时有时以更亮的为准；事情做完回到淡的这一档，不熄灭（规格第 6 节“它在看屏幕”）。
public enum EdgeGlowLevels {
    public static func opacity(active: Double, watching: Double) -> Double {
        max(active, watching)
    }
}

public enum VoiceLinks {
    /// 系统设置的“隐私与安全性 → 麦克风”那一页。只在用户点了“打开系统设置”时打开。
    public static let microphoneSettings = "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone"
}
