import SwiftUI

/// 去系统设置里给权限时，浮在它下面的那一条玻璃：左边一格应用图标，右边一句话或者几步。
///
/// 只管样子。浮窗、跟着系统设置的窗口走、图标真的能拖出去，都在引导里做；接拖动的那一层从 handle 放进来，正好盖在图标上。
public struct Tray<Words: View, Handle: View>: View {
    private let slot: TraySlot
    private let narrow: Bool
    private let back: (() -> Void)?
    private let words: Words
    private let handle: Handle
    @Environment(\.look) private var look

    /// narrow：图标在上、字在下的窄条，系统设置两边只剩一点地方时用。back：右上角的“返回”（也是 Esc）；没有就不出。
    public init(_ slot: TraySlot, narrow: Bool = false, back: (() -> Void)? = nil, @ViewBuilder words: () -> Words, @ViewBuilder handle: () -> Handle = { EmptyView() }) {
        self.slot = slot
        self.narrow = narrow
        self.back = back
        self.words = words()
        self.handle = handle()
    }

    public var body: some View {
        let shape = RoundedRectangle(cornerRadius: Round.tray, style: .circular)
        let row = narrow ? AnyLayout(VStackLayout(spacing: 12)) : AnyLayout(HStackLayout(spacing: 18))
        row {
            well
            words.frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(narrow ? EdgeInsets(top: 18, leading: 16, bottom: 18, trailing: 16) : EdgeInsets(top: 16, leading: 18, bottom: 16, trailing: 22))
        .frame(width: narrow ? 204 : 380)
        .overlay(alignment: .topTrailing) {
            if let back { LinkButton("返回", lettering: .control, slot: .cancel, action: back).padding(EdgeInsets(top: narrow ? 12 : 15, leading: 0, bottom: 0, trailing: narrow ? 16 : 22)) }
        }
        .background {
            if !look.solid { NativeGlass(radius: Round.tray) }
            shape.fill(LinearGradient(colors: [.white.opacity(look.solid ? 1 : 0.9), .white.opacity(look.solid ? 1 : 0.62)], startPoint: .top, endPoint: .bottom))
        }
        .ring(look.strong ? AnyShapeStyle(Dye.ink.opacity(0.7)) : AnyShapeStyle(.white), 1, in: shape)
        .shade(.tray, in: shape, through: true)
        .animation(look.motion(Pace.settle), value: slot)
        // 和胶囊一样，两种外观下都是浅色玻璃
        .environment(\.colorScheme, .light)
        .accessibilityElement(children: .contain)
    }

    private var well: some View {
        let shape = RoundedRectangle(cornerRadius: 24, style: .circular)
        return ZStack {
            shape.fill(Dye.aquaDeep.opacity(0.09)).ring(Dye.aquaDeep.opacity(0.35), 1.5, in: shape).opacity(slot == .empty ? 0 : 1)
            shape.inset(by: 2).stroke(Dye.aquaDeep.opacity(0.5), style: StrokeStyle(lineWidth: 2, dash: [5, 4])).opacity(slot == .empty ? 1 : 0)
            AppIcon(size: 78).overlay { handle }.opacity(slot == .icon ? 1 : 0)
            if slot == .done { DoneMark(size: 46).transition(look.calm ? .opacity : .scale(scale: 0.6).combined(with: .opacity)) }
        }
        .frame(width: 82, height: 82)
    }
}

/// 托盘左边那一格。
public enum TraySlot: Sendable {
    /// 图标在，等他来拖。
    case icon
    /// 拖走了，还没松手。
    case empty
    /// 成了。
    case done
}

/// 托盘上的一句话。
public struct TrayWords: View {
    private let words: String
    private let centered: Bool

    /// centered：窄条里用。
    public init(_ words: String, centered: Bool = false) {
        self.words = words
        self.centered = centered
    }

    public var body: some View {
        Text(words).lettering(Lettering(size: 17, weight: .semibold))
            .multilineTextAlignment(centered ? .center : .leading)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: centered ? .infinity : nil)
    }
}

/// 托盘上的几步，一步一步亮过去。
public struct TraySteps: View {
    private let steps: [String]
    private let now: Int
    @Environment(\.look) private var look

