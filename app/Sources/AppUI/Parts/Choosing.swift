import SwiftUI

/// 几个里挑一个：厂商那几块、怎么说话那三张卡、侧栏，都是它换个长相。
/// 整组只占一个 Tab 停靠点，进来以后用方向键走。缺省走到哪个就挑哪个，和系统的单选一样；挑一下就会改设置、弹小窗的给 strolls，只移焦点，空格或回车才挑。
public struct Choosing<ID: Hashable & Sendable, Face: View>: View {
    private let label: String
    private let ids: [ID]
    private let chosen: ID?
    private let columns: Int
    private let gap: CGFloat
    private let radius: CGFloat
    private let ringGap: CGFloat
    private let strolls: ((ID) -> String)?
    private let choose: (ID) -> Void
    private let face: (ID, Bool, Touch) -> Face
    @Environment(\.isEnabled) private var enabled
    @FocusState private var focused: Bool
    @State private var ring = false
    @State private var hover: ID?
    /// strolls：焦点走到了哪个。还没走过是 nil，就在挑中的那个上。
    @State private var strolled: ID?

    /// face 拿到的是：哪一个、挑中了没有、手在不在上面。ringGap：焦点圈离多远，外面已经有一圈边的要让开它。
    /// strolls：方向键只移焦点。焦点还是整组的，走到哪个读屏不知道，所以要给一句话念给它听。
    public init(_ label: String, _ ids: [ID], chosen: ID?, columns: Int = 1, gap: CGFloat = 9, radius: CGFloat = Round.card, ringGap: CGFloat = 2, strolls: ((ID) -> String)? = nil,
                choose: @escaping (ID) -> Void, @ViewBuilder face: @escaping (ID, Bool, Touch) -> Face) {
        self.label = label
        self.ids = ids
        self.chosen = chosen
        self.columns = max(1, columns)
        self.gap = gap
        self.radius = radius
        self.ringGap = ringGap
        self.strolls = strolls
        self.choose = choose
        self.face = face
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: gap) {
            ForEach(Array(stride(from: 0, to: ids.count, by: columns)), id: \.self) { from in
                HStack(spacing: gap) {
                    ForEach(ids[from..<min(from + columns, ids.count)], id: \.self) { cell($0) }
                    if from + columns > ids.count {
                        ForEach(ids.count..<from + columns, id: \.self) { _ in Color.clear.frame(maxWidth: .infinity) }
                    }
                }
                .fixedSize(horizontal: false, vertical: true)
            }
        }
        .focusable(enabled)
        .focused($focused)
        .focusEffectDisabled()
        .onChange(of: focused) {
            ring = focused && !FocusRing<Rectangle>.byMouse
            if !focused { strolled = nil }
        }
        .onChange(of: chosen) { strolled = nil }
        .onKeyPress(keys: [.leftArrow, .rightArrow, .upArrow, .downArrow], phases: [.down, .repeat]) { step($0.key) }
        .onKeyPress(keys: [.space, .return], phases: .down) { _ in
            guard let at, at != chosen else { return .ignored } // 就是挑中的那个，回车留给往下走的按钮
            choose(at)
            return .handled
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(label)
    }

    /// 焦点在哪一个上。
    private var at: ID? { strolled ?? chosen ?? ids.first }

    private func cell(_ id: ID) -> some View {
        let on = id == chosen
        return Button { choose(id) } label: { EmptyView() }
            .buttonStyle(Cell(id: id, on: on, hover: hover == id, face: face))
            .focusable(false)
            .onHover { hover = $0 ? id : hover == id ? nil : hover }
            .overlay { if ring, id == at { FocusRing(outline: RoundedRectangle(cornerRadius: radius), gap: ringGap) } }
            .accessibilityAddTraits(on ? .isSelected : [])
    }

    private func step(_ key: KeyEquivalent) -> KeyPress.Result {
        // 一个都没挑的，先挑头一个；只移焦点的不挑，从头一个走起
        guard strolls != nil || chosen != nil, let now = at.flatMap(ids.firstIndex) else {
            ids.first.map(choose)
            return .handled
        }
        let next: Int = switch key {
        case .leftArrow: columns > 1 ? now - 1 : now
        case .rightArrow: columns > 1 ? now + 1 : now
        case .upArrow: now - columns
        default: now + columns
        }
        guard ids.indices.contains(next), next != now else { return .handled }
        guard let strolls else {
            choose(ids[next])
            return .handled
        }
        strolled = ids[next]
        Aloud.say(strolls(ids[next]))
        return .handled
    }

    private struct Cell: ButtonStyle {
        let id: ID, on: Bool, hover: Bool
        let face: (ID, Bool, Touch) -> Face
        func makeBody(configuration: Configuration) -> some View {
            face(id, on, Touch(hover: hover, down: configuration.isPressed))
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                .contentShape(Rectangle())
        }
    }
}

/// 引导里能挑的块：服务商、怎么识别语音。
public struct Tiles<ID: Hashable & Sendable>: View {
    private let label: String
    private let items: [(id: ID, title: String, note: String)]
    private let glyphs: [ID: Glyph]
    private let chosen: ID?
    private let columns: Int
    private let choose: (ID) -> Void

    /// note 是标题底下的小字，没有就给空的。glyphs：左边画的图标，要画就每块都画。一列的块高一些，小字可以写两行。
    public init(_ label: String, _ items: [(id: ID, title: String, note: String)], glyphs: [ID: Glyph] = [:], chosen: ID?, columns: Int = 2, choose: @escaping (ID) -> Void) {
        self.label = label
        self.items = items
        self.glyphs = glyphs
        self.chosen = chosen
        self.columns = columns
        self.choose = choose
    }

