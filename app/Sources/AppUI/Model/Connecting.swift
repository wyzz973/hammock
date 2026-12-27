import AppCore
import Foundation
import Observation

/// 添加一个服务商（或者编辑添加过的）：挑、填、测试、保存。引导的“模型”那一屏和设置里的小窗用的是同一份。
///
/// 密钥只在 key 里待着：存好了、或者窗口关了就清空，不进日志。
@MainActor
@Observable
public final class Connecting: Identifiable {
    public enum Phase: Equatable, Sendable {
        case idle
        /// 正在试，已经走过的几步。
        case trying([CheckStep])
        case passed(CheckResult)
        case saving
        case failed(Trouble)
    }

    public let kind: ModelKind
    /// 编辑的是添加过的哪一个；nil 是添加新的。
    public let editing: SettingsStatus.Connection?
    /// 哪个服务商。换一个，刚才填的密钥和测试的结果都不算了。
    public var vendor: String? { didSet { if vendor != oldValue { startOver() } } }
    /// 这两样只有自己填地址的有。
    public var name: String { didSet { if name != oldValue { touched() } } }
    public var baseUrl: String { didSet { if baseUrl != oldValue { touched(); offered = nil } } }
    /// 这个服务商另外要的几格（neededFields）填了什么。
    public var fields: [String: String] { didSet { if fields != oldValue { touched() } } }
    public var key = "" { didSet { if key != oldValue, !clearing { touched() } } }
    /// 用哪个模型：choices 里的编号，或者服务商自己的模型名。nil 是用它先推荐的那个（见 needsModel）。
    public var model: String? { didSet { if model != oldValue { touched() } } }

    public private(set) var phase = Phase.idle
    /// 刚才测试通过的结果：存好以后 phase 就回到 idle 了，要写“连接成功，0.6 秒”还得看它。改了什么、重新测，就没了。
    public private(set) var passed: CheckResult?
    /// 刚才没通过的原因：没通过也要存、又没存上的时候，phase 说的是没存上，这一条还在。改了什么、重新测，就没了。
    private(set) var wrong: Trouble?
    /// 刚才没通过的代号。有几样开一个开关就好，用得着它。
    public private(set) var code: SettingsCode?
    /// 服务商说它有哪些模型；还没问是 nil。
    public private(set) var offered: [RemoteModel]?
    /// phase 说的是问它有哪些模型，不是测试。改了什么就不算了。
    public private(set) var listing = false
    /// phase 说的是没存上，不是测试没通过：再试就是再存一次。
    public private(set) var unsaved = false

    @ObservationIgnored private weak var home: SettingsModel?
    @ObservationIgnored private let service: any SettingsService
    @ObservationIgnored private var trying: Task<Void, Never>?
    @ObservationIgnored private var clearing = false

    init(_ kind: ModelKind, vendor: String?, editing: SettingsStatus.Connection?, in home: SettingsModel, service: any SettingsService) {
        self.kind = kind
        self.editing = editing
        self.home = home
        self.service = service
        self.vendor = editing?.vendor ?? vendor
        name = editing?.name ?? ""
        baseUrl = editing?.baseUrl ?? ""
        fields = editing?.fields ?? home.status?.connections.first { $0.vendor == vendor && vendor != "compatible" }?.fields ?? [:]
    }

    /// 自己填地址的那种。
    public var isCompatible: Bool { vendor == "compatible" }

    private var status: SettingsStatus? { home?.status }
    private var about: SettingsStatus.Vendor? { status?.vendor(vendor) }

    /// 要去试、去存的那个模型。他写的是个新名字，或者还没得挑，是 nil。
    public var choice: SettingsStatus.Choice? {
        guard let model else { return suggested }
        return status?.choices[kind].first { $0.id == model }
    }
    /// 没挑的时候用哪个：服务商先推荐的，没有就用它的头一个。
    private var suggested: SettingsStatus.Choice? {
        guard let all = status?.choices[kind] else { return nil }
        if isCompatible { return all.first { $0.connection == editing?.id } }
        let own = all.filter { $0.vendor == vendor }
        return own.first { $0.id == about?.pick } ?? own.first { !$0.mine } ?? own.first
    }
    /// 这个服务商没有现成的模型：要他写一个名字，或者从 listModels 问来的里面挑，放进 model。
    public var needsModel: Bool { vendor != nil && suggested == nil }
    /// 送过去的模型名。
    private var modelName: String? { choice?.model ?? model?.trimmed }

