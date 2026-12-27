// `locateText`：几个字在屏幕上占哪儿。划线、画圈靠它贴准；读不到控件的应用里，模型给的位置会偏十几个点，点之前也拿它对一下。
// 先问控件，几十毫秒的事，还准；问不到再在现在这一帧画面里认字。比字的规则在 ScreenTextMatch.swift，认字在 ScreenTextReader.swift。
import CoreGraphics
import Foundation

struct LocateOptions: Sendable, Equatable {
    var text: String
    var point: CGPoint?
    var radius = 180.0
    var timeoutMs = 250.0

    init(text: String, point: CGPoint? = nil) {
        self.text = text
        self.point = point
    }

    init(_ params: RequestParameters) throws {
        text = try params.string("text")
        guard text.contains(where: { !$0.isWhitespace }), text.count <= 2000 else { throw RequestParameters.invalid("text must contain something to look for") }
        guard params.contains("x") == params.contains("y") else { throw RequestParameters.invalid("x and y must be given together") }
        if params.contains("x") { point = CGPoint(x: try params.number("x"), y: try params.number("y")) }
        if params.contains("radius") { radius = try params.within("radius", 8...2000) }
        if params.contains("timeoutMs") { timeoutMs = try params.within("timeoutMs", 10...10_000) }
    }
}

// ───── 问控件 ─────

/// 在哪几个窗口、哪一块里找什么。
struct TextScope: Sendable {
    let pid: Int32
    /// 从前到后。
    let surfaces: [DeskWindow]
    /// 压在这些窗口上面的别的窗口：被它们盖住的看不见。
    var covers: [CGRect] = []
    let box: CGRect
    let point: CGPoint?
    let needle: TextFold
    var punctuation = false
    /// 头上、尾上原样写着的标点。
    var lead: [Character] = [], tail: [Character] = []
}

struct TextFound: Sendable, Equatable {
    var rects: [CGRect]
    /// 整个控件的名字就是这几个字，但是框比字大：画面里认得出来就不用它。
    var loose = false
}

/// 要几个字的位置时要问的两句话。
struct TextAccess<Node> {
    /// 大文稿露在外面的那一段字，和它从第几个字（UTF-16）开始；问不到是 nil。
    var exposed: (Node) -> (text: String, start: Int)?
    /// 第几个到第几个字（UTF-16）占的地方；问不到是 nil。跨行时是包住几行的一个大框。
    var bounds: (Node, NSRange) -> CGRect?
}

struct TextHunt<Node: Hashable> {
    /// 一段字里同样的几个字出现很多次时，最多问这么多处的位置。
    static var tries: Int { 24 }

    let walk: ElementWalk<Node>
    let access: TextAccess<Node>
    let scope: TextScope

    private struct Span { let piece: ElementWalk<Node>.Piece; let text: String; let start: Int; let fold: TextFold }

    func find(_ root: Node, clip: CGRect) -> TextFound? {
        var spans: [Span] = [], loose: [CGRect] = [], first: [CGRect]?
        walk.pieces(root, clip: clip) { piece in
            guard piece.own else {
                if TextFold(piece.text, punctuation: scope.punctuation).letters == scope.needle.letters, let seen = visible(piece.bounds, piece.clip) { loose.append(seen) }
                return true
            }
            let shown = access.exposed(piece.node) ?? (piece.text, 0)
            let span = Span(piece: piece, text: shown.0, start: shown.1, fold: TextFold(shown.0, punctuation: scope.punctuation))
            spans.append(span)
            // 没给位置：头一处看得见的就是它，不用再往下走。
            if scope.point == nil { first = places(in: span).first }
            return first == nil
        }
        if let first { return TextFound(rects: first) }
        if let found = nearest(spans) ?? broken(spans) { return TextFound(rects: found) }
        return TextNear.pick(loose.map { [$0] }, near: scope.point).map { TextFound(rects: $0, loose: true) }
    }

