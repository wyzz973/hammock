import SwiftUI

/// 窗里弹出的小窗：标题、内容、底下一排（左边一句话，右边按钮）。用 innerSheet 放出来。
public struct InnerSheet<Content: View, Status: View, Buttons: View>: View {
    private let title: String
    private let content: Content
    private let status: Status
    private let buttons: Buttons
    @Environment(\.sheetShared) private var shared

    /// buttons 里“取消”用 slot: .cancel（Esc），该按的那个用 slot: .go（回车）。
    public init(_ title: String, @ViewBuilder content: () -> Content, @ViewBuilder status: () -> Status = { EmptyView() }, @ViewBuilder buttons: () -> Buttons) {
        self.title = title
        self.content = content()
        self.status = status()
        self.buttons = buttons()
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(title).lettering(.sheetHeading).accessibilityAddTraits(.isHeader)
            content
            HStack(spacing: 9) {
                ZStack(alignment: .leading) {
                    Color.clear.frame(height: 0) // 没有话可说时也占着地方，按钮才在右边
                    status
                }
                buttons
            }
            .geometryGroup() // 半路多出来的按钮和这一排一起移
            .padding(.top, 20)
        }
        .padding(EdgeInsets(top: 24, leading: 26, bottom: 20, trailing: 26))
        .frame(width: 480)
        .background { if !shared { SheetCard() } }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(title)
        .accessibilityAddTraits(.isModal)
    }
}

/// 几张小窗轮着出来时共用的一张卡：换的时候是同一张卡自己变高变矮，里面的字先走后来。放在 innerSheet 里面，小窗各自写自己的 transition。
struct SharedSheet<Content: View>: View {
    @ViewBuilder let content: Content

    var body: some View {
        ZStack(alignment: .top) { content }
            .environment(\.sheetShared, true)
            .geometryGroup() // 新换上的字跟着卡片一起移，不先跳到终点
            .clipShape(RoundedRectangle(cornerRadius: Round.sheet))
            .background(SheetCard())
    }
}

private struct SheetCard: View {
    var body: some View {
        let shape = RoundedRectangle(cornerRadius: Round.sheet)
        shape.fill(Tone.bg)
            .ring(Tone.line, 0.5, in: shape)
            .shade(.sheet, in: shape, through: true)
    }
}

extension EnvironmentValues {
    /// 底、边、影子由外面那张卡画。
    @Entry fileprivate var sheetShared = false
}

/// 小窗里的一格：左边叫什么，右边填。
public struct FormLine<Content: View>: View {
    private let label: String
    private let content: Content

    public init(_ label: String, @ViewBuilder content: () -> Content) {
        self.label = label
        self.content = content()
    }

    public var body: some View {
        HStack(spacing: 12) {
            Text(label).lettering(.control, Tone.text2).multilineTextAlignment(.trailing).fixedSize(horizontal: false, vertical: true).frame(width: 74, alignment: .trailing).accessibilityHidden(true)
            content.frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.top, 11)
    }
}

extension View {
    /// 有 item 时弹出小窗，盖住整扇窗。开着的时候，下面的点不动、Tab 走不到、读屏也不念。
    public func innerSheet<Item>(_ item: Item?, @ViewBuilder sheet: (Item) -> some View) -> some View {
        preference(key: Slip.self, value: item.map { Slip.Sheet(view: AnyView(sheet($0))) })
    }

    /// 小窗画在这一层上。窗口最外面用一次。
    package func holdsSheets() -> some View { modifier(SheetHolder()) }
}

/// 从里面的某一页递到窗口最外面的小窗。
private struct Slip: PreferenceKey {
    struct Sheet { let view: AnyView }
    static var defaultValue: Sheet? { nil }
    static func reduce(value: inout Sheet?, nextValue: () -> Sheet?) { value = value ?? nextValue() }
}

private struct SheetHolder: ViewModifier {
    @Environment(\.look) private var look
    @State private var open = false

    func body(content: Content) -> some View {
        content
            .disabled(open)
            .environment(\.covered, open)
            .accessibilityHidden(open)
            .overlayPreferenceValue(Slip.self) { slip in
                ZStack {
                    if let slip {
                        Rectangle().fill(Tone.scrim).contentShape(Rectangle()).onTapGesture {}.transition(.opacity)
                        slip.view.transition(look.calm ? .opacity : .opacity.combined(with: .scale(scale: 0.96)).combined(with: .offset(y: 8)))
                    }
                }
                .ignoresSafeArea()
                .animation(look.motion(.spring(duration: 0.36, bounce: 0.12)), value: slip != nil)
                .onChange(of: slip != nil, initial: true) { open = slip != nil }
            }
    }
}
