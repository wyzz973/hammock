// 真鼠标、真键盘：`screenInput` 在这里变成一串系统事件。整台电脑只有一个鼠标一个键盘，所以各条连接的动作排在同一条队上，按到的先后一个一个做。
// 节奏改编自 MiniSkydive（Apache-2.0，提交 c12346c）的 app/Sources/MiniSkydiveKit/Input/QuartzActionExecutor.swift，有改动：
// 每一步都能马上停下来并松开按着的键；动手前核对应用名单和落点的样子；修饰键真的按下去；打字不在一个字中间切。
import AppKit
import Carbon.HIToolbox
import CoreGraphics
import Foundation

/// 动手前要问的几件事，和事件往哪儿发。真的是 `system`；测试全换成假的，时间也是假的，一个真事件都不发。
struct ScreenHandsWorld: Sendable {
    var locked: @Sendable () -> Bool?
    /// 有没有“辅助功能”权限。只查，不弹。
    var trusted: @Sendable () -> Bool
    var secureInput: @Sendable () -> Bool
    var cursor: @Sendable () -> CGPoint
    var displays: @Sendable () -> [CGRect]
    var isButtonDown: @Sendable (CGMouseButton) -> Bool
    var isKeyDown: @Sendable (CGKeyCode) -> Bool
    /// 这一点上最上面的窗口是哪个应用的。鼠标点得穿的窗口（画线用的蒙层）不算。
    var bundleAtPoint: @Sendable (CGPoint) -> String?
    /// 现在点下去，真接着它的那个窗口是谁的，外壳自己的也算。问不到是 nil。
    var ownerAtPoint: @Sendable (CGPoint) -> (pid: Int32, isShell: Bool)? = { _ in nil }
    var frontBundle: @Sendable () -> String?
    var post: @Sendable (CGEvent) -> Void
    /// 打英文之前避开输入法；返回换回来的办法，不用换时是 nil。
    var bypassInputMethod: @Sendable () -> (@Sendable () -> Void)?
    /// 现在的键盘布局。没有就都按美式键盘的位置。
    var layout: @Sendable () -> KeyboardLayout? = { nil }
    /// 开机后纳秒。
    var now: @Sendable () -> UInt64 = { EventClock.uptimeNanoseconds() }
    /// 睡到这一刻；票被叫停就抛错。票是 nil 的那种不许打断（松手之前的停顿）。
    var sleep: @Sendable (UInt64, ScreenTicket?) throws -> Void = { until, ticket in
        if let ticket { try ticket.sleep(until: until) } else {
            let now = EventClock.uptimeNanoseconds()
            if now < until { Thread.sleep(forTimeInterval: Double(until - now) / 1_000_000_000) }
        }
    }
    var epoch: @Sendable (UInt64) -> Double = { EventClock.epochMilliseconds(uptime: $0) }

