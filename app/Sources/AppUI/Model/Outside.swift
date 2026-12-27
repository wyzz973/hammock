import AppCore
import AppKit

/// 两扇窗都要向外面要的东西。真的从系统来，测试和出图换成假的，所以它们不碰系统、不联网。
/// 只有一扇窗用得着的，放在那扇窗自己的目录里。
@MainActor
public struct Outside {
    public var product: Product
    /// 三样权限现在给了没有；问不到是 nil。
    public var permissions: () async -> Permissions?
    /// 打开一个链接：浏览器，或者系统设置的某一页。
    public var open: (URL) -> Void
    /// 权限页的名字跟着它变。
    public var system: OperatingSystemVersion
    /// 把窗摆到屏幕上。测试里什么也不摆。
    package var present: (RoomWindow) -> Void = { $0.present() }

    public init(product: Product, permissions: @escaping () async -> Permissions?, open: @escaping (URL) -> Void, system: OperatingSystemVersion = ProcessInfo.processInfo.operatingSystemVersion) {
        self.product = product
        self.permissions = permissions
        self.open = open
        self.system = system
    }

    /// 真的。权限起一个短命的自己去问；录屏和控制电脑只有驱动直接从包里起的包才问得准，别的包就当问不到。
    public static func live(_ product: Product) -> Outside {
        Outside(product: product, permissions: {
            guard product.driverInPlace, let me = Bundle.main.executableURL else { return nil }
            let place = Place.of(Bundle.main.bundleURL, home: FileManager.default.homeDirectoryForCurrentUser)
            return await PermissionProbe.run(me, at: place, environment: ProcessInfo.processInfo.environment)
        }, open: { NSWorkspace.shared.open($0) })
    }

    public func page(_ permission: Permission) -> PermissionPage { .of(permission, on: system) }

    /// 打开系统设置里管这一样的那一页。
    public func openPage(_ permission: Permission) { if let url = URL(string: page(permission).link) { open(url) } }
}
