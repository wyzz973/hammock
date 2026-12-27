import AppCore
import AppKit
import SwiftUI

/// 设置窗口。启动器建一次，打开时叫 show，再把主机的动静转给它。
@MainActor
public final class SettingsWindow {
    package let model: SettingsModel
    package let around: Surroundings
    private let outside: Outside
    private var window: RoomWindow?
    /// 开着的这扇窗里，挑模型挑到哪儿了。
    package private(set) var picking: Picking?

    /// service 归它一个人用，关窗时会 close，下次打开再接着用。own：只有这扇窗要向系统要的。
    /// updates：“检查更新”，这一版不查的给 nil。showLog：打开日志。guideAgain：“重新运行设置向导”。doors：带他去授权的浮条要的。
    package init(service: any SettingsService, outside: Outside, own: SettingsOutside, launcher: any SettingsLauncher, updates: Updates?, showLog: @escaping () -> Void, guideAgain: @escaping () -> Void, login: LoginItem, doors: Doors = .live()) {
        self.outside = outside
        let around = Surroundings(own: own, outside: outside, doors: doors, launcher: launcher, updates: updates, login: login, showLog: showLog, guideAgain: guideAgain)
        self.around = around
        model = SettingsModel(service: service) { [weak launcher] in
            launcher?.restartHost()
            around.waiting = around.busy
        }
        around.granting.front = { [weak self] in self?.window.map(outside.present) }
    }

    /// 打开，或者带到最前面。page 是 nil 就停在上次那一页。
    public func show(_ page: SettingsPage? = nil) {
        if let page { around.page = page }
        let window = window ?? make()
        self.window = window
        outside.present(window)
    }

    /// 菜单栏里的“检查更新…”：打开“关于”，当场就去问，结果写在那一页。
    public func checkUpdates() {
        around.checking = true
        show(.about)
    }

    public func close() { window?.close() }

    public func hostChanged(_ status: Supervisor.Status) {
        around.host = status
        if status != .ready { (around.voice, around.busy, around.waiting) = (nil, false, false) }
    }

    public func hostSaid(_ event: HostEvent) {
        switch event {
        case .voice(let voice):
            if voice != around.voice, let one = model.status?.blames(voice) { picking?.outdated(one) }
            around.voice = voice
        case .activity(let busy): around.busy = busy
        default: break
        }
    }

    /// 建好，不摆到屏幕上。
    package func make(look: Look? = nil, clock: Clock? = nil) -> RoomWindow {
        let picking = Picking(model)
        self.picking = picking
        return RoomWindow("\(outside.product.name) 设置", name: "settings", canMinimize: true, model: model, look: look, clock: clock, content: SettingsRoom(model: model, outside: outside, around: around, picking: picking)) { [weak self] in
            picking.close() // 填到一半的密钥清掉
            self?.around.stopInstalling()
            self?.around.stopGranting()
            self?.model.close()
            self?.window = nil
            self?.picking = nil
        }
    }
}

