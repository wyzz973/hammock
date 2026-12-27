import AppCore
import Foundation
import Observation

/// 设置窗口和引导只跟它打交道：现在什么样、改一项、添加服务商、还原、要不要重启主机。
///
/// 改一项时先照改好的样子画，回答来了换成真的；没改成就自己变回去，原因在 complaint 里。
@MainActor
@Observable
public final class SettingsModel {
    /// 问到的现状，加上还没回话的那几处改动。还没问到是 nil。
    public private(set) var status: SettingsStatus?
    /// 连现状都没问到。
    public private(set) var unreadable: Trouble?
    /// 最近一次没做成的事。显示过了用 dismiss 收掉；下一次做成了也会自己消失。
    public private(set) var complaint: Trouble?
    /// 有事在做，而且已经等了半秒以上：该让他看见在忙。
    public private(set) var working = false

    @ObservationIgnored private let service: any SettingsService
    @ObservationIgnored private let restart: @MainActor () -> Void
    @ObservationIgnored private let patience: Duration
    @ObservationIgnored private let calm: Duration
    /// 最近一次回答里的，不含还在路上的改动。
    @ObservationIgnored private var known: SettingsStatus?
    @ObservationIgnored private var underway: [(id: Int, changes: [SettingsChange])] = []
    @ObservationIgnored private var lastID = 0
    @ObservationIgnored private var busy = 0
    @ObservationIgnored private var tasks: [Int: Task<Void, Never>] = [:]
    @ObservationIgnored private var restarting: Task<Void, Never>?
    /// 想改、还没存的几项：等着问清楚会多发给谁，或者等他点头。画面先照改好的画。
    @ObservationIgnored private var wanted: [SettingsChange] = []
    @ObservationIgnored private var lastAsked = 0
    /// 交给外壳去换、还没见它换好的。
    @ObservationIgnored private var prefs: [ShellPref] = []

    /// restart：叫启动器重启主机，它自己会等主机把手上的事做完。patience：多久没回话算慢；calm：改完静一会儿再重启，连着改几下只重启一次。
    public init(service: any SettingsService, restart: @escaping @MainActor () -> Void, patience: Duration = .milliseconds(500), calm: Duration = .milliseconds(900)) {
        self.service = service
        self.restart = restart
        self.patience = patience
        self.calm = calm
    }

    // MARK: 看

    /// 问一次现状。窗口每次打开、切回来时都问：他可能在别处改过。
    public func load() async {
        do {
            settle(try await asking { try await $0.status() })
            unreadable = nil
        } catch {
            if !(error is CancellationError) { unreadable = Trouble(error) }
        }
    }

    public func dismiss() { complaint = nil }

    /// 没经过设置命令的事没做成（快捷键没换成、应用加不了），也在同一个地方说。
    func complain(_ trouble: Trouble) { complaint = trouble }

    // MARK: 改

    /// 改几项。马上返回，画面立刻照改好的样子变。
    public func change(_ changes: SettingsChange...) { start { await $0.apply(changes) } }

    /// 改几项，等它存好。回有没有改成。
    @discardableResult public func apply(_ changes: [SettingsChange]) async -> Bool {
        lastID += 1
        let id = lastID
        underway.append((id, changes))
        show()
        do {
            let fresh = try await asking { try await $0.set(changes) }
            underway.removeAll { $0.id == id }
            settle(fresh)
            if fresh.restart { restartSoon() }
            complaint = nil
            return true
        } catch {
            underway.removeAll { $0.id == id }
            show()
            complain(error)
            return false
        }
    }

    /// 全部还原。
    @discardableResult public func reset(_ what: Set<SettingsReset>) async -> Bool {
        await doing {
            let fresh = try await self.asking { try await $0.reset(what) }
            self.settle(fresh)
            return fresh.restart
        }
    }

    /// 把改名以前的设置带过来。回带过来了没有：没带成的不写进 complaint，由问他带不带的那一屏自己说。
    func bringOld() async -> Bool {
        do {
            settle(try await asking { try await $0.bringOld() })
            return true
        } catch {
            await load() // 说没成的再看一眼：带是带过来了、只是没听见回答的，不叫他再来一次
            return status?.importable == false
        }
    }

    // MARK: 先问一句

