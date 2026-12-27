import AppCore
import Foundation
import Observation

/// 接一家：挑、填密钥、真的连一次试试，通了就存下来用上。模型和语音里的几家都走这一段。
@MainActor
@Observable
package final class Joining {
    /// 平铺的最后一块：别的几家，和自己填地址的，在小窗里接。
    package static let others = "compatible"

    package let kind: ModelKind
    /// 平铺里挑中的那一家。
    package let page: Connecting
    /// 从“其他”里接的，开着小窗。
    package private(set) var sheet: Connecting?
    /// 接通了，也存下来用上了。chosen 是哪一块，result 是试的结果。
    package private(set) var done: Done?
    /// 试通了，可是没存进设置。
    package private(set) var unsaved: Trouble?
    private var using = false

    package struct Done: Equatable {
        package var chosen: String?
        /// 接的是谁，给人看的名字。
        package var name: String
        package var result: CheckResult
    }

    @ObservationIgnored private let model: SettingsModel
    var status: SettingsStatus? { model.status }
    /// 存好以后，把编号写进设置里归它管的那一项。回有没有写成。
    @ObservationIgnored private let use: (_ choice: String) async -> Bool
    @ObservationIgnored private let connected: () -> Void
    @ObservationIgnored private let doors: Doors

    init(_ kind: ModelKind, in model: SettingsModel, _ doors: Doors, use: @escaping (_ choice: String) async -> Bool, connected: @escaping () -> Void = {}) {
        self.kind = kind
        self.model = model
        self.doors = doors
        self.use = use
        self.connected = connected
        let status = model.status, now = kind == .model ? status?.roles.hands.using : status?.speaking?.id
        let flat = Self.flat(kind, status).map(\.id)
        let first = status?.choices[kind].first { $0.id == now }?.vendor
        page = model.connecting(kind, to: flat.contains { $0 == first } ? first : flat.first)
    }

    // MARK: 有哪几家

    /// 平铺的几家，不含“其他”。
    package var flat: [SettingsStatus.Vendor] { Self.flat(kind, model.status) }

    private static func flat(_ kind: ModelKind, _ status: SettingsStatus?) -> [SettingsStatus.Vendor] {
        guard let status else { return [] }
        if kind == .model { return status.vendors.filter { $0.kinds.contains(.model) && $0.pick != nil } }
        return status.choices[kind].filter { !$0.more }.compactMap(\.vendor).uniqued().compactMap(status.vendor)
    }

    /// 收在“其他”里的。自己填地址的排在头一个。
    package var rest: [SettingsStatus.Vendor] {
        guard let status = model.status else { return [] }
        let flat = flat.map(\.id), known = status.vendors.filter { vendor in
            guard vendor.id != Self.others, vendor.kinds.contains(kind), !flat.contains(vendor.id) else { return false }
            return kind == .model || status.choices[kind].contains { $0.vendor == vendor.id }
        }
        return status.vendors.filter { $0.id == Self.others } + known
    }

    /// 连上以后什么会发给谁。
    package func sends(_ page: Connecting) -> String {
        let to = page.isCompatible ? "此服务" : status?.vendor(page.vendor)?.name ?? "服务商"
        // 有的服务商还收一份屏幕上的名称，人名才听得准；是不是这一家，存好了才知道
        let names = done != nil && status?.sees.contains { $0.what == .names } == true
        return switch kind {
        case .model: "屏幕内容和指令会发送给 \(to)".snug
        case .ear: "音频\(names ? "和屏幕上的部分名称" : "")会发送给 \(to)".snug
        case .live: "聆听期间，音频持续发送给 \(to) 并计费".snug
        }
    }

    /// 用这个服务商之前要知道的，比如内容拿去做什么。
    package func remark(_ page: Connecting) -> String? { page.isCompatible ? nil : status?.vendor(page.vendor)?.remark }

    // MARK: 他做的

    package var chosen: String? { sheet == nil ? done?.chosen ?? page.vendor : Self.others }

    package func choose(_ id: String) {
        (done, unsaved) = (nil, nil)
        if id == Self.others { sheet = model.connecting(kind, to: Self.others) } else { page.vendor = id }
    }

    /// 正在接的那一家：开着小窗就是小窗里的。
    package var now: Connecting { sheet ?? page }
    package var busy: Bool { now.phase.isBusy || using }
    package var trouble: Trouble? {
        if case .failed(let trouble) = now.phase { return trouble.inGuide(fix: remedy != nil) }
        return unsaved?.inGuide()
    }

    /// 试一次，通了就存、就用上。
    package func go() {
        let it = now, chosen = chosen
        unsaved = nil
        it.tryAndSave { [weak self] _, choice in
            guard let self, let choice, let result = it.passed else { return }
            using = true
            model.start { [weak self] model in
                guard let self else { return }
                let kept = await use(choice)
                using = false
                guard kept else { return unsaved = model.complaint ?? Trouble(.notSaved) }
                let name = model.status.flatMap { status in status.choice(choice).map(status.maker) } ?? "服务商"
                (done, sheet) = (Done(chosen: chosen, name: name, result: result), nil)
                connected()
            }
        }
    }

    package func cancel() { now.cancel() }

    /// 连不上、证书不认，多半打开一个开关就好了：替他打开再试。没有这样的开关是 nil。
    package var remedy: (title: String, change: SettingsChange)? {
        guard case .failed = now.phase else { return nil }
        return model.status?.remedy(for: now.code, proxy: doors.proxy(), here: now.isHere)
    }

    /// 坏了的那个文件，在访达里指给他看。
    func reveal(_ files: [URL]) { doors.reveal(files) }

    package func goAgain(with change: SettingsChange) {
        using = true
        model.start { [weak self] model in
            let changed = await model.apply([change])
            self?.using = false
            guard let self else { return }
            // 刚才没连上的也可能是“获取列表”，那时候模型还没挑
            if !changed { unsaved = model.complaint ?? Trouble(.notSaved) } else if now.ready { go() } else { now.listModels() }
        }
    }

    package func closeSheet() {
        sheet?.forget()
        (sheet, unsaved) = (nil, nil)
    }

    /// 走了、关窗了：停下，密钥清掉。
    package func forget() {
        page.forget()
        closeSheet()
    }
}
