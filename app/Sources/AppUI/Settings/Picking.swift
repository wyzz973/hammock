import AppCore
import Foundation
import Observation

/// 挑哪个模型、哪个语音服务商。模型页和语音页的几处都走这里：还没添加的先添加；换了以后会多发给谁的，先问一句，他点了头才写下来。
@MainActor
@Observable
package final class Picking {
    /// 弹着的小窗，同一时刻只有一个。
    package enum Slip {
        /// 服务商一行一个列出来，挑一个。
        case offers(ModelKind)
        case connecting(Connecting)
        case leaving(Leaving)
    }

    /// 挑给谁。语音识别和实时语音是同一个位子。
    package enum Seat: Hashable { case hands, careful, standby, voice }

    /// 会多发给谁，等他点头。
    package struct Leaving: Equatable {
        /// 多出来的，一样一行。
        var flows: [Wording.Flow]

        var who: String { Wording.names(flows.map(\.to)) }
    }

    /// 开着窗的这会儿测过的几个服务商怎么样，没测过的不在里面。现状里没有这一样，也不存：密钥对不对，只有测了才知道。
    enum Tried: Equatable {
        case good, bad(Trouble)
        /// 新填的、没测就存下的：说不出怎么样，以前报的错也不算它的。
        case untried
    }

    package private(set) var slip: Slip?
    /// 连接编号 → 怎么样。
    private(set) var tried: [String: Tried] = [:]

    private let model: SettingsModel
    /// 添加好以后给谁用；nil 是先添加着。
    @ObservationIgnored private var goal: Seat?
    /// 从列表里点进来的，不添加了就退回列表。
    @ObservationIgnored private var from: ModelKind?
    /// 上一次用的语音识别、实时语音：在几种之间换来换去，不用重新挑。
    @ObservationIgnored private var last: [ModelKind: String] = [:]
    /// 填好了、等他点头才存的那一个，和它刚才测得怎么样。密钥还只在它手里。
    @ObservationIgnored private var unsaved: (filling: Connecting, tried: Tried?)?

    init(_ model: SettingsModel) { self.model = model }

    // MARK: 挑

    /// 用这一个。没密钥、少填一格的，先弹出添加的小窗，添加好了再换。
    package func pick(_ id: String, for seat: Seat) {
        guard let status = model.status, let choice = status.choice(id) else { return }
        guard choice.ready, let kind = status.kind(of: id) else {
            let filling = watch(model.connecting(status.kind(of: id) ?? .model, to: choice.vendor))
            filling.model = id
            (goal, from) = (seat, offered)
            slip = .connecting(filling)
            return
        }
        if seat == .voice { last[kind] = id }
        put(id, for: seat)
    }

    /// 不用视觉模型、备用模型，或者关掉语音。
    func none(for seat: Seat) { put("off", for: seat) }

    /// 换成语音识别，或者换成实时语音。以前用过、现在能用的那个接着用；语音识别没有就用本机识别，实时语音没有就请他挑一个服务商。
    func talk(by kind: ModelKind) {
        guard let status = model.status, status.voice.mode != (kind == .ear ? .ear : .live) else { return }
        let able = status.choices[kind].filter(\.ready).map(\.id)
        if let id = last[kind].flatMap({ able.contains($0) ? $0 : nil }) ?? (kind == .ear ? SettingsStatus.onDevice : able.first) { pick(id, for: .voice) } else { list(kind) }
    }

    private func put(_ id: String, for seat: Seat) {
        guard let status = model.status else { return }
        if seat == .voice, let was = status.voice.value ?? status.voice.using, let kind = status.kind(of: was) { last[kind] = was }
        // 头一次选实时语音的，先不出声
        let quiet = seat == .voice && status.kind(of: id) == .live && status.settings.voiceSound.value == nil
        let changes = [seat.put(id)] + (quiet ? [.voiceSound(false)] : [])
        model.start { [self] model in
            do {
                if asks(model.more(try await model.propose(changes))) { return }
                (slip, goal, from) = (nil, nil, nil)
                await model.agree()
            } catch is CancellationError { // 紧接着又想改别的，归那一次管；或者窗口关了
            } catch {
                close()
                model.complain(Trouble(error))
            }
        }
    }

    /// 会多发给谁的，问他一句。没有多的回 false。
    private func asks(_ more: [SettingsStatus.Seen]) -> Bool {
        if !more.isEmpty { slip = .leaving(Leaving(flows: Wording.each(more))) }
        return !more.isEmpty
    }

    /// 他点了头：这才写下来。
    func agree() {
        guard case .leaving = slip else { return }
        slip = nil
        guard let (filling, tried) = unsaved else { return model.start { await $0.agree() } }
        unsaved = nil
        // 没存上的把小窗放回来：填的都还在，原因也写着
        filling.save(failed: { [self] in slip = .connecting(filling) }, done: { [self] in saved($0, $1, tried) })
    }

    /// 不答应：什么都还没写，丢掉就行。
    func takeBack() { if case .leaving = slip { close() } }

    // MARK: 添加服务商

    /// 列出能添加的几个。seat：从哪个模型的选单里点过来的，添加好了就给它用。
    package func list(_ kind: ModelKind, for seat: Seat? = nil) { (slip, goal) = (.offers(kind), seat) }
    private var offered: ModelKind? { if case .offers(let kind) = slip { kind } else { nil } }

    /// 添加这一个。语音的添加好了就用上它；模型的，从谁的选单里点来的就给谁用，不然先放着。
    package func connect(_ vendor: String, _ kind: ModelKind) {
        (goal, from) = (kind == .model ? offered == nil ? nil : goal : .voice, offered)
        slip = .connecting(watch(model.connecting(kind, to: vendor)))
    }

    /// 编辑添加过的，或者给没有密钥的补上。seat：存好以后，挑的那个模型给谁用。
    package func edit(_ connection: SettingsStatus.Connection, _ kind: ModelKind, for seat: Seat? = nil) {
        (goal, from) = (seat, nil)
        slip = .connecting(trying(connection, kind))
    }

    /// 要这个服务商的别的模型：打开它，当场去问它还有哪些；挑好、存下就给 seat 用。
    func more(of connection: SettingsStatus.Connection, for seat: Seat) {
        edit(connection, .model, for: seat)
        guard case .connecting(let filling) = slip else { return }
        // 先摆着现在用的那个
        if let now = seat.using(in: model.status), model.status?.choice(now)?.connection == connection.id { filling.model = now }
        filling.listModels()
    }

    /// 拿添加过的一个来测试，不开小窗。
    func trying(_ connection: SettingsStatus.Connection, _ kind: ModelKind) -> Connecting { watch(model.connecting(kind, editing: connection)) }

    /// 存下添加的这一个，然后照点进来时想的去用它。有了密钥主机自己就会用上的，存之前先问他。
    func save(_ filling: Connecting) {
        // 主模型还没着落，头一个添加的就让它来
        if goal == nil, filling.kind == .model, filling.connected == nil, model.status?.handsReady == false { goal = .hands }
        // 没通过也要存的，那一行写着刚测出的错；没有新东西、也没测的，照先前记下的
        let tried: Tried? = if filling.passed != nil { .good } else if let wrong = filling.wrong { .bad(wrong) } else { filling.isNew ? .untried : nil }
        // 只改了名字的，发给谁没有变，变的是叫法
        guard filling.editing == nil || filling.isChanged else { return filling.save(done: { [self] in saved($0, $1, tried) }) }
        filling.save(if: { [self] next in
            guard asks(model.more(next)) else { return true }
            unsaved = (filling, tried)
            return false
        }, done: { [self] in saved($0, $1, tried) })
    }

    private func saved(_ connection: SettingsStatus.Connection, _ choice: String?, _ result: Tried?) {
        if let result { tried[connection.id] = result }
        guard let seat = goal, let choice, let now = model.status, seat.written(in: now) != choice else { return close() }
        put(choice, for: seat)
    }

    /// 盯着它试得怎么样。界面的 onChange 不行：几步挤在一帧里，它会漏掉最后那次。
    private func watch(_ filling: Connecting) -> Connecting {
        withObservationTracking { _ = filling.phase } onChange: { [weak self, weak filling] in
            Task { @MainActor in // 这一刻还没变完
                guard let self, let filling else { return }
                self.note(self.watch(filling))
            }
        }
        return filling
    }

    /// 拿存着的那把密钥试过了，记下来：列表里那一行要跟着变。正在填的新密钥不算，存下来的才算。
    private func note(_ filling: Connecting) {
        guard let connection = filling.connected?.id, !filling.isChanged else { return }
        switch filling.phase {
        case .passed: tried[connection] = .good
        case .failed(let trouble) where !filling.unsaved: tried[connection] = .bad(trouble)
        case .failed, .idle, .trying, .saving: break
        }
    }

    /// 主机刚报了这个服务商的错：比先前测的新，不再照测的写。
    func outdated(_ connection: String) { tried[connection] = nil }

    /// 不添加了：从列表来的退回列表。
    func back(_ filling: Connecting) {
        filling.forget()
        slip = from.map(Slip.offers)
        from = nil
    }

    /// 小窗收起来。没存的丢掉，填的密钥清掉。
    package func close() {
        if case .connecting(let filling) = slip { filling.forget() }
        unsaved?.filling.forget()
        model.takeBack()
        (slip, unsaved, goal, from) = (nil, nil, nil, nil)
    }

    /// 移除一个服务商。还有谁在用它的，那边会拦下，说一句。
    func remove(_ connection: SettingsStatus.Connection) {
        close()
        model.start { [self] in if await $0.remove(connection: connection.id) { tried[connection.id] = nil } }
    }
}

