import AppCore
import SwiftUI

/// 语音：怎么识别、用哪个服务商、下载语音组件、麦克风权限、音量。
struct HearStep: View {
    let flow: OnboardingFlow
    @Environment(\.look) private var look
    private var hearing: Hearing { flow.hearing }
    private var name: String { flow.outside.product.name }

    var body: some View {
        if hearing.stage == .joining, let joining = hearing.joining { join(joining) } else { main }
    }

    private var main: some View {
        StepPage("设置语音", dots: StepDots(.hear, done: flow.given), back: flow.back) {
            ZStack(alignment: .topLeading) {
                switch hearing.stage {
                case .choosing, .joining, .asking: choices.transition(.opacity)
                case .blocked(let why): blocked(why).transition(.opacity)
                case .heard: heard.transition(.opacity)
                }
            }
            .animation(look.motion(Pace.settle), value: hearing.stage)
        } buttons: {
            buttons
        }
    }

    // MARK: 挑一种

    private var choices: some View {
        VStack(alignment: .leading, spacing: 0) {
            Tiles("语音识别方式", ways, glyphs: [.mac: .mac, .cloud: .cloud, .live: .wave], chosen: hearing.way, columns: 1, choose: hearing.choose)
                .off(hearing.fixed || hearing.busy || hearing.stage == .asking)
                .padding(.top, 22)
            if hearing.stage == .asking {
                StateLine("等待授权…", .wait).padding(.top, 16)
            } else if let done = hearing.installing {
                Filling(done: done).padding(.top, 20)
                Hint("正在下载语音组件… \(Int(done * 100))%")
            } else if hearing.saving, flow.model.working {
                StateLine("正在保存…", .wait).padding(.top, 16)
            } else if hearing.unsupported {
                StateLine(Trouble(voice: "ear_unsupported").inGuide().line, .no).padding(.top, 16)
            } else if let trouble = hearing.trouble {
                Stuck(trouble, reveal: flow.doors.reveal).revealed(trouble.line).padding(.top, 16)
            } else if hearing.fixed {
                Hint(Wording.fixedByEnvironment)
            } else if let service = hearing.service {
                Hint("服务商：\(flow.model.status?.maker(of: service) ?? service.name)", link: ("更换", hearing.join))
            }
        }
    }

    private var ways: [(id: Hearing.Way, title: String, note: String)] {
        [(.mac, "本机识别", "音频不离开此 Mac"),
         (.cloud, "云端识别", "更准确，音频会发送给服务商"),
         (.live, "实时语音", "连续对话，音频实时发送给服务商")]
    }

    @ViewBuilder private var buttons: some View {
        switch hearing.stage {
        case .choosing, .joining, .asking:
            if hearing.unsupported {
                GoButton("跳过") { flow.later() }.off(hearing.busy)
            } else {
                // 设好了又回来看的，没有“跳过”：那是不用语音，会把设好的关掉
                if hearing.installing != nil { LinkButton("取消", slot: .cancel) { hearing.cancelInstall() } } else if !flow.given.contains(.hear) { LinkButton("跳过") { flow.later() } }
                GoButton(go) { hearing.go() }.off(hearing.busy || hearing.stage == .asking)
            }
        case .blocked(.restricted):
            GoButton("跳过") { flow.later() }
        case .blocked:
            LinkButton("跳过") { flow.later() }
            GoButton("打开系统设置") { flow.openSettings(.microphone) }
        case .heard:
            GoButton("继续") { flow.advance() }
        }
    }

    private var go: String {
        switch hearing.next {
        case .service: "继续"
        case .install: "下载语音组件"
        case .permission: flow.permissions.mic == .granted ? "继续" : "允许使用麦克风"
        }
    }

    // MARK: 未授权

    @ViewBuilder private func blocked(_ why: Permissions.Microphone) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            if why == .restricted {
                StateLine(Trouble.micRestricted.line, .no).padding(.top, 26)
            } else {
                SystemSwitch(page: flow.page(.microphone).name, app: name, isOn: false) { flow.openSettings(.microphone) }.padding(.top, 22)
                Group { if flow.opened { StateLine("等待授权…", .wait) } else { StateLine("麦克风未授权", .no) } }.padding(.top, 16)
            }
        }
    }

    // MARK: 已授权

    private var heard: some View {
        VStack(alignment: .leading, spacing: 0) {
            if hearing.stale {
                StateLine("已授权", .ok).padding(.top, 26)
                Hint("重新打开 \(name) 后生效")
            } else if let device = hearing.device {
                sound(device).padding(.top, 22)
                if hearing.ears == .faint, let next = Trouble.faint.next { Hint(next) }
            } else {
                StateLine(Trouble.noMicrophone.line, .no).padding(.top, 26)
            }
        }
    }

    /// 用的是哪个麦克风，现在声音多大。
    private func sound(_ device: String) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 11) {
                Icon(.hear, size: 18, weight: 2).foregroundStyle(Dye.aquaDeep)
                Text(device).lettering(Lettering(size: 14, weight: .medium)).lineLimit(1).accessibilityLabel("麦克风：\(device)")
                Spacer(minLength: 8)
                LinkButton("更换", kind: .blue, lettering: .control) { flow.chooseMicrophone() }
            }
            HStack(spacing: 14) {
                Meter(level: hearing.level ?? 0)
                let words = hearing.ears == .clear ? "声音正常" : hearing.ears == .faint ? Trouble.faint.what : "请说话…"
                Text(words)
                    .lettering(Lettering(size: 14, weight: .medium), hearing.ears == .clear ? Tone.done : hearing.ears == .faint ? Tone.warn : Tone.text2)
                    .animation(look.motion(Pace.touch), value: hearing.ears)
                    .tells(words, hearing.ears == .clear ? .ok : hearing.ears == .faint ? .no : .wait)
            }
        }
        .padding(EdgeInsets(top: 15, leading: 16, bottom: 16, trailing: 16))
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Tone.well, in: RoundedRectangle(cornerRadius: Round.well))
    }

    // MARK: 连接服务商

    private func join(_ joining: Joining) -> some View {
        StepPage(joining.kind == .live ? "实时语音" : "云端识别", dots: StepDots(.hear, done: flow.given), back: flow.back) {
            ServicePicker(joining: joining, after: joining.sends(joining.page), open: flow.outside.open)
        } buttons: {
            ServiceButtons(joining: joining, onward: hearing.joined)
        }
        .innerSheet(joining.sheet) { ServiceSheet(joining: joining, connecting: $0, open: flow.outside.open) }
    }
}

/// 下载到几成了。
private struct Filling: View {
    let done: Double
    @Environment(\.look) private var look

    var body: some View {
        GeometryReader { box in
            Capsule(style: .circular).fill(Tone.idle)
                .overlay(alignment: .leading) {
                    Capsule(style: .circular).fill(LinearGradient(colors: [Dye.mintDeep, Dye.aquaDeep], startPoint: .leading, endPoint: .trailing))
                        .frame(width: max(box.size.height, box.size.width * min(1, max(0, done))))
                }
                .ring(Tone.line, look.strong ? 1 : 0, in: Capsule(style: .circular))
        }
        .frame(height: 6)
        .animation(look.motion(.easeOut(duration: 0.3)), value: done)
        .accessibilityElement()
        .accessibilityLabel("下载语音组件")
        .accessibilityValue("\(Int(done * 100))%")
    }
}
