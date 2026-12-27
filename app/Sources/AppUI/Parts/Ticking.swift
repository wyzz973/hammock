import SwiftUI

/// 一直在动的东西（流光、转圈、音量条）从哪儿拿时间。
public enum Clock: Equatable, Sendable {
    case running
    /// 窗口关了、最小化了、被挡住了：停在最后一格，不再画。
    case paused
    /// 定在这一刻，画出来的图才每次都一样。
    case still(Double)
}

extension EnvironmentValues {
    @Entry public var clock = Clock.running
}

/// 随时间画的一小块。只包真的在动的那一点，别包整页。
struct Ticking<Content: View>: View {
    var paused = false
    @ViewBuilder let content: (Double) -> Content
    @Environment(\.clock) private var clock

    var body: some View {
        if case .still(let t) = clock {
            content(t)
        } else {
            TimelineView(.animation(minimumInterval: 1 / 60, paused: paused || clock == .paused)) { content($0.date.timeIntervalSinceReferenceDate) }
        }
    }
}
