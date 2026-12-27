import SwiftUI

/// 走到第几步：设置好的填满，正在的那一步拉长，没设置的（包括跳过的）灰着。
package struct StepDots: View {
    private let now: Gift?
    private let done: Set<Gift>
    @Environment(\.look) private var look

    /// now：正在的那一步，都走完了是 nil。
    package init(_ now: Gift?, done: Set<Gift>) { (self.now, self.done) = (now, done) }

    package var body: some View {
        let all = Gift.allCases
        HStack(spacing: 7) {
            ForEach(all, id: \.self) { one in
                Capsule(style: .circular).fill(one == now || done.contains(one) ? Tone.chosen : Tone.switchOff).frame(width: one == now ? 24 : 8, height: 8)
            }
        }
        .animation(look.motion(Pace.settle), value: now)
        .animation(look.motion(Pace.settle), value: done)
        .accessibilityElement()
        .accessibilityLabel(now.flatMap(all.firstIndex).map { "第 \($0 + 1) 步，共 \(all.count) 步" } ?? "已完成 \(done.count) 步，共 \(all.count) 步")
    }
}

/// 回上一步，也是 Esc。
struct BackButton: View {
    let action: () -> Void

    var body: some View {
        Press(in: Circle(), slot: .cancel, action: action) { touch in
            Icon(.fold, size: 17, weight: 2.2).rotationEffect(.degrees(180)).foregroundStyle(touch.hover ? Tone.text : Tone.text2)
                .frame(width: 28, height: 28)
                .background { Circle().fill(Tone.hover).opacity(touch.down ? 2 : touch.hover ? 1 : 0) }
                .animation(Pace.touch, value: touch)
        }
        .fixedSize()
        .help("返回")
        .accessibilityLabel("返回")
    }
}