/// 设置窗口周围的：停在哪一页，主机怎么样，权限给了没有，要启动器帮忙的事找谁。
@MainActor
@Observable
package final class Surroundings {
    package var page = SettingsPage.general
    /// nil：主机还没起。
    package var host: Supervisor.Status?
    package var voice: VoiceStatus?
    /// nil：问不到。
    package var permissions: Permissions?
    /// 权限问过一次了：还是 nil 的，就是真的问不到。
    package var asked = false
    /// 主机手上有事。
    package var busy = false
    /// 改了要重启主机才生效的，它在忙，等它做完再换。
    package var waiting = false
    /// 别处按了“还原…”：到“关于”页就把确认的小窗打开。
    var resetting = false
    /// 别处按了“检查更新…”：到“关于”页就去检查。
    var checking = false
    /// 正在下载语音组件。换到别的页去也接着下载，关窗才停。
    package private(set) var installing = false

    @ObservationIgnored let own: SettingsOutside
    /// 带他去系统设置里授权。
    @ObservationIgnored package let granting: Granting
    @ObservationIgnored private let outside: Outside
    @ObservationIgnored private let waits: Waits
    @ObservationIgnored private var asking: Task<Void, Never>?
    /// 快捷键、动画送过去以后，隔多久去看一眼换成了没有。
    @ObservationIgnored package var tellWaits: [Duration] = [.milliseconds(700), .milliseconds(1500), .milliseconds(2500)]
    @ObservationIgnored private(set) weak var launcher: (any SettingsLauncher)?
    @ObservationIgnored let updates: Updates?
    @ObservationIgnored let login: LoginItem
    @ObservationIgnored let showLog: () -> Void
    @ObservationIgnored let guideAgain: () -> Void
    /// 在访达里指给他看。
    @ObservationIgnored let reveal: ([URL]) -> Void
    @ObservationIgnored private var install: Task<Void, Never>?

    init(own: SettingsOutside, outside: Outside, doors: Doors, launcher: any SettingsLauncher, updates: Updates?, login: LoginItem, showLog: @escaping () -> Void, guideAgain: @escaping () -> Void) {
        self.own = own
        self.outside = outside
        (waits, reveal) = (doors.waits, doors.reveal)
        granting = Granting(outside, doors)
        self.launcher = launcher
        self.updates = updates
        self.login = login
        self.showLog = showLog
        self.guideAgain = guideAgain
    }

    /// 下载语音组件，好了重启主机去用它。
    func installEar(_ language: String, _ model: SettingsModel) {
        guard !installing else { return }
        installing = true
        install = Task {
            do {
                try await own.installEar(language)
                launcher?.restartHost()
            } catch { if !(error is CancellationError), !Task.isCancelled { model.complain(.ear) } }
            installing = false
        }
    }

    func stopInstalling() { install?.cancel() }

    /// “打开系统设置”：打开那一页，旁边浮一条带他做。授权了，打个勾，自己回到这扇窗，再重启主机去用它。
    func grant(_ permission: Permission) {
        granting.open(permission, now: permissions)
        asking?.cancel()
        // 系统设置把这扇窗整个盖住的时候，窗里那一处不问了，所以自己问
        asking = Task { [weak self, waits] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(waits.ask))
                guard let self, !Task.isCancelled else { return }
                let last = granting.tray == nil // 他按了返回、关了系统设置：再看最后一眼
                let now = await outside.permissions()
                if Task.isCancelled { return }
                if let now { permissions = now }
                if now?.has(permission) == true {
                    await granting.given()
                    Aloud.say("“\(outside.page(permission).name)”已授权")
                    launcher?.restartHost() // 正跑着的那一份看不见刚给的
                    waiting = busy
                    return
                }
                if last { return granting.close() }
            }
        }
    }

    func stopGranting() {
        asking?.cancel()
        granting.close()
    }
}

/// 左边侧栏，右边一页。
struct SettingsRoom: View {
    let model: SettingsModel
    let outside: Outside
    @Bindable var around: Surroundings
    let picking: Picking
    @Environment(\.clock) private var clock
    @Environment(\.look) private var look

    var body: some View {
        SettingsFrame(page: $around.page, standing: Standing(host: around.host, voice: around.voice, permissions: around.permissions, status: model.status, on: outside.system)) {
            VStack(spacing: 0) {
                if let broken = model.status?.broken {
                    Banner(text: Wording.broken(broken)) {
                        // 上下摞着：并排的话，字放大了会把话挤成窄窄一条
                        VStack(alignment: .trailing, spacing: 7) {
                            SmallButton(Wording.reveal) { around.reveal(broken.map { URL(fileURLWithPath: $0.path) }) }
                            SmallButton("还原…", kind: .danger) { (around.page, around.resetting) = (.about, true) }
                        }
                    }
                        .tells(Wording.broken(broken), .no)
                        .padding(EdgeInsets(top: 20, leading: 34, bottom: 0, trailing: 34))
                }
                ZStack {
                    // 这两页不靠设置也能看：设置读不出来时，正要去那儿打开日志、还原
                    if model.status != nil || [.access, .about].contains(around.page) { page.id(around.page).transition(.turn(calm: look.calm)) } else { Unread(model: model, showLog: around.showLog) }
                }
            }
            .overlay(alignment: .topTrailing) {
                if model.working, model.status != nil { Spinner().padding(EdgeInsets(top: 33, leading: 0, bottom: 0, trailing: 34)).transition(.opacity) }
            }
            .animation(.easeOut(duration: 0.2), value: model.working)
            .overlay(alignment: .bottom) { Complaint(model: model, waiting: around.waiting, reveal: around.reveal) }
        }
        // 挂在旁边，不套在外面：套在外面的话，它没有小窗要开时，会把页面自己要开的也盖掉
        .background { Color.clear.innerSheet(picking.slip) { PickingSheets(slip: $0, model: model, outside: outside, around: around, picking: picking) } }
        // 打开时、切回来时都问一次现状：他可能在别处改过
        .task(id: clock == .paused) { if clock != .paused { await model.load() } }
        // 窗口看得见才问。少了哪样时隔几秒再问一次：他可能正在系统设置里开
        .task(id: clock == .paused) {
            while clock != .paused, !Task.isCancelled {
                around.permissions = await outside.permissions()
                around.asked = true
                if case .still = clock { return }
                try? await Task.sleep(for: .seconds(Standing(host: nil, voice: nil, permissions: around.permissions, status: model.status).attention.contains(.access) ? 2 : 15))
            }
        }
    }

