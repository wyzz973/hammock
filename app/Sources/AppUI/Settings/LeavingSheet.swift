import SwiftUI

/// 换了模型、添加了服务商以后，会多发给谁、发什么、什么时候：他点了头才写下来。
struct LeavingSheet: View {
    let leaving: Picking.Leaving
    let agree: () -> Void
    let takeBack: () -> Void

    var body: some View {
        InnerSheet("数据将发送给 \(leaving.who)".snug) {
            Card {
                ForEach(leaving.flows) { flow in
                    // 只有一家的，标题上写着了
                    Row(flow.what, flow.when, aside: flow.detail) { if leaving.flows.contains(where: { $0.to != flow.to }) { Text(flow.to).lettering(.side) } }
                }
            }
            .padding(.top, 14)
        } buttons: {
            SmallButton("取消", slot: .cancel, action: takeBack)
            SmallButton("继续", kind: .tint, slot: .go, action: agree)
        }
    }
}
