import SwiftUI

/// 欢迎屏左边演的一遍：说一句，指针过去点，完成。隔一会儿再从头演，是干什么用的一看就知道。
struct Demo: View {
    private enum Beat { case said, doing, done }

    @State private var beat = Beat.said
    /// 第几遍。换一遍就换一张画，指针回到原处不用倒着走。
    @State private var round = 0
    @Environment(\.look) private var look
    @Environment(\.clock) private var clock

    /// 画成图的、少动画的：停在点中的那一格，胶囊上写着他说的那一句。
    private var still: Bool { if case .still = clock { true } else { look.calm } }

    var body: some View {
        ZStack {
            Stage(given: still || beat != .said ? Set(Gift.allCases) : [.think, .hear, .see], caption: still || beat == .said ? "“导出为 PDF”" : beat == .doing ? "正在执行" : "已完成",
                  told: "示意图，说出“导出为 PDF”，指针点按“导出 PDF”按钮")
                .id(round)
                .transition(.opacity)
        }
        .animation(.easeInOut(duration: 0.6), value: round)
        .task(id: still || clock == .paused) {
            guard !still, clock != .paused else { return }
            while true {
                do {
                    try await Task.sleep(for: .seconds(1.8))
                    beat = .doing
                    try await Task.sleep(for: .seconds(StagePose.seconds(.act) + 0.2))
                    beat = .done
                    try await Task.sleep(for: .seconds(2.4))
                } catch { return }
                (beat, round) = (.said, round + 1)
            }
        }
    }
}