    public var body: some View {
        Choosing(label, items.map(\.id), chosen: chosen, columns: columns, ringGap: 4, choose: choose) { id, on, touch in
            let item = items.first { $0.id == id }
            TileFace(title: item?.title ?? "", note: item?.note ?? "", on: on, touch: touch, roomy: columns == 1) {
                if let glyph = glyphs[id] { Icon(glyph, size: 22, weight: 1.7).foregroundStyle(on ? AnyShapeStyle(Dye.aquaDeep) : AnyShapeStyle(Tone.text2)) }
            }
        }
    }
}

/// 能勾的一块：和一列的 Tiles 一个样子，左边多一个圈，勾上是薄荷绿的。整块都能点；键盘走到了按空格勾，回车留给往下走的按钮。
public struct CheckTile: View {
    private let title: String
    private let isOn: Bool
    private let set: (Bool) -> Void
    @Environment(\.look) private var look

    public init(_ title: String, isOn: Bool, set: @escaping (Bool) -> Void) {
        self.title = title
        self.isOn = isOn
        self.set = set
    }

    public var body: some View {
        Press(in: RoundedRectangle(cornerRadius: Round.card), gap: 4, enter: false, action: { set(!isOn) }) { touch in
            TileFace(title: title, on: isOn, touch: touch, roomy: true) {
                ZStack {
                    Circle().fill(Tone.card).ring(Tone.idleInk, 1.5, in: Circle()).opacity(isOn ? 0 : 1)
                    DoneMark().scaleEffect(isOn ? 1 : 0.5).opacity(isOn ? 1 : 0)
                }
                .frame(width: 20, height: 20)
                .animation(look.motion(Pace.snap), value: isOn)
            }
        }
        .fixedSize(horizontal: false, vertical: true) // 摆在哪儿都是一行的高，不去占满剩下的
        .accessibilityLabel(title)
        .accessibilityAddTraits(isOn ? [.isToggle, .isSelected] : .isToggle)
    }
}

/// 一块的样子：标题，底下一行小字。挑中的、勾上的亮起来，外面一圈薄荷绿。
private struct TileFace<Mark: View>: View {
    let title: String
    var note = ""
    let on: Bool, touch: Touch
    /// 四边宽一点。
    let roomy: Bool
    /// 左边放的。
    @ViewBuilder let mark: Mark
    @Environment(\.look) private var look

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: Round.card)
        HStack(spacing: 13) {
            mark
            VStack(alignment: .leading, spacing: 0) {
                Text(title).lettering(.tile)
                if !note.isEmpty { Text(note).lettering(.tileNote, Tone.text2).fixedSize(horizontal: false, vertical: true) }
            }
        }
        .padding(roomy ? EdgeInsets(top: 14, leading: 16, bottom: 14, trailing: 16) : EdgeInsets(top: 11, leading: 12, bottom: 10, trailing: 12))
        // 只有标题的，在一排里上下居中
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: note.isEmpty ? .leading : .topLeading)
        .background {
            shape.fill(on ? Tone.tileOn : Tone.tile)
            shape.fill(Tone.hover).opacity(on ? 0 : touch.down ? 2 : touch.hover ? 1 : 0)
        }
        .shade(on ? .tile : Shade(color: .clear, blur: 20, spread: -10), in: shape)
        .ring(Tone.line, look.strong && !on ? 1 : 0, in: shape)
        .ring(Tone.chosen, on ? 2 : 0, in: shape, outside: true)
        .animation(look.motion(Pace.touch), value: on)
        .animation(Pace.touch, value: touch)
    }
}

/// 设置里并排的几张卡：语音识别、实时语音、关闭。挑一张就会改设置、弹小窗，所以方向键只移焦点。
public struct Ways<ID: Hashable & Sendable>: View {
    private let label: String
    private let items: [(id: ID, title: String, glyph: Glyph)]
    private let chosen: ID?
    private let choose: (ID) -> Void
    @Environment(\.look) private var look

    public init(_ label: String, _ items: [(id: ID, title: String, glyph: Glyph)], chosen: ID?, choose: @escaping (ID) -> Void) {
        self.label = label
        self.items = items
        self.chosen = chosen
        self.choose = choose
    }

    public var body: some View {
        let shape = RoundedRectangle(cornerRadius: Round.card)
        Choosing(label, items.map(\.id), chosen: chosen, columns: items.count, gap: 10, strolls: { id in items.first { $0.id == id }?.title ?? "" }, choose: choose) { id, on, touch in
            let item = items.first { $0.id == id }
            HStack(spacing: 9) {
                if let glyph = item?.glyph { Icon(glyph, size: 18).foregroundStyle(on ? Tone.ok : Tone.text2) }
                Text(item?.title ?? "").lettering(Lettering(size: 14, weight: on ? .semibold : .medium)).lineLimit(1)
            }
            .padding(.horizontal, 12)
            .frame(maxWidth: .infinity, minHeight: look.tall(50))
            .background {
                shape.fill(Tone.card)
                shape.fill(Tone.hover).opacity(on ? 0 : touch.down ? 2 : touch.hover ? 1 : 0)
            }
            .ring(on ? Tone.chosen : Tone.line, on ? 2 : 1, in: shape)
            .animation(Pace.touch, value: touch)
            .animation(look.motion(Pace.touch), value: on)
        }
    }
}
