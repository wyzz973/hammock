import SwiftUI

/// 往下走的那个大按钮，一屏只有一个。回车就是按它。
public struct GoButton: View {
    private let title: String
    private let action: () -> Void
    @Environment(\.faded) private var faded
    @Environment(\.look) private var look

    public init(_ title: String, action: @escaping () -> Void) {
        self.title = title
        self.action = action
    }

    public var body: some View {
        Press(in: Capsule(style: .circular), slot: .go, action: action) { touch in
            let lifted = !faded && touch.hover && !touch.down
            Text(title)
                .lettering(.go, faded ? AnyShapeStyle(Tone.offInk) : AnyShapeStyle(Dye.onTint))
                .lineLimit(1)
                .padding(.horizontal, 24)
                .frame(height: look.tall(42))
                .background {
                    if faded { Capsule(style: .circular).fill(Tone.off) } else { Capsule(style: .circular).fill(Dye.tint).brightness(lifted ? 0.03 : touch.down ? -0.03 : 0) }
                }
                .ring(.white.opacity(faded ? 0 : 0.65), 1, in: Capsule(style: .circular))
                .shade(faded ? Shade(color: .clear, blur: 0) : lifted ? .goHover : .go, in: Capsule(style: .circular))
                .scaleEffect(touch.down && !look.calm ? 0.97 : 1)
                .animation(Pace.touch, value: touch)
                .animation(look.motion(Pace.settle), value: faded)
        }
        .fixedSize()
    }
}

/// 只有字的按钮：“稍后”“换一个”。
public struct LinkButton: View {
    public enum Kind: Sendable { case quiet, blue }

    private let title: String
    private let kind: Kind
    private let lettering: Lettering
    private let slot: WindowKeys.Slot?
    private let action: () -> Void

    /// lettering：夹在一段小字里用时，给那段字的那一种。
    public init(_ title: String, kind: Kind = .quiet, lettering: Lettering = .link, slot: WindowKeys.Slot? = nil, action: @escaping () -> Void) {
        self.title = title
        self.kind = kind
        self.lettering = lettering
        self.slot = slot
        self.action = action
    }

    public var body: some View {
        var kindOfText = lettering
        if kind == .blue { kindOfText.weight = .medium }
        return Press(in: RoundedRectangle(cornerRadius: 6), slot: slot, action: action) { touch in
            Text(title)
                .lettering(kindOfText, kind == .blue ? Tone.link : touch.hover ? Tone.text : Tone.text2)
                .lineLimit(1)
                .underline(kind == .blue && touch.hover)
                .opacity(touch.down ? 0.6 : 1)
                .animation(Pace.touch, value: touch)
        }
        .fixedSize()
    }
}

/// 设置里的小按钮。
public struct SmallButton: View {
    public enum Kind: Sendable {
        case plain
        /// 这一处最该按的那个。
        case tint
        /// 移除、还原。
        case danger
    }

    private let title: String
    private let kind: Kind
    private let slot: WindowKeys.Slot?
    private let action: () -> Void
    @Environment(\.faded) private var faded
    @Environment(\.look) private var look

    public init(_ title: String, kind: Kind = .plain, slot: WindowKeys.Slot? = nil, action: @escaping () -> Void) {
        self.title = title
        self.kind = kind
        self.slot = slot
        self.action = action
    }

    public var body: some View {
        let shape = RoundedRectangle(cornerRadius: Round.control)
        Press(in: shape, slot: slot, action: action) { touch in
            Text(title)
                .lettering(kind == .tint ? .controlStrong : .control, ink)
                .lineLimit(1)
                .padding(.horizontal, 13)
                .frame(height: look.tall(28))
                .background {
                    if kind == .tint, !faded {
                        shape.fill(Dye.tint).brightness(touch.down ? -0.04 : touch.hover ? 0.03 : 0)
                    } else {
                        shape.fill(Tone.bg)
                        shape.fill(Tone.hover).opacity(faded ? 0 : touch.down ? 2 : touch.hover ? 1 : 0)
                    }
                }
                .ring(Tone.fieldLine, kind == .tint && !faded ? 0 : look.strong ? 1 : 0.5, in: shape)
                .opacity(faded ? 0.55 : 1)
                .animation(Pace.touch, value: touch)
        }
        .fixedSize()
    }

    private var ink: AnyShapeStyle {
        switch kind {
        case .plain: AnyShapeStyle(Tone.text)
        case .tint: faded ? AnyShapeStyle(Tone.text2) : AnyShapeStyle(Dye.onTint)
        case .danger: AnyShapeStyle(Tone.warn)
        }
    }
}
