import SwiftUI

/// 光珠：Hammock 的样子。亮着时四种颜色慢慢转，没醒时是灰的一圈。
public struct Bead: View {
    private let size: CGFloat
    private let lit: Double
    /// 醒过来时除了一直在转的，另外再快转多少度；同时鼓起多少。
    private let extra: Double, swell: Double
    @Environment(\.look) private var look

    /// lit：0 没亮，1 全亮。
    public init(size: CGFloat = 28, lit: Double = 1, extra: Double = 0, swell: Double = 1) {
        self.size = size
        self.lit = lit
        self.extra = extra
        self.swell = swell
    }

    public var body: some View {
        // CSS 的 radial-gradient(circle) 量到最远的角
        let reach = size / 2 * CGFloat(2).squareRoot()
        ZStack {
            Circle().fill(Color(hex: 0xB9C8CD))
            Ticking(paused: lit == 0 || look.calm) { t in
                Circle()
                    .fill(AngularGradient(colors: Dye.bead, center: .center, angle: .degrees(-70)))
                    .rotationEffect(.degrees((look.calm ? 0 : (t * Pace.flow).truncatingRemainder(dividingBy: 360)) + extra))
            }
            .opacity(lit)
            Circle().fill(RadialGradient(stops: [.init(color: .white, location: 0), .init(color: .white, location: 0.36), .init(color: .white.opacity(0.75), location: 0.42), .init(color: .white.opacity(0), location: 0.5)],
                                         center: .center, startRadius: 0, endRadius: reach))
        }
        .frame(width: size, height: size)
        .ring(.white, 1.5, in: Circle(), outside: true)
        .background {
            Circle().fill(Shade.bead.color).blur(radius: Shade.bead.blur / 2 * size / 28).opacity(lit).scaleEffect(1 + (swell - 1) * 3)
        }
        .scaleEffect(swell)
        .accessibilityHidden(true)
    }
}

/// 胶囊上的麦克风钮：听得见时是薄荷色，外面一圈跟着声音长短。
public struct MicButton: View {
    private let hearing: Double, sweep: Double, swell: Double
    private let ripple: (radius: Double, opacity: Double)?

    /// hearing：0 听不见，1 听得见。sweep：外圈画多长，0…1。swell、ripple：刚听见时鼓一下、荡开一圈。
    public init(hearing: Double, sweep: Double, swell: Double = 1, ripple: (radius: Double, opacity: Double)? = nil) {
        self.hearing = hearing
        self.sweep = sweep
        self.swell = swell
        self.ripple = ripple
    }

    public var body: some View {
        ZStack {
            Circle().fill(Dye.ink.opacity(0.07 * (1 - hearing)))
            Circle().fill(Dye.lit).opacity(hearing)
            Icon(.hear, size: 17, weight: 2).foregroundStyle(Dye.ink3).opacity(1 - hearing)
            Icon(.hear, size: 17, weight: 2).foregroundStyle(Dye.onTint).opacity(hearing)
        }
        .frame(width: 34, height: 34)
        .overlay {
            Circle().trim(from: 0, to: sweep)
                .stroke(Dye.mintDeep, style: StrokeStyle(lineWidth: 2.2, lineCap: .round))
                .rotationEffect(.degrees(-90))
                .padding(-4 + 1.1)
                .opacity(hearing)
        }
        .scaleEffect(swell)
        .overlay {
            if let ripple { Circle().stroke(Dye.mintDeep, lineWidth: 1.5).frame(width: ripple.radius * 2, height: ripple.radius * 2).opacity(ripple.opacity) }
        }
        .accessibilityHidden(true)
    }
}

/// 屏幕上那颗胶囊的小样：光珠、一句话、麦克风、“⋯”。真胶囊在两种外观下都是浅色玻璃，它也是。
public struct CapsuleFace: View {
    private let text: String
    private let soft: Bool
    private let bead: Bead
    private let mic: MicButton
    /// 高光扫到了哪儿（0…1），没在扫是 nil。
    private let glint: Double?
    @Environment(\.look) private var look
    @Environment(\.colorScheme) private var scheme
    static let height: CGFloat = 52

