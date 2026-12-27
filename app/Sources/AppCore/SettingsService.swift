import Foundation

/// 设置窗口和引导要问的、要改的，都从这里走。真的是 SettingsClient，界面的测试给一个假的。
///
/// 没做成抛 SettingsClient.Failure。要能取消的（试一下、列模型）放在单独一个 Task 里叫：取消那个 Task，那头就停下，这边马上抛 CancellationError。
/// 改过东西的，结果里都有 restart：是 true 就叫启动器重启主机（它自己会等主机把手上的事做完）。
@MainActor
public protocol SettingsService: AnyObject, Sendable {
    func status() async throws -> SettingsStatus
    func set(_ changes: [SettingsChange]) async throws -> SettingsStatus
    /// 只算不写：这几项改了以后，现状会是什么样。会不会多发给谁，先拿它问。
    func preview(_ changes: [SettingsChange]) async throws -> SettingsStatus
    /// 接一家，或者改接好的一家。换了地址又没填新密钥的，旧密钥作废。
    func save(_ connection: ConnectionDraft) async throws -> SavedConnection
    /// 只算不写：这一家存下以后，现状会是什么样。密钥只拿过去算一下。
    func preview(_ connection: ConnectionDraft) async throws -> SettingsStatus
    /// 还有角色用着它的，抛 in_use：先换成别的，再拿掉。
    func remove(connection: String) async throws -> Removed
    /// 这一家有哪些模型。不花钱，也顺便看出地址和密钥对不对。
    func models(of connection: ConnectionDraft) async throws -> [RemoteModel]
    /// 试一下，会花一点点钱。说得清哪儿不行的不抛错，写在结果的 code 里。progress 一步报一次，都在回答之前。
    func check(_ connection: ConnectionDraft, kind: ModelKind, model: String, progress: @escaping @MainActor (CheckStep) -> Void) async throws -> CheckResult
    /// 存一个用户自己加的模型。刚试过的，试出来的那几样一起存；同一个再存一次是改名。
    func save(_ model: ModelDraft) async throws -> SavedModel
    /// 编号是 m_ 开头的那种。
    func remove(model: String) async throws -> Removed
    /// 全部还原：移到废纸篓，不直接删。
    func reset(_ what: Set<SettingsReset>) async throws -> SettingsStatus
    /// 把改名以前的设置带过来，status 里 importable 是 true 才有得带。原来那份不动。有几份读不了、读不懂的，别的照带，回答的 left 里写着是哪几份；抛错的，这边一份都不会留下。
    func bringOld() async throws -> SettingsStatus
    /// 用完了。以后还能再问。
    func close()
}

extension SettingsService {
    public func set(_ changes: SettingsChange...) async throws -> SettingsStatus { try await set(changes) }
}

/// 设置窗口能叫启动器做的事。
@MainActor
public protocol SettingsLauncher: AnyObject {
    /// 结果里 restart 是 true 就叫它。主机手上有事的，等它做完再换。
    func restartHost()
    /// 主机没在跑的，起来以后再送。
    func send(_ pref: ShellPref)
}

/// 改一项设置。nil 是恢复缺省。
public enum SettingsChange: Equatable, Sendable {
    /// choices.model 里的编号。细看和顶班还能写 off：不用。
    case screenProfile(String?), screenCarefulProfile(String?), screenStandbyProfile(String?)
    /// choices.ear 或 choices.live 里的编号；off 是不听。
    case voiceProfile(String?)
    case voiceLocale(String?), voiceSound(Bool?)
    case screenHiddenApps([String]?), screenSearchUrl(String?), screenKeepAwake(Bool?)
    case systemProxy(Bool?), systemCertificates(Bool?), checkUpdates(Bool?)

