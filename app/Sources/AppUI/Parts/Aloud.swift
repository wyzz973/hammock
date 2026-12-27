import Accessibility
import SwiftUI

/// 念给读屏听的一句。整个应用只从这儿说：状态行（StateLine）自己会叫它，别的样子写的状态接上 tells。没开读屏时什么也不会发生。
@MainActor
package enum Aloud {
    /// 真的说出去的那一下。测试换成记一笔。
    package static var say: (String) -> Void = { AccessibilityNotification.Announcement($0).post() }
}

extension View {
    /// 这一处在说一件事做得怎么样：变成“成了”或者“没成”，念一次；还在等的不念，免得一直打断他。
    func tells(_ words: String, _ kind: StateLine.Kind) -> some View { modifier(Telling(told: Telling.Told(words: words, kind: kind))) }

    /// 换了一整屏时的标题：开着旁白的，焦点先落在它上面，从头念起；没开的，标题不占 Tab。
    func landing() -> some View { modifier(Landing()) }
}

private struct Telling: ViewModifier {
    struct Told: Equatable { let words: String, kind: StateLine.Kind }
    let told: Told

    func body(content: Content) -> some View {
        content.onChange(of: told, initial: true) { if told.kind != .wait { Aloud.say(told.words) } }
    }
}

/// 用的是键盘的焦点，旁白跟着它走。读屏自己的那种焦点（AccessibilityFocusState）在这儿设了没有反应。
private struct Landing: ViewModifier {
    @Environment(\.look) private var look
    @FocusState private var here: Bool

    func body(content: Content) -> some View {
        content
            .accessibilityAddTraits(.isHeader)
            .focusable(look.spoken)
            .focused($here)
            .focusEffectDisabled()
            .modifier(FirstStop(first: look.spoken, focused: $here))
    }
}
