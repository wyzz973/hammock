import AppCore
import Foundation

/// 真的“检查更新”，看的是这台电脑上临时开的一个小网站，不出这台电脑。
@MainActor
package enum FakeUpdates {
    package enum Site { case latest, newer(String), down }

    /// found：上次看见过的新版本，重开以后还记着的。
    package static func make(_ site: Site = .latest, found: String? = nil) -> Updates {
        let home = FileManager.default.temporaryDirectory.appendingPathComponent("fake-updates-\(UUID().uuidString)"), paths = AppPaths(contents: home.appendingPathComponent("Contents"), home: home, name: "Pond")
        let port = if case .down = site { 1 } else { serve(site) }, repository = "http://127.0.0.1:\(port)/someone/pond"
        write(["repository": repository], to: paths.product)
        if let found {
            let release: [String: Any] = ["version": found, "build": 9, "notes": "", "page": "\(repository)/releases/tag/v\(found)"]
            write(["checkedAt": Date.now.timeIntervalSinceReferenceDate, "found": release], to: paths.updates)
        }
        return Updates(product: Product(info: ["CFBundleName": "Pond", "CFBundleVersion": "7"]), paths: paths, allowed: { true }, note: { _ in })
    }

    private static func write(_ json: [String: Any], to file: URL) {
        try! FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try! JSONSerialization.data(withJSONObject: json).write(to: file)
    }

    /// 不管要什么都回同一份 latest.json。跟着这个进程一起没。
    private static func serve(_ site: Site) -> Int {
        let version = if case .newer(let version) = site { version } else { "1.0.0" }, build = if case .newer = site { 9 } else { 7 }
        let text = #"{"version":"\#(version)","build":\#(build),"minimumSystem":"15.0","notes":"改进语音识别，修复若干问题"}"#
        let reply = Array("HTTP/1.1 200 OK\r\nContent-Length: \(text.utf8.count)\r\nConnection: close\r\n\r\n\(text)".utf8)
        let fd = socket(AF_INET, SOCK_STREAM, 0)
        var address = sockaddr_in(), size = socklen_t(MemoryLayout<sockaddr_in>.size)
        address.sin_len = UInt8(size)
        address.sin_family = sa_family_t(AF_INET)
        address.sin_addr.s_addr = INADDR_LOOPBACK.bigEndian
        let bound = withUnsafeMutablePointer(to: &address) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(fd, $0, size) == 0 && getsockname(fd, $0, &size) == 0 } }
        precondition(bound && listen(fd, 8) == 0)
        Thread.detachNewThread {
            while case let client = accept(fd, nil, nil), client >= 0 {
                var on: Int32 = 1, said = [UInt8](repeating: 0, count: 4096)
                setsockopt(client, SOL_SOCKET, SO_NOSIGPIPE, &on, 4)
                _ = read(client, &said, said.count)
                _ = reply.withUnsafeBytes { Foundation.write(client, $0.baseAddress, $0.count) }
                close(client)
            }
        }
        return Int(in_port_t(bigEndian: address.sin_port))
    }
}