    /// now：现在该做第几步（从 0 数起），前面的都打勾。
    public init(_ steps: [String], now: Int) {
        self.steps = steps
        self.now = now
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: 7) {
            ForEach(Array(steps.enumerated()), id: \.offset) { n, step in
                HStack(spacing: 9) {
                    ZStack {
                        Circle().fill(n < now ? AnyShapeStyle(Dye.lit) : AnyShapeStyle(n == now ? .white : Color(hex: 0xE3EFF2))).ring(Tone.chosen, n == now ? 2 : 0, in: Circle())
                        if n < now { Icon(.ok, size: 13, weight: 3).foregroundStyle(Dye.onTint) } else {
                            Text("\(n + 1)").lettering(Lettering(size: 12, weight: .semibold), n == now ? Tone.text : Tone.text2)
                        }
                    }
                    .frame(width: look.tall(20), height: look.tall(20))
                    Text(step).lettering(Lettering(size: 13.5, weight: n == now ? .semibold : .regular), n < now ? Tone.text3 : Tone.text).fixedSize(horizontal: false, vertical: true)
                }
                .accessibilityElement(children: .combine)
                .accessibilityLabel("第 \(n + 1) 步，\(step)\(n < now ? "，已完成" : n == now ? "，当前步骤" : "")")
            }
        }
        .animation(look.motion(Pace.settle), value: now)
    }
}

/// 手画的箭头，指给他看往哪儿拖、点哪儿。
public struct PenArrow: View {
    private let from: CGPoint, to: CGPoint
    private let bow: CGFloat
    private let drawn: Double

    /// 坐标是这个视图自己的，左上角起。bow：往左边鼓出多少，负的往右。drawn：画出来了几成，从 0 到 1 就是一笔画出来。
    public init(from: CGPoint, to: CGPoint, bow: CGFloat, drawn: Double = 1) {
        self.from = from
        self.to = to
        self.bow = bow
        self.drawn = drawn
    }

    public var body: some View {
        Line(from: from, to: to, bow: bow, drawn: drawn)
            .stroke(LinearGradient(colors: [Dye.mintDeep, Color(hex: 0x3E9BF5)], startPoint: .bottomLeading, endPoint: .topTrailing), style: StrokeStyle(lineWidth: 7, lineCap: .round, lineJoin: .round))
            .shadow(color: Color(hex: 0x145A78, 0.25), radius: 4, y: 3)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }

    private struct Line: Shape {
        let from: CGPoint, to: CGPoint, bow: CGFloat
        var drawn: Double
        var animatableData: Double {
            get { drawn }
            set { drawn = newValue }
        }

        func path(in rect: CGRect) -> Path {
            let dx = to.x - from.x, dy = to.y - from.y, long = max(1, hypot(dx, dy))
            let bend = CGPoint(x: (from.x + to.x) / 2 + dy / long * bow * 2, y: (from.y + to.y) / 2 - dx / long * bow * 2)
            var stem = Path()
            stem.move(to: from)
            stem.addQuadCurve(to: to, control: bend)
            var out = stem.trimmedPath(from: 0, to: Pace.part(drawn, 0, 0.8))
            // 箭头两撇，等杆画到了再长出来
            let grown = Pace.easeOut(Pace.part(drawn, 0.8, 1)), back = atan2(bend.y - to.y, bend.x - to.x)
            if grown > 0 {
                for side in [-1.0, 1] {
                    out.move(to: to)
                    out.addLine(to: CGPoint(x: to.x + 32 * grown * cos(back + side * 0.62), y: to.y + 32 * grown * sin(back + side * 0.62)))
                }
            }
            return out
        }
    }
}

/// 系统的玻璃，透得见窗口后面的东西。26 以前没有，用毛玻璃顶着。
private struct NativeGlass: NSViewRepresentable {
    let radius: CGFloat

    func makeNSView(context: Context) -> NSView {
        if #available(macOS 26, *) {
            let glass = NSGlassEffectView()
            glass.appearance = NSAppearance(named: .aqua)
            glass.cornerRadius = radius
            return glass
        }
        let blur = NSVisualEffectView(), side = radius * 2 + 1, radius = radius
        blur.appearance = NSAppearance(named: .aqua)
        (blur.blendingMode, blur.material, blur.state) = (.behindWindow, .popover, .active)
        let mask = NSImage(size: NSSize(width: side, height: side), flipped: false) {
            NSBezierPath(roundedRect: $0, xRadius: radius, yRadius: radius).fill()
            return true
        }
        (mask.capInsets, mask.resizingMode) = (NSEdgeInsets(top: radius, left: radius, bottom: radius, right: radius), .stretch)
        blur.maskImage = mask
        return blur
    }

    func updateNSView(_ view: NSView, context: Context) {}
}