    /// 每一页各在自己的文件里（Settings/）。
    @ViewBuilder private var page: some View {
        switch around.page {
        case .general: GeneralPage(model: model, around: around)
        case .model: ModelPage(model: model, around: around, picking: picking)
        case .voice: VoicePage(model: model, around: around, picking: picking)
        case .access: AccessPage(outside: outside, around: around, hears: model.status?.voice.mode != .off)
        case .privacy: PrivacyPage(model: model, around: around)
        case .about: AboutPage(model: model, outside: outside, around: around)
        }
    }
}

/// 挑模型的几种小窗，一种换到另一种时淡过去。
private struct PickingSheets: View {
    let slip: Picking.Slip
    let model: SettingsModel
    let outside: Outside
    let around: Surroundings
    let picking: Picking
    @Environment(\.look) private var look

    var body: some View {
        SharedSheet {
            switch slip {
            case .offers(let kind): OffersSheet(kind: kind, model: model, picking: picking).transition(.turn(calm: true))
            case .connecting(let filling): ConnectSheet(filling: filling, model: model, outside: outside, around: around, picking: picking).id(ObjectIdentifier(filling)).transition(.turn(calm: true))
            case .leaving(let leaving): LeavingSheet(leaving: leaving, agree: picking.agree, takeBack: picking.takeBack).transition(.turn(calm: true))
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity) // 居中也算在动画里：不然卡片先跳到新的位置，再慢慢变矮
        .animation(look.motion(Pace.settle), value: stance)
    }

    /// 哪一张小窗、试到哪一步了：变了，卡片的高矮跟着变。
    private var stance: Stance {
        switch slip {
        case .offers: Stance(sheet: 0)
        case .connecting(let filling): Stance(sheet: 1, phase: filling.phase)
        case .leaving: Stance(sheet: 2)
        }
    }

    private struct Stance: Equatable {
        var sheet: Int
        var phase: Connecting.Phase?
    }
}

extension AnyTransition {
    /// 一页换一页、一组换一组：旧的先走，新的跟着浮上来，中间不叠成两份字。calm：不移动，只淡。after：等旁边的让开了再出来。
    static func turn(calm: Bool, after: Double = 0.07) -> AnyTransition {
        let arrive = calm ? AnyTransition.opacity : .opacity.combined(with: .offset(y: 7))
        return .asymmetric(insertion: arrive.animation(.easeOut(duration: 0.24).delay(after)), removal: .opacity.animation(.easeIn(duration: 0.08)))
    }
}

/// 侧栏加右边那一块。
package struct SettingsFrame<Content: View>: View {
    @Binding private var page: SettingsPage
    private let standing: Standing
    private let content: Content

    package init(page: Binding<SettingsPage>, standing: Standing, @ViewBuilder content: () -> Content) {
        _page = page
        self.standing = standing
        self.content = content()
    }

    package var body: some View {
        HStack(spacing: 0) {
            Sidebar(page: $page, standing: standing)
            content.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        }
        .background(Tone.bg)
    }
}

extension SettingsPage {
    var name: String {
        switch self {
        case .general: "通用"
        case .model: "模型"
        case .voice: "语音"
        case .access: "权限"
        case .privacy: "隐私"
        case .about: "关于"
        }
    }

