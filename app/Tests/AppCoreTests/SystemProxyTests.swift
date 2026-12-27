import Foundation
import Testing
@testable import AppCore

@Suite("系统的代理")
struct SystemProxyTests {
    private let https: [String: Any] = ["HTTPSEnable": 1, "HTTPSProxy": "proxy.example", "HTTPSPort": 8080]
    private func with(_ more: [String: Any]) -> [String: Any] { https.merging(more) { $1 } }

    /// 中间是系统会给的样子（CFNetworkCopySystemProxySettings），键名照系统的。
    private var rows: [(String, [String: Any], SystemProxy)] { [
        ("什么也没设", [:], .none),
        ("都关着", ["HTTPEnable": 0, "HTTPSEnable": 0, "SOCKSEnable": 0, "ProxyAutoConfigEnable": 0, "ExceptionsList": ["*.local"]], .none),
        ("填过又关了", with(["HTTPSEnable": 0]), .none),
        ("手动", https, .manual(url: "http://proxy.example:8080", bypass: [])),
        ("别的也开着，用管 https 的那个", with(["HTTPEnable": 1, "HTTPProxy": "other.example", "HTTPPort": 1, "SOCKSEnable": 1, "SOCKSProxy": "other.example"]), .manual(url: "http://proxy.example:8080", bypass: [])),
        ("没写端口，系统当 80", with(["HTTPSPort": NSNull()]), .manual(url: "http://proxy.example:80", bypass: [])),
        ("IPv6", with(["HTTPSProxy": "fd00::1"]), .manual(url: "http://[fd00::1]:8080", bypass: [])),
        ("自动配置脚本", ["ProxyAutoConfigEnable": 1, "ProxyAutoConfigURLString": "http://pac.example/x.pac"], .automatic),
        ("脚本和手动的都开着，系统先看脚本", with(["ProxyAutoConfigEnable": 1, "ProxyAutoConfigURLString": "http://pac.example/x.pac"]), .automatic),
        ("自动发现", ["ProxyAutoDiscoveryEnable": 1], .automatic),
        ("自动发现，可是手动填了，系统用手动的", with(["ProxyAutoDiscoveryEnable": 1]), .manual(url: "http://proxy.example:8080", bypass: [])),
        ("只有 SOCKS", ["SOCKSEnable": 1, "SOCKSProxy": "proxy.example", "SOCKSPort": 1080], .unsupported),
        ("只管 http", ["HTTPEnable": 1, "HTTPProxy": "proxy.example", "HTTPPort": 8080], .unsupported),
        ("开着，没填地址", ["HTTPSEnable": 1], .unsupported),
        ("主机名那一格填了网址", with(["HTTPSProxy": "http://proxy.example"]), .unsupported),
        ("主机名里有换行", with(["HTTPSProxy": "proxy.example\nx"]), .unsupported),
    ] }

    @Test func readsWhatTheSystemSays() {
        for (what, settings, proxy) in rows { #expect(SystemProxy.of(settings) == proxy, "\(what)") }
    }

    /// 不走代理的那些地方照原样带：怎么认是 host/core/net.mjs 的事。
    @Test func passesTheExceptionsOnAsTheyAreWritten() {
        let written = ["*.local", "169.254/16", ".corp.example", "10.1.*", "fe80::/10"]
        #expect(SystemProxy.of(with(["ExceptionsList": [" a.example ", "", "  "] + written])) == .manual(url: "http://proxy.example:8080", bypass: ["a.example"] + written))
    }

    /// 只看问得出来，不管这台电脑现在设成什么样。
    @Test func asksTheRealSystemWithoutTrouble() { _ = SystemProxy.current() }
}