    /// 想改这几项，先不存：问那头改了以后会是什么样。画面马上照改好的画。问完了要叫 agree 或者 takeBack。
    /// 上一次想改的还没问完，就合在一起重新问，上一次的抛 CancellationError。
    func propose(_ changes: [SettingsChange]) async throws -> SettingsStatus {
        wanted += changes
        lastAsked += 1
        let id = lastAsked
        show()
        let after: SettingsStatus
        do { after = try await asking { [wanted] in try await $0.preview(wanted) } } catch { throw id == lastAsked ? error : CancellationError() }
        guard id == lastAsked else { throw CancellationError() }
        return after
    }

    /// 改成这样以后，比现在多发给谁。
    func more(_ after: SettingsStatus) -> [SettingsStatus.Seen] {
        after.sees.filter { one in known?.sees.contains { $0.who == one.who && $0.what == one.what } != true }
    }

    /// 他点了头，或者没多发给谁：真的存。
    func agree() async {
        let changes = wanted
        wanted = []
        await apply(changes)
    }

    /// 不改了。什么都还没写，画面变回去就行。
    func takeBack() {
        wanted = []
        lastAsked += 1
        show()
    }

    // MARK: 外壳自己存的两样

    /// 快捷键和动画改了，启动器已经替我们送过去（ShellPref）：先照改好的画。
    func told(_ pref: ShellPref) {
        prefs.removeAll { $0.isSame(as: pref) }
        prefs.append(pref)
        show()
    }

    /// 外壳换好了没有：再问一次现状。
    func took(_ pref: ShellPref) async -> Bool {
        await load()
        return known?.shell.has(pref) == true
    }

    /// 它没换：照它现在的画。
    func untold(_ pref: ShellPref) {
        prefs.removeAll { $0 == pref }
        show()
    }

    // MARK: 添加、移除服务商

    /// 添加新的，或者编辑添加过的。kind：给哪一种用。
    public func connecting(_ kind: ModelKind, to vendor: String? = nil, editing connection: SettingsStatus.Connection? = nil) -> Connecting {
        Connecting(kind, vendor: vendor, editing: connection, in: self, service: service)
    }

    @discardableResult public func remove(connection: String) async -> Bool { await removing { try await $0.remove(connection: connection) } }
    @discardableResult public func remove(model: String) async -> Bool { await removing { try await $0.remove(model: model) } }

    private func removing(_ work: @escaping @MainActor (any SettingsService) async throws -> Removed) async -> Bool {
        await doing {
            let gone = try await self.asking(work)
            await self.load()
            return gone.restart
        }
    }

    /// 存下这个服务商，需要的话连模型一起存。回该写进设置里的那个编号。
    func save(_ connection: ConnectionDraft, kind: ModelKind, model: String?, label: String?) async throws -> (connection: SettingsStatus.Connection, choice: String?) {
        let saved = try await asking { try await $0.save(connection) }
        var again = saved.restart, choice: String?
        if let model {
            // 自带的那个不用再存一份
            await load()
            if let own = status?.choices[kind].first(where: { $0.connection == saved.connection.id && ($0.id == model || $0.model == model) }) { choice = own.id } else {
                let made = try await asking { try await $0.save(ModelDraft(kind: kind, connection: saved.connection.id, model: model, label: label)) }
                choice = made.model.id
                again = again || made.restart
            }
        }
        await load()
        if again { restartSoon() }
        complaint = nil
        return (saved.connection, choice)
    }

    // MARK: 关窗

    /// 窗口关了：没做完的查询都停下，该重启的马上重启，设置命令那个进程也收掉。问了还没答的，当他不答应。
    public func close() {
        tasks.values.forEach { $0.cancel() }
        tasks = [:]
        takeBack()
        if restarting != nil { restartNow() }
        service.close()
    }

    // MARK: 里面

    /// 在后台做一件事，关窗时一起停。
    func start(_ work: @escaping @MainActor (SettingsModel) async -> Void) {
        lastID += 1
        let id = lastID
        tasks[id] = Task { [weak self] in
            if let self { await work(self) }
            self?.tasks[id] = nil
        }
    }

