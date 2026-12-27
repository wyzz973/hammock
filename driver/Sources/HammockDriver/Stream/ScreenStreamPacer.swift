// 屏幕流的节奏和隐私暂停：帧率上限、画面不变时的补帧、关键帧的时机，以及安全输入和名单应用的暂停。
// 纯逻辑，时间一律是开机后的纳秒，由调用方给出，便于测试。
import Foundation

/// 出帧节奏。“送出”指一帧送去编码；编码器出了关键帧之后由调用方告诉它。
struct ScreenFramePacer: Sendable, Equatable {
    let minInterval: UInt64
    let repeatInterval: UInt64
    let keyframeInterval: UInt64
    private(set) var lastEmit: UInt64?
    private(set) var lastKeyframe: UInt64?
    private(set) var keyframeRequested = true
    /// 补帧计时的起点：上一帧送出、恢复发送或者开始的时刻，取最晚的。
    private(set) var idleBase: UInt64

    init(fps: Int, keyframeIntervalMs: Int, repeatIntervalMs: Int = 1000, start: UInt64) {
        minInterval = 1_000_000_000 / UInt64(max(1, fps))
        repeatInterval = UInt64(max(1, repeatIntervalMs)) * 1_000_000
        keyframeInterval = UInt64(max(1, keyframeIntervalMs)) * 1_000_000
        idleBase = start
    }

    /// 帧到达的时间有抖动：比帧间隔早到四分之一以内的照样算按时。
    private var tolerance: UInt64 { minInterval / 4 }

    /// 新帧最早什么时候可以送出（帧率上限）。现在就可以时为 nil。
    func earliestEmit(at now: UInt64) -> UInt64? {
        guard let lastEmit else { return nil }
        let earliest = lastEmit + minInterval - tolerance
        return now >= earliest ? nil : earliest
    }

    /// 到 `now` 为止画面一直没有新帧送出，该补发上一帧了。
    func repeatDue(at now: UInt64) -> Bool { now >= idleBase + repeatInterval }

    /// 下一次该检查补帧的时刻。
    var nextRepeat: UInt64 { idleBase + repeatInterval }

    /// 在 `now` 送出的这一帧要不要出关键帧：第一帧、有人要、恢复发送之后、或者离上一个关键帧满了间隔（容半个帧间隔的抖动）。
    func wantsKeyframe(at now: UInt64) -> Bool {
        guard !keyframeRequested, let lastKeyframe else { return true }
        return now + minInterval / 2 >= lastKeyframe + keyframeInterval
    }

    mutating func requestKeyframe() { keyframeRequested = true }

    /// 一帧在 `now` 送去编码了。
    mutating func emitted(at now: UInt64) {
        lastEmit = now
        idleBase = max(idleBase, now)
    }

    /// 编码器为 `at` 时刻送出的那一帧出了关键帧。
    mutating func producedKeyframe(at time: UInt64) {
        keyframeRequested = false
        lastKeyframe = time
    }

    /// 暂停结束：下一帧出关键帧，补帧从现在重新计时（暂停期间采到的画面不立刻补发）。
    mutating func resumed(at now: UInt64) {
        keyframeRequested = true
        idleBase = max(idleBase, now)
    }
}

/// 隐私暂停：系统处于安全输入状态（正在输密码）或者名单里的应用在最前面时不发新帧。两样都成立时报安全输入。
struct ScreenPrivacyGate: Sendable, Equatable {
    enum Reason: String, Sendable {
        case secureInput = "secure_input"
        case app
    }

    enum Transition: Equatable, Sendable {
        case paused(Reason)
        case resumed
    }

    let pauseForBundleIDs: Set<String>
    private(set) var reason: Reason?
    var paused: Bool { reason != nil }
    /// 只有名单非空时才需要查最前面的应用。
    var needsFrontApplication: Bool { !pauseForBundleIDs.isEmpty }

    init(pauseForBundleIDs: Set<String>) { self.pauseForBundleIDs = pauseForBundleIDs }

    /// 按此刻的状态更新。状态或者暂停原因变了时返回变化，否则返回 nil。
    mutating func update(secureInput: Bool, frontBundleID: String?) -> Transition? {
        let next: Reason?
        if secureInput { next = .secureInput }
        else if let frontBundleID, pauseForBundleIDs.contains(frontBundleID) { next = .app }
        else { next = nil }
        guard next != reason else { return nil }
        reason = next
        return next.map(Transition.paused) ?? .resumed
    }
}
