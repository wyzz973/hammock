import AppCore
import AppUI
import Foundation
import ServiceManagement

/// 假的设置命令：照给的现状答，改了就记着，问过什么都留着。不起进程、不联网。
@MainActor
public final class FakeSettings: SettingsService {
    public var now: SettingsStatus
    /// 问过的，按先后。带密钥的只记“填了密钥”。
    public private(set) var asked: [String] = []
    /// 交过来的连接，按先后。只有测试看，里面是假密钥。
    public private(set) var drafts: [ConnectionDraft] = []
    /// 每一问等多久才答。
    public var delay: Duration = .zero
    /// 按住不答的那几问。hold 是真的时候，问一个按一个，release 放最早的那个。测试是走一步按一次。
    public var hold = false
    public private(set) var held: [CheckedContinuation<Void, Never>] = []
    public func release() { held.removeFirst().resume() }
    /// 下一问起都照这个错回；nil 是照常答。
    public var failure: (any Error)?
    /// 能问，但改不了：改设置、存服务商都照这个错回。
    public var refuse: (any Error)?
    /// 测试时报哪几步、最后怎么样。
    public var steps: [CheckStep.Step] = [.connect, .key, .vision]
    public var result = FakeSettings.passed()
    /// 走完那几步以后一直没有结果。
    public var stuck = false
    public var remote: [RemoteModel] = []
    /// 改了东西要不要重启主机。
    public var restart = true
    /// 改完、添加服务商以后，发给谁、为什么会跟着变成什么样，问“改了会怎样”时也照它。真的由主机算，这里要用的自己写。添加服务商时后一个是空的。
    public var after: (inout SettingsStatus, [SettingsChange]) -> Void = { _, _ in }
    /// 改名以前的那份带过来以后是什么样，没带成的写在它的 left 里。要问得出有得带，把 now.importable 写成 true。
    public var old = SampleStatus.three.status
    public private(set) var closed = 0

    public init(_ status: SettingsStatus) { now = status }

    /// 测试的结果，只写要改的几格。
    public nonisolated static func passed(ok: Bool = true, code: String? = nil, ms: Double? = 640, precise: Bool? = nil, text: String? = nil, taskMs: Double? = nil) -> CheckResult {
        let json: [String: Any?] = ["ok": ok, "code": code, "ms": ms, "vision": true, "precise": precise, "text": text, "taskMs": taskMs]
        return try! JSONDecoder().decode(CheckResult.self, from: JSONSerialization.data(withJSONObject: json.compactMapValues { $0 }))
    }

    /// 服务商说它有哪些模型。
    public nonisolated static func remote(_ all: [(id: String, vision: Bool?)]) -> [RemoteModel] {
        try! JSONDecoder().decode([RemoteModel].self, from: JSONSerialization.data(withJSONObject: all.map { ["id": $0.id, "vision": $0.vision as Any? ?? NSNull()] }))
    }

    private func answer(_ what: String) async throws {
        asked.append(what)
        try await wait()
        if let failure { throw failure }
    }

    private func wait() async throws {
        if hold { await withCheckedContinuation { held.append($0) } }
        try await Task.sleep(for: delay)
    }

    public func status() async throws -> SettingsStatus {
        try await answer("status")
        (now.restart, now.left) = (false, [])
        return now
    }

    public func set(_ changes: [SettingsChange]) async throws -> SettingsStatus {
        try await answer("set \(changes)")
        if let refuse { throw refuse }
        changes.forEach { now.expect($0) }
        after(&now, changes)
        now.restart = restart
        return now
    }

    public func preview(_ changes: [SettingsChange]) async throws -> SettingsStatus {
        try await answer("preview \(changes)")
        if let refuse { throw refuse }
        var next = now
        changes.forEach { next.expect($0) }
        after(&next, changes)
        return next
    }

    public func save(_ connection: ConnectionDraft) async throws -> SavedConnection {
        drafts.append(connection)
        try await answer("connection.save \(connection)")
        if let refuse { throw refuse }
        let row = write(connection, into: &now)
        return try! JSONDecoder().decode(SavedConnection.self, from: JSONSerialization.data(withJSONObject: ["connection": row, "restart": restart]))
    }

    public func preview(_ connection: ConnectionDraft) async throws -> SettingsStatus {
        try await answer("connection.preview \(connection)")
        var next = now
        _ = write(connection, into: &next)
        return next
    }

    /// 存下这个服务商以后的样子。回它的那一行。
    private func write(_ connection: ConnectionDraft, into status: inout SettingsStatus) -> [String: Any] {
        let id = connection.connection ?? (connection.vendor == "compatible" ? "c_\(status.connections.count { $0.vendor == "compatible" } + 1)" : connection.vendor!)
        let old = status.connections.first { $0.id == id }, vendor = old?.vendor ?? connection.vendor!
        var row: [String: Any] = ["id": id, "vendor": vendor, "name": connection.name ?? old?.name ?? status.vendor(vendor)!.name, "hasKey": connection.key != nil || old?.hasKey == true, "from": "credentials"]
        if let key = connection.key, key.count >= 12 { row["tail"] = String(key.suffix(4)) }
        if let baseUrl = connection.baseUrl { row["baseUrl"] = baseUrl }
        if let fields = connection.fields ?? old?.fields { row["fields"] = fields }
        status.connections.removeAll { $0.id == id }
        status.connections.append(try! JSONDecoder().decode(SettingsStatus.Connection.self, from: JSONSerialization.data(withJSONObject: row)))
        status.recount()
        after(&status, [])
        return row
    }

