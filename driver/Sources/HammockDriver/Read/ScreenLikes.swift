// `findLike`：照样子找。认准过一次的东西（亮着的那扇窗、没勾上的那个框），记住它长什么样，之后不用再问模型，本机自己在画面里把长得一样的都找出来。
// 怎么算一样见 ScreenAlike.swift。
//
// 样子每条连接各记各的，只在内存里：叫停画面、连接一断就扔。
import CoreGraphics
import CoreVideo
import Foundation

struct LikeOptions: Sendable, Equatable {
    /// 照着谁找：某一张画面里的一块，或者学过的一个。
    enum Sample: Sendable, Equatable { case picture(seq: Int, rect: CGRect), known(String) }

    var sample: Sample
    /// 只在这一块里找，全局屏幕点。
    var region: CGRect?
    /// 给了就从近到远排。
    var near: CGPoint?
    var radius: Double?
    var limit = 40
    /// 到这么久还没找完，就把找到的先给出来。
    var timeoutMs = 80.0

    init(_ sample: Sample) { self.sample = sample }

    init(_ params: RequestParameters) throws {
        sample = try Self.sample(params)
        region = try LookOptions.rect(params.values["region"], "region")
        if let value = params.values["near"] {
            guard case .array(let items) = value, items.count == 2, let x = items[0].number, let y = items[1].number, x.isFinite, y.isFinite else { throw RequestParameters.invalid("near must be [x, y]") }
            near = CGPoint(x: x, y: y)
        }
        if params.contains("radius") {
            guard near != nil else { throw RequestParameters.invalid("radius needs near") }
            radius = try params.within("radius", 1...10_000)
        }
        if params.contains("max") { limit = try params.integer("max", in: 1...200) }
        if params.contains("timeoutMs") { timeoutMs = try params.within("timeoutMs", 20...5000) }
    }

    /// `{ seq, rect }` 或者 `{ id }`。
    static func sample(_ params: RequestParameters) throws -> Sample {
        guard case .object(let fields)? = params.values["sample"] else { throw RequestParameters.invalid("sample must be { seq, rect } or { id }") }
        if Set(fields.keys) == ["id"], let id = fields["id"]?.string { return .known(id) }
        guard Set(fields.keys) == ["seq", "rect"], let seq = fields["seq"]?.number.flatMap({ Int(exactly: $0) }), let rect = try LookOptions.rect(fields["rect"], "sample.rect") else {
            throw RequestParameters.invalid("sample must be { seq, rect } or { id }")
        }
        return .picture(seq: seq, rect: rect)
    }
}

final class ScreenLikes: @unchecked Sendable {
    /// 学过的一个样子。
    struct Known: Sendable {
        let id: String
        let like: Likeness
        /// 在哪块屏上学的：没说在哪儿找，就在这块屏上找。
        let display: UInt32
    }

    /// 一条连接最多记这么多个，旧的先丢。
    static let limit = 32
    /// 学的时候要的那张画面没留着：那一块和现在差得不到这么多，就从现在这一帧里学。
    static let sameEnough = 0.08

    private let looks: ScreenLooks
    private let clock: @Sendable () -> Double
    private let lock = NSLock()
    private var known: [UUID: [Known]] = [:]
    private var count = 0
    /// 刚分过的那一帧。同一帧里找几样东西，只用分一次。
    private var divided: (feed: ObjectIdentifier, frame: Int, area: PixelRect, catalog: ShapeCatalog)?

    init(looks: ScreenLooks, clock: @escaping @Sendable () -> Double = { EventClock.epochMilliseconds() }) {
        self.looks = looks
        self.clock = clock
    }

    // ───── findLike ─────

    func find(_ options: LikeOptions, ticket: ScreenTicket) throws -> JSONValue {
        let start = clock(), known = try self.known(options.sample, ticket: ticket)
        let sight = try sight(known, options.region.map { CGPoint(x: $0.midX, y: $0.midY) } ?? options.near, ticket: ticket), display = sight.feed.display, glance = sight.glance
        let scale = Double(CVPixelBufferGetWidth(glance.pixels)) / display.frame.width, origin = display.frame.origin
        let region = try options.region.map { try ScreenPages.pixels($0, display, glance).rect }
        let search = ScreenAlike.Search(region: region, near: options.near.map { CGPoint(x: ($0.x - origin.x) * scale, y: ($0.y - origin.y) * scale) }, radius: options.radius.map { $0 * scale }, limit: options.limit)
        var isComplete = true
        guard let found = glance.withView({ view in
            ScreenAlike.find(known.like, search, in: view, catalog(sight, view, search.area(in: view.bounds, scale: scale), scale: scale), scale: scale) { [clock] in
                guard clock() - start > options.timeoutMs || ticket.isCancelled else { return false }
                isComplete = false
                return true
            }
        }) else { throw NativeFailure(code: "CAPTURE_FAILED", message: "Cannot read the captured screen picture") }
        let place = ScreenPages.place(display, glance)
        return .object(["sample": .string(known.id), "seq": .number(Double(glance.shot.seq)), "at": .number(glance.shot.at.rounded()), "complete": .bool(isComplete), "tookMs": .number(((clock() - start) * 10).rounded() / 10),
                        "found": .array(found.map { match, distance in
                            var fields: [String: JSONValue] = ["bounds": ScreenPages.box(place(match.bounds)), "score": .number((match.score * 100).rounded() / 100)]
                            if let distance { fields["distance"] = .number((distance / scale * 10).rounded() / 10) }
                            return .object(fields)
                        })])
    }