    /// 除了密钥，这个服务商这一种用法还要填哪几格。没有的是空的。
    public var neededFields: [SettingsStatus.Vendor.Field] { about?.fields.filter { $0.kinds.contains(kind) } ?? [] }

    /// 填够了没有：能试、能存。
    public var ready: Bool {
        guard vendor != nil, modelName != nil, !isCompatible || baseUrl.trimmed != nil, neededFields.allSatisfy({ fields[$0.id]?.trimmed != nil }) else { return false }
        return key.trimmed != nil || editing?.hasKey == true || connected?.hasKey == true || about?.keyRequired == false
    }

    /// 去哪儿拿它的密钥。
    public var keyUrl: URL? { about?.keyUrl.flatMap(URL.init) }

    /// 能去问它有哪些模型了：地址填了，密钥有了（或者用不着）。
    public var canList: Bool { vendor != nil && (isCompatible ? baseUrl.trimmed != nil : key.trimmed != nil || connected?.hasKey == true) && !phase.isBusy }

    /// 这个服务商以前添加过：密钥可以不填，还用存着的那把。
    public var connected: SettingsStatus.Connection? {
        editing ?? (isCompatible ? nil : status?.connections.first { $0.vendor == vendor && $0.hasKey })
    }

    private var draft: ConnectionDraft {
        // 只送改过的几格；清空了的送一个空的过去，就是不要了
        let before = connected?.fields ?? [:], fields = fields.mapValues { $0.trimmed ?? "" }.filter { $0.value != before[$0.key] ?? "" }
        return ConnectionDraft(connection: editing?.id, vendor: editing == nil ? vendor : nil, name: isCompatible ? name.trimmed : nil, baseUrl: isCompatible ? baseUrl.trimmed : nil,
                               fields: fields.isEmpty ? nil : fields, key: key.trimmed)
    }

    /// 是哪个服务商，写进句子里用。自己填地址、还没起名字的是 nil。
    var who: String? { isCompatible ? name.trimmed : about?.name }

    // MARK: 试、存、取消

    /// 真的连一次试试。会花一点点钱；过程和结果都在 phase 里，随时能 cancel。passed：通过了接着做什么。
    public func tryOut(passed: @escaping @MainActor () -> Void = {}) {
        guard let modelName else { return }
        run { me in if await me.check(modelName) { passed() } }
    }

    /// 测试通过就存。done 拿到存好的服务商和该写进设置里的编号；没通过、没存上就不叫，原因在 phase 里。
    public func tryAndSave(done: @escaping @MainActor (SettingsStatus.Connection, _ choice: String?) -> Void) {
        guard let modelName else { return }
        run { me in if await me.check(modelName) { await me.store(done) } }
    }

    /// 不试，直接存。没存上的，原因在 phase 里，另外叫一声 failed。
    public func save(failed: @escaping @MainActor () -> Void = {}, done: @escaping @MainActor (SettingsStatus.Connection, _ choice: String?) -> Void) {
        run { me in
            await me.store(done)
            if case .failed = me.phase { failed() }
        }
    }

    /// 存之前先问那头：存下以后会是什么样。还什么都没写，密钥只在 key 里；agreed 说行才接着存，说不行就停在这儿，填的都还在。
    func save(if agreed: @escaping @MainActor (SettingsStatus) -> Bool, done: @escaping @MainActor (SettingsStatus.Connection, _ choice: String?) -> Void) {
        run { me in
            me.phase = .saving
            do {
                let draft = me.draft
                guard let after = try await me.home?.asking({ try await $0.preview(draft) }) else { return }
                try Task.checkCancellation()
                guard agreed(after) else { return me.phase = .idle }
            } catch {
                me.unsaved = true
                return me.fail(error)
            }
            await me.store(done)
        }
    }

