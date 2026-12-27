import Foundation

/// 应用包里和用户目录里各样东西的位置。
public struct AppPaths: Sendable {
    /// 应用包里的 Contents
    public let contents: URL
    public let home: URL
    /// 产品的名字，也是“资源库”里各个目录的名字。
    public let name: String

    public init(contents: URL, home: URL, name: String) {
        self.contents = contents
        self.home = home
        self.name = name
    }

    public var app: URL { contents.deletingLastPathComponent() }

    // 子进程放 Helpers，不放 MacOS：放在 MacOS 里的程序会把整个应用当成自己的包，读到的是启动器的名片
    public var node: URL { contents.appendingPathComponent("Helpers/node") }
    public var shell: URL { contents.appendingPathComponent("Helpers/hammock-shell") }
    public var audio: URL { contents.appendingPathComponent("Helpers/hammock-audio") }
    public var driver: URL { contents.appendingPathComponent("Helpers/Hammock Driver.app/Contents/MacOS/hammock-driver") }
    public var entry: URL { contents.appendingPathComponent("Resources/app/host/entry.mjs") }
    public var settings: URL { contents.appendingPathComponent("Resources/app/host/settings.mjs") }
    public var host: URL { contents.appendingPathComponent("Resources/host/app/main.mjs") }
    /// 点击精度测试那一页。
    public var aim: URL { contents.appendingPathComponent("Resources/host/http/aim/aim.html") }
    public var product: URL { contents.appendingPathComponent("Resources/packaging/product.json") }
    /// 缺了哪个都不行。
    public var required: [URL] { [node, entry, settings, host, aim, product, driver, shell, audio] }

    public var logs: URL { home.appendingPathComponent("Library/Logs/\(name)") }
    public var logFile: URL { logs.appendingPathComponent("\(name.lowercased()).log") }
    public var lockFile: URL { lockFile(of: name) }
    /// 引导走到哪儿了。
    public var firstRun: URL { support(name).appendingPathComponent("first-run.json") }
    /// 上一次看有没有新版本是什么时候、看见了什么。
    public var updates: URL { support(name).appendingPathComponent("updates.json") }

    /// 叫这个名字的那一份，锁在哪儿。
    public func lockFile(of name: String) -> URL { support(name).appendingPathComponent("app.lock") }
    private func support(_ name: String) -> URL { home.appendingPathComponent("Library/Application Support/\(name)") }

    /// 设置和密钥的目录。启动器只看里面的文件在不在，从不打开。
    public func config(environment: [String: String]) -> URL {
        if let dir = environment["HAMMOCK_CONFIG_DIR"], !dir.isEmpty { return URL(fileURLWithPath: dir) }
        return home.appendingPathComponent(".config/hammock")
    }
}

public enum HostLaunch {
    private static let system: Set<String> = ["HOME", "USER", "LOGNAME", "PATH", "SHELL", "TMPDIR", "LANG", "__CF_USER_TEXT_ENCODING"]
    private static let preferences: Set<String> = [
        "HAMMOCK_CONFIG_DIR", "HAMMOCK_SCREEN_PROFILE", "HAMMOCK_SCREEN_CAREFUL", "HAMMOCK_SCREEN_STANDBY",
        "HAMMOCK_VOICE_PROFILE", "HAMMOCK_VOICE_LOCALE", "HAMMOCK_KEEP_AWAKE", "HAMMOCK_SEARCH_URL", "HAMMOCK_PORT",
    ]
    private static let nodeFlags = ["--no-warnings", "--disable-sigusr1"] // 后一个：不许谁发个信号就打开调试口

    /// 外面带进来的环境变量，只放行列明的：别的里面有能让主机去跑别处的代码、把听到的话写到别处的。
    public static func inherited(_ base: [String: String]) -> [String: String] {
        base.filter { name, _ in system.contains(name) || name.hasPrefix("LC_") || preferences.contains(name) }
    }

    /// 主机的环境变量。命令行起应用时带进来的可以盖掉缺省值，但位置、“权限记在谁名下”和系统的代理不让改。
    /// hidden：上一个主机没了的时候胶囊藏着，这一个接着藏。
    public static func environment(base: [String: String], paths: AppPaths, product: Product, proxy: SystemProxy, port: Int?, hidden: Listening? = nil) -> [String: String] {
        var env = inherited(base)
        env.merge(["HAMMOCK_TRACE_WORDS": "0"]) { given, _ in given }
        for name in SystemProxy.names { env[name] = proxy.environment[name] }
        env["HAMMOCK_PORT"] = port.map(String.init)
        env["HAMMOCK_CAPSULE_HIDDEN"] = hidden?.rawValue
        env["HAMMOCK_DRIVER_IN_PLACE"] = product.driverInPlace ? "1" : nil
        env.merge([
            "HAMMOCK_PRODUCT_NAME": product.name,
            "HAMMOCK_HELPER_PATH": paths.driver.path,
            "HAMMOCK_SHELL_PATH": paths.shell.path,
            "HAMMOCK_AUDIO_PATH": paths.audio.path,
            // 音频进程缺省会让自己单独负责（开发时不想记在终端头上）。在应用里要反过来：记在 Hammock 头上，只问一次
            "HAMMOCK_AUDIO_INHERIT_IDENTITY": "1",
        ]) { _, ours in ours }
        return env
    }

    /// proxy 每次起都现问（SystemProxy.current()）：换个网络它就变了。
    public static func command(base: [String: String], paths: AppPaths, product: Product, proxy: SystemProxy, port: Int, hidden: Listening? = nil) -> HostCommand {
        run(paths.entry, base: base, paths: paths, product: product, proxy: proxy, port: port, hidden: hidden)
    }

    /// 设置命令（SettingsClient）。环境和主机的一样：它要答得出“现在实际用的是谁、是不是被环境变量定死了”。
    public static func settingsCommand(base: [String: String], paths: AppPaths, product: Product, proxy: SystemProxy) -> HostCommand {
        run(paths.settings, base: base, paths: paths, product: product, proxy: proxy, port: nil)
    }

    private static func run(_ script: URL, base: [String: String], paths: AppPaths, product: Product, proxy: SystemProxy, port: Int?, hidden: Listening? = nil) -> HostCommand {
        HostCommand(executable: paths.node.path, arguments: nodeFlags + [script.path],
                    environment: environment(base: base, paths: paths, product: product, proxy: proxy, port: port, hidden: hidden), workingDirectory: paths.home.path)
    }

    /// 从哪个端口开始找。
    public static func basePort(environment: [String: String]) -> Int {
        environment["HAMMOCK_PORT"].flatMap(Int.init).flatMap { (1024...65535).contains($0) ? $0 : nil } ?? PortPicker.defaultPort
    }
}
