import SwiftUI

/// 引导左边那块：一台小电脑的示意。光珠、麦克风、画面、指针各管一项，设置好一项亮一项。
///
///     Stage(given: [.think, .hear], caption: "需要授权", soft: true)
///
/// 只管告诉它现在有了哪几项、胶囊上写什么；从上一个样子怎么变过来，它自己会走。
public struct Stage: View {
    public static let width: CGFloat = 462

    private let given: Set<Gift>
    private let hushed: Bool
    private let caption: String
    private let soft: Bool
    private let menu: [[String]]?
    private let level: Double?
    private let told: String?
    private let posed: [Gift: Double]?
    @Environment(\.look) private var look
    @Environment(\.clock) private var clock
    @State private var run: StageRun
    @State private var moving = false

    /// hushed：语音是设好了，可这会儿没在听，麦克风先暗着。soft：字用浅一点的颜色，写的是还缺什么。menu：给了就在“⋯”底下画出打开的菜单，一组一组的（Stage.menu）。
    /// level：现在的音量（0…1），麦克风外圈跟着它；没在量就不给。told：这幅画念给读屏听的话，缺省照现在的样子说。
    public init(given: Set<Gift>, hushed: Bool = false, caption: String, soft: Bool = false, menu: [[String]]? = nil, level: Double? = nil, told: String? = nil) {
        self.init(given: given, hushed: hushed, caption: caption, soft: soft, menu: menu, level: level, told: told, posed: nil)
    }

    /// 定在半路上的某一格，出图用。
    package init(posed: [Gift: Double], caption: String, soft: Bool = false) {
        self.init(given: [], hushed: false, caption: caption, soft: soft, menu: nil, level: nil, told: nil, posed: posed)
    }

    private init(given: Set<Gift>, hushed: Bool, caption: String, soft: Bool, menu: [[String]]?, level: Double?, told: String?, posed: [Gift: Double]?) {
        self.given = given
        self.hushed = hushed
        self.caption = caption
        self.soft = soft
        self.menu = menu
        self.level = level
        self.told = told
        self.posed = posed
        _run = State(initialValue: StageRun(hushed ? given.subtracting([.hear]) : given))
    }

    /// 画面上亮着的。
    private var lit: Set<Gift> { hushed ? given.subtracting([.hear]) : given }

    public var body: some View {
        ZStack(alignment: .topLeading) {
            Backdrop()
            Ticking(paused: !moving && !given.contains(.act)) { t in
                Scene(pose: StagePose(posed ?? run.all(at: t), clock: t, level: level, calm: look.calm), caption: caption, soft: soft, menu: menu)
            }
        }
        .animation(look.motion(Pace.settle), value: menu)
        .frame(width: Self.width)
        .frame(maxHeight: .infinity, alignment: .top)
        .clipped()
        .onChange(of: lit) { _, lit in
            run.aim(lit, at: Date().timeIntervalSinceReferenceDate)
            moving = true
        }
        .task(id: moving ? lit : nil) {
            guard moving else { return }
            try? await Task.sleep(for: .seconds(run.remaining(at: Date().timeIntervalSinceReferenceDate) + 0.1))
            if !Task.isCancelled { moving = false }
        }
        .accessibilityElement()
        .accessibilityLabel(told ?? Self.told(given: given, caption: caption, menu: menu))
    }

    /// 画面说的事，念给看不见的人。
    static func told(given: Set<Gift>, caption: String, menu: [[String]]?) -> String {
        let missing = Gift.allCases.filter { !given.contains($0) }.map(\.name)
        return "示意图，" + ([missing.isEmpty ? nil : "未完成：\(missing.joined(separator: "、"))", caption, menu.map { "“更多”菜单：\($0.joined().joined(separator: "、"))" }] as [String?]).compactMap(\.self).joined(separator: "，")
    }

    /// 胶囊的“⋯”里有哪几组，和真的那一份（ShellCore 的 CapsuleMenu）写得一样。typed：不用语音的，里面没有“静音”。
    static func menu(_ name: String, typed: Bool) -> [[String]] {
        [(typed ? [] : ["静音"]) + ["输入指令…"], ["更换模型…", settings], ["隐藏胶囊", "退出 \(name)"]]
    }
    fileprivate static let settings = "设置…"
}

