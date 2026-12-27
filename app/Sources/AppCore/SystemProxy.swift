import CFNetwork
import Foundation

/// 系统设置里的代理。启动器只读出来，带给主机和设置命令；用不用由那边照 systemProxy 定（docs/dev/product-contract.md 第 5 节）。
public enum SystemProxy: Equatable, Sendable {
    /// 没设。
    case none
    /// 手动填的。bypass：不走代理的地方，系统设置里怎么写就怎么带，host/core/net.mjs 认得。
    case manual(url: String, bypass: [String])
    /// 自动配置脚本、自动发现：走哪儿要跑一段脚本才知道，这一版不支持，不带。
    case automatic
    /// 设了，但模型服务用不上：只有 SOCKS，或者只管 http 的网页。不带。
    case unsupported

    public static func current() -> SystemProxy { of(CFNetworkCopySystemProxySettings()?.takeRetainedValue() as? [String: Any] ?? [:]) }

    /// 从系统给的那份字典里看出来。几样都开着时，先后和系统自己的一样。
    static func of(_ settings: [String: Any]) -> SystemProxy {
        func on(_ key: CFString) -> Bool { settings[key as String] as? Int == 1 }
        if on(kCFNetworkProxiesProxyAutoConfigEnable) { return .automatic }
        if on(kCFNetworkProxiesHTTPSEnable), let url = url(settings[kCFNetworkProxiesHTTPSProxy as String], port: settings[kCFNetworkProxiesHTTPSPort as String]) {
            let exceptions = settings[kCFNetworkProxiesExceptionsList as String] as? [String] ?? []
            return .manual(url: url, bypass: exceptions.map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty })
        }
        if on(kCFNetworkProxiesProxyAutoDiscoveryEnable) { return .automatic }
        return [kCFNetworkProxiesHTTPEnable, kCFNetworkProxiesHTTPSEnable, kCFNetworkProxiesSOCKSEnable].contains(where: on) ? .unsupported : .none
    }

    static let names = ["HAMMOCK_SYSTEM_PROXY", "HAMMOCK_SYSTEM_NO_PROXY"]
    /// 带给主机和设置命令的两个变量。没有能带的是空的。
    var environment: [String: String] {
        guard case .manual(let url, let bypass) = self else { return [:] }
        return [Self.names[0]: url, Self.names[1]: bypass.joined(separator: ",")]
    }

    /// 主机名那一格什么都填得进去，不像主机名的拼不成网址。没写端口的，系统当 80。
    private static func url(_ host: Any?, port: Any?) -> String? {
        guard let host = host as? String, host.wholeMatch(of: /[-._A-Za-z0-9]+|[0-9A-Fa-f:.]+/) != nil else { return nil }
        return "http://\(host.contains(":") ? "[\(host)]" : host):\(port as? Int ?? 80)"
    }
}