    /// `shell`：外壳的进程。
    static func system(events: SystemInputEvents, shell: @escaping @Sendable () -> Set<Int32> = { [] }) -> ScreenHandsWorld {
        let front = FrontApplication()
        @Sendable func owner(_ window: UInt32) -> (pid: Int32, name: String?)? {
            guard let row = WindowDirectory.shared.rows(of: window)?.first, let pid = (row[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value else { return nil }
            return (pid, row[kCGWindowOwnerName as String] as? String)
        }
        return ScreenHandsWorld(
            locked: { NativePlatform.sessionLocked() }, trusted: { AXIsProcessTrusted() }, secureInput: { IsSecureEventInputEnabled() },
            cursor: { CGEvent(source: nil)?.location ?? .zero }, displays: { ScreenDesktop.system.displays().map(\.frame) },
            isButtonDown: { CGEventSource.buttonState(.combinedSessionState, button: $0) }, isKeyDown: { CGEventSource.keyState(.combinedSessionState, key: $0) },
            bundleAtPoint: { point in
                TouchTarget.bundle(skipping: shell(), window: { below in DispatchQueue.main.sync { NativePlatform.mouseWindow(at: point, below: below) } }, owner: { id in
                    owner(id).map { ($0.pid, SystemDialogs.bundle(NSRunningApplication(processIdentifier: $0.pid)?.bundleIdentifier, owner: $0.name)) }
                })
            },
            ownerAtPoint: { point in
                guard let id = UInt32(exactly: DispatchQueue.main.sync { NativePlatform.mouseWindow(at: point) }), id > 0, let pid = owner(id)?.pid else { return nil }
                return (pid, shell().contains(pid))
            },
            frontBundle: { front.bundleIdentifier() }, post: { events.post($0) }, bypassInputMethod: PlainKeyboard.engage, layout: KeyboardLayout.current)
    }
}

/// 落点上是谁的窗口。
enum TouchTarget {
    /// 我们自己的胶囊和覆盖层要看穿：鼠标停在胶囊上的时候，它那块透明的大面板连没画东西的地方也接着鼠标，
    /// 底下明明是别的应用（还可能是系统弹窗），问到的却是它。真要点的时候，胶囊会让开、让点击穿过去。
    static func bundle(skipping shell: Set<Int32>, window: (_ below: Int) -> Int, owner: (UInt32) -> (pid: Int32, bundle: String?)?) -> String? {
        var below = 0
        for _ in 0..<12 {
            let number = window(below)
            guard number != below, let id = UInt32(exactly: number), id > 0, let found = owner(id) else { return nil }
            if !shell.contains(found.pid) { return found.bundle }
            below = number
        }
        return nil
    }
}

/// 开着拼音这类输入法时，直接打进去的英文会被它截去当拼音。打字的这一小会儿换到普通键盘布局，打完换回来。
enum PlainKeyboard {
    @Sendable static func engage() -> (@Sendable () -> Void)? {
        // 这几个接口只能在主线程上调用。
        let previous: InputSource? = DispatchQueue.main.sync {
            guard let current = TISCopyCurrentKeyboardInputSource()?.takeRetainedValue(), !isLayout(current),
                  let plain = TISCopyCurrentASCIICapableKeyboardLayoutInputSource()?.takeRetainedValue(), TISSelectInputSource(plain) == noErr else { return nil }
            return InputSource(value: current)
        }
        guard let previous else { return nil }
        return { DispatchQueue.main.async { TISSelectInputSource(previous.value) } }
    }

    private struct InputSource: @unchecked Sendable { let value: TISInputSource }

    private static func isLayout(_ source: TISInputSource) -> Bool {
        guard let raw = TISGetInputSourceProperty(source, kTISPropertyInputSourceType) else { return true }
        return (Unmanaged<CFString>.fromOpaque(raw).takeUnretainedValue() as String) == (kTISTypeKeyboardLayout as String)
    }
}

final class ScreenHands: @unchecked Sendable {
    /// 各个动作里的停顿，毫秒。
    enum Rhythm {
        static let settle = 12.0        // 移过去之后、按下之前
        static let press = 22.0         // 按住
        static let between = 45.0       // 连点之间
        static let dragSettle = 15.0
        static let dragHold = 25.0      // 按下之后、开始走之前
        static let dragStep = 8.0
        static let dragRest = 15.0      // 到了之后、松开之前
        static let dragDuration = 160.0
        static let moveStep = 1000.0 / 120
        static let returned = 16.0      // 拖回按下点之后、松开之前：让应用先看到它回来了
        static let modifier = 8.0
        static let key = 20.0
        static let textPress = 6.0
        static let textGap = 10.0
        static let scrollStep = 8.0
        static let inputMethod = 40.0   // 换键盘布局之后等应用知道
    }

    let queue = DispatchQueue(label: "hammock.screen.hands", qos: .userInteractive)
    private let held: HeldInputs
    private let world: ScreenHandsWorld
    // 下面这些只在 queue 上碰。
    private var gesture: Int64 = 0
    private var holds: [UInt32: Hold] = [:]

    /// 按着没松的一个鼠标键。松开的位置跟着鼠标走。
    private final class Hold: @unchecked Sendable {
        let connection: UUID
        let pressedAt: CGPoint
        var position: CGPoint
        let gesture: Int64
        init(connection: UUID, at point: CGPoint, gesture: Int64) {
            self.connection = connection
            pressedAt = point
            position = point
            self.gesture = gesture
        }
    }

    /// 一个动作做到哪儿了。
    private final class Stroke {
        var from: UInt64?
        var at: UInt64?
        var cursor: CGPoint?
        /// 真正起作用的头一下发出去的时候说一声。
        var began: ((CGPoint, UInt64) -> Void)?
    }

    init(held: HeldInputs, world: ScreenHandsWorld) {
        self.held = held
        self.world = world
    }

    /// 每次动手前后都要的：记上账，锁着屏、没权限就不动。
    private func operate<Result>(_ ticket: ScreenTicket, _ body: (Stroke) throws -> Result) throws -> Result {
        // 先记上“正在动手”再查有没有被叫停：带外停止会等记上的都收完尾才回执，两边不会错过。
        held.beginFlight(ticket.connectionID)
        defer { held.endFlight(ticket.connectionID) }
        try ticket.check()
        try NativePlatform.requireUnlocked(world.locked())
        guard world.trusted() else {
            throw NativeFailure(code: "PERMISSION_DENIED", message: "Accessibility permission is required to use the mouse and keyboard",
                                details: ["permission": .string("accessibility")])
        }
        return try body(Stroke())
    }

    /// 做一个动作，等它做完。只能在 `queue` 上调用。`verify` 核对落点周围还是不是模型看的那个样子。
    func perform(_ input: ScreenInput, ticket: ScreenTicket, verify: (LookExpectation, CGPoint) throws -> Void) throws -> JSONValue {
        try operate(ticket) { try perform(input, $0, ticket, verify) }
    }

    private func perform(_ input: ScreenInput, _ stroke: Stroke, _ ticket: ScreenTicket, _ verify: (LookExpectation, CGPoint) throws -> Void) throws -> JSONValue {
        let connection = ticket.connectionID
        switch input.action {
        case .key where MediaKey(input.key) != nil:
            // 不是发给最前面那个应用的：应用名单、落点的样子、密码框都管不着它。
            if let media = MediaKey(input.key) { try self.media(media, input, stroke, ticket) }
        case .key, .type:
            try requireKeyboard(input)
            if let expectation = input.expectation, let point = expectation.point { try verify(expectation, point) }
            if input.action == .key { try key(input, stroke, ticket) } else { try type(input, stroke, ticket) }
        default:
            let point = input.action == .drag ? input.path[0] : input.point ?? world.cursor()
            // 松开自己按着的键不用问：不许松在那里时，拖回去再松。
            if input.action == .up { try up(input, at: point, stroke, ticket) } else {
                try requirePointer(input, input.action == .drag ? input.path : [point], connection)
                if let expectation = input.expectation { try verify(expectation, point) }
                switch input.action {
                case .move: try move(input, to: point, stroke, ticket)
                case .click: try click(input, at: point, stroke, ticket) { rest in try rest(); return point }
                case .down: try down(input, at: point, stroke, ticket)
                case .drag: try drag(input, stroke, ticket)
                default: try scroll(input, at: point, stroke, ticket)
                }
            }
        }
        let at = stroke.at ?? world.now()
        return .object(["ok": .bool(true), "from": .number(world.epoch(stroke.from ?? at).rounded(.down)), "at": .number(world.epoch(at).rounded(.up)),
                        "cursor": ScreenLooks.point(stroke.cursor ?? world.cursor())])
    }

    // ───── 照样子点 ─────

    /// `reflex` 的一下，规矩和节奏跟 `click` 一样。移过去以后等稳的那一小会儿交给 `aim`：它核对完把剩下的睡掉（`rest`），再说这一刻该按在哪儿，不该按了就说 nil。
    /// `pressed`：按下去了就叫一声，后面被打断的也算。
    func strike(_ input: ScreenInput, at point: CGPoint, ticket: ScreenTicket, aim: (_ rest: () throws -> Void) throws -> CGPoint?, pressed: @escaping (CGPoint, Double) -> Void) throws {
        try operate(ticket) { stroke in
            stroke.began = { [world] in pressed($0, world.epoch($1)) }
            try requirePointer(input, [point], ticket.connectionID)
            try click(input, at: point, stroke, ticket, aim: aim)
        }
    }

    var cursor: CGPoint { world.cursor() }

    /// 点在这儿，接着它的是不是这个进程的窗口；没说是谁的，就只要不是外壳自己的。
    func reaches(_ point: CGPoint, _ pid: Int32?) -> Bool {
        guard let owner = world.ownerAtPoint(point) else { return true }
        return !owner.isShell && (pid == nil || owner.pid == pid)
    }

    // ───── 能不能动 ─────

    private func requirePointer(_ input: ScreenInput, _ points: [CGPoint], _ connection: UUID) throws {
        let displays = world.displays()
        guard points.allSatisfy({ point in displays.contains { $0.insetBy(dx: -0.5, dy: -0.5).contains(point) } }) else {
            throw RequestParameters.invalid("The point is outside every display")
        }
        // 用户正按着鼠标键：这时挪鼠标会把他手里拖着的东西带走。
        try PointerInput.requireReleasedButtons(except: holding(connection).map(\.button), isPressed: world.isButtonDown)
        for point in points { try requireTouchable(world.bundleAtPoint(point), input.onlyBundleIDs) }
    }

    private func requireKeyboard(_ input: ScreenInput) throws {
        guard !world.secureInput() else {
            throw NativeFailure(code: "SECURE_INPUT", message: "A password is being entered; nothing was typed")
        }
        try requireTouchable(world.frontBundle(), input.onlyBundleIDs)
    }

    private func requireTouchable(_ bundle: String?, _ allowed: Set<String>?) throws {
        // 不管有没有名单、名单里写了谁：授权、密码这类系统弹窗只能用户本人来答。按一下回车就是“允许”。
        if let bundle, SystemDialogs.bundles.contains(bundle) {
            throw NativeFailure(code: "SYSTEM_DIALOG", message: "A system dialog only the user may answer is there; nothing was done", details: ["bundleId": .string(bundle)])
        }
        guard let allowed else { return }
        if let bundle, allowed.contains(bundle) { return }
        throw NativeFailure(code: "APP_NOT_ALLOWED", message: "The application there is not in the list of allowed applications",
                            details: ["bundleId": bundle.map(JSONValue.string) ?? .null])
    }

    // ───── 发事件 ─────

    /// 发一个事件；已经被叫停就不发。
    private func post(_ event: CGEvent, _ stroke: Stroke, _ ticket: ScreenTicket, counts: Bool = true) throws {
        try ticket.check()
        emit(event, stroke, counts: counts)
    }

    /// `counts`：算不算真正起作用的（点击之前先移过去的那一下不算）。
    private func emit(_ event: CGEvent, _ stroke: Stroke, counts: Bool = true) {
        world.post(event)
        let now = world.now()
        if counts, stroke.from == nil {
            stroke.from = now
            stroke.began?(event.location, now)
        }
        stroke.at = now
    }

    private func pause(_ milliseconds: Double, _ ticket: ScreenTicket?) throws {
        try world.sleep(world.now() + UInt64(milliseconds * 1_000_000), ticket)
    }

    private func pointer(_ type: CGEventType, _ point: CGPoint, _ button: CGMouseButton, _ gesture: Int64, _ flags: CGEventFlags, clickState: Int64 = 1,
                         from previous: CGPoint? = nil) throws -> CGEvent {
        let event = try PointerInput.event(type, at: point, button: button, group: gesture, flags: flags, clickState: clickState)
        if let previous {
            event.setIntegerValueField(.mouseEventDeltaX, value: Int64((point.x - previous.x).rounded()))
            event.setIntegerValueField(.mouseEventDeltaY, value: Int64((point.y - previous.y).rounded()))
        }
        return event
    }

    private func nextGesture() -> Int64 { gesture += 1; return gesture }

    /// 把修饰键真的按下去，返回松开它们的办法。有的应用不看事件上的标记，只问键盘现在按着什么。用户自己正按着的不重复按，也就不会替他松开。
    private func press(_ modifiers: [String], _ stroke: Stroke, _ ticket: ScreenTicket) throws -> () -> Void {
        guard !modifiers.isEmpty else { return {} }
        let source = try CGEventSource.agentInput()
        var flags = CGEventFlags(), pairs: [(down: CGEvent, up: CGEvent)] = [], seen = Set<CGKeyCode>()
        for name in modifiers {
            let code = try KeyboardInput.keyCode(name), before = flags
            guard seen.insert(code).inserted else { continue }
            flags.formUnion(try KeyboardInput.modifierFlags([name]))
            if world.isKeyDown(code) { continue }
            pairs.append((try KeyboardInput.keyEvent(source: source, code: code, down: true, flags: flags),
                          try KeyboardInput.keyEvent(source: source, code: code, down: false, flags: before)))
        }
        var pressed = 0
        let release = { [self] in
            while pressed > 0 { pressed -= 1; emit(pairs[pressed].up, stroke, counts: false) }
        }
        do {
            for pair in pairs {
                try post(pair.down, stroke, ticket, counts: false)
                pressed += 1
                try pause(Rhythm.modifier, ticket)
            }
        } catch { release(); throw error }
        return release
    }

    // ───── 鼠标 ─────

    /// 移过去。自己按着键的时候，移动就是拖动。
    private func glide(_ stroke: Stroke, _ ticket: ScreenTicket, to point: CGPoint, durationMs: Double, flags: CGEventFlags, counts: Bool) throws {
        let start = world.cursor()
        let dragging = holding(ticket.connectionID).first
        func step(_ to: CGPoint, _ previous: CGPoint) throws {
            let event: CGEvent
            if let dragging { event = try pointer(PointerInput.dragged(dragging.button), to, dragging.button, dragging.hold.gesture, flags, from: previous) }
            else { event = try pointer(.mouseMoved, to, .left, 0, flags, from: previous) }
            try post(event, stroke, ticket, counts: counts)
            dragging?.hold.position = to
            stroke.cursor = to
        }
        let steps = Int((durationMs / Rhythm.moveStep).rounded())
        guard steps > 1, hypot(point.x - start.x, point.y - start.y) > 0.5 else { return try step(point, start) }
        let begin = world.now()
        var previous = start
        for index in 1...steps {
            let next = ScreenPath.between(start, point, index == steps ? 1 : ScreenPath.eased(Double(index) / Double(steps)))
            try step(next, previous)
            previous = next
            if index < steps { try world.sleep(begin + UInt64(Double(index) * durationMs / Double(steps) * 1_000_000), ticket) }
        }
    }

    private func move(_ input: ScreenInput, to point: CGPoint, _ stroke: Stroke, _ ticket: ScreenTicket) throws {
        let flags = try KeyboardInput.modifierFlags(input.modifiers)
        try glide(stroke, ticket, to: point, durationMs: input.durationMs ?? 0, flags: flags, counts: true)
    }

    private func click(_ input: ScreenInput, at place: CGPoint, _ stroke: Stroke, _ ticket: ScreenTicket, aim: (_ rest: () throws -> Void) throws -> CGPoint?) throws {
        var point = place
        let button = try PointerInput.button(input.button)
        try held.requireAvailable(button, for: ticket.connectionID)
        let flags = try KeyboardInput.modifierFlags(input.modifiers)
        try glide(stroke, ticket, to: point, durationMs: input.durationMs ?? 0, flags: flags, counts: false)
        let release = try press(input.modifiers, stroke, ticket)
        defer { release() }
        let due = world.now() + UInt64(Rhythm.settle * 1_000_000)
        guard let now = try aim({ try world.sleep(due, ticket) }) else { return }
        // 要点的东西挪了地方：跟过去。
        if hypot(now.x - point.x, now.y - point.y) > 0.5 {
            try requirePointer(input, [now], ticket.connectionID)
            try glide(stroke, ticket, to: now, durationMs: 0, flags: flags, counts: false)
            point = now
        }
        for index in 1...input.count {
            let group = nextGesture()
            let down = try pointer(PointerInput.down(button), point, button, group, flags, clickState: Int64(index))
            let up = try pointer(PointerInput.up(button), point, button, group, flags, clickState: Int64(index))
            try post(down, stroke, ticket)
            // 按下去了就一定要松开，被叫停也一样。
            do { try pause(input.holdMs ?? Rhythm.press, ticket) } catch { emit(up, stroke); throw error }
            emit(up, stroke)
            if index < input.count { try pause(Rhythm.between, ticket) }
        }
    }

    private func drag(_ input: ScreenInput, _ stroke: Stroke, _ ticket: ScreenTicket) throws {
        let button = try PointerInput.button(input.button)
        try held.requireAvailable(button, for: ticket.connectionID)
        let flags = try KeyboardInput.modifierFlags(input.modifiers)
        let start = input.path[0]
        try glide(stroke, ticket, to: start, durationMs: 0, flags: flags, counts: false)
        let release = try press(input.modifiers, stroke, ticket)
        defer { release() }
        try pause(Rhythm.dragSettle, ticket)
        let group = nextGesture()
        try post(pointer(PointerInput.down(button), start, button, group, flags), stroke, ticket)
        var position = start
        do {
            try pause(input.holdMs ?? Rhythm.dragHold, ticket)
            var due = world.now()
            for leg in ScreenPath.along(input.path, steps: max(2, Int(((input.durationMs ?? Rhythm.dragDuration) / Rhythm.dragStep).rounded()))) {
                for next in leg.points {
                    try world.sleep(due, ticket)
                    try post(pointer(PointerInput.dragged(button), next, button, group, flags, from: position), stroke, ticket)
                    position = next
                    stroke.cursor = next
                    due += UInt64(Rhythm.dragStep * 1_000_000)
                }
                // 应用一帧只取一个位置：尖角不停一下，多半正好落在两帧中间，画出来就是圆的。
                if leg.turns, let corner = input.cornerMs { due += UInt64(corner * 1_000_000) }
            }
            try pause(max(Rhythm.dragRest, input.cornerMs ?? 0), ticket)
        } catch {
            // 走到一半：先回到按下的地方再松开，等于什么都没拖。
            try? giveBack(from: position, to: start, button, group, flags, stroke)
            throw error
        }
        emit(try pointer(PointerInput.up(button), position, button, group, flags), stroke)
    }

    private func giveBack(from position: CGPoint, to start: CGPoint, _ button: CGMouseButton, _ group: Int64, _ flags: CGEventFlags, _ stroke: Stroke) throws {
        if position != start {
            emit(try pointer(PointerInput.dragged(button), start, button, group, flags, from: position), stroke)
            try? pause(Rhythm.returned, nil)
        }
        emit(try pointer(PointerInput.up(button), start, button, group, flags), stroke)
        stroke.cursor = start
    }

    private func scroll(_ input: ScreenInput, at point: CGPoint, _ stroke: Stroke, _ ticket: ScreenTicket) throws {
        let flags = try KeyboardInput.modifierFlags(input.modifiers)
        if input.point != nil {
            try glide(stroke, ticket, to: point, durationMs: input.durationMs ?? 0, flags: flags, counts: false)
            try pause(Rhythm.settle, ticket)
        }
        let release = try press(input.modifiers, stroke, ticket)
        defer { release() }
        let source = try CGEventSource.agentInput()
        for (index, step) in ScreenPath.scrollSteps(input.delta).enumerated() {
            if index > 0 { try pause(Rhythm.scrollStep, ticket) }
            // 滚轮的正数是往上、往左，和“往下看”正好相反。
            guard let event = CGEvent(scrollWheelEvent2Source: source, units: .pixel, wheelCount: 2, wheel1: -step.dy, wheel2: -step.dx, wheel3: 0) else {
                throw NativeFailure(code: "NATIVE_ERROR", message: "Could not create a scroll event")
            }
            event.location = point
            event.flags = flags
            try post(event, stroke, ticket)
        }
        stroke.cursor = point
    }

    // ───── 按住不放 ─────

    /// 这条连接现在按着的键。以台账为准：带外停止会直接从台账上松开。
    private func holding(_ connection: UUID) -> [(button: CGMouseButton, hold: Hold)] {
        guard !holds.isEmpty else { return [] }
        let buttons = held.buttons(heldBy: connection)
        for (raw, hold) in holds where hold.connection == connection && !buttons.contains(where: { $0.rawValue == raw }) { holds.removeValue(forKey: raw) }
        return buttons.compactMap { button in holds[button.rawValue].map { (button, $0) } }
    }

    private func down(_ input: ScreenInput, at point: CGPoint, _ stroke: Stroke, _ ticket: ScreenTicket) throws {
        let button = try PointerInput.button(input.button), connection = ticket.connectionID
        try held.requireAvailable(button, for: connection)
        let flags = try KeyboardInput.modifierFlags(input.modifiers)
        if input.point != nil {
            try glide(stroke, ticket, to: point, durationMs: input.durationMs ?? 0, flags: flags, counts: false)
            try pause(Rhythm.settle, ticket)
        }
        let group = nextGesture()
        let hold = Hold(connection: connection, at: point, gesture: group)
        let down = try pointer(PointerInput.down(button), point, button, group, flags, clickState: Int64(input.count))
        let up = try pointer(PointerInput.up(button), point, button, group, flags, clickState: Int64(input.count))
        try ticket.check()
        let world = self.world
        // 登记和按下在台账的同一把锁里：连接断了、被叫停，台账都知道有这个键要松。
        try held.pointerDown(connection: connection, button: button, down: down, up: up, post: { world.post($0) }, prepareRelease: { $0.location = hold.position })
        holds[button.rawValue] = hold
        stroke.from = world.now()
        stroke.at = stroke.from
        stroke.cursor = point
    }

    private func up(_ input: ScreenInput, at point: CGPoint, _ stroke: Stroke, _ ticket: ScreenTicket) throws {
        let button = try PointerInput.button(input.button), connection = ticket.connectionID
        guard let hold = holding(connection).first(where: { $0.button == button })?.hold else {
            throw RequestParameters.invalid("The \(input.button) mouse button is not held by this connection")
        }
        do {
            try requirePointer(input, [point], connection)
            if input.point != nil, point != hold.position {
                try glide(stroke, ticket, to: point, durationMs: input.durationMs ?? 0, flags: KeyboardInput.modifierFlags(input.modifiers), counts: false)
                try pause(Rhythm.dragRest, ticket)
            }
        } catch {
            // 不许松在那里，也不能一直按着：回到按下的地方再松。
            if !ticket.isCancelled, hold.position != hold.pressedAt {
                emit(try pointer(PointerInput.dragged(button), hold.pressedAt, button, hold.gesture, [], from: hold.position), stroke)
                try? pause(Rhythm.returned, nil)
            }
            hold.position = hold.pressedAt
            try letGo(button, connection)
            throw error
        }
        hold.position = point
        try letGo(button, connection)
        stroke.from = world.now()
        stroke.at = stroke.from
        stroke.cursor = point
    }

    private func letGo(_ button: CGMouseButton, _ connection: UUID) throws {
        holds.removeValue(forKey: button.rawValue)
        // 刚好被带外停止松开了：台账上没有了，不算错。
        guard held.buttons(heldBy: connection).contains(button) else { return }
        try held.pointerUp(connection: connection, button: button)
    }

    // ───── 键盘 ─────

    private func key(_ input: ScreenInput, _ stroke: Stroke, _ ticket: ScreenTicket) throws {
        let key = try ScreenKey(input.key, modifiers: input.modifiers, layout: world.layout)
        let source = try CGEventSource.agentInput()
        let down = try KeyboardInput.keyEvent(source: source, code: key.code, down: true, flags: key.flags.union(key.own))
        let up = try KeyboardInput.keyEvent(source: source, code: key.code, down: false, flags: key.flags)
        let release = try press(key.modifiers, stroke, ticket)
        defer { release() }
        try post(down, stroke, ticket)
        do { try pause(input.holdMs ?? Rhythm.key, ticket) } catch { emit(up, stroke); throw error }
        emit(up, stroke)
    }

    private func media(_ key: MediaKey, _ input: ScreenInput, _ stroke: Stroke, _ ticket: ScreenTicket) throws {
        let down = try key.event(down: true), up = try key.event(down: false)
        try post(down, stroke, ticket)
        do { try pause(input.holdMs ?? Rhythm.key, ticket) } catch { emit(up, stroke); throw error }
        emit(up, stroke)
    }

    private func type(_ input: ScreenInput, _ stroke: Stroke, _ ticket: ScreenTicket) throws {
        let source = try CGEventSource.agentInput()
        // 只有英文和半角标点会被输入法截走；全是汉字就不用换。
        let restore = input.text.unicodeScalars.contains { (0x20...0x7E).contains($0.value) } ? world.bypassInputMethod() : nil
        defer { restore?() }
        if restore != nil { try pause(Rhythm.inputMethod, ticket) }
        for (index, piece) in ScreenTextPiece.split(input.text).enumerated() {
            if index > 0 {
                try pause(Rhythm.textGap, ticket)
                // 打到一半跳出来一个密码框，或者别的应用抢到了前面：剩下的不能打进去。
                try requireKeyboard(input)
            }
            let code: CGKeyCode
            if case .key(let value) = piece { code = value } else { code = 0 }
            let down = try KeyboardInput.keyEvent(source: source, code: code, down: true, flags: [])
            let up = try KeyboardInput.keyEvent(source: source, code: code, down: false, flags: [])
            if case .text(let units) = piece {
                units.withUnsafeBufferPointer { buffer in
                    down.keyboardSetUnicodeString(stringLength: buffer.count, unicodeString: buffer.baseAddress)
                    up.keyboardSetUnicodeString(stringLength: buffer.count, unicodeString: buffer.baseAddress)
                }
            }
            try post(down, stroke, ticket)
            do { try pause(Rhythm.textPress, ticket) } catch { emit(up, stroke); throw error }
            emit(up, stroke)
        }
        // 换回输入法之前，让最后一段先被应用收下。
        if restore != nil { try pause(Rhythm.inputMethod, nil) }
    }
}