    /// 从近到远一段段问；更远的那一段不会比已经找到的近。
    private func nearest(_ spans: [Span]) -> [CGRect]? {
        guard let point = scope.point else { return nil }
        var best: [CGRect]?
        for span in spans.sorted(by: { TextNear.distance(point, $0.piece.bounds) < TextNear.distance(point, $1.piece.bounds) }) {
            if let best, TextNear.distance(point, best) <= TextNear.distance(point, span.piece.bounds) { break }
            best = TextNear.pick((best.map { [$0] } ?? []) + places(in: span), near: point)
        }
        return best
    }

    /// 这一段里每一处看得见的。
    private func places(in span: Span) -> [[CGRect]] {
        let hits = TextStrip.matches(scope.needle.letters, in: span.fold.letters)
        var found: [[CGRect]] = []
        for hit in hits.prefix(Self.tries) {
            let rects = rects(span, hit)
            if !rects.isEmpty { found.append(rects) }
            if scope.point == nil, !found.isEmpty { break }
        }
        return found
    }

    /// 断在几段里的：网页里加粗的、带链接的几个字自己是一段。前后两段要真的挨着。
    private func broken(_ spans: [Span]) -> [CGRect]? {
        let strip = TextStrip(spans.map(\.fold))
        let places = strip.exact(scope.needle.letters).filter { $0.parts.count > 1 }.prefix(Self.tries).compactMap { hit -> [CGRect]? in
            var all: [CGRect] = []
            for part in hit.parts {
                let own = rects(spans[part.index], part.letters)
                guard let head = own.first else { return nil }
                if let last = all.last {
                    let beside = abs(head.midY - last.midY) < last.height && head.minX - last.maxX < last.height * 2
                    let below = head.minY > last.midY && head.minY - last.maxY < last.height * 2
                    guard beside || below else { return nil }
                }
                all += own
            }
            return TextNear.joined(all)
        }
        return TextNear.pick(places, near: scope.point)
    }

    /// 这几个字占的地方，一行一块，只要看得见的。
    private func rects(_ span: Span, _ letters: Range<Int>) -> [CGRect] {
        let own = TextFold.edged(span.fold.source(letters), in: span.text, lead: scope.lead, tail: scope.tail), range = NSRange(location: span.start + own.location, length: own.length)
        if let lines = lines(span, range) { return lines.compactMap { visible($0, span.piece.clip) } }
        // 问不到几个字的位置，但是整段就是它，而且只有一行：这一段的框就是字的框。
        guard letters.count == span.fold.letters.count, isOneLine(span) else { return [] }
        return visible(span.piece.bounds, span.piece.clip).map { [$0] } ?? []
    }

    /// 一次要回来的是包住几行的一个大框：比一个字高出一截的，对半拆开再问。
    private func lines(_ span: Span, _ range: NSRange) -> [CGRect]? {
        guard let whole = ask(span, range) else { return nil }
        let text = span.text as NSString
        guard let one = ask(span, text.rangeOfComposedCharacterSequence(at: range.location - span.start).shifted(by: span.start)), whole.height > one.height * 1.6 else { return [whole] }
        func split(_ range: NSRange, _ box: CGRect) -> [CGRect] {
            guard box.height > one.height * 1.6, range.length > 1 else { return [box] }
            let middle = text.rangeOfComposedCharacterSequence(at: range.location - span.start + range.length / 2).location + span.start
            guard middle > range.location else { return [box] }
            return [NSRange(location: range.location, length: middle - range.location), NSRange(location: middle, length: NSMaxRange(range) - middle)].flatMap { half in
                ask(span, half).map { split(half, $0) } ?? []
            }
        }
        return TextNear.joined(split(range, whole))
    }

    /// 有的应用答非所问：给一个空框、给到别处去、不管要哪几个字都给整段的框。都当作问不到。
    private func ask(_ span: Span, _ range: NSRange) -> CGRect? {
        guard let rect = access.bounds(span.piece.node, range), rect.width > 0.5, rect.height > 0.5, rect.intersects(span.piece.bounds.insetBy(dx: -6, dy: -6)) else { return nil }
        let whole = span.piece.bounds, length = (span.text as NSString).length
        if range.length * 2 < length, rect.width >= whole.width * 0.98, rect.height >= whole.height * 0.98, isOneLine(span) { return nil }
        return rect
    }

