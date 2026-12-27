// `screenInput` 的参数，和把它们变成一串事件要用到的算法：打字怎么分段、走的曲线、滚动怎么分步。只算，不发。
import AppKit
import CoreGraphics
import Foundation

struct ScreenInput: Sendable, Equatable {
    enum Action: String, Sendable, CaseIterable { case move, click, down, up, drag, scroll, key, type }

    var action: Action
    /// 不给就在鼠标现在的地方。
    var point: CGPoint?
    var button = "left"
    var count = 1
    var modifiers: [String] = []
    var path: [CGPoint] = []
    var durationMs: Double?
    /// 像素，正数是往右、往下看。
    var delta = CGVector.zero
    var key = ""
    /// 按住多久。拖动时是按下之后、开始走之前。
    var holdMs: Double?
    /// 拖动经过拐角时停多久。
    var cornerMs: Double?
    var text = ""
    var expectation: LookExpectation?
    /// 只许动这些应用。空的就是谁都不许。
    var onlyBundleIDs: Set<String>?

    init(_ action: Action) { self.action = action }

    init(_ params: RequestParameters) throws {
        guard let action = Action(rawValue: try params.string("do")) else { throw RequestParameters.invalid("Unsupported value for do") }
        self.action = action
        point = try Self.point(params.values, "")
        if let value = try params.optionalString("button") { button = value }
        if params.contains("count") { count = try params.integer("count", in: 1...3) }
        modifiers = try params.modifiers()
        if params.contains("durationMs") { durationMs = try params.within("durationMs", 0...10_000) }
        if params.contains("holdMs") { holdMs = try params.within("holdMs", 0...10_000) }
        if params.contains("cornerMs") { cornerMs = try params.within("cornerMs", 0...1000) }
        expectation = try Self.expectation(params.values["expect"])
        if params.contains("onlyBundleIds") {
            guard case .array(let items)? = params.values["onlyBundleIds"] else { throw RequestParameters.invalid("onlyBundleIds must be a string array") }
            onlyBundleIDs = Set(try items.map { item in
                guard let id = item.string else { throw RequestParameters.invalid("onlyBundleIds must be a string array") }
                return id
            })
        }
        switch action {
        case .drag:
            guard case .array(let items)? = params.values["path"], (2...512).contains(items.count) else { throw RequestParameters.invalid("drag needs a path of at least two points") }
            path = try items.map { item in
                guard case .array(let pair) = item, pair.count == 2, let x = pair[0].number, let y = pair[1].number, x.isFinite, y.isFinite else {
                    throw RequestParameters.invalid("path must contain [x, y] points")
                }
                return CGPoint(x: x, y: y)
            }
        case .scroll:
            delta = CGVector(dx: params.contains("dx") ? try params.within("dx", -50_000...50_000) : 0, dy: params.contains("dy") ? try params.within("dy", -50_000...50_000) : 0)
            guard delta.dx.rounded() != 0 || delta.dy.rounded() != 0 else { throw RequestParameters.invalid("scroll needs dx or dy") }
        case .key:
            key = try params.string("key")
            if MediaKey(key) == nil { _ = try ScreenKey(key, modifiers: modifiers) }
            else if !modifiers.isEmpty { throw RequestParameters.invalid("Media keys take no modifiers") }
        case .type:
            text = try params.string("text")
            guard !text.isEmpty else { throw RequestParameters.invalid("text must not be empty") }
        case .move, .click, .down, .up: break
        }
        _ = try KeyboardInput.modifierFlags(modifiers)
    }

    private static func point(_ fields: [String: JSONValue], _ prefix: String) throws -> CGPoint? {
        switch (fields["x"], fields["y"]) {
        case (nil, nil): return nil
        case (.number(let x)?, .number(let y)?) where x.isFinite && y.isFinite: return CGPoint(x: x, y: y)
        default: throw RequestParameters.invalid("\(prefix)x and \(prefix)y must be given together as finite numbers")
        }
    }

    private static func expectation(_ value: JSONValue?) throws -> LookExpectation? {
        guard let value, value != .null else { return nil }
        guard let fields = value.object, Set(fields.keys).isSubset(of: ["seq", "x", "y", "radius", "tolerance"]),
              let raw = fields["seq"]?.number, let seq = Int(exactly: raw) else { throw RequestParameters.invalid("expect must be { seq, x?, y?, radius?, tolerance? }") }
        var result = LookExpectation(seq: seq, point: try point(fields, "expect."))
        if let radius = fields["radius"] {
            guard let number = radius.number, number >= 2, number <= 400 else { throw RequestParameters.invalid("expect.radius must be within 2...400") }
            result.radius = number
        }
        if let tolerance = fields["tolerance"] {
            guard let number = tolerance.number, number >= 0, number <= 1 else { throw RequestParameters.invalid("expect.tolerance must be within 0...1") }
            result.tolerance = number
        }
        return result
    }
}

extension RequestParameters {
    func within(_ key: String, _ range: ClosedRange<Double>) throws -> Double {
        let value = try number(key)
        guard range.contains(value) else { throw Self.invalid("\(key) must be within \(range)") }
        return value
    }
}

/// 一个键和它要的修饰键。位置按现在的键盘布局找。
struct ScreenKey: Equatable {
    let code: CGKeyCode
    let modifiers: [String]
    /// 按下它时事件上带的标记：修饰键，加上方向键、功能键自带的那几个。
    let flags: CGEventFlags
    /// 它自己就是修饰键（单独按一下上档）。
    let own: CGEventFlags

