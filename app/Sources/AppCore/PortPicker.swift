import Darwin

/// 给主机挑一个空端口：从缺省的开始往后找。只试着占一下再放开，不去连任何端口。
public enum PortPicker {
    public static let defaultPort = 3951
    /// 3947 是开发时手动起的主机，9229 是 node 的调试端口。
    static let avoided: Set<Int> = [3947, 9229]

    public static func firstFree(from base: Int = defaultPort, tries: Int = 50, isFree: (Int) -> Bool = PortPicker.isFree) -> Int? {
        (base..<(base + tries)).first { $0 <= 65535 && !avoided.contains($0) && isFree($0) }
    }

    /// 本机地址和“所有地址”都要试：别人听在所有地址上时，系统仍允许我们单独占住 127.0.0.1，
    /// 那样会把别人本机的连接抢过来。
    public static func isFree(_ port: Int) -> Bool {
        canBind4(port, INADDR_LOOPBACK) && canBind4(port, INADDR_ANY) && canBind6(port, in6addr_loopback) && canBind6(port, in6addr_any)
    }

    private static func canBind4(_ port: Int, _ address: in_addr_t) -> Bool {
        var a = sockaddr_in()
        a.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        a.sin_family = sa_family_t(AF_INET)
        a.sin_port = in_port_t(UInt16(port)).bigEndian
        a.sin_addr.s_addr = address.bigEndian
        return canBind(AF_INET, &a, MemoryLayout<sockaddr_in>.size)
    }

    private static func canBind6(_ port: Int, _ address: in6_addr) -> Bool {
        var a = sockaddr_in6()
        a.sin6_len = UInt8(MemoryLayout<sockaddr_in6>.size)
        a.sin6_family = sa_family_t(AF_INET6)
        a.sin6_port = in_port_t(UInt16(port)).bigEndian
        a.sin6_addr = address
        return canBind(AF_INET6, &a, MemoryLayout<sockaddr_in6>.size)
    }

    private static func canBind<T>(_ family: Int32, _ address: inout T, _ size: Int) -> Bool {
        let fd = socket(family, SOCK_STREAM, 0)
        guard fd >= 0 else { return true } // 这台机器没开 IPv6 之类：不算被占
        defer { close(fd) }
        // 和 node 一样带上“可以重用”：刚退出的主机留下的收尾连接不算占用
        var on: Int32 = 1
        setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &on, socklen_t(MemoryLayout<Int32>.size))
        if family == AF_INET6 { setsockopt(fd, IPPROTO_IPV6, IPV6_V6ONLY, &on, socklen_t(MemoryLayout<Int32>.size)) }
        let rc = withUnsafePointer(to: &address) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(fd, $0, socklen_t(size)) } }
        return rc == 0 || (errno != EADDRINUSE && errno != EACCES)
    }
}
