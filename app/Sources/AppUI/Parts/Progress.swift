import SwiftUI

/// 做到哪儿了的一句话：在等、成了、没成。变成“成了”“没成”的时候，自己会念给读屏听。
public struct StateLine: View {
    public enum Kind: Sendable { case wait, ok, no }

    private let text: String
    private let kind: Kind
    private let small: Bool

    /// small：小窗底下那种小一号的。
    public init(_ text: String, _ kind: Kind, small: Bool = false) {
        self.text = text
        self.kind = kind
        self.small = small
    }

    public var body: some View {
        let lettering = Lettering(size: small ? 13 : 14, weight: .medium), middle = lettering.size * 0.36
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            mark.alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + middle }
            Text(text).lettering(lettering, kind == .ok ? Tone.done : kind == .no ? Tone.warn : Tone.text).fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .combine)
        .tells(text, kind)
    }

    @ViewBuilder private var mark: some View {
        switch kind {
        case .wait: Spinner()
        case .ok: DoneMark()
        case .no: AlarmMark()
        }
    }
}

/// 成了：薄荷色的圆里一个勾。
public struct DoneMark: View {
    private let size: CGFloat
    public init(size: CGFloat = 20) { self.size = size }
    public var body: some View {
        Icon(.ok, size: size * (size > 30 ? 28 / 46 : 0.65), weight: size > 30 ? 2.6 : 3).foregroundStyle(Dye.onTint)
            .frame(width: size, height: size)
            .background(Dye.lit, in: Circle())
    }
}

/// 没成、要留神：蜜桃色的圆里一个叹号。
struct AlarmMark: View {
    var body: some View {
        Icon(.no, size: 14, weight: 3).foregroundStyle(Color(hex: 0x7A2E10))
            .frame(width: 20, height: 20)
            .background(LinearGradient(colors: [Dye.peach, Dye.peachDeep], startPoint: .top, endPoint: .bottom), in: Circle())
    }
}

/// 转圈：一圈水蓝，头亮尾淡。
public struct Spinner: View {
    private let size: CGFloat
    public init(size: CGFloat = 18) { self.size = size }
    public var body: some View {
        Ticking { t in
            Circle().inset(by: 1.3)
                .stroke(AngularGradient(stops: [.init(color: Dye.aquaDeep, location: 0), .init(color: Dye.aquaDeep.opacity(0), location: 0.7), .init(color: Dye.aquaDeep.opacity(0), location: 1)],
                                        center: .center, angle: .degrees(-90)), lineWidth: 2.6)
                .scaleEffect(x: -1) // 头在前面，尾巴拖在后面
                .rotationEffect(.degrees((t * 400).truncatingRemainder(dividingBy: 360)))
        }
        .frame(width: size, height: size)
        .accessibilityLabel("正在处理")
    }
}

/// 等得久了才出现的东西：转圈、“取消”。很快就好的事，不让它闪一下。
public struct AfterAWhile<Content: View>: View {
    private let seconds: Double
    private let content: Content
    @State private var waited = false
    @Environment(\.clock) private var clock

    public init(_ seconds: Double = 0.3, @ViewBuilder content: () -> Content) {
        self.seconds = seconds
        self.content = content()
    }

    public var body: some View {
        ZStack {
            if case .still = clock { content } else if waited { content.transition(.opacity) }
        }
        .task {
            try? await Task.sleep(for: .seconds(seconds))
            withAnimation(.easeOut(duration: 0.15)) { waited = !Task.isCancelled }
        }
    }
}

/// 音量条：跟着 level（0…1）起伏。安静时是一排小点。
public struct Meter: View {
    private let level: Double
    private let bars: Int
    @Environment(\.look) private var look

    public init(level: Double, bars: Int = 14) {
        self.level = level
        self.bars = bars
    }

    public var body: some View {
        Ticking(paused: level <= 0.001) { t in
            HStack(spacing: 3) {
                ForEach(0..<bars, id: \.self) { Capsule(style: .circular).fill(Dye.sound).frame(width: 4, height: height($0, t)) }
            }
        }
        .frame(height: 26)
        .animation(.linear(duration: 0.08), value: level)
        .accessibilityElement()
        .accessibilityLabel("音量")
        .accessibilityValue(level < 0.05 ? "无声音" : level < 0.4 ? "较小" : "正常")
    }

    /// 每根有自己的快慢，看着像声音，不像整排一起涨落。
    private func height(_ i: Int, _ t: Double) -> CGFloat {
        let n = Double(i), own = look.calm ? 0.7 : 0.62 + 0.38 * sin(t * (5.1 + (n * 1.7).truncatingRemainder(dividingBy: 3.3)) + n * 2.4)
        let middle = 0.72 + 0.28 * sin(.pi * (n + 0.5) / Double(bars))
        return 4 + 22 * min(1, max(0, level)) * own * middle
    }
}

/// 引导里要设置的四项。
public enum Gift: String, CaseIterable, Hashable, Sendable {
    case think, hear, see, act
    public var name: String { ["think": "模型", "hear": "语音", "see": "屏幕", "act": "控制"][rawValue]! }
    public var glyph: Glyph { ["think": .think, "hear": .hear, "see": .see, "act": .act][rawValue]! }
}
