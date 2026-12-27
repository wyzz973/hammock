import AppCore
import Observation

/// 语音这一步：怎么识别、用哪个服务商、语音组件下载了没有、麦克风授权了没有、现在声音多大。
@MainActor
@Observable
package final class Hearing {
    package enum Way: String, CaseIterable, Sendable {
        /// 这台 Mac 自己听写。
        case mac
        /// 请云端的一家听写。
        case cloud
        /// 和一个模型实时对话。
        case live

        var kind: ModelKind { self == .live ? .live : .ear }
    }

    package enum Stage: Equatable, Sendable {
        /// 挑怎么听。
        case choosing
        /// 挑哪一家、填它的密钥。
        case joining
        /// 系统正在问他给不给。
        case asking
        /// 没给。
        case blocked(Permissions.Microphone)
        /// 给了，正在量。
        case heard
    }

    package enum Ears: Equatable, Sendable {
        /// 还没说话。
        case waiting
        case clear
        /// 等了好一会儿都没声音。
        case faint
    }

    package let model: SettingsModel
    package private(set) var stage = Stage.choosing
    package private(set) var way = Way.mac
    /// 这台 Mac 的听写怎么样；还没问到是 nil。
    package private(set) var ear: FirstRun.Facts.Ear?
    /// 正在装，装到了几成。
    package private(set) var installing: Double?
    package private(set) var trouble: Trouble?
    package private(set) var joining: Joining?
    /// 正在写进设置。
    package private(set) var saving = false
    /// 他说了先不听，可没存进设置。
    private(set) var quiet = false

    /// 刚在系统设置里打开的，可这个应用要重新打开才用得上：量不了音量，往下走不受影响。
    package private(set) var stale = false
    /// 正听着。
    package var hears: Bool { stage == .heard && (stale || device != nil) }

    package private(set) var level: Double?
    package private(set) var device: String?
    package private(set) var ears = Ears.waiting

    @ObservationIgnored private let doors: Doors
    @ObservationIgnored private var work: Task<Void, Never>?
    /// 麦克风授权了：告诉引导，好让左边亮起来。
    @ObservationIgnored var given: () -> Void = {}
    /// 他没点允许：请引导隔一会儿问一次，他去系统设置里打开了好认出来。
    @ObservationIgnored var refused: () -> Void = {}

    init(_ model: SettingsModel, _ doors: Doors) {
        self.model = model
        self.doors = doors
    }

    private var status: SettingsStatus? { model.status }
    private var locale: String { status?.voice.locale ?? "zh-CN" }

    /// 这台 Mac 的听写装没装，去问一次。
    func check() async { ear = await doors.dictation.state(locale) }

    /// 走到这一步了：照现在用着的先挑好。
    func enter() {
        (stage, trouble) = (.choosing, nil)
        way = switch status?.voice.mode {
        case .live: .live
        case .ear where status?.speaking.map { $0.id != SettingsStatus.onDevice } == true: .cloud
        default: .mac
        }
    }

    /// 走开了，或者关窗了。
    func leave() {
        stop()
        joining?.forget()
        joining = nil
        doors.microphone.stop()
        level = nil
    }

    private func stop() {
        work?.cancel()
        (work, installing) = (nil, nil)
        if stage == .asking { stage = .choosing }
    }

    // MARK: 挑

    /// 被环境变量定死了，这里改不了。
    package var fixed: Bool { status?.voice.from == .env }
    package var busy: Bool { installing != nil || saving }

    package func choose(_ way: Way) {
        guard !fixed, !busy else { return }
        (self.way, trouble) = (way, nil)
    }

    /// 请云端听、实时对话时，现在用的是哪一个；还没有能用的是 nil。
    package var service: SettingsStatus.Choice? {
        guard way != .mac, let status, let choice = status.speaking, choice.ready, choice.vendor != nil else { return nil }
        return status.choices[way.kind].contains { $0.id == choice.id } ? choice : nil
    }

    /// 接下来该做的那一件，按钮上就写它。
    package enum Next: Equatable, Sendable { case service, install, permission }
    package var next: Next {
        if way != .mac, service == nil { return .service }
        if way != .live, ear == .missing { return .install }
        return .permission
    }

    /// 挑的这一种，这台 Mac 用不了。
    package var unsupported: Bool { way != .live && ear == .unsupported }

    package func go() {
        trouble = nil
        switch next {
        case .service: join()
        case .install: install()
        case .permission: work = Task { await ask() }
        }
    }

    // MARK: 接一家

    package func join() {
        let kind = way.kind
        joining = Joining(kind, in: model, doors, use: { [weak self] choice in await self?.save(choice) ?? false })
        stage = .joining
    }

    /// 从那一屏回来。接好了就带着它，没接好照原来的。
    package func back() {
        joining?.forget()
        joining = nil
        stage = .choosing
    }

    /// 接通了，往下走：缺听写就先装，不缺就去要麦克风。
    package func joined() {
        back()
        go()
    }

    /// 写进设置。已经是它了就不写。
    private func save(_ profile: String) async -> Bool {
        guard let status else { return false }
        quiet = false
        if fixed || status.voice.value == profile { return true }
        var changes: [SettingsChange] = [.voiceProfile(profile)]
        // 头一次用实时对话，先不出声：声音会不会吵到人，由他自己去打开
        if status.choices.live.contains(where: { $0.id == profile }), status.settings.voiceSound.value == nil { changes.append(.voiceSound(false)) }
        saving = true
        defer { saving = false }
        if await model.apply(changes) { return true }
        trouble = (model.complaint ?? Trouble(.notSaved)).inGuide()
        return false
    }

    /// 点了“跳过”：记下不听，不然主机一起来就会开麦。存不进去也不拦他，由 quiet 管着这一回。
    func mute() async {
        stop()
        quiet = await !save("off")
        model.dismiss()
    }

    // MARK: 装听写

    private func install() {
        installing = 0
        work = Task { [weak self, doors, locale] in
            do {
                try await doors.dictation.install(locale) { done in self?.installing = done }
                await self?.check()
                guard let self, !Task.isCancelled else { return }
                installing = nil
                if ear == .ready { await ask() } else { trouble = Trouble.ear.inGuide() }
            } catch {
                guard let self, !Task.isCancelled else { return }
                (installing, trouble) = (nil, Trouble.ear.inGuide())
            }
        }
    }

    package func cancelInstall() { stop() }

    // MARK: 麦克风

    /// 先把怎么听存下来，再请系统问他。
    private func ask() async {
        if way == .mac { guard await save(SettingsStatus.onDevice) else { return } }
        if doors.microphone.allowed != .granted { stage = .asking }
        let yes = await doors.microphone.ask()
        guard !Task.isCancelled else { return }
        if yes { return listen() }
        let restricted = doors.microphone.allowed == .restricted
        stage = .blocked(restricted ? .restricted : .denied)
        if !restricted { refused() }
    }

    /// 给了：开始量音量。
    func listen() {
        stage = .heard
        work?.cancel()
        stale = doors.microphone.allowed != .granted
        if stale { return given() }
        (level, ears) = (0, .waiting)
        doors.microphone.listen { [weak self] sound in self?.heard(sound) }
        work = Task { [weak self, doors] in
            try? await Task.sleep(for: .seconds(doors.waits.quiet))
            if let self, !Task.isCancelled, ears == .waiting { ears = .faint }
        }
        given()
    }

    private func heard(_ sound: Sound) {
        level = sound.level
        if device != sound.device { device = sound.device }
        if sound.level > 0.42, ears != .clear { ears = .clear }
    }
}

extension SettingsStatus {
    /// 现在是谁在听、和谁说。写进设置的照写的；没写过的是主机自己挑的那个，真用得上才算：老用户的 MOSS 就是这样来的，不能当他没在用。
    var speaking: Choice? { talker.flatMap { voice.value != nil || $0.ready ? $0 : nil } }
}
