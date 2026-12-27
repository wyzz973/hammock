// 合成的桌面：一块假屏、几个假窗口，按下去有反应，键鼠事件只写进一个文件。
// 用来在不碰用户屏幕和键鼠的前提下，把真的二进制从套接字一路跑通、量时间。只编进带测试图案的构建，而且要用环境变量点名才用：
//   HAMMOCK_SCREEN_SYNTHETIC=<记事件的文件>
#if HAMMOCK_SCREEN_TEST_PATTERN
import AppKit
import CoreGraphics
import CoreVideo
import Foundation

final class SyntheticScreen: @unchecked Sendable {
    static var logPath: String? { ProcessInfo.processInfo.environment["HAMMOCK_SCREEN_SYNTHETIC"].flatMap { $0.isEmpty ? nil : $0 } }

    static let display = LookDisplay(id: 1, frame: CGRect(x: 0, y: 0, width: 1728, height: 1117), scale: 2, main: true, builtin: true)
    static let button = CGRect(x: 200, y: 700, width: 120, height: 40)
    static let field = CGRect(x: 200, y: 640, width: 700, height: 32)
    static let notes = DeskWindow(id: 101, pid: 5001, owner: "备忘录", title: "采购清单", frame: CGRect(x: 100, y: 100, width: 900, height: 700))
    static let chat = DeskWindow(id: 102, pid: 5002, owner: "聊天", title: "小林", frame: CGRect(x: 1080, y: 160, width: 520, height: 640))
    static let bundles: [Int32: DeskApplication] = [5001: DeskApplication(bundleID: "com.example.notes", name: "备忘录"), 5002: DeskApplication(bundleID: "com.example.chat", name: "聊天")]
    static let lines = ["采购清单 Shopping list", "牛奶两盒，鸡蛋一打，全麦面包", "Pick up the package before 6 pm", "周五下午三点和设计组开会", "把第三季度的预算表发给王敏",
                        "Renew the domain example.com", "给妈妈打电话，问问体检结果", "Book flights to Chengdu, window seat"]

    /// 聊天窗口底下的一片灯，大大小小。点“开始”亮第一盏，点中就慢慢灭掉、换一盏亮。
    static let startLamps = CGRect(x: 1092, y: 700, width: 48, height: 26)
    static let lamps: [CGRect] = [(1160, 695, 44), (1230, 700, 28), (1290, 700, 15), (1330, 696, 28), (1385, 700, 28), (1440, 700, 15), (1480, 695, 44), (1550, 700, 28),
                                  (1170, 762, 15), (1225, 756, 28), (1290, 745, 44), (1370, 760, 15), (1425, 756, 28), (1490, 760, 15), (1540, 748, 44)].map { CGRect(x: $0.0, y: $0.1, width: $0.2, height: $0.2) }
    /// 灭下去要这么久；隔这么久亮下一盏。毫秒。
    static let fadeMs = 200.0
    static let nextLampMs = 30.0

    private struct Lamps {
        var lit: Int?
        /// 这一盏什么时候亮的。
        var since = 0.0
        var fading: (index: Int, since: Double)?
        var next: (index: Int, at: Double)?
    }

    private let lock = NSLock()
    private var lamps = Lamps()
    private var cursor = CGPoint(x: 864, y: 558)
    private var front: Int32 = 5001
    private var on = false
    private var typed = ""
    private var offset = 0.0
    /// 还要动几帧：按了按钮之后有一段动画。
    private var moving = 0
    private var dirty = false
    private let log: FileHandle?

    init(log path: String) {
        FileManager.default.createFile(atPath: path, contents: nil)
        log = FileHandle(forWritingAtPath: path)
    }

    // ───── 桌面 ─────

    var desktop: ScreenDesktop {
        ScreenDesktop(displays: { [Self.display] }, cursor: { [self] in lock.withLock { cursor } }, frontPID: { [self] in lock.withLock { front } },
                      windows: { [self] in lock.withLock { front } == 5001 ? [Self.notes, Self.chat] : [Self.chat, Self.notes] },
                      application: { Self.bundles[$0] ?? DeskApplication() }, owner: { id in [Self.notes, Self.chat].first { $0.id == id }?.pid },
                      running: { bundle in Self.bundles.filter { $0.value.bundleID == bundle }.map(\.key) })
    }

    func window(at point: CGPoint) -> DeskWindow? { desktop.windows().first { $0.frame.contains(point) } }

    // ───── 键鼠 ─────

