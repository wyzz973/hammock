// 两次 Esc 急停的纯逻辑：哪一下算人按的 Esc、哪两下算一次急停。时间都是开机后纳秒，便于用假时钟测试。
import CoreGraphics
import Foundation

/// 一秒内两次物理 Esc。时间用收到事件时的本机时钟。
struct EscapeChord {
    let window: UInt64
    private var last: UInt64?

    init(window: UInt64 = 1_000_000_000) { self.window = window }

    /// 记一次按下；与上一次相隔不超过 `window` 时返回 true，并清空计数。
    mutating func press(at now: UInt64) -> Bool {
        if let last, now >= last, now - last <= window {
            self.last = nil
            return true
        }
        last = now
        return false
    }

    mutating func reset() { last = nil }
}

/// 事件监视器从 CGEvent 里取出的、做判定需要的全部字段。
struct InputSample: Sendable, Equatable {
    static let escapeKeyCode: Int64 = 53
    var type: CGEventType
    var keyCode: Int64 = 0
    var autorepeat = false
    var userData: Int64 = 0
    var sourcePID: Int64 = 0
    var stateID: Int64 = 0

    init(type: CGEventType, keyCode: Int64 = 0, autorepeat: Bool = false, userData: Int64 = 0, sourcePID: Int64 = 0, stateID: Int64 = 0) {
        self.type = type; self.keyCode = keyCode; self.autorepeat = autorepeat; self.userData = userData
        self.sourcePID = sourcePID; self.stateID = stateID
    }

    init(_ event: CGEvent, type: CGEventType) {
        self.type = type
        userData = event.getIntegerValueField(.eventSourceUserData)
        sourcePID = event.getIntegerValueField(.eventSourceUnixProcessID)
        stateID = event.getIntegerValueField(.eventSourceStateID)
        keyCode = event.getIntegerValueField(.keyboardEventKeycode)
        autorepeat = event.getIntegerValueField(.keyboardEventAutorepeat) != 0
    }

    /// 是不是人按下的 Esc。helper 自己或另一个 helper 发的、别的程序合成的、按住不放自动重复的都不算。
    func isEscape(ownPID: Int32) -> Bool {
        type == .keyDown && keyCode == Self.escapeKeyCode && !autorepeat
            && !AgentInputTag.isAgent(userData: userData, sourcePID: sourcePID, ownPID: ownPID)
            && AgentInputTag.isPhysical(stateID: stateID, sourcePID: sourcePID)
    }
}