    /// 向那头要一样东西。等过了半秒，working 变成 true。
    func asking<Answer: Sendable>(_ work: @escaping @MainActor (any SettingsService) async throws -> Answer) async throws -> Answer {
        busy += 1
        let slow = Task { [patience] in
            try await Task.sleep(for: patience)
            working = busy > 0
        }
        defer {
            slow.cancel()
            busy -= 1
            if busy == 0 { working = false }
        }
        return try await work(service)
    }

    /// 做一件会改东西的事。回做没做成。
    private func doing(_ work: @MainActor () async throws -> Bool) async -> Bool {
        do {
            if try await work() { restartSoon() }
            complaint = nil
            return true
        } catch {
            complain(error)
            return false
        }
    }

    private func complain(_ error: any Error) {
        if !(error is CancellationError) { complaint = Trouble(error) }
    }

    private func settle(_ fresh: SettingsStatus) {
        known = fresh
        prefs.removeAll { fresh.shell.has($0) }
        show()
    }

    private func show() {
        guard var next = known else { return }
        for change in underway.flatMap(\.changes) + wanted { next.expect(change) }
        for pref in prefs { next.shell.expect(pref) }
        if next != status { status = next }
    }

    private func restartSoon() {
        restarting?.cancel()
        restarting = Task { [weak self, calm] in
            try? await Task.sleep(for: calm)
            if !Task.isCancelled { self?.restartNow() }
        }
    }

    private func restartNow() {
        hostIsNew()
        restart()
    }

    /// 主机这就起一个新的，它读到的已经是改好的：欠着的那次重启不用了。
    func hostIsNew() {
        restarting?.cancel()
        restarting = nil
    }
}

extension SettingsStatus {
    /// 改了这一项以后大概是什么样，先这么画着。恢复缺省的，缺省是什么要等那边说。
    package mutating func expect(_ change: SettingsChange) {
        func set<Value>(_ setting: inout Setting<Value>, _ value: Value?) {
            (setting.value, setting.from) = (value, value == nil ? .default : .config)
            if let value { setting.using = value }
        }
        func role(_ role: inout Role, _ value: String?) {
            (role.value, role.from) = (value, value == nil ? .default : .config)
            if let value { (role.using, role.why) = value == "off" ? (nil, .off) : (value, .chosen) }
        }
        switch change {
        case .screenProfile(let value): role(&roles.hands, value)
        case .screenCarefulProfile(let value): role(&roles.careful, value)
        case .screenStandbyProfile(let value): role(&roles.standby, value)
        case .voiceProfile(let value):
            (voice.value, voice.from) = (value, value == nil ? .default : .config)
            guard let value else { break }
            voice.mode = value == "off" ? .off : choices.live.contains { $0.id == value } ? .live : .ear
            voice.using = value == "off" ? nil : value
            voice.why = .chosen
        case .voiceLocale(let value):
            set(&settings.voiceLocale, value)
            voice.locale = value ?? voice.locale
        case .voiceSound(let value):
            set(&settings.voiceSound, value)
            voice.sound = value ?? voice.sound
        case .screenHiddenApps(let value): set(&settings.screenHiddenApps, value)
        case .screenSearchUrl(let value):
            set(&settings.screenSearchUrl, value.map { .some($0) })
            settings.screenSearchUrl.using = value // 没写就是用必应，那边也是 nil
        case .screenKeepAwake(let value): set(&settings.screenKeepAwake, value)
        case .systemProxy(let value): set(&settings.systemProxy, value)
        case .systemCertificates(let value): set(&settings.systemCertificates, value)
        case .checkUpdates(let value): set(&settings.checkUpdates, value)
        }
    }
}

extension SettingsStatus.Shell {
    mutating func expect(_ pref: ShellPref) {
        switch pref {
        case .hotkey(let key): hotkey = key
        case .reduceMotion(let less): reduceMotion = less ? true : nil
        }
    }

    /// 存下的就是这样了。
    func has(_ pref: ShellPref) -> Bool {
        switch pref {
        case .hotkey(let key): SummonKey(hotkey) == SummonKey(key)
        case .reduceMotion(let less): (reduceMotion == true) == less
        }
    }
}

extension ShellPref {
    /// 改的是同一样。
    fileprivate func isSame(as other: ShellPref) -> Bool {
        switch (self, other) {
        case (.hotkey, .hotkey), (.reduceMotion, .reduceMotion): true
        default: false
        }
    }
}
