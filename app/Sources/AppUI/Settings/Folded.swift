import SwiftUI

/// 一组收着的东西的标题：前面一个小尖角，摊开时朝下。
struct FoldFace: View {
    let title: String
    let open: Bool
    var touch = Touch()
    var lettering = Lettering.group
    @Environment(\.look) private var look

    var body: some View {
        HStack(spacing: 5) {
            Icon(.fold, size: 13, weight: 2.4).foregroundStyle(touch.hover ? Tone.text2 : Tone.text3).rotationEffect(.degrees(open ? 90 : 0))
            Text(title).lettering(lettering)
        }
        .padding(.horizontal, 2)
        .opacity(touch.down ? 0.6 : 1)
        .animation(Pace.touch, value: touch)
        .animation(look.motion(Pace.snap), value: open)
    }
}
