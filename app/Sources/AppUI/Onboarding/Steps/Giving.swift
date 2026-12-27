import AppCore
import SwiftUI

/// 去系统设置里授权：照着画的那一小块（点它就是去打开）、等到哪儿了。屏幕和控制是同一个样子。
struct Giving: View {
    let flow: OnboardingFlow
    let permission: Permission
    let isOn: Bool
    /// 打开系统设置以后、还没授权时写的。
    var wait = "等待授权…"
    /// 授权以后会怎么用，打开系统设置之前写在底下。
    let facts: [(glyph: Glyph, words: String)]
    @Environment(\.look) private var look

    var body: some View {
        let page = flow.page(permission), name = flow.outside.product.name, some = permission == .control && flow.permissions.control == .some
        VStack(alignment: .leading, spacing: 0) {
            Group {
                if page.takesDrops {
                    SystemSwitch(page: page.name, app: name, isOn: isOn, open: open)
                } else {
                    SystemList(page: page.name, app: name, state: isOn ? .added : some ? .some : .absent, open: open)
                }
            }
            .padding(.top, 22)
            if let (words, kind) = state(some) { StateLine(words, kind).id(words).transition(.opacity).padding(.top, 16) }
            if !isOn, flow.opened {
                // 只用键盘的、用旁白的拖不了，走这一条
                Hint(page.takesDrops ? "无法拖动时，点按“+”选择 \(name)" : "点按“+”选择 \(name)，再选择“绕过系统保护”", link: (Wording.reveal, flow.reveal))
            } else if !isOn, !some {
                Facts(facts)
            }
        }
        .animation(look.motion(Pace.settle), value: isOn)
        .animation(look.motion(Pace.settle), value: flow.opened)
    }

    private func state(_ some: Bool) -> (String, StateLine.Kind)? {
        if isOn { return ("已授权", .ok) }
        if some { return (Trouble.onlySomeApps.line, .no) }
        if flow.unanswered { return (Trouble.notToldYet.line, .no) }
        return flow.opened ? (wait, .wait) : nil
    }

    private func open() { flow.openSettings(permission) }
}

struct GivingButtons: View {
    let flow: OnboardingFlow
    let permission: Permission
    let isOn: Bool
    /// 授权了也认不出来，要重新打开一次才行：打开过系统设置以后，往下走的就是它。
    var reopens = false

    var body: some View {
        if isOn {
            GoButton("继续") { flow.advance() }
        } else {
            LinkButton("跳过") { flow.later() }
            if reopens, flow.opened {
                GoButton("重新打开") { flow.doors.reopen() }.accessibilityLabel("重新打开 \(flow.outside.product.name)")
            } else {
                GoButton("打开系统设置") { flow.openSettings(permission) }
            }
        }
    }
}