    var world: ScreenHandsWorld {
        ScreenHandsWorld(locked: { false }, trusted: { true }, secureInput: { false }, cursor: { [self] in lock.withLock { cursor } }, displays: { [Self.display.frame] },
                         isButtonDown: { _ in false }, isKeyDown: { _ in false }, bundleAtPoint: { [self] in window(at: $0).flatMap { Self.bundles[$0.pid]?.bundleID } },
                         frontBundle: { [self] in Self.bundles[lock.withLock { front }]?.bundleID }, post: { [self] in receive($0) }, bypassInputMethod: { nil })
    }

    private func receive(_ event: CGEvent) {
        let type = event.type, point = event.location
        var fields: [String: JSONValue] = ["type": .number(Double(type.rawValue)), "at": .number(EventClock.epochMilliseconds())]
        var text = ""
        if type == .keyDown || type == .keyUp {
            var units = [UniChar](repeating: 0, count: 32), length = 0
            event.keyboardGetUnicodeString(maxStringLength: 32, actualStringLength: &length, unicodeString: &units)
            text = String(decoding: units.prefix(length), as: UTF16.self)
            fields["code"] = .number(Double(event.getIntegerValueField(.keyboardEventKeycode)))
            fields["text"] = .string(text)
        } else if let system = NSEvent(cgEvent: event), system.type == .systemDefined {
            fields["media"] = .number(Double(system.data1))
        } else {
            fields["x"] = .number(point.x)
            fields["y"] = .number(point.y)
        }
        let media = fields["media"] != nil
        let line = (try? JSONEncoder().encode(JSONValue.object(fields))) ?? Data()
        lock.withLock {
            try? log?.write(contentsOf: line + Data([10]))
            if media { return }
            switch type {
            case .leftMouseDown:
                cursor = point
                if let hit = (front == 5001 ? [Self.notes, Self.chat] : [Self.chat, Self.notes]).first(where: { $0.frame.contains(point) }) { front = hit.pid }
                if Self.button.contains(point) { on.toggle(); moving = 5 }
                if front == 5002 { touchLamps(point) }
                dirty = true
            case .scrollWheel: offset += Double(event.getIntegerValueField(.scrollWheelEventPointDeltaAxis1)); dirty = true
            case .keyDown: typed += text; dirty = true
            case .keyUp, .flagsChanged: break
            default: cursor = point
            }
        }
    }

    /// 握着锁调用。点中了记一笔：哪一盏、离正中间多远、亮了多久才点到。
    private func touchLamps(_ point: CGPoint) {
        let now = EventClock.epochMilliseconds()
        if Self.startLamps.contains(point) { lamps = Lamps(lit: 6, since: now); return }
        guard let lit = lamps.lit, Self.lamps[lit].contains(point) else { return }
        let off = hypot(point.x - Self.lamps[lit].midX, point.y - Self.lamps[lit].midY)
        let line = (try? JSONEncoder().encode(JSONValue.object(["lamp": .number(Double(lit)), "off": .number(off), "waited": .number(now - lamps.since)]))) ?? Data()
        try? log?.write(contentsOf: line + Data([10]))
        lamps = Lamps(fading: (lit, now), next: ((lit + 4) % Self.lamps.count, now + Self.nextLampMs))
    }

    // ───── 控件 ─────

    private struct Paper { let role: String; var label: String?; var value: String?; let bounds: CGRect; var children: [Int] = [] }

    /// 备忘录窗口里的东西，和画出来的一致。节点 0 是窗口。
    private var papers: [Paper] {
        let (typed, on, offset) = lock.withLock { (self.typed, self.on, self.offset) }
        let area = CGRect(x: 120, y: 150, width: 860, height: 440)
        let rows = (0..<30).map { Paper(role: "AXStaticText", value: "\($0 + 1)  " + Self.lines[$0 % Self.lines.count], bounds: CGRect(x: 200, y: 160 + Double($0) * 34 + offset, width: 420, height: 20)) }
        let list = 4
        return [Paper(role: "AXWindow", label: Self.notes.title, bounds: Self.notes.frame, children: [1, 2, 3]), Paper(role: "AXButton", label: on ? "已保存" : "保存", bounds: Self.button),
                Paper(role: "AXTextField", label: "写点什么", value: typed, bounds: Self.field), Paper(role: "AXScrollArea", bounds: area, children: Array(list..<(list + rows.count)))] + rows
    }

