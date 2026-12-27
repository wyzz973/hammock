import AppKit
import SwiftUI

/// 快捷键那一格：平时写着现在的组合，按一下就等他按一个新的，esc 是不改了。
struct KeyRecorder: View {
    private let label: String
    private let key: SummonKey
    @Binding private var recording: Bool
    private let take: (SummonKey) -> Bool
    @State private var held: SummonKey.Modifiers = []
    @FocusState private var focused: Bool
    @Environment(\.look) private var look

    /// label：按它做什么，给读屏念。take：按下了一个组合，回 true 是收下了，不再等。
    init(_ label: String, key: SummonKey, recording: Binding<Bool>, take: @escaping (SummonKey) -> Bool) {
        self.label = label
        self.key = key
        _recording = recording
        self.take = take
    }

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: Round.control)
        ZStack {
            if recording {
                Text(held.isEmpty ? "按下组合键…" : held.symbols)
                    .lettering(.control, held.isEmpty ? Tone.text2 : Tone.text)
                    .lineLimit(1)
                    .padding(.horizontal, 13)
                    .frame(minWidth: 108)
                    .frame(height: look.tall(28))
                    .background(Tone.card, in: shape)
                    .ring(Dye.aquaDeep, 2, in: shape)
                    .background { Catcher(held: { held = $0 }, take: { if take($0) { done() } }, cancel: done, left: stop) }
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel("\(label)，\(Self.asking)")
                    .onAppear { Aloud.say(Self.asking) }
            } else {
                SmallButton(key.shown) { recording = true }
                    .focused($focused)
                    .accessibilityLabel(label)
                    .accessibilityValue(key.spoken)
                    .accessibilityHint("更改快捷键")
            }
        }
        .fixedSize()
        .onDisappear(perform: stop)
    }

    /// 等着他按的时候念给读屏听的。
    private static let asking = "请按下组合键，按 Esc 取消"

    private func stop() {
        recording = false
        held = []
    }

    /// 录好了，或者按 esc 不改了：焦点还给那个按钮，接着按 Tab 是下一项。
    private func done() {
        stop()
        DispatchQueue.main.async { focused = true } // 按钮这会儿还没换回来
    }

    /// 等着的时候键盘归它：带 ⌘ 的也先到这儿，不会按成菜单。
    private struct Catcher: NSViewRepresentable {
        let held: (SummonKey.Modifiers) -> Void
        let take: (SummonKey) -> Void
        let cancel: () -> Void
        /// 点了别处、切走了。
        let left: () -> Void

        func makeNSView(context: Context) -> Ear { Ear() }
        func updateNSView(_ ear: Ear, context: Context) { (ear.held, ear.take, ear.cancel, ear.left) = (held, take, cancel, left) }

        final class Ear: NSView {
            var held: (SummonKey.Modifiers) -> Void = { _ in }
            var take: (SummonKey) -> Void = { _ in }
            var cancel: () -> Void = {}
            var left: () -> Void = {}

            override var acceptsFirstResponder: Bool { true }
            override func viewDidMoveToWindow() { DispatchQueue.main.async { [weak self] in self?.window?.makeFirstResponder(self) } }
            override func resignFirstResponder() -> Bool {
                DispatchQueue.main.async { [left] in left() }
                return true
            }
            override func flagsChanged(with event: NSEvent) { held(SummonKey.Modifiers(event.modifierFlags)) }
            override func performKeyEquivalent(with event: NSEvent) -> Bool {
                guard window?.firstResponder === self else { return false }
                keyDown(with: event)
                return true
            }
            override func keyDown(with event: NSEvent) {
                guard !event.isARepeat else { return }
                let key = SummonKey(event.keyCode, SummonKey.Modifiers(event.modifierFlags))
                if event.keyCode == 53, key.modifiers.isEmpty { cancel() } else { take(key) }
            }
        }
    }
}