/// 舞台的底：几团慢慢飘的颜色。
private struct Backdrop: View {
    @Environment(\.colorScheme) private var scheme
    @Environment(\.look) private var look

    var body: some View {
        let dark = scheme == .dark
        GeometryReader { box in
            Ticking(paused: look.calm) { t in
                let t = look.calm ? 0 : t
                ZStack {
                    dark ? Color(hex: 0x15272E) : Color(hex: 0xD9F1F3)
                    // 数字是 CSS 的 radial-gradient：半径、圆心都按这一块的宽高算
                    blob(dark ? Color(hex: 0x4A55A8, 0.55) : Color(hex: 0xD3D4FF), 0.8, 0.6, at: 0.2, 0.98, reach: 0.7, box.size, t / 17, 0.3)
                    blob(dark ? Color(hex: 0x1F6C99, 0.6) : Color(hex: 0xB5DAFB), 0.7, 0.6, at: 0.92, 0.26, reach: 0.72, box.size, t / 13, 0.55)
                    blob(dark ? Color(hex: 0x1D8E78, 0.55) : Color(hex: 0xB4F2DF), 0.6, 0.55, at: 0.12, 0.16, reach: 0.7, box.size, t / 15, 0)
                }
            }
        }
    }

    private func blob(_ color: Color, _ rx: CGFloat, _ ry: CGFloat, at x: CGFloat, _ y: CGFloat, reach: CGFloat, _ box: CGSize, _ turn: Double, _ phase: Double) -> some View {
        let angle = (turn + phase) * 2 * .pi, still = phase * 2 * .pi
        return EllipticalGradient(stops: [.init(color: color, location: 0), .init(color: color.opacity(0), location: reach), .init(color: color.opacity(0), location: 1)], center: .center, startRadiusFraction: 0, endRadiusFraction: 0.5)
            .frame(width: 2 * rx * box.width, height: 2 * ry * box.height)
            .position(x: x * box.width, y: y * box.height)
            .offset(x: 16 * (sin(angle) - sin(still)), y: 12 * (cos(angle * 2) - cos(still * 2)))
    }
}

/// 除了底，舞台上的东西都在这儿，照 pose 摆。坐标是设计稿的（左上角起）。
private struct Scene: View {
    let pose: StagePose
    let caption: String
    let soft: Bool
    let menu: [[String]]?
    @Environment(\.colorScheme) private var scheme
    @Environment(\.look) private var look

    var body: some View {
        ZStack(alignment: .topLeading) {
            sight
            if let ring = pose.ring { ripple(ring, width: 2.5, glow: 1) }
            if let burst = pose.burst { ripple(burst, width: 1.5, glow: 0) }
            ForEach(Array(pose.cursors.enumerated()), id: \.offset) { Pointer(cursor: $0.element) }
            CapsuleFace(caption, soft: soft, bead: Bead(lit: pose.beadLit, extra: pose.beadTurn, swell: pose.beadScale),
                        mic: MicButton(hearing: pose.hearing, sweep: pose.sweep, swell: pose.micScale, ripple: pose.micRipple.map { ($0.radius, $0.opacity) }), glint: pose.glint)
                .overlay(alignment: .topTrailing) {
                    // 从“⋯”底下垂下来
                    if let menu { OpenMenu(groups: menu).offset(y: CapsuleFace.height + 8).transition(look.calm ? .opacity : .opacity.combined(with: .scale(scale: 0.94, anchor: .topTrailing))) }
                }
                .frame(width: Stage.width)
                .padding(.top, 62)
        }
        // 小电脑比舞台宽，右边露一截就被切掉
        .frame(width: Stage.width, alignment: .topLeading)
        .frame(maxHeight: .infinity, alignment: .top)
        .overlay { Awake(dark: scheme == .dark).opacity(pose.glow) }
    }