    /// 按字数和框的样子看是不是只有一行：一个汉字算一个字宽，别的算半个。
    private func isOneLine(_ span: Span) -> Bool {
        let wide = span.text.reduce(0.0) { $0 + ($1.isASCII ? 0.5 : 1) }
        return span.piece.bounds.width >= span.piece.bounds.height * wide / 2.6
    }

    /// 露在外面的那一块；大半看不见的不算。
    private func visible(_ rect: CGRect, _ clip: CGRect) -> CGRect? {
        let seen = rect.intersection(clip)
        guard !seen.isNull, seen.width >= rect.width * 0.4, seen.height >= rect.height * 0.5, !scope.covers.contains(where: { $0.contains(CGPoint(x: seen.midX, y: seen.midY)) }) else { return nil }
        return seen
    }
}

private extension NSRange {
    func shifted(by offset: Int) -> NSRange { NSRange(location: location + offset, length: length) }
}

/// 真的去问控件的那一头。到 `deadline` 就收手。
struct TextSource: Sendable {
    var trusted: @Sendable () -> Bool
    var find: @Sendable (TextScope, UInt64) -> TextFound?
}

// ───── 方法 ─────

final class ScreenText: @unchecked Sendable {
    /// 控件一般二三十毫秒就有答案。到这么久还没有，不干等，同时开始认字。
    static let headStart: UInt64 = 80_000_000
    /// 控件里找到的离那一点比这还远，就再看看画面里有没有更近的：画出来的字控件里没有。
    static let farAway = 60.0

    private let desktop: ScreenDesktop
    private let source: TextSource
    private let eye: TextEye
    private let patch: @Sendable (CGRect, LookDisplay, DeskSnapshot, ScreenTicket) throws -> TextPatch
    /// 这一块在现在这一帧里认过了的，现成的拿来用。
    private let ready: @Sendable (CGRect, LookDisplay, DeskSnapshot, ScreenTicket) -> [TextLine]?
    private let shell: @Sendable () -> Set<Int32>
    /// 不进画面的应用：控件也不问。
    private let hidden: @Sendable () -> Set<String>
    private let locked: @Sendable () -> Bool?
    private let workers = DispatchQueue(label: "hammock.screen.locate", qos: .userInteractive, attributes: .concurrent)

    init(desktop: ScreenDesktop = .system, source: TextSource = ScreenAX.texts(), eye: TextEye = TextEye(), patch: @escaping @Sendable (CGRect, LookDisplay, DeskSnapshot, ScreenTicket) throws -> TextPatch,
         ready: @escaping @Sendable (CGRect, LookDisplay, DeskSnapshot, ScreenTicket) -> [TextLine]? = { _, _, _, _ in nil },
         shell: @escaping @Sendable () -> Set<Int32> = { [] }, hidden: @escaping @Sendable () -> Set<String> = { [] }, locked: @escaping @Sendable () -> Bool? = { NativePlatform.sessionLocked() }) {
        self.desktop = desktop
        self.source = source
        self.eye = eye
        self.patch = patch
        self.ready = ready
        self.shell = shell
        self.hidden = hidden
        self.locked = locked
    }

    /// 头一回认字要先把模型装进来，新装的驱动要十几秒。看第一眼的时候就在后台装上。
    func prepare() { eye.warmUp() }

