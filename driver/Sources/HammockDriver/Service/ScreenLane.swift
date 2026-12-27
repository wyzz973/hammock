// 整块屏那一组方法自己的通道。别的方法一条连接一次只做一个；这一组同时可以有好几个在路上，慢的控件读取堵不住看画面和键鼠。
// 帧在读线程上就地认出来、登记好，再交给各自的队列去做：之后到的停止和取消一定找得到它。
import Foundation

final class ScreenLane: @unchecked Sendable {
    typealias Work = @Sendable (RequestParameters, ScreenTicket) throws -> JSONValue

    struct Route: Sendable {
        /// 动键鼠的共用一条一次一个的队列，按到的先后做；别的各做各的。
        let queue: DispatchQueue
        /// 真动手的。在途时两次 Esc 急停要开着。
        var operates = false
        let run: Work
    }

    static let methods: Set<String> = ["lookScreen", "stopScreen", "frontElements", "elementAt", "locateText", "screenText", "shapesAt", "findLike", "screenInput", "reflex", "openForward", "raiseWindow", "watchInput", "systemVolume"]
    private static let needles = methods.map { Data("\"\($0)\"".utf8) }
    /// 一条连接同时在路上的上限。正常也就五六个；到了这个数是客户端出了毛病，再收只会把线程占光。
    static let limit = 48

    private let connectionID: UUID
    private let stopper: ConnectionStopper
    private let sink: any ScreenEventSink
    private let routes: [String: Route]
    private let started: @Sendable () -> Void
    private let finished: @Sendable () -> Void
    private let lock = NSLock()
    private var flights: [String: Flight] = [:]
    private var closed = false

    private final class Flight: @unchecked Sendable {
        enum State { case waiting, running, done }
        let ticket: ScreenTicket
        let operates: Bool
        var state = State.waiting
        init(_ ticket: ScreenTicket, operates: Bool) { self.ticket = ticket; self.operates = operates }
    }

    init(connectionID: UUID, stopper: ConnectionStopper, sink: any ScreenEventSink, routes: [String: Route],
         started: @escaping @Sendable () -> Void = {}, finished: @escaping @Sendable () -> Void = {}) {
        self.connectionID = connectionID
        self.stopper = stopper
        self.sink = sink
        self.routes = routes
        self.started = started
        self.finished = finished
    }

    /// 读线程上调用。是这一组的请求，或者是取消它们的，就收下并返回 true；不是的留给 RequestCoordinator。
    func accept(_ frame: Data, sequence: UInt64) -> Bool {
        if let id = Self.cancelled(frame) { return cancel(id) }
        guard Self.needles.contains(where: { frame.range(of: $0) != nil }),
              let object = (try? JSONDecoder().decode(JSONValue.self, from: frame))?.object,
              let method = object["method"]?.string, Self.methods.contains(method) else { return false }
        let id = object["id"]?.string
        do {
            let request = try NativeRequest(data: frame)
            let params = try RequestParameters(request)
            guard let route = routes[method] else { throw NativeFailure(code: "UNSUPPORTED", message: "Unsupported native operation: \(method)") }
            try admit(request.id, params, route, sequence: sequence)
        } catch {
            reply(id, .failure(error))
        }
        return true
    }

    /// 连接断了：在途的都叫停。按着的键由它们各自松开。
    func disconnect() {
        let flights = lock.withLock { closed = true; return Array(self.flights.values) }
        for flight in flights { flight.ticket.cancel(NativeFailure(code: "NATIVE_CANCELLED", message: "Native client disconnected")) }
    }

    var inFlight: Int { lock.withLock { flights.count } }

    // ───── 一次请求 ─────

    private func admit(_ id: String, _ params: RequestParameters, _ route: Route, sequence: UInt64) throws {
        let ticket = ScreenTicket(requestID: id, connectionID: connectionID)
        let flight = Flight(ticket, operates: route.operates)
        try lock.withLock {
            guard !closed else { throw NativeFailure(code: "NATIVE_CANCELLED", message: "Native client disconnected") }
            guard flights[id] == nil else { throw NativeFailure(code: "INVALID_REQUEST", message: "This request id is already in flight") }
            guard flights.count < Self.limit else { throw NativeFailure(code: "NATIVE_BUSY", message: "Too many requests in flight") }
            flights[id] = flight
        }
        if flight.operates { started() }
        // 还没轮到就被叫停的（排在一个长拖动后面），马上回，不用等轮到它。
        _ = ticket.onCancel { [weak self, weak flight] in
            guard let self, let flight, self.lock.withLock({ flight.state == .waiting }) else { return }
            self.finish(flight, .failure(CancellationLatch.stopped))
        }
        guard stopper.outlive(Self.key(id), sequence: sequence, request: id, halt: { ticket.cancel(CancellationLatch.stopped) }) else {
            ticket.cancel(CancellationLatch.stopped)
            return
        }
        route.queue.async { [self] in
            guard lock.withLock({ () -> Bool in
                guard flight.state == .waiting else { return false }
                flight.state = .running
                return true
            }) else { return }
            finish(flight, Result {
                try ticket.check()
                let result = try route.run(params, ticket)
                // 做完了才发现被叫停：照样按叫停报，客户端已经当它作废了。
                try ticket.check()
                return result
            })
        }
    }

    private func finish(_ flight: Flight, _ outcome: Result<JSONValue, any Error>) {
        let id = flight.ticket.requestID
        guard lock.withLock({ () -> Bool in
            guard flight.state != .done else { return false }
            flight.state = .done
            flights.removeValue(forKey: id)
            return true
        }) else { return }
        stopper.forget(Self.key(id))
        if flight.operates { finished() }
        // 叫停的原因以票上记的为准：是停止、是取消，还是断线。
        do { try flight.ticket.check(); reply(id, outcome) } catch { reply(id, .failure(error)) }
    }

    private func reply(_ id: String?, _ outcome: Result<JSONValue, any Error>) {
        let id = id.map(JSONValue.string) ?? .null
        switch outcome {
        case .success(let result):
            sink.send(.object(["id": id, "result": result])) { [sink] written in
                // 多半是图太大，超过了客户端定的上限。不说一声它会一直等；连接断了的话，这一句也发不出去，不要紧。
                if !written { sink.send(.object(["id": id, "error": NativeFailure(code: "NATIVE_RESPONSE_LIMIT", message: "Reply exceeded helper byte limit").body])) { _ in } }
            }
        case .failure(let error):
            let failure = error as? NativeFailure ?? NativeFailure(code: "NATIVE_ERROR", message: error.localizedDescription)
            sink.send(.object(["id": id, "error": failure.body])) { _ in }
        }
    }

    // ───── 取消 ─────

    private static func key(_ id: String) -> String { "screen:\(id)" }

    /// `{"type":"cancel","id":"…"}` 里的编号。
    private static func cancelled(_ frame: Data) -> String? {
        guard frame.count <= 4096, frame.range(of: Data("\"cancel\"".utf8)) != nil,
              let object = (try? JSONDecoder().decode(JSONValue.self, from: frame))?.object, object["type"] == .string("cancel") else { return nil }
        return object["id"]?.string
    }

    /// 不是我们这边在途的，返回 false，留给 RequestCoordinator。
    private func cancel(_ id: String) -> Bool {
        guard let flight = lock.withLock({ flights[id] }) else { return false }
        flight.ticket.cancel(NativeFailure(code: "NATIVE_CANCELLED", message: "Native operation cancelled"))
        return true
    }
}
