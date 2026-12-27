import AppCore
import AppKit
import SwiftUI

/// 放的地方用不了：只有这一屏。
struct MoveStep: View {
    let flow: OnboardingFlow
    @State private var older = false
    @Environment(\.look) private var look

    var body: some View {
        StepPage("移到“应用程序”") {
            picture.padding(.top, 24)
            if older { StateLine("旧版本正在运行，请从菜单栏退出", .wait).padding(.top, 16) } else { Hint("移动后，从“应用程序”重新打开") }
        } buttons: {
            // 从安装映像里开的，该拖的就在那扇窗里；下载来的，系统不告诉它自己原来在哪儿，只能打开目的地
            GoButton(flow.start.isLoose ? "打开“应用程序”" : "在访达中显示") { flow.move() }
        }
        .animation(look.motion(Pace.settle), value: older)
        .task {
            while !Task.isCancelled {
                older = flow.launcher.olderIsOpen
                try? await Task.sleep(for: .seconds(flow.doors.waits.ask))
            }
        }
    }

    private var picture: some View {
        HStack(spacing: 0) {
            thing(flow.outside.product.name) { AppIcon(size: 84) }
            Icon(.to, size: 46, weight: 1.7).foregroundStyle(Dye.aquaDeep).frame(maxWidth: .infinity).padding(.bottom, look.tall(22))
            thing("应用程序") { Image(nsImage: NSWorkspace.shared.icon(forFile: "/Applications")).resizable().interpolation(.high).frame(width: 84, height: 84) }
        }
        .padding(.horizontal, 34)
        .frame(maxWidth: .infinity)
        .frame(height: look.tall(148))
        .background(Tone.well, in: RoundedRectangle(cornerRadius: Round.well))
        .accessibilityElement()
        .accessibilityLabel("将 \(flow.outside.product.name) 拖到“应用程序”文件夹")
    }

    private func thing(_ name: String, @ViewBuilder _ icon: () -> some View) -> some View {
        VStack(spacing: 4) {
            icon()
            Text(name).lettering(Lettering(size: 13, weight: .medium))
        }
        .frame(width: 96)
    }
}

extension OnboardingFlow.Start {
    /// 下载来的，系统把它放在一个随机的只读位置跑。
    var isLoose: Bool { if case .move(.translocated) = self { true } else { false } }
}
