// 整块屏那一组方法共用的一份：整台电脑只有一块画面、一个鼠标、一个键盘，所有连接用同一套。
import CoreGraphics
import Foundation

final class ScreenServices: @unchecked Sendable {
    let looks: ScreenLooks
    let hands: ScreenHands
    let elements: ScreenElements
    let texts: ScreenText
    let pages: ScreenPages
    let likes: ScreenLikes
    let reflex: ScreenReflex
    let apps: ScreenApps
    let watch: ScreenInputWatch
    let volume: SystemVolume
    /// 真的在动用户的电脑。合成的那一套不开急停监视，也就不会去听用户的键盘。
    let real: Bool
    private let held: HeldInputs
    private let reads = DispatchQueue(label: "hammock.screen.reads", qos: .userInteractive, attributes: .concurrent)

    init(held: HeldInputs, looks: ScreenLooks, hands: ScreenHands, elements: ScreenElements, texts: ScreenText, pages: ScreenPages, apps: ScreenApps, watch: ScreenInputWatch, volume: SystemVolume, real: Bool) {
        self.held = held
        self.looks = looks
        self.hands = hands
        self.elements = elements
        self.texts = texts
        self.pages = pages
        likes = ScreenLikes(looks: looks)
        reflex = ScreenReflex(looks: looks, likes: likes, hands: hands, watch: watch)
        self.apps = apps
        self.watch = watch
        self.volume = volume
        self.real = real
    }

    static func system(held: HeldInputs) -> ScreenServices {
        #if HAMMOCK_SCREEN_TEST_PATTERN
        if let synthetic = synthetic(held: held) { return synthetic }
        #endif
        let looks = ScreenLooks()
        let shell: @Sendable () -> Set<Int32> = { looks.shellProcesses }, hidden: @Sendable () -> Set<String> = { looks.hiddenBundles }
        let apps = ScreenApps(), pages = ScreenPages(looks: looks)
        apps.prepare()
        return ScreenServices(held: held, looks: looks, hands: ScreenHands(held: held, world: .system(events: SystemInputEvents(), shell: shell)), elements: ScreenElements(shell: shell, hidden: hidden),
                              texts: ScreenText(patch: { try looks.patch($0, on: $1, $2, ticket: $3) }, ready: { pages.ready($0, on: $1, $2, ticket: $3) }, shell: shell, hidden: hidden), pages: pages,
                              apps: apps, watch: ScreenInputWatch(shell: shell), volume: SystemVolume(), real: true)
    }

    /// `hold`：这条连接要不要一直开着两次 Esc 急停。
    func routes(connectionID: UUID, sink: any ScreenEventSink, hold: @escaping @Sendable (Bool) -> Void = { _ in }) -> [String: ScreenLane.Route] {
        let looks = self.looks, hands = self.hands, elements = self.elements, texts = self.texts, pages = self.pages, likes = self.likes, reflex = self.reflex, apps = self.apps, watch = self.watch, volume = self.volume
        return [
            "lookScreen": .init(queue: reads) { params, ticket in
                let options = try LookOptions(params)
                let look = try looks.look(options, ticket: ticket) { if options.text { pages.prepare($0) } }
                texts.prepare()
                return look
            },
            "screenText": .init(queue: reads) { params, ticket in try pages.read(TextOptions(params), ticket: ticket) },
            "shapesAt": .init(queue: reads) { params, ticket in try pages.shapes(ShapeOptions(params), ticket: ticket) },
            "findLike": .init(queue: reads) { params, ticket in
                let found = try likes.find(LikeOptions(params), ticket: ticket)
                // 连接正好在这时断了：`forget` 可能已经来过了，自己收掉。
                if ticket.isCancelled { likes.forget(connectionID) }
                return found
            },
            "stopScreen": .init(queue: reads) { _, _ in
                let running = looks.isRunning
                looks.stop()
                likes.forgetAll()
                return .object(["stopped": .bool(running)])
            },
            "screenInput": .init(queue: hands.queue, operates: true) { params, ticket in
                try hands.perform(ScreenInput(params), ticket: ticket) { try looks.verify($0, at: $1) }
            },
            "reflex": .init(queue: hands.queue, operates: true) { params, ticket in
                try reflex.run(ReflexOptions(params), ticket: ticket) { point, at in
                    sink.send(.object(["type": .string("event"), "event": .string("reflex.did"), "id": .string(ticket.requestID), "x": .number((point.x * 10).rounded() / 10),
                                       "y": .number((point.y * 10).rounded() / 10), "at": .number(at.rounded(.down))])) { _ in }
                }
            },
            "frontElements": .init(queue: reads) { params, ticket in try elements.front(ElementOptions(params), ticket: ticket) },
            "elementAt": .init(queue: reads) { params, ticket in
                try elements.at(CGPoint(x: params.number("x"), y: params.number("y")), timeoutMs: params.contains("timeoutMs") ? params.within("timeoutMs", 10...5000) : 80, ticket: ticket)
            },
            "locateText": .init(queue: reads) { params, ticket in try texts.locate(LocateOptions(params), ticket: ticket) },
            "openForward": .init(queue: reads, operates: true) { params, ticket in try apps.open(params, ticket: ticket) },
            "raiseWindow": .init(queue: reads, operates: true) { params, ticket in try apps.raise(params, ticket: ticket) },
            "systemVolume": .init(queue: volume.queue) { params, _ in try volume.perform(params) },
            "watchInput": .init(queue: reads) { params, ticket in
                guard let on = try params.optionalBoolean("on") else { throw RequestParameters.invalid("on is required") }
                try watch.set(on, connection: connectionID, hold: hold) { kind, at in
                    sink.send(.object(["type": .string("event"), "event": .string("user.input"), "kind": .string(kind.rawValue), "at": .number(at)])) { _ in }
                }
                // 连接正好在这时断了：`forget` 可能已经来过了，自己收掉。
                if ticket.isCancelled { watch.forget(connectionID) }
                return .object(["on": .bool(on)])
            },
        ]
    }

    /// 连接走了。先等它的动作各自松开，再放它按住没松的（拖回按下的地方再松，和带外停止一样）：反过来，刚按下去的那一个会漏掉。
    func forget(_ connectionID: UUID) async {
        await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
            DispatchQueue.global(qos: .userInitiated).async { [self] in
                held.waitForFlights(connectionID, timeout: 2)
                held.releaseForStop(connection: connectionID)
                watch.forget(connectionID)
                likes.forget(connectionID)
                looks.forget(connectionID)
                continuation.resume()
            }
        }
    }
}