    var elements: ElementSource {
        ElementSource(trusted: { true }, front: { [self] scope, harvest in
            guard scope.pid == 5001 else { return }
            let walk = ElementWalk(access: access(papers), harvest: harvest, screen: scope.screen, focus: 2)
            walk.focusFirst(within: Self.notes.frame)
            walk.walk(0, clip: Self.notes.frame)
        }, at: { [self] point, owners, _, deadline in
            guard owners.first == 5001 else { return ElementSpot(pid: owners.first) }
            let papers = self.papers
            // 滚到外面去的那些行点不到。
            guard let hit = papers.indices.last(where: { papers[$0].bounds.contains(point) && ($0 < 4 || papers[3].bounds.contains(point)) }) else { return ElementSpot(pid: 5001) }
            return ElementSpot(pid: 5001, control: ElementWalk(access: access(papers), harvest: ElementHarvest(deadline: deadline), screen: .infinite).control(at: point, hit: hit))
        })
    }

    /// 备忘录里的字问得到位置；聊天那个应用什么控件都不给，只能认字。
    var texts: TextSource {
        TextSource(trusted: { true }, find: { [self] scope, deadline in
            guard scope.pid == 5001 else { return nil }
            let papers = self.papers
            let walk = ElementWalk(access: access(papers), harvest: ElementHarvest(deadline: deadline), screen: scope.box)
            return TextHunt(walk: walk, access: TextAccess(exposed: { _ in nil }, bounds: { index, range in
                guard papers[index].role != "AXButton", let text = papers[index].value else { return nil }
                func width(_ part: String) -> Double { (part as NSString).size(withAttributes: [.font: NSFont.systemFont(ofSize: 15)]).width }
                let start = width((text as NSString).substring(to: range.location)), box = papers[index].bounds
                return CGRect(x: box.minX + (index == 2 ? 8 : 0) + start, y: box.minY, width: width((text as NSString).substring(with: range)), height: box.height)
            }), scope: scope).find(0, clip: Self.notes.frame.intersection(scope.box))
        })
    }

    private func access(_ papers: [Paper]) -> ElementAccess<Int> {
        ElementAccess(facts: { index, _ in
            guard papers.indices.contains(index) else { return nil }
            let paper = papers[index]
            return ElementFacts(role: paper.role, title: paper.label, value: paper.value, bounds: paper.bounds, children: paper.children)
        }, loaded: { _ in nil }, marked: { _ in false }, parent: { index in papers.firstIndex { $0.children.contains(index) } }, pressable: { _ in false }, range: { _ in (nil, nil) })
    }

    // ───── 应用 ─────

    var apps: ScreenAppsWorld {
        let known = [KnownApp(path: "/合成/备忘录.app", bundleID: "com.example.notes", names: ["备忘录", "Notes"]), KnownApp(path: "/合成/聊天.app", bundleID: "com.example.chat", names: ["聊天", "Chat"])]
        @Sendable func pid(_ app: KnownApp) -> Int32 { app.bundleID == "com.example.notes" ? 5001 : 5002 }
        return ScreenAppsWorld(locked: { false }, installed: { known }, running: { known.map { RunningApp(pid: pid($0), path: $0.path, bundleID: $0.bundleID) } }, browser: { nil },
                               frontPID: { [self] in lock.withLock { front } }, windows: { [self] in desktop.windows() }, owner: { [self] in desktop.owner($0) },
                               open: { [self] app, _, done in lock.withLock { front = pid(app); dirty = true }; done(.success(pid(app))) }, activate: { _, _ in }, reopen: { _ in }, restore: { _ in false },
                               raise: { [self] _, pid in lock.withLock { front = pid; dirty = true }; return true })
    }

    // ───── 画面 ─────

    @Sendable func open(_ display: LookDisplay, _ excluding: Set<Int32>) async throws -> any LookSource { Source(self, excluded: excluding) }

    /// 画面没变就不出帧，和系统一样。
    private func next(force: Bool) -> (state: State, changed: Bool) {
        lock.withLock {
            let now = EventClock.epochMilliseconds()
            var changed = force || dirty || moving > 0 || lamps.fading != nil
            if let next = lamps.next, now >= next.at { (lamps.lit, lamps.since, lamps.next, changed) = (next.index, now, nil, true) }
            if let fading = lamps.fading, now > fading.since + Self.fadeMs { lamps.fading = nil }
            dirty = false
            if moving > 0 { moving -= 1 }
            var glow: [Int: Double] = lamps.fading.map { [$0.index: max(0, 1 - (now - $0.since) / Self.fadeMs)] } ?? [:]
            if let lit = lamps.lit { glow[lit] = 1 }
            return (State(on: on, typed: typed, offset: offset, moving: moving, chatFront: front == 5002, glow: glow), changed)
        }
    }