    func locate(_ options: LocateOptions, ticket: ScreenTicket) throws -> JSONValue {
        let start = EventClock.uptimeNanoseconds(), deadline = start + UInt64(options.timeoutMs * 1_000_000)
        try ticket.check()
        try NativePlatform.requireUnlocked(locked())
        let (needle, punctuation) = TextFold.needle(options.text), (lead, tail) = TextFold.marks(options.text)
        let desk = desktop.snapshot(), shell = self.shell()
        guard let place = Self.place(options, desk, shell, dialogs: desktop.guardians(desk)) else { return Self.reply(nil, nil, since: start) }

        let controls = Answer<TextFound>(), lines = Answer<[TextLine]>()
        let release = ticket.onCancel { controls.give(nil); lines.give(nil) }
        defer { release(); controls.give(nil); lines.give(nil) }
        func good(_ found: TextFound?) -> [CGRect]? {
            guard let found, !found.loose, options.point.map({ TextNear.distance($0, found.rects) <= Self.farAway }) ?? true else { return nil }
            return found.rects
        }

        if let pid = place.pid, source.trusted(), !(desktop.application(pid).bundleID.map(hidden().contains) ?? false) {
            let scope = TextScope(pid: pid, surfaces: place.surfaces, covers: place.covers, box: place.box, point: options.point, needle: needle, punctuation: punctuation, lead: lead, tail: tail)
            workers.async { [source] in controls.give(source.find(scope, deadline)) }
        } else { controls.give(nil) }
        if let rects = good(controls.peek(until: min(deadline, start + Self.headStart))) { return Self.reply(rects, "ax", since: start) }
        try ticket.check()

        if let known = ready(place.box, place.display, desk, ticket) { lines.give(known) } else { eye.read(into: lines) { [patch] in try patch(place.box, place.display, desk, ticket) } }
        let page = lines.take(until: deadline)
        try ticket.check()
        let seen = page.flatMap { page in TextPage.find(needle, punctuation: punctuation, in: page, near: options.point) ?? TextPage.rows(page).flatMap { TextPage.find(needle, punctuation: punctuation, in: $0, near: options.point) } }
        // 认字的工夫，控件那边可能也有了；画面看不了的（没有录屏权限），就等它到点。
        let asked = controls.take(until: page == nil ? deadline : 0)
        if let rects = good(asked) { return Self.reply(rects, "ax", since: start) }
        if let seen, let asked, !asked.loose, let point = options.point, TextNear.distance(point, asked.rects) <= TextNear.distance(point, seen) { return Self.reply(asked.rects, "ax", since: start) }
        if let seen { return Self.reply(seen, "ocr", since: start) }
        return Self.reply(asked?.rects, asked == nil ? nil : "ax", since: start)
    }

    private static func reply(_ rects: [CGRect]?, _ via: String?, since start: UInt64) -> JSONValue {
        .object(["rects": .array((rects ?? []).map(ElementControl.box)), "via": via.map(JSONValue.string) ?? .null,
                 "tookMs": .number((Double(EventClock.uptimeNanoseconds() - start) / 100_000).rounded() / 10)])
    }

    struct Place: Equatable {
        /// 问谁的控件；那一点上没有窗口（桌面、菜单栏）是 nil，只能看画面。
        var pid: Int32?
        var surfaces: [DeskWindow] = []
        var covers: [CGRect] = []
        var box: CGRect
        var display: LookDisplay
    }

    /// 在哪儿找：给了位置，是它周围的一块，问它底下那个窗口；没给，是最前面那个窗口，连同开着的菜单。
    static func place(_ options: LocateOptions, _ desk: DeskSnapshot, _ shell: Set<Int32>, dialogs: Set<Int32> = []) -> Place? {
        let seen = desk.windows.filter { window in
            window.alpha > 0.01 && !shell.contains(window.pid) && !DeskSnapshot.furniture.contains(window.owner) && (DeskSnapshot.layers.contains(window.layer) || DeskSnapshot.menuLayers.contains(window.layer))
        }
        func covers(_ window: DeskWindow) -> [CGRect] { seen.prefix { $0.id != window.id }.filter { $0.pid != window.pid && $0.alpha > 0.5 }.map(\.frame) }
        if let point = options.point {
            guard let display = desk.display(at: point) else { return nil }
            let box = CGRect(x: point.x, y: point.y, width: 0, height: 0).insetBy(dx: -options.radius, dy: -options.radius).intersection(display.frame)
            guard let window = seen.first(where: { $0.frame.contains(point) }) else { return Place(box: box, display: display) }
            return Place(pid: window.pid, surfaces: [window], covers: covers(window), box: box, display: display)
        }
        guard let front = desk.front(excluding: shell.union(dialogs)), let display = desk.display(of: front.frame) else { return nil }
        let surfaces = desk.surfaces(front, pid: front.pid)
        return Place(pid: front.pid, surfaces: surfaces, covers: covers(front), box: surfaces.reduce(CGRect.null) { $0.union($1.frame) }.intersection(display.frame), display: display)
    }
}