    fileprivate var pair: (key: String, value: any Encodable) {
        switch self {
        case .screenProfile(let v): ("screenProfile", v)
        case .screenCarefulProfile(let v): ("screenCarefulProfile", v)
        case .screenStandbyProfile(let v): ("screenStandbyProfile", v)
        case .voiceProfile(let v): ("voiceProfile", v)
        case .voiceLocale(let v): ("voiceLocale", v)
        case .voiceSound(let v): ("voiceSound", v)
        case .screenHiddenApps(let v): ("screenHiddenApps", v)
        case .screenSearchUrl(let v): ("screenSearchUrl", v)
        case .screenKeepAwake(let v): ("screenKeepAwake", v)
        case .systemProxy(let v): ("systemProxy", v)
        case .systemCertificates(let v): ("systemCertificates", v)
        case .checkUpdates(let v): ("checkUpdates", v)
        }
    }
}

/// 说的是哪个连接：接好的写 connection，还没存的写 vendor。接好的又写了别的，就是要改成那样。
public struct ConnectionDraft: Encodable, Equatable, Sendable, CustomStringConvertible {
    public var connection: String?
    public var vendor: String?
    /// 这两样只有自己填地址的（compatible）能写。
    public var name: String?
    public var baseUrl: String?
    /// 厂商另外要的几格（Vendor.fields）。没提到的照旧，填成空的是不要了。
    public var fields: [String: String]?
    /// 用户刚填的密钥；没动过就不写，用存着的那把。
    public var key: String?

    public init(connection: String? = nil, vendor: String? = nil, name: String? = nil, baseUrl: String? = nil, fields: [String: String]? = nil, key: String? = nil) {
        self.connection = connection
        self.vendor = vendor
        self.name = name
        self.baseUrl = baseUrl
        self.fields = fields
        self.key = key
    }

    /// 谁顺手把它打进日志，也带不出密钥。
    public var description: String { "\(connection ?? vendor ?? "?")\(key == nil ? "" : "，填了密钥")" }
}

public struct ModelDraft: Encodable, Equatable, Sendable {
    public var kind: ModelKind
    /// 接好的那家的编号。
    public var connection: String
    public var model: String
    public var label: String?

    public init(kind: ModelKind, connection: String, model: String, label: String? = nil) {
        self.kind = kind
        self.connection = connection
        self.model = model
        self.label = label
    }
}

public enum SettingsReset: String, Encodable, CaseIterable, Sendable { case settings, keys }

public struct SavedConnection: Decodable, Equatable, Sendable {
    public var connection: SettingsStatus.Connection
    public var restart: Bool
}

public struct SavedModel: Decodable, Equatable, Sendable {
    public var model: SettingsStatus.Choice
    public var restart: Bool
}

public struct Removed: Decodable, Equatable, Sendable {
    public var restart: Bool
}

/// 那一家说它有的一个模型。
public struct RemoteModel: Decodable, Equatable, Sendable, Identifiable {
    public var id: String
    /// 能不能看图；那边没说是 nil。
    public var vision: Bool?
}

/// 试到哪一步了。
public struct CheckStep: Decodable, Equatable, Sendable {
    /// 连上，密钥认了，然后按种类：看懂了图，听懂了话，把事交了出来。
    public enum Step: String, CodeWord { case connect, key, vision, words, task, unknown }
    public var step: Step
    public var ok: Bool
}

public struct CheckResult: Decodable, Equatable, Sendable {
    public var ok: Bool
    /// 不行的话是哪儿不行。
    public var code: SettingsCode?
    /// 多久有回应，毫秒。
    public var ms: Double?
    /// 看得懂图。
    public var vision: Bool?
    /// 位置写得准不准；不准的，点小按钮容易偏。
    public var precise: Bool?
    /// 听写和实时对话：它听成了什么。
    public var text: String?
    /// 实时对话：多久把事交出来。
    public var taskMs: Double?
}

