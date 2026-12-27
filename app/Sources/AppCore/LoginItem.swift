import ServiceManagement

/// SMAppService 里用得着的三样。测试给假的：真的一登记，就留在用户的登录项里了。
public protocol LoginService {
    var status: SMAppService.Status { get }
    func register() throws
    func unregister() throws
}

extension SMAppService: LoginService {}

/// 登录时打开。开没开由系统记着，我们不另存：用户随时能在系统设置里改。
@MainActor
public struct LoginItem {
    public enum State: Equatable, Sendable {
        case on, off
        /// 他在系统设置里关掉了。我们再登记也没用，只能请他自己去那一页打开（openSystemSettings）。
        case needsApproval
    }

    private let service: any LoginService
    public init(_ service: any LoginService = SMAppService.mainApp) { self.service = service }

    public var state: State {
        switch service.status {
        case .enabled: .on
        case .requiresApproval: .needsApproval
        default: .off // 从来没登记过的，系统有时说“找不到”
        }
    }

    /// 改了以后实际怎么样。系统不答应就抛。
    @discardableResult
    public func set(_ on: Bool) throws -> State {
        do {
            if on { try service.register() } else { try service.unregister() }
        } catch {
            // 本来就是那样，或者他在系统设置里不许，也会报错；结果说得清楚的就不算没改成
            guard on ? state != .off : state == .off else { throw error }
        }
        return state
    }

    public static func openSystemSettings() { SMAppService.openSystemSettingsLoginItems() }
}
