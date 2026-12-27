import SwiftUI

/// 一格要填的字。回车等于按这扇窗里往下走的那个按钮。
public struct LineField<Trailing: View>: View {
    private let label: String
    private let prompt: String
    @Binding private var text: String
    private let size: FieldBox.Size
    private let first: Bool
    private let trailing: Trailing
    @FocusState private var focused: Bool
    @Environment(\.windowKeys) private var keys

    /// label 给读屏念，旁边一般已经写着了。prompt：空着时的灰字。focused：一出现光标就在这一格，一个小窗里只给一格。
    public init(_ label: String, text: Binding<String>, prompt: String = "", size: FieldBox.Size = .small, focused: Bool = false, @ViewBuilder trailing: () -> Trailing = { EmptyView() }) {
        self.label = label
        self.prompt = prompt
        _text = text
        self.size = size
        first = focused
        self.trailing = trailing()
    }

    public var body: some View {
        HStack(spacing: 6) {
            TextField(label, text: $text, prompt: Text(verbatim: ""))
                .focused($focused)
                .onSubmit { keys?.press(.go) }
                .labelsHidden()
                .modifier(Prompt(label: label, words: prompt, empty: text.isEmpty, focused: focused))
            trailing
        }
        .modifier(FieldBox(size: size, focused: focused))
        .contentShape(Rectangle())
        .onTapGesture { focused = true }
        .modifier(FirstStop(first: first, focused: $focused))
    }
}

/// 填密钥的那格：看不见填了什么，也不进日志。存完就把绑着的那个字符串清空（SettingsModel 会清）。
public struct KeyField<Trailing: View>: View {
    private let label: String
    private let prompt: String
    @Binding private var text: String
    private let size: FieldBox.Size
    private let first: Bool
    private let trailing: Trailing
    @FocusState private var focused: Bool
    @Environment(\.windowKeys) private var keys

    /// tail：已经存着一把时，灰字里写它的末 4 位，不填就还用那把。focused 和 LineField 的一样。
    public init(_ label: String = "API 密钥", text: Binding<String>, prompt: String = "粘贴 API 密钥", tail: String? = nil, size: FieldBox.Size = .small, focused: Bool = false, @ViewBuilder trailing: () -> Trailing = { EmptyView() }) {
        self.label = label
        self.prompt = tail.map { "••••••••••••\($0)" } ?? prompt
        _text = text
        self.size = size
        first = focused
        self.trailing = trailing()
    }

    public var body: some View {
        HStack(spacing: 6) {
            SecureField(label, text: $text, prompt: Text(verbatim: ""))
                .focused($focused)
                .onSubmit { keys?.press(.go) }
                .labelsHidden()
                .modifier(Prompt(label: label, words: prompt, empty: text.isEmpty, focused: focused))
            trailing
        }
        .modifier(FieldBox(size: size, focused: focused))
        .contentShape(Rectangle())
        .onTapGesture { focused = true }
        .modifier(FirstStop(first: first, focused: $focused))
    }
}

/// 一出现，焦点就在它这儿。还在淡进来的那一会儿，要了也不给，所以要到为止。
struct FirstStop: ViewModifier {
    let first: Bool
    let focused: FocusState<Bool>.Binding

    func body(content: Content) -> some View {
        content.task {
            guard first else { return }
            for _ in 0..<20 {
                if focused.wrappedValue || Task.isCancelled { return }
                focused.wrappedValue = true
                try? await Task.sleep(for: .milliseconds(25))
            }
        }
    }
}

/// 输入框的名字，和空着时的灰字。系统自带的那种灰字改不了颜色，浅得看不清，所以自己画。
private struct Prompt: ViewModifier {
    let label: String, words: String, empty: Bool, focused: Bool
    /// 拼音打到一半：字还没算进来，灰字要先让开。
    @State private var composing = false

    func body(content: Content) -> some View {
        content
            .accessibilityLabel(label) // 标签藏起来以后，读屏也拿不到了，要另外写
            .accessibilityHint(words)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(alignment: .leading) {
                if empty, !composing { Text(words).foregroundStyle(Tone.text3).lineLimit(1).accessibilityHidden(true) }
            }
            .onReceive(NotificationCenter.default.publisher(for: NSControl.textDidChangeNotification)) { note in
                if focused { composing = (note.userInfo?["NSFieldEditor"] as? NSTextView)?.hasMarkedText() ?? false }
            }
    }
}

/// 框的样子：引导里的大，小窗里的小。
public struct FieldBox: ViewModifier {
    public enum Size: Sendable { case big, small }

    let size: Size
    let focused: Bool
    @Environment(\.look) private var look

    public func body(content: Content) -> some View {
        let shape = RoundedRectangle(cornerRadius: size == .big ? Round.field : Round.item)
        content
            .textFieldStyle(.plain)
            .lettering(size == .big ? .field : Lettering(size: 13.5))
            .padding(.leading, size == .big ? 14 : 11)
            .padding(.trailing, size == .big ? 16 : 11)
            .frame(height: look.tall(size == .big ? 42 : 32))
            .background(size == .big ? Tone.tileOn : Tone.card, in: shape)
            .ring(focused ? AnyShapeStyle(Dye.aquaDeep) : AnyShapeStyle(Tone.fieldLine), focused ? 2 : size == .big || look.strong ? 1 : 0.5, in: shape)
            .animation(Pace.touch, value: focused)
    }
}