    init(_ name: String, modifiers: [String], layout: () -> KeyboardLayout? = { nil }) throws {
        let command = modifiers.contains { ["command", "cmd"].contains($0.lowercased()) }
        let place = try KeyboardInput.place(name, command: command, layout: layout)
        code = place.code
        self.modifiers = place.shift && !modifiers.contains { $0.lowercased() == "shift" } ? modifiers + ["shift"] : modifiers
        own = (try? KeyboardInput.modifierFlags([name])) ?? []
        flags = try KeyboardInput.modifierFlags(self.modifiers).union(Self.builtin(code))
    }

    /// 真键盘按这些键时系统会带上的标记；有的应用靠它们认方向键和功能键。
    private static func builtin(_ code: CGKeyCode) -> CGEventFlags {
        switch code {
        case 123...126: return [.maskNumericPad, .maskSecondaryFn]
        case 114...117, 119, 121, 96...101, 103, 109, 111, 118, 120, 122: return .maskSecondaryFn
        case 65...92 where code != 72 && code != 73 && code != 74: return .maskNumericPad
        default: return []
        }
    }
}

/// 键盘最上面那一排的媒体键。系统自己收，不发给最前面的应用；它们没有键码，走另一种事件。
enum MediaKey: Int, CaseIterable {
    // 数字是系统头文件里的编号（IOKit 的 NX_KEYTYPE_…）。
    case volumeup = 0, volumedown = 1, brightnessup = 2, brightnessdown = 3, mute = 7, playpause = 16, next = 17, previous = 18

    init?(_ name: String) {
        let name = name.lowercased()
        guard let key = Self.allCases.first(where: { "\($0)" == name }) else { return nil }
        self = key
    }

    func event(down: Bool) throws -> CGEvent {
        let state = down ? 0xA : 0xB
        guard let event = NSEvent.otherEvent(with: .systemDefined, location: .zero, modifierFlags: NSEvent.ModifierFlags(rawValue: UInt(state << 8)), timestamp: 0, windowNumber: 0, context: nil,
                                             subtype: 8, data1: rawValue << 16 | state << 8, data2: -1)?.cgEvent else {
            throw NativeFailure(code: "NATIVE_ERROR", message: "Could not create a media key event")
        }
        return event
    }
}

/// 打字的一段：一串直接打的字，或者一个键（换行、制表）。
enum ScreenTextPiece: Equatable {
    case text([UInt16])
    case key(CGKeyCode)

    /// 一段最多这么多个 UTF-16 单位：再多，系统会把后面的截掉。
    static let limit = 16

    /// 不在一个看起来是一个字的中间切：表情、带声调的字母都是好几个单位拼的。一个字自己就超过上限时才按码位切。
    static func split(_ text: String) -> [ScreenTextPiece] {
        var pieces: [ScreenTextPiece] = []
        var units: [UInt16] = []
        func flush() {
            if !units.isEmpty { pieces.append(.text(units)); units = [] }
        }
        for character in text {
            switch character {
            case "\n", "\r", "\r\n", "\u{2028}", "\u{2029}": flush(); pieces.append(.key(36))
            case "\t": flush(); pieces.append(.key(48))
            default:
                let next = Array(String(character).utf16)
                if next.count > limit {
                    flush()
                    for scalar in character.unicodeScalars {
                        let part = Array(String(scalar).utf16)
                        if units.count + part.count > limit { flush() }
                        units += part
                    }
                    flush()
                } else {
                    if units.count + next.count > limit { flush() }
                    units += next
                }
            }
        }
        flush()
        return pieces
    }
}

enum ScreenPath {
    /// 起步和收尾都缓，中间快：人挪鼠标就是这样的。`t` 从 0 到 1。
    static func eased(_ t: Double) -> Double {
        let t = min(1, max(0, t))
        return t * t * t * (10 - 15 * t + 6 * t * t)
    }

    static func between(_ a: CGPoint, _ b: CGPoint, _ t: Double) -> CGPoint {
        t >= 1 ? b : CGPoint(x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t)
    }

    /// 沿着折线走 `steps` 步，匀速；每个拐点都正好走到，最后一步正好在终点。不含起点。
    /// `turns`：走完这一段要拐弯。一点一点弯过去的曲线（每下不到 25 度）不算。
    static func along(_ path: [CGPoint], steps: Int) -> [(points: [CGPoint], turns: Bool)] {
        let segments = zip(path, path.dropFirst()).map { ($0, $1, hypot($1.x - $0.x, $1.y - $0.y)) }.filter { $0.2 > 0 }
        guard let end = path.last else { return [] }
        let total = segments.reduce(0) { $0 + $1.2 }
        guard total > 0 else { return [([end], false)] }
        return segments.enumerated().map { index, segment in
            let (from, to, length) = segment
            let count = max(1, Int((Double(steps) * length / total).rounded()))
            var turns = false
            if index + 1 < segments.count {
                let (a, b, next) = segments[index + 1]
                turns = ((to.x - from.x) * (b.x - a.x) + (to.y - from.y) * (b.y - a.y)) / (length * next) < cos(25 * Double.pi / 180)
            }
            return ((1...count).map { between(from, to, Double($0) / Double(count)) }, turns)
        }
    }

    /// 一次滚很远要分几步：有的应用一次只认那么多，边滚边出内容的列表也得给它工夫。每步是整数像素，加起来一点不差。
    static func scrollSteps(_ delta: CGVector) -> [(dx: Int32, dy: Int32)] {
        let farthest = max(abs(delta.dx), abs(delta.dy))
        let count = min(12, max(1, Int((farthest / 100).rounded(.up))))
        func part(_ value: Double, _ index: Int) -> Int32 {
            Int32((value * Double(index + 1) / Double(count)).rounded()) - Int32((value * Double(index) / Double(count)).rounded())
        }
        return (0..<count).map { (part(delta.dx, $0), part(delta.dy, $0)) }
    }
}