    /// 一帧里的一小块，和它像到 `enough` 的都在哪儿。进出都是全局屏幕点。
    func matches(_ known: Known, _ feed: LookFeed, _ glance: LookFeed.Glance, _ region: CGRect, enough: Double) throws -> [ScreenAlike.Match] {
        let scale = Double(CVPixelBufferGetWidth(glance.pixels)) / feed.display.frame.width, inside = try ScreenPages.pixels(region, feed.display, glance).rect, place = ScreenPages.place(feed.display, glance)
        let found = glance.withView { view in
            ScreenAlike.find(known.like, in: view, ShapeCatalog(view, ScreenAlike.Search(region: inside).area(in: view.bounds, scale: scale), scale: scale), scale: scale, enough: enough)
        }
        return (found ?? []).map { ScreenAlike.Match(bounds: place($0.bounds), score: $0.score) }
    }

    /// 在哪块屏上找：说了在哪儿的那块；没说是学的时候那块，它不在了是最前面那块。
    func sight(_ known: Known, _ point: CGPoint?, ticket: ScreenTicket) throws -> ScreenLooks.Sight {
        if let point { return try looks.sight(at: point, ticket: ticket) }
        do { return try looks.sight(.id(known.display), ticket: ticket) } catch let failure as NativeFailure where failure.code == "INVALID_PARAMS" { return try looks.sight(.front, ticket: ticket) }
    }

    private func catalog(_ sight: ScreenLooks.Sight, _ view: PixelView, _ area: PixelRect, scale: Double) -> ShapeCatalog {
        let feed = ObjectIdentifier(sight.feed), frame = sight.glance.frame
        if let divided = lock.withLock({ divided }), divided.feed == feed, divided.frame == frame, divided.area == area { return divided.catalog }
        let catalog = ShapeCatalog(view, area, scale: scale)
        lock.withLock { divided = (feed, frame, area, catalog) }
        return catalog
    }

    // ───── 样子 ─────

    /// 学过的拿出来；没学过的从那张画面里学，记下来。
    func known(_ sample: LikeOptions.Sample, ticket: ScreenTicket) throws -> Known {
        switch sample {
        case .known(let id):
            if let known = lock.withLock({ known[ticket.connectionID]?.first { $0.id == id } }) { return known }
            throw NativeFailure(code: "LOOK_CHANGED", message: "This sample is no longer known; learn it again from a picture", details: ["what": .string("id"), "id": .string(id)])
        case .picture(let seq, let rect):
            let (feed, pixels) = try picture(seq, rect, ticket), display = feed.display
            let scale = Double(CVPixelBufferGetWidth(pixels)) / display.frame.width, own = rect.offsetBy(dx: -display.frame.minX, dy: -display.frame.minY)
            guard let like = LookFeed.withView(pixels, { ScreenAlike.learn(CGRect(x: own.minX * scale, y: own.minY * scale, width: own.width * scale, height: own.height * scale), in: $0, scale: scale) }) else {
                throw NativeFailure(code: "CAPTURE_FAILED", message: "Cannot read the captured screen picture")
            }
            guard let like else { throw RequestParameters.invalid("Nothing distinct inside sample.rect; put it around one icon, button or cell") }
            return lock.withLock {
                count += 1
                let new = Known(id: "s\(count)", like: like, display: display.id)
                known[ticket.connectionID, default: []].append(new)
                if known[ticket.connectionID]!.count > Self.limit { known[ticket.connectionID]!.removeFirst() }
                return new
            }
        }
    }

    /// 编号是 `seq` 的那张。没留着、可是那一块到现在没变过的，拿现在这一帧。
    private func picture(_ seq: Int, _ rect: CGRect, _ ticket: ScreenTicket) throws -> (LookFeed, CVPixelBuffer) {
        try ticket.check()
        let middle = CGPoint(x: rect.midX, y: rect.midY), feed = looks.feed(knowing: seq)
        if let feed, let pixels = feed.picture(seq) {
            guard feed.display.frame.contains(middle) else { throw RequestParameters.invalid("sample.rect is outside the display this picture shows") }
            return (feed, pixels)
        }
        let difference = feed?.difference(from: seq, at: middle, radius: max(rect.width, rect.height) / 2 + 2)
        if let feed, let difference, difference <= Self.sameEnough, let now = feed.current() { return (feed, now.pixels) }
        throw NativeFailure(code: "LOOK_CHANGED", message: difference == nil ? "The picture the sample is in is no longer known; look again" : "The screen around the sample changed since that picture; look again",
                            details: ["what": .string("seq"), "seq": .number(Double(seq)), "difference": difference.map { .number(($0 * 1000).rounded() / 1000) } ?? .null])
    }

    /// 连接走了。
    func forget(_ connection: UUID) { lock.withLock { _ = known.removeValue(forKey: connection) } }

    /// 叫停画面了：从画面里来的都扔掉。
    func forgetAll() { lock.withLock { known = [:]; divided = nil } }
}
