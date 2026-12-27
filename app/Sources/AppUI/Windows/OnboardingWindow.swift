import AppCore
import AppKit
import SwiftUI

/// 引导窗口。窗口、左边的舞台、右边一屏的样子在这儿；每一步说什么、做什么在 Onboarding/。启动器建一次，再把主机的动静转给它。
@MainActor
public final class OnboardingWindow {
    private let service: any SettingsService
    private let outside: Outside
    private let record: FirstRun.Store
    private let doors: Doors
    private var window: RoomWindow?
    /// 开着的时候才有。
    package private(set) var flow: OnboardingFlow?
    /// 主机最近怎么样。引导可能是主机跑着的时候又打开的，那时候它不会再说一遍。
    private var host: Supervisor.Status?, voice: VoiceStatus?

    /// service 归它一个人用，关窗时会 close。record：跳过了哪几步、点没点过头，记在这儿（AppPaths.firstRun）。
    package init(service: any SettingsService, outside: Outside, record: FirstRun.Store, doors: Doors) {
        self.service = service
        self.outside = outside
        self.record = record
        self.doors = doors
    }

    /// 打开，或者带到最前面。resume：接着上次没走完的。
    public func show(resume: Bool, launcher: any OnboardingLauncher) { open(flow(.guide(resume: resume), launcher)) }

    /// 只出“先拖到‘应用程序’文件夹”这一屏。
    public func showMove(_ why: Place.Reason, launcher: any OnboardingLauncher) { open(flow(.move(why), launcher)) }

    /// 应用要退了。不是他自己关的窗：重新走的那一遍，下次打开还接着走。
    public func close() {
        flow?.quitting = true
        window?.close()
    }

    package func flow(_ start: OnboardingFlow.Start, _ launcher: any OnboardingLauncher) -> OnboardingFlow {
        let flow = OnboardingFlow(start, model: SettingsModel(service: service) { [weak self, weak launcher] in launcher?.restartHost(quiet: self?.flow?.hearing.quiet == true) }, outside: outside, launcher: launcher, record: record, doors: doors)
        if let host { flow.hostChanged(host) }
        if let voice { flow.hostSaid(.voice(voice)) }
        return flow
    }

    public func hostChanged(_ status: Supervisor.Status) {
        host = status
        if status != .ready { voice = nil }
        flow?.hostChanged(status)
    }

    public func hostSaid(_ event: HostEvent) {
        if case .voice(let now) = event { voice = now }
        flow?.hostSaid(event)
    }

    /// 已经开着就带到最前面，走到哪儿还在哪儿。
    private func open(_ new: OnboardingFlow) {
        if window == nil {
            new.finish = { [weak self] in self?.window?.close() }
            new.front = { [weak self] in self?.front() }
            new.trying.aside = { [weak self] away in if let self, let window { doors.aside(window, away) } }
            flow = new
            window = make(new)
        }
        front()
    }

    private func front() { window.map(outside.present) }

    /// 建好，不摆到屏幕上。
    package func make(_ flow: OnboardingFlow, look: Look? = nil, clock: Clock? = nil) -> RoomWindow {
        RoomWindow(outside.product.name, name: "onboarding", canMinimize: false, model: flow.model, look: look, clock: clock, content: OnboardingRoom(flow: flow)) { [weak self] in
            flow.closed()
            flow.model.close()
            self?.window = nil
            self?.flow = nil
        }
    }
}

/// 左边舞台，右边这一步。
package struct OnboardingRoom: View {
    private let flow: OnboardingFlow
    @Environment(\.look) private var look

    package init(flow: OnboardingFlow) { self.flow = flow }

    package var body: some View {
        HStack(spacing: 0) {
            ZStack {
                if flow.showing { Demo().transition(.opacity) } else {
                    Stage(given: flow.given, hushed: flow.hushed, caption: flow.caption, soft: flow.soft, menu: flow.screen == .ready ? Stage.menu(flow.outside.product.name, typed: flow.typing) : nil, level: flow.level).transition(.opacity)
                }
            }
            .animation(.easeInOut(duration: 0.5), value: flow.showing)
            .layoutPriority(1)
            ZStack {
                OnboardingPage(flow: flow)
                    .id(flow.leaf)
                    // 往回走的从左边进来
                    .transition(look.calm ? .opacity : .asymmetric(insertion: .opacity.combined(with: .offset(x: flow.returning ? -18 : 18)).animation(Pace.arrive), removal: .opacity.animation(Pace.leave)))
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .animation(look.motion(Pace.settle), value: flow.leaf)
        }
        .background(Tone.pane)
        .task { await flow.begin() }
    }
}

/// 引导里右边的一屏：大标题、中间的东西、底下一排（左边走到第几步，右边按钮）。标题底下不留放说明的地方：看不懂就改画面和控件。
package struct StepPage<Content: View, Buttons: View>: View {
    private let title: String
    private let icon: Bool
    private let dots: StepDots?
    private let back: (() -> Void)?
    private let content: Content
    private let buttons: Buttons
    @Environment(\.look) private var look

    /// 中间的东西离标题多远，各屏自己加。icon：标题上面放应用图标，头一屏用。dots：走到第几步，四步以外的屏不给。back：回上一步，没有上一步的不给。buttons 是“跳过”和 GoButton。
    package init(_ title: String, icon: Bool = false, dots: StepDots? = nil, back: (() -> Void)? = nil, @ViewBuilder content: () -> Content, @ViewBuilder buttons: () -> Buttons) {
        self.title = title
        self.icon = icon
        self.dots = dots
        self.back = back
        self.content = content()
        self.buttons = buttons()
    }

    package var body: some View {
        VStack(spacing: 0) {
            // 平时放得下；字放大了，中间这块能滚，上面的返回和底下那排不动
            ViewThatFits(in: .vertical) {
                main
                ScrollView(.vertical) { main.padding(.bottom, 20) }
                    .scrollBounceBehavior(.basedOnSize)
                    .mask { LinearGradient(stops: [.init(color: .clear, location: 0), .init(color: .black, location: 0.015), .init(color: .black, location: 0.95), .init(color: .clear, location: 1)], startPoint: .top, endPoint: .bottom) }
            }
            .frame(maxHeight: .infinity, alignment: .top)
            .padding(.top, 54)
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 0) {
                    dots
                    Spacer(minLength: 12)
                    HStack(spacing: 18) { buttons }
                }
                // 字放大了一排放不下：步骤在上，按钮在下
                VStack(alignment: .leading, spacing: 14) {
                    dots
                    HStack(spacing: 18) { buttons }.frame(maxWidth: .infinity, alignment: .trailing)
                }
            }
            .frame(minHeight: look.tall(42))
            .padding(EdgeInsets(top: 14, leading: 44, bottom: 30, trailing: 46))
        }
        .overlay(alignment: .topLeading) { if let back { BackButton(action: back).padding(EdgeInsets(top: 18, leading: 40, bottom: 0, trailing: 0)) } }
    }

    private var main: some View {
        VStack(alignment: .leading, spacing: 0) {
            if icon { AppIcon(size: 92).padding(.leading, -7).padding(EdgeInsets(top: 92, leading: 0, bottom: 14, trailing: 0)) }
            Text(title).lettering(.title).offset(y: -1.5).contentTransition(.opacity).animation(look.motion(Pace.settle), value: title).landing()
            content
        }
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .topLeading)
        .padding(EdgeInsets(top: 8, leading: 44, bottom: 0, trailing: 46))
    }
}
