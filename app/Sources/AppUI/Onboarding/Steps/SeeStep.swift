import SwiftUI

/// 屏幕：录屏权限。
struct SeeStep: View {
    let flow: OnboardingFlow

    var body: some View {
        let on = flow.given.contains(.see), reopen = flow.doors.mustReopen
        StepPage("允许录制屏幕", dots: StepDots(.see, done: flow.given), back: flow.back) {
            Giving(flow: flow, permission: .screenRecording, isOn: on, wait: reopen ? "授权后，点按“重新打开”" : "等待授权…", facts: [(.see, reads)])
        } buttons: {
            GivingButtons(flow: flow, permission: .screenRecording, isOn: on, reopens: reopen)
        }
    }

    /// 什么时候读屏幕、发给谁。他一开口、一打字就先读着，不是等到执行。
    private var reads: String {
        let to = Wording.names(flow.model.status?.sees.filter { $0.what == .screen }.map(\.who) ?? [])
        return "\(flow.typing ? "" : "听到说话、")输入和执行时读取\(to.isEmpty ? "" : "，发送给 \(to)")".snug
    }
}