/// 哪儿不行，两边共用的代号（约定第 4 节）。给用户看的话由界面写。
public enum SettingsCode: String, CodeWord {
    case noKey = "no_key", badKey = "bad_key", noMoney = "no_money", region, noAccess = "no_access"
    case noModel = "no_model", tooLong = "too_long"
    case noVision = "no_vision"
    /// 试听写时一个字都没回来。
    case noWords = "no_words"
    /// 试实时对话时没把事交出来。
    case noTask = "no_task"
    /// 试这台 Mac 的听写时才有：还没装，能装；这台电脑或者这种话用不了。
    case earMissing = "ear_missing", earUnsupported = "ear_unsupported"
    case offline, certificate, slow, busy, down
    case refused
    /// 设置文件读不懂，没有往里写。
    case settingsBroken = "settings_broken"
    /// 设置文件写不进去：只读、磁盘满。
    case notSaved = "not_saved"
    case inUse = "in_use"
    case cancelled
    /// 要的不对，或者说不清的：message 里是那边的原话。
    case badRequest = "bad_request"
    case unknown
}

extension SettingsClient: SettingsService {
    private struct Patch: Encodable {
        struct Key: CodingKey {
            var stringValue: String
            var intValue: Int? { nil }
            init(stringValue: String) { self.stringValue = stringValue }
            init?(intValue: Int) { nil }
        }
        var changes: [SettingsChange]
        func encode(to encoder: any Encoder) throws {
            var outer = encoder.container(keyedBy: Key.self), patch = outer.nestedContainer(keyedBy: Key.self, forKey: Key(stringValue: "patch"))
            for (key, value) in changes.map(\.pair) { try patch.encode(value, forKey: Key(stringValue: key)) }
        }
    }
    /// 只算不写。
    private struct Dry<Asked: Encodable>: Encodable {
        enum CodingKeys: CodingKey { case dry }
        var asked: Asked
        func encode(to encoder: any Encoder) throws {
            try asked.encode(to: encoder)
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(true, forKey: .dry)
        }
    }
    private struct After: Decodable { var status: SettingsStatus }
    private struct Check: Encodable {
        enum CodingKeys: CodingKey { case kind, model }
        var connection: ConnectionDraft, kind: ModelKind, model: String
        func encode(to encoder: any Encoder) throws {
            try connection.encode(to: encoder)
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(kind, forKey: .kind)
            try c.encode(model, forKey: .model)
        }
    }

    public func status() async throws -> SettingsStatus { try await ask("status", as: SettingsStatus.self) }
    public func set(_ changes: [SettingsChange]) async throws -> SettingsStatus { try await ask("set", Patch(changes: changes), as: SettingsStatus.self) }
    public func preview(_ changes: [SettingsChange]) async throws -> SettingsStatus { try await ask("set", Dry(asked: Patch(changes: changes)), as: After.self).status }
    public func save(_ connection: ConnectionDraft) async throws -> SavedConnection { try await ask("connection.save", connection, as: SavedConnection.self) }
    public func preview(_ connection: ConnectionDraft) async throws -> SettingsStatus { try await ask("connection.save", Dry(asked: connection), as: After.self).status }
    public func remove(connection: String) async throws -> Removed { try await ask("connection.remove", ["connection": connection], as: Removed.self) }
    public func models(of connection: ConnectionDraft) async throws -> [RemoteModel] { try await ask("connection.models", connection, as: [RemoteModel].self) }
    public func check(_ connection: ConnectionDraft, kind: ModelKind, model: String, progress: @escaping @MainActor (CheckStep) -> Void) async throws -> CheckResult {
        try await ask("connection.check", Check(connection: connection, kind: kind, model: model), as: CheckResult.self) { step in
            DispatchQueue.main.async { MainActor.assumeIsolated { progress(step) } }
        }
    }
    public func save(_ model: ModelDraft) async throws -> SavedModel { try await ask("model.save", model, as: SavedModel.self) }
    public func remove(model: String) async throws -> Removed { try await ask("model.remove", ["model": model], as: Removed.self) }
    public func reset(_ what: Set<SettingsReset>) async throws -> SettingsStatus { try await ask("reset", ["what": SettingsReset.allCases.filter(what.contains)], as: SettingsStatus.self) }
    public func bringOld() async throws -> SettingsStatus { try await ask("import", as: SettingsStatus.self) }
}
