import CoreGraphics
import Foundation

/// 画在屏幕上的一样东西：一笔（可以带标签），或者单独一张标签。
public enum InkContent: Sendable, Equatable {
    case stroke(InkMessage)
    case label(LabelMessage)

    public var id: String {
        switch self {
        case .stroke(let m): m.id
        case .label(let m): m.id
        }
    }

    public var text: String? {
        switch self {
        case .stroke(let m): m.text
        case .label(let m): m.text
        }
    }

    var ttlMs: Int? {
        switch self {
        case .stroke(let m): m.ttlMs
        case .label(let m): m.ttlMs
        }
    }

    /// 画出来的墨一样（字和留多久可以不同）。
    func sameInk(as other: InkContent) -> Bool {
        switch (self, other) {
        case (.stroke(let a), .stroke(let b)): a.shape == b.shape && a.rect == b.rect && a.points == b.points && a.tone == b.tone
        case (.label(let a), .label(let b)): a.point == b.point && a.tone == b.tone
        default: false
        }
    }
}

/// 正在化掉：从什么时候开始，化多久。
public struct InkFade: Sendable, Equatable {
    public var start: Double
    public var duration: Double

    public init(start: Double, duration: Double) {
        self.start = start
        self.duration = duration
    }

    public var end: Double { start + duration }
}

public struct InkEntry: Sendable, Equatable {
    /// 每来一样新的加一。同一个 id 换了画法就是新的一样，旧的那样还在化，不能混。
    public var serial: Int
    public var content: InkContent
    public var bornAt: Double
    /// 什么时候开始化；nil 是一直留着。
    public var expiresAt: Double?
    public var fade: InkFade?

    public var id: String { content.id }
}

/// 屏幕上现在有哪些墨和标签。只管“有什么、留多久”，时间由调用方给；画在哪、怎么画是绘制层的事。
public struct InkBoard: Sendable, Equatable {
    public private(set) var entries: [InkEntry] = []
    private var counter = 0

    public init() {}

    public mutating func add(_ content: InkContent, at now: Double, _ behavior: Behavior) {
        let ttl = content.ttlMs.map { Double($0) / 1000 } ?? behavior.inkLifetime
        // 留得比画完还短的，也让它画完、看得到一眼。
        let expires = ttl == 0 ? nil : now + max(ttl, behavior.inkShortest)
        if let i = entries.lastIndex(where: { $0.id == content.id && $0.fade == nil }) {
            if entries[i].content.sameInk(as: content) {
                entries[i].content = content
                entries[i].expiresAt = expires
                return
            }
            entries[i].fade = InkFade(start: now, duration: behavior.inkClear)
        }
        counter += 1
        entries.append(InkEntry(serial: counter, content: content, bornAt: now, expiresAt: expires))
        let staying = entries.indices.filter { entries[$0].fade == nil }
        for i in staying.dropLast(behavior.inkLimit) { entries[i].fade = InkFade(start: now, duration: behavior.inkFade) }
    }

    /// 擦掉；nil 是全部。
    public mutating func clear(ids: [String]?, at now: Double, _ behavior: Behavior) {
        for i in entries.indices where ids?.contains(entries[i].id) ?? true {
            // 正在化的本来就比这早化完的不动；化得更慢的不管它，免得已经淡了的又跳回来。
            if entries[i].fade == nil { entries[i].fade = InkFade(start: now, duration: behavior.inkClear) }
        }
    }

    /// 到点了：该化的开始化，化完的拿掉。
    public mutating func tick(_ now: Double, _ behavior: Behavior) {
        entries.removeAll { $0.fade.map { $0.end <= now + 1e-6 } ?? false }
        for i in entries.indices where entries[i].fade == nil {
            if let at = entries[i].expiresAt, at <= now + 1e-6 { entries[i].fade = InkFade(start: now, duration: behavior.inkFade) }
        }
    }

    /// 下一次要动是什么时候；没有就不用定时。
    public var nextDeadline: Double? {
        entries.compactMap { $0.fade?.end ?? $0.expiresAt }.min()
    }
}