extension Picking.Seat {
    func put(_ id: String?) -> SettingsChange {
        switch self {
        case .hands: .screenProfile(id)
        case .careful: .screenCarefulProfile(id)
        case .standby: .screenStandbyProfile(id)
        case .voice: .voiceProfile(id)
        }
    }

    /// 现在真的用着的；没有是 nil。
    func using(in status: SettingsStatus?) -> String? {
        switch self {
        case .hands: status?.roles.hands.using
        case .careful: status?.roles.careful.using
        case .standby: status?.roles.standby.using
        case .voice: status?.voice.using
        }
    }

    /// 设置里现在写着的；没写是 nil。
    func written(in status: SettingsStatus) -> String? {
        switch self {
        case .hands: status.roles.hands.value
        case .careful: status.roles.careful.value
        case .standby: status.roles.standby.value
        case .voice: status.voice.value
        }
    }
}

extension SettingsStatus {
    /// 谁在用这些模型：主模型、视觉模型、备用模型、语音。chosen：只算他自己写下来的，这几个不先换掉就移除不了；自动用上的没有了会自己换。
    func users(of models: Set<String>, chosen: Bool = false) -> [String] {
        let seats = [("主模型", roles.hands.using), ("视觉模型", roles.careful.value ?? (chosen ? nil : roles.careful.using)), ("备用模型", roles.standby.value ?? (chosen || carefulCovers ? nil : roles.standby.using)),
                     (voice.mode == .live ? "实时语音" : "语音识别", voice.value ?? (chosen ? nil : voice.using))]
        return seats.filter { $0.1.map(models.contains) == true }.map(\.0)
    }

    /// 这个服务商底下的全部模型。
    func models(of connection: String) -> Set<String> { Set((choices.model + choices.ear + choices.live).filter { $0.connection == connection }.map(\.id)) }
}

extension Connecting {
    /// 填了新密钥，或者换了地址、换了那几格：和存着的已经不是一回事。
    var isChanged: Bool { key.trimmed != nil || baseUrl.trimmed != connected?.baseUrl || fields.compactMapValues(\.trimmed) != connected?.fields ?? [:] }

    /// 存下去的有没测过的东西：新的服务商、新的密钥和地址、新写的模型名称。
    var isNew: Bool { editing == nil || isChanged || model?.trimmed != nil && choice == nil }
}
