import AppCore
import Observation

/// “想”这一步：接一家看得懂屏幕的模型。已经接好的，列出来点一下就过。
@MainActor
@Observable
package final class Thinking {
    package let model: SettingsModel
    /// 正在接的。现状还没问到时是 nil。
    package private(set) var joining: Joining?
    /// 有接好的：列出来，点一下就过。
    package private(set) var listing = false
    /// 刚挑了另一家，还没写进设置。
    package private(set) var switching = false
    /// 这扇窗里测试通过的。
    private var tested: Set<String> = []

    /// 接通了、换了一家：告诉引导，好让左边亮起来，以前点过的头也不算了。
    @ObservationIgnored var connected: () -> Void = {}

    @ObservationIgnored private let doors: Doors

    init(_ model: SettingsModel, _ doors: Doors) {
        self.model = model
        self.doors = doors
    }

    /// 走到这一步，或者现状问到了。
    func enter() {
        guard joining == nil, model.status != nil else { return }
        listing = !held.isEmpty
        joining = Joining(.model, in: model, doors, use: { [weak self, model] choice in
            // 测试通过才会走到这儿
            self?.tested.insert(choice)
            if model.status?.roles.hands.using == choice { return true }
            return await model.apply([.screenProfile(choice)])
        }, connected: { [weak self] in self?.connected() })
    }

    func leave() {
        joining?.forget()
        joining = nil
    }

    // MARK: 已经接好的

    /// 每一家出一个：正在用的就是它，别的先推荐哪个就是哪个。
    package var held: [SettingsStatus.Choice] {
        guard let status = model.status else { return [] }
        let usable = status.choices.model.filter(\.ready), now = status.roles.hands.using
        return usable.map(\.connection).uniqued().compactMap { connection in
            let own = usable.filter { $0.connection == connection }
            return own.first { $0.id == now } ?? own.first { $0.id == status.vendor($0.vendor)?.pick } ?? own.first
        }
    }

    /// 现在用的是哪个。用着的那个已经用不了了，就是 nil，等他挑。
    package var using: String? { model.status.flatMap { status in held.first { $0.id == status.roles.hands.using }?.id } }

    /// 正在用的这个测试通过了。只是存着密钥的不算：密钥现在还管不管用，没测过不知道。
    package var proven: Bool { using.map(tested.contains) ?? false }

    /// 环境变量定死的，这里换不了。
    package var fixed: Bool { model.status?.roles.hands.from == .env }

    package func use(_ id: String) {
        guard id != using, !fixed else { return }
        switching = true
        // 等写进去再放行：下面那句“会发给谁”要跟着换过来，他点头点的才是这一家
        model.start { [weak self] model in
            await model.apply([.screenProfile(id)])
            self?.switching = false
            self?.connected()
        }
    }

    /// 不用接好的，另接一家；back 是又回来。
    package func another(_ yes: Bool) { listing = !yes }

    /// 能往下走了：接通了一家，或者列着的里面挑好了。
    package var settled: Bool { joining?.done != nil || listing && using != nil && !switching }
}
