import AppKit
import SwiftUI

/// 弹出选择：按下去出系统的菜单，挑中的那项打勾，键盘在菜单里照常能走。
public struct Popup<ID: Hashable & Sendable>: View {
    public struct Item {
        public var id: ID
        public var title: String
        /// 菜单里标题下面的小字。
        public var note: String?
        public var enabled: Bool

        public init(_ id: ID, _ title: String, note: String? = nil, enabled: Bool = true) {
            self.id = id
            self.title = title
            self.note = note
            self.enabled = enabled
        }
    }

    /// 菜单里隔开的一段。title 是这一段头上的灰字。
    public struct Part {
        public var title: String?
        public var items: [Item]
        /// 收进一个叫这个名字的下一级菜单。
        public var folded: Bool

        public init(_ items: [Item], title: String? = nil, folded: Bool = false) {
            self.items = items
            self.title = title
            self.folded = folded
        }
    }

    private let label: String
    private let parts: [Part]
    private let chosen: ID?
    private let shown: String?
    private let width: PopupWidth
    private let choose: (ID) -> Void
    @Environment(\.isEnabled) private var enabled
    @Environment(\.look) private var look
    @State private var anchor = Anchor()

    /// label 给读屏念。shown：按钮上写的，缺省是挑中的那项的名字；一项都没挑中时要给。
    public init(_ label: String, _ parts: [Part], chosen: ID?, shown: String? = nil, width: PopupWidth = .upTo(240), choose: @escaping (ID) -> Void) {
        self.label = label
        self.parts = parts
        self.chosen = chosen
        self.shown = shown
        self.width = width
        self.choose = choose
    }

    public init(_ label: String, _ items: [Item], chosen: ID?, shown: String? = nil, width: PopupWidth = .upTo(240), choose: @escaping (ID) -> Void) {
        self.init(label, [Part(items)], chosen: chosen, shown: shown, width: width, choose: choose)
    }

    private var title: String { shown ?? parts.lazy.flatMap(\.items).first { $0.id == chosen }?.title ?? "选择" }

    public var body: some View {
        Press(in: RoundedRectangle(cornerRadius: width == .fill ? Round.item : Round.control), action: open) { PopupFace(title: title, touch: $0, width: width) }
            .background(anchor)
            .onKeyPress(.downArrow) { enabled ? { open(); return .handled }() : .ignored }
            .accessibilityLabel(label)
            .accessibilityValue(title)
            .accessibilityHint("弹出菜单")
    }

    private func open() {
        let menu = menu(), view = anchor.view
        menu.minimumWidth = view.bounds.width
        menu.font = .systemFont(ofSize: 13 * look.scale)
        // 挑中的那项正好盖在按钮上，手不用再找
        menu.popUp(positioning: menu.items.first { $0.state == .on }, at: NSPoint(x: -9, y: view.isFlipped ? 3 : view.bounds.height - 3), in: view)
    }

    func menu() -> NSMenu {
        let menu = NSMenu()
        menu.autoenablesItems = false
        for (n, part) in parts.enumerated() {
            let entries = part.items.map(entry)
            if part.folded, let title = part.title {
                let inner = NSMenu(title: title)
                inner.autoenablesItems = false
                entries.forEach(inner.addItem)
                let row = NSMenuItem(title: title, action: nil, keyEquivalent: "")
                row.submenu = inner
                row.state = entries.contains { $0.state == .on } ? .mixed : .off
                menu.addItem(row)
            } else {
                if n > 0 { menu.addItem(.separator()) }
                if let title = part.title { menu.addItem(.sectionHeader(title: title)) }
                entries.forEach(menu.addItem)
            }
        }
        return menu
    }

    private func entry(_ item: Item) -> NSMenuItem {
        let entry = Chosen(item.title) { choose(item.id) }
        entry.subtitle = item.note
        entry.state = item.id == chosen ? .on : .off
        entry.isEnabled = item.enabled
        return entry
    }

    private final class Chosen: NSMenuItem {
        private let act: () -> Void
        init(_ title: String, act: @escaping () -> Void) {
            self.act = act
            super.init(title: title, action: #selector(chosen), keyEquivalent: "")
            target = self
        }
        required init(coder: NSCoder) { fatalError("不从归档里读") }
        @objc private func chosen() { act() }
    }

}

/// 菜单要有一个 AppKit 的视图来定位置。
private struct Anchor: NSViewRepresentable {
    let view = NSView()
    func makeNSView(context: Context) -> NSView { view }
    func updateNSView(_ view: NSView, context: Context) {}
}

/// 弹出选择多宽。
public enum PopupWidth: Equatable, Sendable {
    /// 跟着里面的字，太长的中间省掉。
    case upTo(CGFloat)
    /// 占满这一格，和旁边的输入框一个样子。放在 FormLine 里用。
    case fill
}

/// 弹出选择的样子。
struct PopupFace: View {
    let title: String
    var touch = Touch()
    var width = PopupWidth.upTo(240)
    @Environment(\.faded) private var faded
    @Environment(\.look) private var look

    var body: some View {
        let fill = width == .fill, shape = RoundedRectangle(cornerRadius: fill ? Round.item : Round.control)
        HStack(spacing: 8) {
            Text(title).lettering(fill ? Lettering(size: 13.5) : .control).lineLimit(1).truncationMode(.middle)
            if fill { Spacer(minLength: 0) }
            Icon(.choose, size: 13, weight: 2).foregroundStyle(Tone.text3)
        }
        .padding(.leading, fill ? 11 : 12)
        .padding(.trailing, fill ? 11 : 8)
        .modifier(Fit(width: width))
        .frame(height: look.tall(fill ? 32 : 28))
        .background {
            shape.fill(fill ? Tone.card : Tone.bg)
            shape.fill(Tone.hover).opacity(faded ? 0 : touch.down ? 2 : touch.hover ? 1 : 0)
        }
        .ring(Tone.fieldLine, look.strong ? 1 : 0.5, in: shape)
        .opacity(faded ? 0.55 : 1)
        .animation(Pace.touch, value: touch)
    }

    private struct Fit: ViewModifier {
        let width: PopupWidth
        func body(content: Content) -> some View {
            if case .upTo(let most) = width { content.frame(maxWidth: most).fixedSize() } else { content.frame(maxWidth: .infinity) }
        }
    }
}