    /// 问服务商有哪些模型。不花钱。
    public func listModels() {
        run { me in
            (me.phase, me.wrong, me.listing, me.unsaved) = (.trying([]), nil, true, false)
            do {
                let (draft, home) = (me.draft, me.home)
                me.offered = try await home?.asking { try await $0.models(of: draft) }
                me.phase = .idle
            } catch { me.fail(error) }
        }
    }

    public func cancel() {
        trying?.cancel()
        trying = nil
        if phase.isBusy { phase = .idle }
    }

    /// 不接了，或者窗口关了：停下，把密钥清掉。
    public func forget() {
        cancel()
        clearKey()
    }

    private func check(_ model: String) async -> Bool {
        phase = .trying([])
        (passed, wrong, code, listing, unsaved) = (nil, nil, nil, false, false)
        do {
            let result = try await service.check(draft, kind: kind, model: model) { [weak self] step in
                if let self, case .trying(let steps) = self.phase { self.phase = .trying(steps + [step]) }
            }
            try Task.checkCancellation()
            let why = result.ok ? nil : meaning(result.code ?? .unknown)
            wrong = why.map { Trouble($0, who: who, own: isCompatible, proxied: proxied) }
            phase = wrong.map(Phase.failed) ?? .passed(result)
            (passed, code) = (result.ok ? result : nil, why)
            return result.ok
        } catch {
            fail(error)
            return false
        }
    }

    private func store(_ done: @MainActor (SettingsStatus.Connection, String?) -> Void) async {
        guard let home else { return }
        (phase, listing, unsaved) = (.saving, false, false)
        do {
            let saved = try await home.save(draft, kind: kind, model: choice?.id ?? modelName, label: nil)
            clearKey()
            phase = .idle
            done(saved.connection, saved.choice)
        } catch {
            unsaved = true
            fail(error)
        }
    }

    private func fail(_ error: any Error) {
        var error = error
        if case SettingsClient.Failure.refused(let said, let message, let path) = error {
            let why = meaning(said)
            (code, error) = (why, SettingsClient.Failure.refused(why, message: message, path: path))
        }
        if error is CancellationError || Task.isCancelled { return phase = .idle }
        let trouble = Trouble(error, who: who, own: isCompatible, proxied: proxied)
        phase = .failed(trouble)
        if !unsaved { wrong = trouble }
    }

    private var proxied: Bool { status?.settings.systemProxy.using == true }

    /// 自己填地址的，没填密钥也能去试：那边说密钥不对，其实是它要密钥。
    private func meaning(_ code: SettingsCode) -> SettingsCode { code == .badKey && isCompatible && key.trimmed == nil && connected?.hasKey != true ? .noKey : code }

    private func run(_ work: @escaping @MainActor (Connecting) async -> Void) {
        trying?.cancel()
        trying = Task { [weak self] in if let self { await work(self) } }
    }

    /// 改过了，刚才的结果就不算了。
    private func touched() {
        trying?.cancel()
        trying = nil
        phase = .idle
        (passed, wrong, code, listing, unsaved) = (nil, nil, nil, false, false)
    }

    private func startOver() {
        (name, baseUrl, fields, model, offered) = ("", "", connected?.fields ?? [:], nil, nil)
        clearKey()
        touched()
    }

    private func clearKey() {
        clearing = true
        key = ""
        clearing = false
    }
}

extension Connecting.Phase {
    public var isBusy: Bool {
        switch self {
        case .trying, .saving: true
        case .idle, .passed, .failed: false
        }
    }
}

extension String {
    /// 去掉两头的空白和换行；什么都不剩是 nil。
    var trimmed: String? {
        let text = trimmingCharacters(in: .whitespacesAndNewlines)
        return text.isEmpty ? nil : text
    }
}
