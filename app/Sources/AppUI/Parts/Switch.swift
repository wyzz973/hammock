import SwiftUI

/// 开关。label 只给读屏念，字由旁边的行写。
public struct Switch: View {
    private let label: String
    private let isOn: Bool
    private let set: (Bool) -> Void

    public init(_ label: String, isOn: Bool, set: @escaping (Bool) -> Void) {
        self.label = label
        self.isOn = isOn
        self.set = set
    }

    public var body: some View {
        Press(in: Capsule(style: .circular), action: { set(!isOn) }) { SwitchFace(isOn: isOn, touch: $0) }
            .fixedSize()
            // 念出来和系统的开关一样。整个换成一个 Toggle 念的话，读屏就不知道键盘走到了这儿
            .accessibilityLabel(label)
            .accessibilityAddTraits(isOn ? [.isToggle, .isSelected] : .isToggle)
    }
}

/// 开关的样子。画“系统设置”示意时单独用。
struct SwitchFace: View {
    let isOn: Bool
    var touch = Touch()
    @Environment(\.faded) private var faded
    @Environment(\.look) private var look

    var body: some View {
        let width: CGFloat = 38, height: CGFloat = 22, thumb: CGFloat = 18
        Capsule(style: .circular)
            .fill(Tone.switchOff)
            .overlay { Capsule(style: .circular).fill(Dye.mintDeep).opacity(isOn ? 1 : 0) }
            .overlay(alignment: isOn ? .trailing : .leading) {
                Capsule(style: .circular).fill(.white)
                    .frame(width: touch.down && !look.calm ? thumb + 3 : thumb, height: thumb) // 按住时钮拉长一点，和系统的一样
                    .shade(.thumb, in: Capsule(style: .circular))
                    .padding(2)
            }
            .frame(width: width, height: height)
            .opacity(faded ? 0.5 : 1)
            .animation(look.motion(Pace.snap), value: isOn)
            .animation(look.motion(Pace.snap), value: touch.down)
    }
}
