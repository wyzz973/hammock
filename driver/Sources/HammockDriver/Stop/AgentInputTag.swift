// helper 自己发出的每个输入事件都带同一个标签，只监听的事件监视器据此区分人和 helper。
import CoreGraphics
import Darwin

enum AgentInputTag {
    /// 写进 kCGEventSourceUserData 的值，ASCII “HAMMOCK1”。外壳等其他进程用同一个值识别驱动发出的事件。
    static let value: Int64 = 0x4841_4D4D_4F43_4B31

    /// 给一个即将发出的事件打标签。事件源已经带了同一个值时这一步是重复保险。
    static func stamp(_ event: CGEvent) {
        event.setIntegerValueField(.eventSourceUserData, value: value)
    }

    /// 这个事件是不是 helper 发出的：带标签，或者事件源进程就是本进程。
    static func isAgent(userData: Int64, sourcePID: Int64, ownPID: Int32 = getpid()) -> Bool {
        userData == value || sourcePID == Int64(ownPID)
    }

    static func isAgent(_ event: CGEvent, ownPID: Int32 = getpid()) -> Bool {
        isAgent(userData: event.getIntegerValueField(.eventSourceUserData),
                sourcePID: event.getIntegerValueField(.eventSourceUnixProcessID), ownPID: ownPID)
    }

    /// 来自系统输入的事件，也就是物理键盘和鼠标：事件源状态是 HID 系统，或者没有事件源进程。
    /// 程序合成的事件带着合成它的进程号，事件源状态是会话状态（0）或私有状态（-1）。
    static func isPhysical(stateID: Int64, sourcePID: Int64) -> Bool {
        stateID == Int64(CGEventSourceStateID.hidSystemState.rawValue) || sourcePID == 0
    }
}
