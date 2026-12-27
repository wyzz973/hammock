import AppCore
import Observation

/// 带他去系统设置里给一样权限：打开那一页，旁边浮一条告诉他怎么做；给了，打个勾，把原来的窗口带回来。
///
/// 引导和设置窗口用的是同一个。给没给由那扇窗自己隔一会儿问一次，问到了叫 given。
@MainActor
@Observable
package final class Granting {
    /// 去给哪一样了。给了、不陪了是 nil；只是收了浮条的还算。
    package private(set) var permission: Permission?
    package private(set) var tray: TrayGuide?

    @ObservationIgnored private let outside: Outside
    @ObservationIgnored private let doors: Doors
    /// 把原来的窗口带到最前面。
    @ObservationIgnored var front: () -> Void = {}

    init(_ outside: Outside, _ doors: Doors) {
        self.outside = outside
        self.doors = doors
    }

    /// now：现在给了没有。只给了几个应用的，要先拿掉再加一次。
    package func open(_ permission: Permission, now: Permissions?) {
        outside.openPage(permission)
        if tray != nil, permission == self.permission { return } // 还陪着呢，那一页又到最前面来就行
        tray?.close()
        self.permission = permission
        let name = outside.product.name
        let way: TrayScene.Way = permission == .microphone ? .toggle : outside.page(permission).takesDrops ? .drag : .steps(Self.steps(name, again: now?.control == .some))
        tray = TrayGuide(TrayScene(permission, way, name: name, app: doors.app), doors) { [weak self] returning in
            self?.tray = nil
            if returning { self?.front() }
        }
    }

    /// 那一页不收拖动的，一步一步怎么做。again：只给了几个应用，先移除再加一次，才选得到全部。
    package static func steps(_ name: String, again: Bool) -> [String] {
        (again ? ["选中 \(name)，点按“−”"] : []) + ["点按“+”，选择 \(name)", "选择“绕过系统保护”", "用触控 ID 或密码确认"]
    }

    /// 给了：浮条打个勾收掉，再把原来的窗口带回来。他自己去给的、没人陪着的，什么也不做。
    package func given() async {
        guard let one = permission else { return }
        await tray?.finish()
        guard one == permission, !Task.isCancelled else { return } // 打着勾的时候他走开了
        (permission, tray) = (nil, nil)
        front()
    }

    /// 不陪了：换了一屏、关了窗。
    package func close() {
        tray?.close()
        (permission, tray) = (nil, nil)
    }
}

extension Permissions {
    /// 这一样给够了没有。控制电脑只给了几个应用的不算。
    func has(_ permission: Permission) -> Bool {
        switch permission {
        case .microphone: mic == .granted
        case .screenRecording: screenRecording
        case .control: control == .all
        }
    }
}