    /// `glow`：哪几盏亮着、有多亮。
    private struct State: Equatable { let on: Bool; let typed: String; let offset: Double; let moving: Int; let chatFront: Bool; var glow: [Int: Double] }

    private final class Source: LookSource, @unchecked Sendable {
        let excluded: Set<Int32>
        private let screen: SyntheticScreen
        private let queue = DispatchQueue(label: "hammock.screen.synthetic", qos: .userInteractive)
        private var timer: DispatchSourceTimer?
        private var interval = DispatchTimeInterval.milliseconds(66)

        init(_ screen: SyntheticScreen, excluded: Set<Int32>) { self.screen = screen; self.excluded = excluded }

        func start(deliver: @escaping @Sendable (LookFrame) -> Void, ended: @escaping @Sendable (NativeFailure) -> Void) async throws {
            let timer = DispatchSource.makeTimerSource(queue: queue)
            var first = true
            timer.setEventHandler { [screen, excluded] in
                let at = EventClock.epochMilliseconds(), (state, changed) = screen.next(force: first)
                first = false
                if changed, let pixels = SyntheticScreen.draw(state, excluding: excluded) { deliver(LookFrame(pixels: pixels, at: at)) }
            }
            queue.sync { timer.schedule(deadline: .now(), repeating: interval, leeway: .milliseconds(1)); self.timer = timer }
            timer.resume()
        }

        func hurry(_ on: Bool) {
            queue.async { [self] in
                interval = .milliseconds(on ? 16 : 66)
                timer?.schedule(deadline: .now(), repeating: interval, leeway: .milliseconds(1))
            }
        }

        func stop() { queue.async { self.timer?.cancel(); self.timer = nil } }
    }

    /// 一盏灯：灭的灰蓝，亮的外面一圈白、里面从白到橙。
    private static func lamp(_ box: CGRect, glow: Double) {
        let corner = box.width * 0.23, body = NSBezierPath(roundedRect: box, xRadius: corner, yRadius: corner)
        NSColor(srgbRed: 0.73, green: 0.83, blue: 0.89, alpha: 1).setFill()
        body.fill()
        guard glow > 0 else { return }
        NSColor(srgbRed: 1, green: 0.7, blue: 0.36, alpha: glow * 0.35).setFill()
        NSBezierPath(roundedRect: box.insetBy(dx: -4, dy: -4), xRadius: corner + 4, yRadius: corner + 4).fill()
        NSColor(white: 1, alpha: glow).setFill()
        NSBezierPath(roundedRect: box.insetBy(dx: -1, dy: -1), xRadius: corner + 1, yRadius: corner + 1).fill()
        NSGradient(colors: [NSColor(srgbRed: 1, green: 0.98, blue: 0.94, alpha: glow), NSColor(srgbRed: 1, green: 0.87, blue: 0.6, alpha: glow), NSColor(srgbRed: 1, green: 0.7, blue: 0.37, alpha: glow)])?.draw(in: body, relativeCenterPosition: .zero)
    }

