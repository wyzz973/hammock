import Foundation

/// 掉了之后等多久再起：头几次很快，一直起不来就慢下来，但不放弃。
public struct Backoff: Sendable, Equatable {
    public static let standard = Backoff(delays: [0.5, 1, 2, 5, 10, 30])

    public let delays: [TimeInterval]
    /// 连着失败了几次。
    public private(set) var failures = 0

    public init(delays: [TimeInterval]) {
        precondition(!delays.isEmpty)
        self.delays = delays
    }

    public mutating func next() -> TimeInterval {
        let delay = delays[min(failures, delays.count - 1)]
        failures += 1
        return delay
    }

    public mutating func reset() { failures = 0 }
}
