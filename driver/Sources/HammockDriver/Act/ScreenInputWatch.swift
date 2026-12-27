// `watchInput`：用户自己动了键鼠，就告诉正在听的连接。只听，不拦；只说动的是什么、什么时候，从不记、不报按了哪个键。
// 我们自己发的带着标记，不算；点在外壳自己的窗口上、在外壳的输入框里打字，是在跟我们说话，也不算。
import ApplicationServices
import Foundation

/// 用户的一下动作。
struct InputMoment: Sendable, Equatable {
    enum Kind: String, Sendable { case move, click, scroll, key }
    var kind: Kind
    /// 鼠标走了多远，点。用设备自己报的位移：我们刚把鼠标挪走的那一段，不会算到他头上。
    var travel = 0.0
    /// 落在哪个进程上；不知道是 0。
    var target: Int32 = 0

    init(kind: Kind, travel: Double = 0, target: Int32 = 0) {
        self.kind = kind
        self.travel = travel
        self.target = target
    }

    /// 系统的一个事件算哪一种；我们自己发的、只按修饰键的、松开的，都是 nil。
    init?(_ event: CGEvent, type: CGEventType, ownPID: Int32 = getpid()) {
        guard !AgentInputTag.isAgent(event, ownPID: ownPID) else { return nil }
        switch type {
        case .mouseMoved, .leftMouseDragged, .rightMouseDragged, .otherMouseDragged:
            kind = .move
            travel = hypot(event.getDoubleValueField(.mouseEventDeltaX), event.getDoubleValueField(.mouseEventDeltaY))
        case .leftMouseDown, .rightMouseDown, .otherMouseDown: kind = .click
        case .scrollWheel: kind = .scroll
        case .keyDown: kind = .key
        default: return nil
        }
        target = Int32(truncatingIfNeeded: event.getIntegerValueField(.eventTargetUnixProcessID))
    }

    static let types: [CGEventType] = [.mouseMoved, .leftMouseDragged, .rightMouseDragged, .otherMouseDragged, .leftMouseDown, .rightMouseDown, .otherMouseDown, .scrollWheel, .keyDown]
}

/// 哪些值得说一声。
struct InputGate: Sendable {
    /// 碰了一下桌子，鼠标抖一抖不算：300 毫秒内累计超过 24 点才算在动。
    static let travel = 24.0
    static let span: UInt64 = 300_000_000
    /// 最多这么久说一次。
    static let pause: UInt64 = 200_000_000

    private var steps: [(at: UInt64, length: Double)] = []
    private var told: (at: UInt64, kind: InputMoment.Kind)?

    mutating func passes(_ moment: InputMoment, at now: UInt64) -> Bool {
        if moment.kind == .move {
            steps.removeAll { now - $0.at >= Self.span }
            steps.append((now, moment.travel))
            guard steps.reduce(0, { $0 + $1.length }) > Self.travel else { return false }
        }
        // 刚说过他在动鼠标，紧接着的点击、按键照样要说：会话听到动鼠标只是让一让，听到点击才停手，漏掉这一下就抢了他的鼠标。
        if let told, now - told.at < Self.pause, told.kind != .move || moment.kind == .move { return false }
        told = (now, moment.kind)
        return true
    }
}

/// 听键鼠的那一头。真的是系统的只听监视，测试自己喂。
protocol InputTap: AnyObject, Sendable {
    /// 开始听。没有权限就抛 `PERMISSION_DENIED`，不弹授权。
    func start(_ deliver: @escaping @Sendable (InputMoment) -> Void) throws
    func stop()
}

final class ScreenInputWatch: @unchecked Sendable {
    private struct Listener {
        var gate = InputGate()
        let emit: @Sendable (InputMoment.Kind, Double) -> Void
        /// 听着的时候，两次 Esc 急停要一直开着：想下一步的那几秒里没有别的请求在途。
        let hold: @Sendable (Bool) -> Void
    }

    private let tap: any InputTap
    private let shell: @Sendable () -> Set<Int32>
    private let clock: @Sendable () -> UInt64
    private let lock = NSLock()
    private var listeners: [UUID: Listener] = [:]
    /// 开和关一个一个来，免得一边在开一边在关。
    private let switching = NSLock()

