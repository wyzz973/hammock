import SwiftUI

/// 欢迎。上次没走完、接着来的，也在这儿等一下，问清楚还差哪几样再过去；改名以前的设置还没问过他带不带的，照样看见完整的一屏。
struct WelcomeStep: View {
    let flow: OnboardingFlow
    @Environment(\.look) private var look

    var body: some View {
        if flow.resuming {
            // 一般眨眼就问完了，问得久才出来说一声
            AfterAWhile(0.5) {
                StepPage("继续设置", icon: true) {
                    StateLine("正在检查…", .wait).padding(.top, 26)
                } buttons: {
                    EmptyView()
                }
            }
        } else {
            StepPage("欢迎使用 \(flow.outside.product.name)", icon: true) {
                VStack(alignment: .leading, spacing: 14) {
                    if flow.offering { CheckTile("导入已有设置", isOn: flow.bringing, set: flow.bring).disabled(flow.leftOut != nil).transition(.opacity) }
                    if let words = flow.leftOut ?? (flow.unbrought ? "导入失败，请重试或取消勾选" : nil) {
                        StateLine(words, .no).revealed()
                    } else if flow.waiting {
                        AfterAWhile { StateLine(flow.offering && flow.bringing ? "正在导入…" : "正在检查…", .wait) }
                    }
                }
                .padding(.top, 26)
            } buttons: {
                GoButton(flow.leftOut == nil ? "开始设置" : "继续") { flow.go() }.disabled(flow.waiting)
            }
            .animation(look.motion(Pace.settle), value: flow.offering)
        }
    }
}
