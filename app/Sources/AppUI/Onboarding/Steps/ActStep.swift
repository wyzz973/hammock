import AppCore
import SwiftUI

/// 控制：控制电脑的权限。那一页叫什么、怎么加进去，跟着系统版本变。
struct ActStep: View {
    let flow: OnboardingFlow

    var body: some View {
        let on = flow.given.contains(.act)
        StepPage("允许控制电脑", dots: StepDots(.act, done: flow.given), back: flow.back) {
            // 移动鼠标不算中断，只会等一下；点按、滚动、按键才停
            Giving(flow: flow, permission: .control, isOn: on, facts: [(.act, "点按鼠标或键盘可中断"), (.ok, "发送、删除、付款前需确认")])
        } buttons: {
            GivingButtons(flow: flow, permission: .control, isOn: on)
        }
    }
}