    init(tap: any InputTap = SystemInputTap(), shell: @escaping @Sendable () -> Set<Int32> = { [] }, clock: @escaping @Sendable () -> UInt64 = { EventClock.uptimeNanoseconds() }) {
        self.tap = tap
        self.shell = shell
        self.clock = clock
    }

    func set(_ on: Bool, connection: UUID, hold: @escaping @Sendable (Bool) -> Void = { _ in }, emit: @escaping @Sendable (InputMoment.Kind, Double) -> Void) throws {
        try switching.withLock {
            guard on else { return off(connection) }
            let (known, first) = lock.withLock { (listeners[connection] != nil, listeners.isEmpty) }
            if known { return }
            if first { try tap.start { [weak self] in self?.receive($0) } }
            lock.withLock { listeners[connection] = Listener(emit: emit, hold: hold) }
            hold(true)
        }
    }

    /// 连接走了。
    func forget(_ connection: UUID) { switching.withLock { off(connection) } }

    private func off(_ connection: UUID) {
        let (gone, last) = lock.withLock { (listeners.removeValue(forKey: connection), listeners.isEmpty) }
        guard let gone else { return }
        if last { tap.stop() }
        gone.hold(false)
    }

    private func receive(_ moment: InputMoment) {
        if moment.kind != .move, moment.target > 0, shell().contains(moment.target) { return }
        let now = clock(), at = EventClock.epochMilliseconds().rounded()
        let telling = lock.withLock { () -> [@Sendable (InputMoment.Kind, Double) -> Void] in
            var result: [@Sendable (InputMoment.Kind, Double) -> Void] = []
            for id in Array(listeners.keys) where listeners[id]?.gate.passes(moment, at: now) == true {
                if let emit = listeners[id]?.emit { result.append(emit) }
            }
            return result
        }
        for emit in telling { emit(moment.kind, at) }
    }
}

/// 系统的只听监视。头一回开的时候才建，自己一个线程。
final class SystemInputTap: InputTap, @unchecked Sendable {
    private let lock = NSLock()
    private var runLoop: LiveRunLoop?
    private var port: CFMachPort?
    private var source: CFRunLoopSource?
    private var deliver: (@Sendable (InputMoment) -> Void)?

    func start(_ deliver: @escaping @Sendable (InputMoment) -> Void) throws {
        try lock.withLock {
            guard port == nil else { self.deliver = deliver; return }
            // 先查权限。没有就不去建：建也建不成，还会弹系统的询问。
            guard AXIsProcessTrusted() || CGPreflightListenEventAccess() else {
                throw NativeFailure(code: "PERMISSION_DENIED", message: "Accessibility or Input Monitoring permission is required to notice the user's input")
            }
            let mask = InputMoment.types.reduce(CGEventMask(0)) { $0 | (CGEventMask(1) << $1.rawValue) }
            guard let port = CGEvent.tapCreate(tap: .cgAnnotatedSessionEventTap, place: .tailAppendEventTap, options: .listenOnly, eventsOfInterest: mask, callback: { _, type, event, context in
                if let context { Unmanaged<SystemInputTap>.fromOpaque(context).takeUnretainedValue().receive(type, event) }
                return Unmanaged.passUnretained(event)
            }, userInfo: Unmanaged.passUnretained(self).toOpaque()), let source = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, port, 0) else {
                throw NativeFailure(code: "PERMISSION_DENIED", message: "macOS refused to let the helper notice the user's input")
            }
            let loop = runLoop ?? LiveRunLoop(name: "hammock.screen.input")
            (runLoop, self.port, self.source, self.deliver) = (loop, port, source, deliver)
            loop.add(source)
            CGEvent.tapEnable(tap: port, enable: true)
        }
    }

    func stop() {
        lock.withLock {
            guard let port else { return }
            CGEvent.tapEnable(tap: port, enable: false)
            if let source { runLoop?.remove(source) }
            CFMachPortInvalidate(port)
            (self.port, source, deliver) = (nil, nil, nil)
        }
    }

    private func receive(_ type: CGEventType, _ event: CGEvent) {
        let (port, deliver) = lock.withLock { (self.port, self.deliver) }
        if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
            if let port { CGEvent.tapEnable(tap: port, enable: true) }
            return
        }
        if let deliver, let moment = InputMoment(event, type: type) { deliver(moment) }
    }
}
