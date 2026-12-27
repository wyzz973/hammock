import SwiftUI

/// 现在这一步是哪一屏。每一屏在 Steps/ 里有自己的文件。
struct OnboardingPage: View {
    let flow: OnboardingFlow

    var body: some View {
        switch flow.screen {
        case .welcome: WelcomeStep(flow: flow)
        case .think: ThinkStep(flow: flow)
        case .hear: HearStep(flow: flow)
        case .see: SeeStep(flow: flow)
        case .act: ActStep(flow: flow)
        case .ready: ReadyStep(flow: flow)
        case .move: MoveStep(flow: flow)
        }
    }
}