    /// 看不清的那一层在底下，看清的那一层从眼皮中间露出来。
    @ViewBuilder private var sight: some View {
        // 先合成一整块再变淡，不然底下的影子会从白底里透出来，发灰
        let desk = Desk(press: pose.button).compositingGroup()
        ZStack(alignment: .topLeading) {
            if pose.sight < 1 { desk.saturation(scheme == .dark ? 0.7 : 0.25).blur(radius: 9).compositingGroup().opacity(0.62) }
            if pose.sight >= 1 {
                desk
            } else if pose.sight > 0 {
                if look.calm { desk.opacity(pose.sight) } else {
                    desk.blur(radius: 5 * pose.defocus)
                        .mask { Eye(open: pose.lids).fill(.black).blur(radius: 13) }
                }
            }
        }
        .padding(.leading, 46)
        .padding(.top, 166)
    }

    private func ripple(_ ripple: StagePose.Ripple, width: CGFloat, glow: Double) -> some View {
        Circle().stroke(Dye.aquaDeep, lineWidth: width)
            .background { Circle().stroke(Dye.aqua, lineWidth: 6).blur(radius: 8).opacity(glow) }
            .frame(width: ripple.radius * 2 - width, height: ripple.radius * 2 - width)
            .opacity(ripple.opacity)
            .position(StagePose.target)
    }
}

/// 眼皮张开的形状：两条弧夹着的一片，中心在露出来的那半台电脑正中。
private struct Eye: Shape {
    var open: Double
    func path(in rect: CGRect) -> Path {
        let center = CGPoint(x: 208, y: 178), half = 150 + 520 * open, lift = 560 * open
        var path = Path()
        path.move(to: CGPoint(x: center.x - half, y: center.y))
        path.addQuadCurve(to: CGPoint(x: center.x + half, y: center.y), control: CGPoint(x: center.x, y: center.y - 2 * lift))
        path.addQuadCurve(to: CGPoint(x: center.x - half, y: center.y), control: CGPoint(x: center.x, y: center.y + 2 * lift))
        return path
    }
}

/// 小电脑上开着的那一页。
private struct Desk: View {
    /// “导出 PDF”被按下去多少。
    let press: Double
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let dark = scheme == .dark, shape = RoundedRectangle(cornerRadius: Round.desk)
        let ink = dark ? Color(hex: 0xEAF3F5) : Dye.ink
        ZStack(alignment: .topLeading) {
            shape.fill(dark ? Color(hex: 0x263840) : .white)
            HStack(spacing: 7) { ForEach(0..<3, id: \.self) { _ in Circle().fill(dark ? Color(hex: 0x40555E) : Color(hex: 0xDBE5E8)).frame(width: 9, height: 9) } }
                .padding(.leading, 14)
                .frame(height: 39)
            Rectangle().fill(ink.opacity(0.07)).frame(height: 1).padding(.top, 39)
            VStack(alignment: .leading, spacing: 8) {
                Text("季度报告").font(.system(size: 22, weight: .bold)).tracking(-0.21).foregroundStyle(ink).frame(height: 32.5)
                Text("第三季度收入同比增长 12%，新增客户 86 家，续约率保持在 94%。").font(.system(size: 13.5)).lineSpacing(5)
                    .foregroundStyle(dark ? Color(hex: 0xA9BDC3) : Dye.ink2).frame(width: 330, alignment: .leading)
            }
            .padding(.leading, 30)
            .padding(.top, 64)
            HStack(alignment: .bottom, spacing: 9) {
                ForEach(Array([44, 58, 38, 66, 86, 104, 98].enumerated()), id: \.offset) {
                    UnevenRoundedRectangle(topLeadingRadius: 5, bottomLeadingRadius: 2, bottomTrailingRadius: 2, topTrailingRadius: 5)
                        .fill(dark ? Color(hex: 0x3F7392) : Color(hex: 0xBFE0F2)).frame(width: 22, height: CGFloat($0.element))
                }
            }
            .frame(height: 104, alignment: .bottom)
            .padding(.leading, 30)
            .padding(.top, 356 - 34 - 104)
            Text("导出 PDF").font(.system(size: 13.5, weight: .semibold)).foregroundStyle(.white)
                .padding(.horizontal, 17)
                .frame(height: 39)
                .background(Color(hex: 0x2F6BEA), in: RoundedRectangle(cornerRadius: 10))
                .overlay { RoundedRectangle(cornerRadius: 10).fill(.white.opacity(0.28 * press)) }
                .shade(Shade(color: Color(hex: 0x43AEEE, 0.75 * press), blur: 26, spread: 2), in: RoundedRectangle(cornerRadius: 10))
                .scaleEffect(1 - 0.045 * press)
                .padding(.leading, 246)
                .padding(.top, 356 - 52 - 39)
        }
        .frame(width: 560, height: 356, alignment: .topLeading)
        .clipShape(shape)
        .shade(dark ? Shade(color: .black.opacity(0.5), y: 24, blur: 50, spread: -16) : .desk, in: shape)
    }
}