    var glyph: Glyph {
        switch self {
        case .general: .gear
        case .model: .think
        case .voice: .hear
        case .access: .key
        case .privacy: .lock
        case .about: .info
        }
    }
}

private struct Sidebar: View {
    @Binding var page: SettingsPage
    let standing: Standing
    @Environment(\.look) private var look

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Choosing("设置", SettingsPage.allCases, chosen: page, gap: 2, radius: Round.item, choose: { page = $0 }) { item, on, touch in
                HStack(spacing: 10) {
                    Icon(item.glyph, size: 17).foregroundStyle(on ? Tone.ok : Tone.text2)
                    Text(item.name).lettering(on ? .sideStrong : .side)
                    Spacer(minLength: 0)
                    if standing.attention.contains(item) { Circle().fill(Dye.peachDeep).frame(width: 8, height: 8).accessibilityLabel("需要处理") }
                }
                .padding(.horizontal, 10)
                .frame(height: look.tall(33))
                .background {
                    let shape = RoundedRectangle(cornerRadius: Round.item)
                    shape.fill(Tone.selected).opacity(on ? 1 : 0)
                    shape.fill(Tone.hover).opacity(on ? 0 : touch.down ? 2 : touch.hover ? 1 : 0)
                }
            }
            Spacer(minLength: 0)
            state.animation(look.motion(Pace.settle), value: standing.lit).padding(.bottom, 12)
        }
        .padding(.horizontal, 11)
        .padding(.top, 56)
        .frame(width: 212)
        .frame(maxHeight: .infinity)
        .background(Tone.side)
        .overlay(alignment: .trailing) { Rectangle().fill(Tone.line).frame(width: look.strong ? 1 : 0.5) }
    }

    /// 现在怎么样。哪一页能改好它的，是个按钮，点了就去那一页。
    @ViewBuilder private var state: some View {
        if let goes = standing.page {
            let shape = RoundedRectangle(cornerRadius: Round.item)
            Press(in: shape, action: { page = goes }) { touch in
                HStack(spacing: 6) {
                    words
                    Spacer(minLength: 0)
                    Icon(.fold, size: 13, weight: 2.2).foregroundStyle(touch.hover ? Tone.text2 : Tone.text3)
                }
                .padding(.horizontal, 8)
                .padding(.vertical, 8)
                .background {
                    shape.fill(Tone.card)
                    shape.fill(Tone.hover).opacity(touch.down ? 2 : touch.hover ? 1 : 0)
                }
                .ring(Tone.line, look.strong ? 1 : 0.5, in: shape, outside: true)
            }
            .accessibilityLabel([standing.title, standing.detail].filter { !$0.isEmpty }.joined(separator: "，"))
            .accessibilityHint("打开“\(goes.name)”")
        } else {
            words.padding(.horizontal, 8).padding(.vertical, 8).accessibilityElement(children: .combine)
        }
    }

    private var words: some View {
        HStack(spacing: 10) {
            Bead(size: 24, lit: standing.lit ? 1 : 0)
            VStack(alignment: .leading, spacing: 0) {
                Text(standing.title).lettering(Lettering(size: 13, weight: .semibold, leading: 1.35))
                if !standing.detail.isEmpty {
                    // 一行放不下的在逗号后面断，不断在词中间
                    ViewThatFits(in: .horizontal) {
                        Text(standing.detail).lineLimit(1)
                        Text(standing.detail.replacingOccurrences(of: "，", with: "，\n"))
                    }
                    .lettering(Lettering(size: 12.5, leading: 1.35), Tone.text2)
                }
            }
            .fixedSize(horizontal: false, vertical: true)
        }
    }
}