    private static func draw(_ state: State, excluding: Set<Int32>) -> CVPixelBuffer? {
        let width = Int(display.frame.width * display.scale), height = Int(display.frame.height * display.scale)
        var buffer: CVPixelBuffer?
        guard CVPixelBufferCreate(nil, width, height, kCVPixelFormatType_32BGRA, [kCVPixelBufferIOSurfacePropertiesKey: [:]] as CFDictionary, &buffer) == kCVReturnSuccess, let buffer else { return nil }
        CVPixelBufferLockBaseAddress(buffer, [])
        defer { CVPixelBufferUnlockBaseAddress(buffer, []) }
        guard let context = CGContext(data: CVPixelBufferGetBaseAddress(buffer), width: width, height: height, bitsPerComponent: 8, bytesPerRow: CVPixelBufferGetBytesPerRow(buffer),
                                      space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue) else { return nil }
        context.translateBy(x: 0, y: Double(height))
        context.scaleBy(x: display.scale, y: -display.scale)
        let previous = NSGraphicsContext.current
        NSGraphicsContext.current = NSGraphicsContext(cgContext: context, flipped: true)
        defer { NSGraphicsContext.current = previous }
        func fill(_ rect: CGRect, _ color: NSColor) { color.setFill(); NSBezierPath(rect: rect).fill() }
        func write(_ text: String, _ x: Double, _ y: Double, size: Double = 15, color: NSColor = .black) {
            (text as NSString).draw(at: CGPoint(x: x, y: y), withAttributes: [.font: NSFont.systemFont(ofSize: size), .foregroundColor: color])
        }
        fill(display.frame, NSColor(srgbRed: 0.35, green: 0.5, blue: 0.7, alpha: 1))
        fill(CGRect(x: 0, y: 0, width: display.frame.width, height: 30), NSColor(white: 0.93, alpha: 1))
        write("Hammock 合成桌面   文件   编辑   显示   窗口   帮助", 16, 6, size: 13)
        for window in state.chatFront ? [notes, chat] : [chat, notes] where !excluding.contains(window.pid) {
            fill(window.frame, .white)
            fill(CGRect(x: window.frame.minX, y: window.frame.minY, width: window.frame.width, height: 32), NSColor(white: 0.9, alpha: 1))
            write(window.title, window.frame.minX + 80, window.frame.minY + 7, size: 13)
            if window.id == notes.id {
                context.saveGState()
                context.clip(to: CGRect(x: 120, y: 150, width: 860, height: 440))
                for index in 0..<30 { write("\(index + 1)  " + lines[index % lines.count], 200, 160 + Double(index) * 34 + state.offset) }
                context.restoreGState()
                fill(field, NSColor(white: 0.96, alpha: 1))
                write(state.typed, field.minX + 8, field.minY + 6)
                fill(button, state.on ? NSColor.systemGreen : NSColor.systemBlue)
                write(state.on ? "已保存" : "保存", button.minX + 40, button.minY + 10, color: .white)
                if state.moving > 0 { fill(CGRect(x: 360 + Double(5 - state.moving) * 90, y: 705, width: 80, height: 30), .systemOrange) }
            } else {
                for index in 0..<9 { write(lines[(index * 3 + 1) % lines.count], window.frame.minX + 24, window.frame.minY + 60 + Double(index) * 54, size: 14) }
                fill(startLamps, NSColor(white: 0.85, alpha: 1))
                write("开始", startLamps.minX + 10, startLamps.minY + 5, size: 13)
                for (index, lamp) in lamps.enumerated() { Self.lamp(lamp, glow: state.glow[index] ?? 0) }
            }
        }
        return buffer
    }
}

/// 假的音量旋钮：一格是十六分之一，和真的一样停不到要的那个数上。
private final class SyntheticKnob: @unchecked Sendable {
    private let lock = NSLock()
    private var level = 0.5, muted = true

    var knob: VolumeKnob {
        VolumeKnob(level: { [self] in lock.withLock { level } }, turn: { [self] target in lock.withLock { level = (target * 16).rounded() / 16 }; return true },
                   muted: { [self] in lock.withLock { muted } }, mute: { [self] silent in lock.withLock { muted = silent }; return true })
    }
}

/// 不听真的键鼠。开了之后过一会儿假装用户点了一下，好把推送的那条路跑通；聊天窗口在最前面时他不插手，留着测 `reflex`。
private final class SyntheticTap: InputTap {
    private let screen: SyntheticScreen
    init(_ screen: SyntheticScreen) { self.screen = screen }
    func start(_ deliver: @escaping @Sendable (InputMoment) -> Void) throws {
        DispatchQueue.global().asyncAfter(deadline: .now() + 0.15) { [screen] in if screen.desktop.frontPID() == 5001 { deliver(InputMoment(kind: .click)) } }
    }
    func stop() {}
}

extension ScreenServices {
    /// 点了名才用；没点名是 nil。
    static func synthetic(held: HeldInputs) -> ScreenServices? {
        guard let path = SyntheticScreen.logPath else { return nil }
        let screen = SyntheticScreen(log: path)
        let looks = ScreenLooks(desktop: screen.desktop, open: screen.open, locked: { false }), pages = ScreenPages(looks: looks), volume = SyntheticKnob()
        return ScreenServices(held: held, looks: looks, hands: ScreenHands(held: held, world: screen.world),
                              elements: ScreenElements(desktop: screen.desktop, source: screen.elements, hidden: { looks.hiddenBundles }, locked: { false }),
                              texts: ScreenText(desktop: screen.desktop, source: screen.texts, patch: { try looks.patch($0, on: $1, $2, ticket: $3) }, ready: { pages.ready($0, on: $1, $2, ticket: $3) },
                                                hidden: { looks.hiddenBundles }, locked: { false }), pages: pages, apps: ScreenApps(world: screen.apps),
                              watch: ScreenInputWatch(tap: SyntheticTap(screen)), volume: SystemVolume(knob: { volume.knob }), real: false)
    }
}
#endif