    public init(_ text: String, soft: Bool, bead: Bead = Bead(), mic: MicButton = MicButton(hearing: 1, sweep: 0.62), glint: Double? = nil) {
        self.text = text
        self.soft = soft
        self.bead = bead
        self.mic = mic
        self.glint = glint
    }

    public var body: some View {
        let shape = Capsule(style: .circular)
        HStack(spacing: 11) {
            bead
            Text(text)
                .lettering(soft ? .capsuleSoft : .capsule, soft ? (look.strong || scheme == .dark ? Dye.ink2 : Dye.ink3) : Dye.ink)
                .lineLimit(1)
                .fixedSize()
                .padding(.trailing, soft ? 18 : 9)
                .id(text)
                .transition(look.calm ? .opacity : .asymmetric(
                    insertion: .opacity.combined(with: .offset(y: 7)).animation(Pace.arrive), removal: .opacity.combined(with: .offset(y: -7)).animation(Pace.leave)))
            mic
            more
        }
        .padding(.leading, 13)
        .padding(.trailing, 9)
        .frame(height: Self.height)
        .background {
            GlassBody(shape: shape, onDark: scheme == .dark)
            if let glint { Glint(at: glint).clipShape(shape) }
        }
        .shade(.capsule, in: shape, through: true)
        .animation(look.motion(Pace.settle), value: text)
        .environment(\.colorScheme, .light)
    }

    /// 打开菜单的那一颗：三个点。
    private var more: some View {
        HStack(spacing: 3.5) { ForEach(0..<3, id: \.self) { _ in Circle().fill(Dye.ink2).frame(width: 3.5, height: 3.5) } }
            .frame(width: 34, height: 34)
            .background(Dye.ink.opacity(0.07), in: Circle())
    }

    /// 斜着扫过去的一道光。
    private struct Glint: View {
        let at: Double
        var body: some View {
            GeometryReader { box in
                let w = box.size.width, band: CGFloat = 46
                LinearGradient(colors: [.white.opacity(0), .white, .white.opacity(0)], startPoint: .leading, endPoint: .trailing)
                    .frame(width: band, height: box.size.height * 1.6)
                    .rotationEffect(.degrees(18))
                    .blur(radius: 5)
                    .position(x: -band + (w + band * 2) * at, y: box.size.height / 2)
                    .opacity(sin(.pi * at))
            }
        }
    }
}

/// 浅色玻璃：上亮下透，边上一圈白，底下映着一点水蓝。
struct GlassBody<Outline: InsettableShape>: View {
    let shape: Outline
    /// 底下是深色的：要实一点，不然透上来就是一块灰。
    var onDark = false
    @Environment(\.look) private var look

    var body: some View {
        let top = look.solid ? 1 : onDark ? 0.97 : 0.86, bottom = look.solid ? 1 : onDark ? 0.88 : 0.52
        ZStack {
            shape.fill(LinearGradient(colors: [.white.opacity(top), (onDark ? Color(hex: 0xDDF1F6) : .white).opacity(bottom)], startPoint: .top, endPoint: .bottom))
            InnerGlow(shape: shape, color: Dye.aqua.opacity(0.7), y: -10, blur: 18, spread: -12)
        }
        .ring(look.strong ? AnyShapeStyle(Dye.ink.opacity(0.7)) : AnyShapeStyle(.white.opacity(0.95)), 1, in: shape)
    }
}

/// CSS 的 inset box-shadow：从边上往里透的一层颜色。
struct InnerGlow<Outline: InsettableShape>: View {
    let shape: Outline
    let color: Color
    var y: CGFloat = 0
    let blur: CGFloat
    var spread: CGFloat = 0

    var body: some View {
        shape.fill(color)
            .overlay { shape.inset(by: spread).offset(y: y).fill(.black).blur(radius: blur / 2).blendMode(.destinationOut) }
            .compositingGroup()
            .clipShape(shape)
            .allowsHitTesting(false)
    }
}