/// 一页的样子：标题，下面几组。内容多了能滚。
package struct Page<Content: View>: View {
    private let title: String?
    private let content: Content

    /// title 是 nil：这一页自己画头（“关于”）。
    package init(_ title: String?, @ViewBuilder content: () -> Content) {
        self.title = title
        self.content = content()
    }

    package var body: some View {
        ScrollView(.vertical) {
            VStack(alignment: .leading, spacing: 0) {
                if let title { Text(title).lettering(.heading).accessibilityAddTraits(.isHeader).padding(.bottom, 16) }
                VStack(alignment: .leading, spacing: 18) { content }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(EdgeInsets(top: 24, leading: 34, bottom: 26, trailing: 34))
            .background(SlimScroller())
        }
        .scrollBounceBehavior(.basedOnSize)
        .modifier(SoftEdges())
    }
}

/// 上面、下面还有没看见的，就在那一头淡出去：不把一行字从中间切断，也看得出还能往下滚。
struct SoftEdges: ViewModifier {
    @State private var more = More()

    private struct More: Equatable { var above = false, below = false }

    func body(content: Content) -> some View {
        content
            .onScrollGeometryChange(for: More.self) { More(above: $0.visibleRect.minY > 2, below: $0.visibleRect.maxY < $0.contentSize.height - 2) } action: { more = $1 }
            .overlay(alignment: .top) { edge(.top).opacity(more.above ? 1 : 0) }
            .overlay(alignment: .bottom) { edge(.bottom).opacity(more.below ? 1 : 0) }
            .animation(.easeOut(duration: 0.18), value: more)
    }

    private func edge(_ side: VerticalEdge) -> some View {
        Rectangle().fill(Tone.bg)
            .mask(LinearGradient(colors: [.black, .clear], startPoint: side == .top ? .top : .bottom, endPoint: side == .top ? .bottom : .top))
            .frame(height: 30)
            .allowsHitTesting(false)
    }
}

/// 垫在能滚的内容后面：滚动条总用叠在内容上的那种。接了鼠标的 Mac 缺省是一条占地方的灰槽，会把卡片挤窄一截。
struct SlimScroller: NSViewRepresentable {
    func makeNSView(context: Context) -> Finder { Finder() }
    func updateNSView(_ view: Finder, context: Context) {}

    final class Finder: NSView {
        private var watching: NSKeyValueObservation?

        override func viewDidMoveToWindow() {
            super.viewDidMoveToWindow()
            // 内容一变，SwiftUI 会照系统的缺省改回去，所以一直看着
            watching = enclosingScrollView?.observe(\.scrollerStyle, options: .initial) { scroll, _ in
                MainActor.assumeIsolated { if scroll.scrollerStyle != .overlay { scroll.scrollerStyle = .overlay } }
            }
        }
    }
}

/// 还没读到设置：等一会儿才出转圈；读不出来的，说清楚，能再试。
private struct Unread: View {
    let model: SettingsModel
    let showLog: () -> Void

    var body: some View {
        VStack(spacing: 14) {
            if let trouble = model.unreadable {
                StateLine(trouble.line, .no)
                HStack(spacing: 9) {
                    SmallButton("打开日志", action: showLog)
                    SmallButton("重试", kind: .tint) { model.start { await $0.load() } }
                }
            } else {
                AfterAWhile(0.5) { Spinner() }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

/// 一条要他知道的事：窗口顶上、一页里头都能放。能当场做点什么的，按钮放在后面。
struct Banner<Trailing: View>: View {
    let text: String
    @ViewBuilder let trailing: Trailing

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: Round.card)
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            AlarmMark().alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + 4.5 }
            Text(text).lettering(.control).fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
            trailing
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .background(Tone.alarm, in: shape)
        .ring(Dye.peachDeep.opacity(0.45), 0.5, in: shape)
        .accessibilityElement(children: Trailing.self == EmptyView.self ? .combine : .contain)
    }
}

extension Banner where Trailing == EmptyView {
    init(text: String) { self.init(text: text) { EmptyView() } }
}

/// 从底下冒出来的一句：刚才那一下没做成；或者改好了，它在忙，做完再换。
private struct Complaint: View {
    let model: SettingsModel
    let waiting: Bool
    let reveal: ([URL]) -> Void
    @Environment(\.look) private var look

    var body: some View {
        ZStack {
            if let trouble = model.complaint {
                bar {
                    StateLine(trouble.line, .no, small: true)
                    Spacer(minLength: 0)
                    if let file = trouble.file { LinkButton(Wording.reveal, kind: .blue, lettering: .control) { reveal([file]) } }
                    LinkButton("关闭", kind: .blue, lettering: .control, slot: .cancel) { model.dismiss() }
                }
            } else if waiting {
                bar {
                    StateLine("已保存，当前任务完成后生效", .wait, small: true)
                    Spacer(minLength: 0)
                }
            }
        }
        .animation(look.motion(Pace.settle), value: model.complaint)
        .animation(look.motion(Pace.settle), value: waiting)
    }

    private func bar(@ViewBuilder _ content: () -> some View) -> some View {
        let shape = RoundedRectangle(cornerRadius: Round.card)
        return HStack(spacing: 14, content: content)
            .padding(.horizontal, 14)
            .padding(.vertical, 11)
            .background(Tone.card, in: shape)
            .ring(Tone.line, 0.5, in: shape, outside: true)
            .shade(.float, in: shape, through: true)
            .padding(.horizontal, 34)
            .padding(.bottom, 22)
            .transition(look.calm ? .opacity : .opacity.combined(with: .offset(y: 14)))
    }
}
