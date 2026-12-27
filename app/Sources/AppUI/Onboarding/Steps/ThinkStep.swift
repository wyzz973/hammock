import AppCore
import SwiftUI

/// 模型：接一家服务商。已经接好的，列出来点一下就过。
struct ThinkStep: View {
    let flow: OnboardingFlow

    private static let title = "连接 AI 模型"

    var body: some View {
        let thinking = flow.thinking
        if let joining = thinking.joining {
            if thinking.listing { held } else { join(joining) }
        } else {
            unknown
        }
    }

    private func join(_ joining: Joining) -> some View {
        StepPage(Self.title, dots: StepDots(.think, done: flow.given), back: flow.back) {
            ServicePicker(joining: joining, after: Wording.leaving(flow.model.status?.sees ?? []), open: flow.outside.open)
        } buttons: {
            ServiceButtons(joining: joining, onward: flow.agree)
        }
        .innerSheet(joining.sheet) { ServiceSheet(joining: joining, connecting: $0, open: flow.outside.open) }
    }

    /// 已经接好的几家。
    private var held: some View {
        let thinking = flow.thinking, status = flow.model.status
        return StepPage(Self.title, dots: StepDots(.think, done: flow.given), back: flow.back) {
            Text("已添加").lettering(.group, Tone.text2).padding(.top, 22).padding(.leading, 2)
            Tiles("已添加的服务商", thinking.held.map { choice in
                (choice.id, status?.maker(of: choice) ?? choice.name, [choice.name, status?.connections.first { $0.id == choice.connection }?.tail.map { "密钥 ••••\($0)" }].compactMap { $0 }.joined(separator: "，"))
            }, chosen: thinking.using, columns: 1, choose: thinking.use)
                .disabled(thinking.fixed)
                .padding(.top, 9)
            if thinking.switching, flow.model.working {
                StateLine("正在切换…", .wait).padding(.top, 14)
            } else if let trouble = flow.model.complaint {
                Stuck(trouble.inGuide(), reveal: flow.doors.reveal).revealed(trouble.line).padding(.top, 14)
            } else if thinking.using == nil {
                StateLine(thinking.fixed ? "指定的模型不可用，请添加服务商" : "当前模型不可用，请选择其他服务商", .no).padding(.top, 14)
            } else {
                if thinking.fixed { Hint(Wording.fixedByEnvironment) }
                if let sees = Wording.leaving(status?.sees ?? []) { Facts([(.out, sees)]).opacity(thinking.switching ? 0.4 : 1) }
            }
        } buttons: {
            if !thinking.fixed || thinking.using == nil { LinkButton("添加其他服务商") { thinking.another(true) } }
            GoButton("继续") { flow.agree() }.off(!thinking.settled)
        }
    }

    /// 现状还没问到，或者没问出来。
    private var unknown: some View {
        StepPage(Self.title, dots: StepDots(.think, done: flow.given), back: flow.back) {
            if let trouble = flow.model.unreadable, !flow.asking {
                Stuck(trouble == Trouble(.unknown) ? "无法读取设置，请重试" : trouble.inGuide().line, log: flow.doors.log).padding(.top, 26)
            } else {
                AfterAWhile { StateLine("正在读取设置…", .wait) }.padding(.top, 26)
            }
        } buttons: {
            GoButton("重试") { flow.retry() }.off(flow.asking)
        }
    }
}