/// 虚拟鼠标。
private struct Pointer: View {
    let cursor: StagePose.Cursor

    var body: some View {
        ZStack {
            CursorShape().fill(Color(hex: 0xAEBEC4)).opacity(1 - cursor.tint)
            CursorShape().fill(Dye.cursor).opacity(cursor.tint)
            CursorShape().stroke(.white, style: StrokeStyle(lineWidth: 2.6 * 44 / 34, lineJoin: .round))
        }
        .frame(width: 44, height: 44)
        .compositingGroup()
        .shadow(color: Color(hex: 0x146078, 0.34 * cursor.tint), radius: 7, y: 6)
        .shadow(color: Color(hex: 0x78E1D7, 0.85 * cursor.tint), radius: 10)
        // 绕着箭头尖转和缩，尖指着的地方不动
        .scaleEffect(cursor.scale, anchor: UnitPoint(x: 0.2, y: 0.14))
        .rotationEffect(.degrees(cursor.tilt), anchor: UnitPoint(x: 0.2, y: 0.14))
        .opacity(cursor.opacity)
        .offset(x: cursor.at.x, y: cursor.at.y)
    }
}

/// 四项都有了：四边往里透的一圈亮光。深色时右边那块是暗的，光到那儿要先收掉，不然就是一道硬边。
private struct Awake: View {
    let dark: Bool
    var body: some View {
        let shape = Rectangle()
        ZStack {
            InnerGlow(shape: shape, color: dark ? Color(hex: 0x8FEBDC, 0.34) : .white.opacity(0.95), blur: dark ? 52 : 34, spread: 4)
            if !dark { shape.strokeBorder(.white.opacity(0.7), lineWidth: 2) }
        }
        .mask { LinearGradient(stops: [.init(color: .black, location: 0.6), .init(color: .black.opacity(dark ? 0 : 1), location: 1)], startPoint: .leading, endPoint: .trailing) }
        .allowsHitTesting(false)
    }
}

/// “⋯”打开以后的菜单，和系统菜单一个样子，指着“设置…”。设置在哪儿、从哪儿退出，看这张画就知道。
private struct OpenMenu: View {
    let groups: [[String]]
    @Environment(\.look) private var look

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 11)
        VStack(alignment: .leading, spacing: 0) {
            ForEach(groups.indices, id: \.self) { n in
                if n > 0 { Rectangle().fill(Dye.ink.opacity(0.1)).frame(height: 1).padding(.horizontal, 9).padding(.vertical, 4) }
                ForEach(groups[n], id: \.self) { item in
                    Text(item).lettering(Lettering(size: 13), Dye.ink).lineLimit(1).fixedSize()
                        .padding(.horizontal, 9)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .frame(height: look.tall(23))
                        .background(Dye.aquaDeep.opacity(item == Stage.settings ? 0.2 : 0), in: RoundedRectangle(cornerRadius: 6))
                }
            }
        }
        .padding(5)
        .fixedSize(horizontal: true, vertical: true)
        .background(.white, in: shape)
        .ring(look.strong ? AnyShapeStyle(Dye.ink.opacity(0.7)) : AnyShapeStyle(Dye.ink.opacity(0.08)), 1, in: shape)
        .shade(.bubble, in: shape)
        .environment(\.colorScheme, .light)
    }
}