    public func remove(connection: String) async throws -> Removed {
        try await answer("connection.remove \(connection)")
        now.connections.removeAll { $0.id == connection }
        return removed
    }

    public func models(of connection: ConnectionDraft) async throws -> [RemoteModel] {
        drafts.append(connection)
        try await answer("connection.models \(connection)")
        return remote
    }

    public func check(_ connection: ConnectionDraft, kind: ModelKind, model: String, progress: @escaping @MainActor (CheckStep) -> Void) async throws -> CheckResult {
        drafts.append(connection)
        asked.append("connection.check \(connection) \(kind.rawValue) \(model)")
        for step in steps {
            try await wait()
            progress(try! JSONDecoder().decode(CheckStep.self, from: Data(#"{"step":"\#(step.rawValue)","ok":true}"#.utf8)))
        }
        if stuck { try await Task.sleep(for: .seconds(600)) }
        if let failure { throw failure }
        return result
    }

    public func save(_ model: ModelDraft) async throws -> SavedModel {
        try await answer("model.save \(model.connection) \(model.model)")
        let mine = (now.choices.model + now.choices.ear + now.choices.live).count(where: \.mine)
        let row: [String: Any] = ["id": "m_\(mine + 1)", "label": model.label ?? model.model, "model": model.model, "connection": model.connection, "vendor": "compatible", "ready": true, "mine": true]
        let saved = try! JSONDecoder().decode(SavedModel.self, from: JSONSerialization.data(withJSONObject: ["model": row, "restart": restart]))
        switch model.kind {
        case .model: now.choices.model.append(saved.model)
        case .ear: now.choices.ear.append(saved.model)
        case .live: now.choices.live.append(saved.model)
        }
        return saved
    }

    public func remove(model: String) async throws -> Removed {
        try await answer("model.remove \(model)")
        for kind in [\SettingsStatus.Choices.model, \.ear, \.live] { now.choices[keyPath: kind].removeAll { $0.id == model } }
        return removed
    }

    public func reset(_ what: Set<SettingsReset>) async throws -> SettingsStatus {
        try await answer("reset \(what.map(\.rawValue).sorted())")
        let shell = now.shell // 外壳自己存着的，不归它管
        now = SampleStatus.fresh.status
        (now.shell, now.restart) = (shell, true)
        return now
    }

    public func bringOld() async throws -> SettingsStatus {
        try await answer("import")
        if let refuse { throw refuse }
        now = old
        return now
    }

    public nonisolated func close() { Task { @MainActor in closed += 1 } }

    private var removed: Removed { try! JSONDecoder().decode(Removed.self, from: Data(#"{"restart":\#(restart)}"#.utf8)) }
}

/// 假的外面：不碰系统，记着要打开哪些链接。
@MainActor
public final class FakeOutside {
    public var permissions: Permissions?
    public private(set) var opened: [URL] = []
    /// 该摆到屏幕上的窗，按先后。带到最前面也算一次。
    package private(set) var presented: [RoomWindow] = []
    public private(set) var asked = 0
    private let system: OperatingSystemVersion

    public init(permissions: Permissions? = Permissions(mic: .granted, control: .all, screenRecording: true), system: OperatingSystemVersion = OperatingSystemVersion(majorVersion: 26, minorVersion: 1, patchVersion: 0)) {
        self.permissions = permissions
        self.system = system
    }

    public var outside: Outside {
        var outside = Outside(product: Product(info: ["CFBundleName": "Hammock", "CFBundleShortVersionString": "1.0.0", "DriverInPlace": true]), permissions: { [self] in
            asked += 1
            return permissions
        }, open: { [self] in opened.append($0) }, system: system)
        outside.present = { [self] window in
            window.contentView?.layoutSubtreeIfNeeded() // 不上屏的窗，要叫它排一次版，里面的事才开始做
            presented.append(window)
        }
        return outside
    }
}

/// 假的启动器：记着被叫做了什么。
@MainActor
public final class FakeLauncher: OnboardingLauncher, SettingsLauncher {
    public private(set) var told: [String] = []
    public var olderIsOpen = false
    public init() {}
    public func startHost(quiet: Bool) { told.append(quiet ? "startHost quiet" : "startHost") }
    public func restartHost(quiet: Bool) { told.append(quiet ? "restartHost quiet" : "restartHost") }
    public func restartHost() { told.append("restartHost") }
    public func finishOnboarding() { told.append("finishOnboarding") }
    public func revealForMoving() { told.append("revealForMoving") }
    /// 窗口叫别人做的事，也记在一起。
    public func note(_ what: String) { told.append(what) }
    public func send(_ pref: ShellPref) { told.append(pref.line) }
    /// 主机起来了、手上没事，说得出去。
    public var canSay = true
    public func say(_ words: String) -> Bool {
        told.append("say \(words)")
        return canSay
    }
}

/// 假的登录项：不登记到系统里。
public final class FakeLogin: LoginService {
    public var status = SMAppService.Status.notRegistered
    public init() {}
    public func register() { status = .enabled }
    public func unregister() { status = .notRegistered }
}
