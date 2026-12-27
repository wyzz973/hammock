import ServiceManagement
import Testing
@testable import AppCore

/// 只用假的，不真的登记。
@Suite("登录时打开")
@MainActor
struct LoginItemTests {
    private struct Refused: Error {}
    private final class Fake: LoginService {
        var status: SMAppService.Status
        /// 登记以后成什么样；nil 是登记不上。
        var after: SMAppService.Status?
        var asked: [String] = []
        init(_ status: SMAppService.Status, after: SMAppService.Status? = .enabled) { (self.status, self.after) = (status, after) }

        // 和系统一样：已经登记过的再登记、没登记过的去掉，都报错
        func register() throws {
            asked.append("register")
            guard let after, status != .enabled else { throw Refused() }
            status = after
            if after == .requiresApproval { throw Refused() }
        }
        func unregister() throws {
            asked.append("unregister")
            guard status == .enabled || status == .requiresApproval else { throw Refused() }
            status = .notRegistered
        }
    }

    @Test func saysHowItStands() {
        for (status, state) in [(SMAppService.Status.enabled, LoginItem.State.on), (.requiresApproval, .needsApproval), (.notRegistered, .off), (.notFound, .off)] {
            let fake = Fake(status)
            #expect(LoginItem(fake).state == state && fake.asked.isEmpty, "只看，不动")
        }
    }

    @Test func turnsOnAndOff() throws {
        let fake = Fake(.notFound), item = LoginItem(fake)
        #expect(try item.set(true) == .on && item.set(true) == .on, "本来就开着的再开一次，不算出错")
        #expect(try item.set(false) == .off && item.set(false) == .off)
        #expect(fake.asked == ["register", "register", "unregister", "unregister"])
    }

    /// 他在系统设置里关掉过：登记会报错，可是该做的是请他去那边打开。
    @Test func sendsHimToSystemSettingsWhenHeSaidNo() throws {
        let item = LoginItem(Fake(.notRegistered, after: .requiresApproval))
        #expect(try item.set(true) == .needsApproval)
        #expect(try item.set(false) == .off)
    }

    @Test func passesOnARealRefusal() {
        let item = LoginItem(Fake(.notRegistered, after: nil))
        #expect(throws: Refused.self) { try item.set(true) }
        #expect(item.state == .off)
    }
}
