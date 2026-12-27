import AppKit
import Darwin
import Foundation
import AppUISamples
import Testing
@testable import AppCore
@testable import AppUI

/// 占住一个端口的假程序。
private final class Listener {
    let fd: Int32
    let port: Int

    init?(address: String) {
        let s = socket(AF_INET, SOCK_STREAM, 0)
        var a = sockaddr_in()
        a.sin_family = sa_family_t(AF_INET)
        inet_pton(AF_INET, address, &a.sin_addr)
        var len = socklen_t(MemoryLayout<sockaddr_in>.size)
        let ok = withUnsafeMutablePointer(to: &a) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(s, $0, len) == 0 && listen(s, 1) == 0 && getsockname(s, $0, &len) == 0 }
        }
        guard ok else { close(s); return nil }
        fd = s
        port = Int(UInt16(bigEndian: a.sin_port))
    }
    deinit { close(fd) }
}

@Suite("挑端口")
struct PortPickerTests {
    @Test func aPortSomeoneListensOnIsNotFree() throws {
        let l = try #require(Listener(address: "127.0.0.1"))
        #expect(!PortPicker.isFree(l.port))
    }

    /// 别人听在所有地址上时，系统仍允许我们单独占住 127.0.0.1，那样会把别人本机的连接抢走。
    @Test func aPortTakenOnAllAddressesIsNotFreeEither() throws {
        let l = try #require(Listener(address: "0.0.0.0"))
        #expect(!PortPicker.isFree(l.port))
    }

    @Test func aReleasedPortIsFreeAgain() throws {
        let port = try { try #require(Listener(address: "127.0.0.1")).port }()
        #expect(eventually(1) { PortPicker.isFree(port) })
    }

    @Test func looksUpwardFromTheDefault() {
        #expect(PortPicker.firstFree(from: 3951, isFree: { _ in true }) == 3951)
        #expect(PortPicker.firstFree(from: 3951, isFree: { $0 >= 3954 }) == 3954)
        #expect(PortPicker.firstFree(from: 3951, tries: 3, isFree: { _ in false }) == nil)
        #expect(PortPicker.firstFree(from: 3946, isFree: { $0 != 3946 }) == 3948, "3947 是开发用主机的端口，跳过")
    }
}

@Suite("只开一份")
struct SingleInstanceTests {
    private let mine = SingleInstance.Holder(version: "0.2.0", path: "/Applications/Pond.app")
    private func acquire(_ file: URL) -> SingleInstance? { (try? SingleInstance.acquire(lockFile: file, as: mine)) ?? nil }

    @Test func theSecondOneIsRefusedUntilTheFirstLetsGo() throws {
        let dir = TempDir(), file = dir.url.appendingPathComponent("sub/app.lock")
        var first: SingleInstance? = try SingleInstance.acquire(lockFile: file, as: mine)
        #expect(first != nil)
        #expect(try SingleInstance.acquire(lockFile: file, as: mine) == nil)
        first = nil
        #expect(eventually(1) { acquire(file) != nil })
    }

    @Test func othersCanSeeWhichCopyIsOpen() throws {
        let dir = TempDir(), file = dir.file("app.lock")
        #expect(!SingleInstance.isHeld(file) && SingleInstance.holder(of: file) == nil, "从来没开过")

        var open: SingleInstance? = try SingleInstance.acquire(lockFile: file, as: SingleInstance.Holder(version: "0.1.0-a-longer-one", path: "/somewhere/much/longer/Pond.app"))
        #expect(SingleInstance.isHeld(file))
        #expect(SingleInstance.holder(of: file)?.path == "/somewhere/much/longer/Pond.app")
        #expect(try SingleInstance.acquire(lockFile: file, as: mine) == nil)
        #expect(SingleInstance.holder(of: file)?.version == "0.1.0-a-longer-one", "没抢到锁的，不许动里面写的字")

        withExtendedLifetime(open) {}
        open = nil
        #expect(eventually(1) { !SingleInstance.isHeld(file) }, "人走了锁就放开，文件里的字还在也不算")
        #expect(eventually(1) { acquire(file) != nil })
        #expect(SingleInstance.holder(of: file) == mine, "换了短的，后面不能留着上一份的尾巴")
    }

    /// 请他挪走的那一份在等：等的是挪好以后新开的，早就开着的旧版不算。
    @Test func waitsForSomeoneNewToTakeTheLock() async throws {
        let dir = TempDir(), file = dir.file("app.lock"), old = SingleInstance.Holder(version: "0.1.0", path: "/Applications/Pond.app")
        var open: SingleInstance? = try SingleInstance.acquire(lockFile: file, as: old)
        withExtendedLifetime(open) {}
        let came = Lines(), waiting = Task { try await SingleInstance.newHolder(of: file, every: .milliseconds(10)); came.add("来了") }
        try await Task.sleep(for: .milliseconds(200))
        #expect(came.all.isEmpty, "旧版一直开着，不是在等它")
        open = nil
        #expect(eventually(1) { !SingleInstance.isHeld(file) })
        try await Task.sleep(for: .milliseconds(200))
        #expect(came.all.isEmpty, "它退了，新的还没开")
        open = try SingleInstance.acquire(lockFile: file, as: old)
        try await waiting.value
        #expect(came.all == ["来了"], "同一个版本、同一个位置，退了再开也算")
        withExtendedLifetime(open) {}
    }

    /// 早先的版本只占锁，什么也不写。
    @Test func anOlderCopyIsSeenButNotNamed() throws {
        let dir = TempDir(), file = dir.file("app.lock")
        let fd = open(file.path, O_CREAT | O_RDWR | O_CLOEXEC, 0o600)
        defer { close(fd) }
        #expect(flock(fd, LOCK_EX | LOCK_NB) == 0)
        #expect(SingleInstance.isHeld(file))
        #expect(SingleInstance.holder(of: file) == nil)
    }
}

@Suite("这个包是谁")
struct ProductTests {
    @Test func readsItsOwnCard() {
        let p = Product(info: ["CFBundleName": "Pond", "CFBundleDisplayName": "Pond", "CFBundleShortVersionString": "0.2.0", "CFBundleVersion": "3", "CFBundleIdentifier": "io.example.pond", "DriverInPlace": true])
        #expect(p.name == "Pond" && p.version == "0.2.0" && p.build == 3 && p.identifier == "io.example.pond")
        #expect(p.driverInPlace)
    }

    @Test func theCardWeShipStartsTheDriverInPlace() throws {
        let data = try Data(contentsOf: repo.appendingPathComponent("app/Support/Info.plist"))
        let p = Product(info: try #require(try PropertyListSerialization.propertyList(from: data, format: nil) as? [String: Any]))
        #expect(p.driverInPlace, "没有它，录屏和控制电脑会记在另一个名字下")
    }

    /// 没有名片的裸程序，名字和标识用写死的那两个，得和 product.json 里的一样。
    @Test func aBareExecutableKnowsWhoItIs() throws {
        let json = try #require(try JSONSerialization.jsonObject(with: Data(contentsOf: repo.appendingPathComponent("packaging/product.json"))) as? [String: Any])
        let p = Product(info: [:])
        #expect(p.name == json["name"] as? String && p.identifier == (json["bundleIds"] as? [String: String])?["app"])
    }

    /// 旧应用已经装在别人电脑上了：它的锁、它的标识只能照它的来，改了就认不出它开着。
    @Test func looksForTheOldAppWhereItReallyIs() {
        let paths = AppPaths(contents: URL(fileURLWithPath: "/Applications/Pond.app/Contents"), home: URL(fileURLWithPath: "/Users/someone"), name: "Pond")
        #expect(paths.lockFile(of: OldApp.name).path == "/Users/someone/Library/Application Support/Skydive/app.lock")
        #expect(OldApp.identifier == "ai.skydive.app")
    }

    @Test func knowsWhereItIsPublished() throws {
        let dir = TempDir(), file = dir.file("product.json"), product = Product(info: [:])
        func write(_ json: String) throws { try json.write(to: file, atomically: true, encoding: .utf8) }
        #expect(product.repository(in: file) == nil)
        try write(#"{ "repository": "" }"#)
        #expect(product.repository(in: file) == nil)
        try write(#"{ "repository": "https://example.com/a" }"#)
        #expect(product.repository(in: file) == "https://example.com/a")
    }

    @Test func saysWhichCopyToQuit() {
        let how = "从菜单栏退出后将自动继续。"
        #expect(OldApp.howToQuit(version: "0.1.0", path: "/Applications/Pond.app") == "\(how)\n版本 0.1.0，位于 /Applications/Pond.app")
        #expect(OldApp.howToQuit(version: nil, path: "/Applications/Pond.app") == "\(how)\n位于 /Applications/Pond.app")
        #expect(OldApp.howToQuit(version: nil, path: nil) == how, "早先的版本什么都没写，也不能空出一行")
    }
}

@Suite("日志")
struct LogFileTests {
    @Test func writesPrivateFilesAndRotates() throws {
        let dir = TempDir(), folder = dir.url.appendingPathComponent("Logs")
        let log = try LogFile(directory: folder, name: "host.log", maxBytes: 400, keep: 2)
        for i in 0..<40 { log.write("line \(i)") }
        log.flush()
        let names = try FileManager.default.contentsOfDirectory(atPath: folder.path).sorted()
        #expect(names == ["host.1.log", "host.2.log", "host.log"])
        #expect(try String(contentsOf: folder.appendingPathComponent("host.log"), encoding: .utf8).contains("line 39"))
        let mode = try FileManager.default.attributesOfItem(atPath: folder.appendingPathComponent("host.log").path)[.posixPermissions] as? Int
        #expect(mode == 0o600)
        let folderMode = try FileManager.default.attributesOfItem(atPath: folder.path)[.posixPermissions] as? Int
        #expect(folderMode == 0o700)
    }

    /// 主机按理不打印密钥。万一哪条报错里带出来了，也不让它落到日志里。
    @Test func keysNeverReachTheFile() {
        let fake = "abcdEFGH1234" + "ijklMNOP5678"
        #expect(Redactor.clean("bad key sk-\(fake) rejected") == "bad key *** rejected")
        #expect(Redactor.clean("用 AQ.\(fake) 去连，没连上") == "用 *** 去连，没连上", "谷歌新发的那种")
        #expect(Redactor.clean("Authorization: Bearer \(fake)") == "Authorization: Bearer ***")
        #expect(Redactor.clean("HAMMOCK_PROXY_KEY_A=\(fake)") == "HAMMOCK_PROXY_KEY_A=***")
        #expect(Redactor.clean("GET /models?key=\(fake)&x=1") == "GET /models?key=***&x=1")
        #expect(Redactor.clean("{\"api_key\":\"\(fake)\"}") == "{\"api_key\":\"***\"}")
        let plain = "[hammock-host] listening on http://127.0.0.1:3951"
        #expect(Redactor.clean(plain) == plain)
    }
}

@Suite("怎么起主机")
struct HostLaunchTests {
    private let paths = AppPaths(contents: URL(fileURLWithPath: "/Applications/Hammock.app/Contents"), home: URL(fileURLWithPath: "/Users/someone"), name: "Hammock")
    private let product = Product(info: ["CFBundleName": "Pond", "DriverInPlace": true])

    /// 从别处带来的：有的让 node 先跑别的代码，有的让主机去加载别处的模块、把听到的话写到别处、把数据发到别处。
    private let strange = [
        "NODE_OPTIONS": "--require /tmp/x.js", "NODE_PATH": "/tmp", "DYLD_INSERT_LIBRARIES": "/tmp/x.dylib",
        "HAMMOCK_SCREEN_NATIVE_MODULE": "/tmp/x.mjs", "HAMMOCK_VOICE_DEBUG": "/tmp/heard.txt", "HAMMOCK_SECRETS_FILE": "/tmp/s.env",
        "DEEPSEEK_BASE_URL": "http://127.0.0.1:1", "HTTPS_PROXY": "http://127.0.0.1:2", "NODE_EXTRA_CA_CERTS": "/tmp/ca.pem",
        "HAMMOCK_TRACE_WORDS": "1",
    ]
    /// 启动器自己给的。
    private let ours = [
        "HAMMOCK_PORT": "3952",
        "HAMMOCK_HELPER_PATH": "/Applications/Hammock.app/Contents/Helpers/Hammock Driver.app/Contents/MacOS/hammock-driver",
        "HAMMOCK_SHELL_PATH": "/Applications/Hammock.app/Contents/Helpers/hammock-shell",
        "HAMMOCK_AUDIO_PATH": "/Applications/Hammock.app/Contents/Helpers/hammock-audio",
        "HAMMOCK_AUDIO_INHERIT_IDENTITY": "1",
    ]

    @Test func environmentCarriesTheWholeSetup() {
        let env = HostLaunch.environment(base: ["HOME": "/Users/someone", "PATH": "/usr/bin:/bin"], paths: paths, product: product, proxy: .none, port: 3952)
        #expect(env["HAMMOCK_PORT"] == "3952")
        #expect(env["HAMMOCK_VOICE_PROFILE"] == nil, "用哪只耳朵听配置文件的：环境变量优先，这里写了，用户在 config.json 里就改不动了")
        #expect(env["HAMMOCK_HELPER_PATH"] == "/Applications/Hammock.app/Contents/Helpers/Hammock Driver.app/Contents/MacOS/hammock-driver")
        #expect(env["HAMMOCK_SHELL_PATH"] == "/Applications/Hammock.app/Contents/Helpers/hammock-shell")
        #expect(env["HAMMOCK_AUDIO_PATH"] == "/Applications/Hammock.app/Contents/Helpers/hammock-audio")
        #expect(env["HAMMOCK_AUDIO_INHERIT_IDENTITY"] == "1", "麦克风记在 Hammock 名下，不让音频进程另立门户")
        #expect(env["HAMMOCK_TRACE_WORDS"] == "0", "轨迹里不留用户说的话")
        #expect(env["HOME"] == "/Users/someone")
    }

    /// 外面带来的只放行列明的。
    @Test func takesOnlyWhatIsListed() {
        let listed = [
            "HOME": "/Users/someone", "USER": "someone", "LOGNAME": "someone", "PATH": "/usr/bin:/bin", "SHELL": "/bin/zsh", "TMPDIR": "/tmp/t",
            "LANG": "zh_CN.UTF-8", "LC_ALL": "C", "LC_CTYPE": "UTF-8", "__CF_USER_TEXT_ENCODING": "0x1F5:0x19:0x34",
            "HAMMOCK_CONFIG_DIR": "/tmp/c", "HAMMOCK_SCREEN_PROFILE": "a", "HAMMOCK_SCREEN_CAREFUL": "b", "HAMMOCK_SCREEN_STANDBY": "c",
            "HAMMOCK_VOICE_PROFILE": "d", "HAMMOCK_VOICE_LOCALE": "en-US", "HAMMOCK_KEEP_AWAKE": "0", "HAMMOCK_SEARCH_URL": "https://example.com/?q=",
        ]
        let env = HostLaunch.environment(base: listed.merging(strange) { $1 }.merging(["HAMMOCK_PORT": "1", "HAMMOCK_AUDIO_INHERIT_IDENTITY": "0", "HAMMOCK_PRODUCT_NAME": "x", "LCX": "x"]) { $1 },
                                         paths: paths, product: product, proxy: .none, port: 3952)
        #expect(env == listed.merging(ours) { $1 }.merging([
            "HAMMOCK_TRACE_WORDS": "0", "HAMMOCK_PRODUCT_NAME": "Pond", "HAMMOCK_DRIVER_IN_PLACE": "1",
        ]) { $1 })
    }

    /// 系统的代理总是带过去，用不用是主机的事；没有能带的，外面同名的也不放行。
    @Test func theSystemProxyRidesAlong() {
        let names = ["HAMMOCK_SYSTEM_PROXY", "HAMMOCK_SYSTEM_NO_PROXY"], base = Dictionary(uniqueKeysWithValues: names.map { ($0, "http://127.0.0.1:1") })
        func env(_ proxy: SystemProxy) -> [String: String] { HostLaunch.environment(base: base, paths: paths, product: product, proxy: proxy, port: 1).filter { names.contains($0.key) } }
        #expect(env(.manual(url: "http://proxy.example:8080", bypass: ["localhost", "*.local"])) == ["HAMMOCK_SYSTEM_PROXY": "http://proxy.example:8080", "HAMMOCK_SYSTEM_NO_PROXY": "localhost,*.local"])
        for proxy in [SystemProxy.none, .automatic, .unsupported] { #expect(env(proxy).isEmpty) }
    }

    /// 驱动从哪儿起关系到权限记在谁名下，只看包自己怎么写的。
    @Test func whereTheDriverRunsIsNotUpToTheCaller() {
        #expect(HostLaunch.environment(base: ["HAMMOCK_DRIVER_IN_PLACE": "1"], paths: paths, product: Product(info: [:]), proxy: .none, port: 1)["HAMMOCK_DRIVER_IN_PLACE"] == nil)
        #expect(HostLaunch.environment(base: ["HAMMOCK_DRIVER_IN_PLACE": "0"], paths: paths, product: product, proxy: .none, port: 1)["HAMMOCK_DRIVER_IN_PLACE"] == "1")
    }

    /// 胶囊藏着没有只听启动器自己的，外面带来的不算。
    @Test func aHiddenCapsuleIsRemembered() {
        func hidden(_ now: Listening?) -> String? {
            let base = ["HAMMOCK_CAPSULE_HIDDEN": "live"], command = HostLaunch.command(base: base, paths: paths, product: product, proxy: .none, port: 1, hidden: now)
            return command.environment["HAMMOCK_CAPSULE_HIDDEN"]
        }
        #expect([Listening.live, .muted, .off, nil].map(hidden) == ["live", "muted", "off", nil])
    }

    @Test func commandRunsTheBundledNode() {
        let c = HostLaunch.command(base: [:], paths: paths, product: product, proxy: .none, port: 3951)
        #expect(c.executable == "/Applications/Hammock.app/Contents/Helpers/node")
        #expect(c.arguments == ["--no-warnings", "--disable-sigusr1", "/Applications/Hammock.app/Contents/Resources/app/host/entry.mjs"])
        #expect(c.workingDirectory == "/Users/someone", "不停在应用包里：主机按相对路径写的东西不能落进去")
    }

    /// 设置命令要答得出“现在实际用的是谁”，看到的变量得和主机一样。端口不归它。
    @Test func theSettingsCommandSeesWhatTheHostSees() {
        let base = strange.merging(["HOME": "/h", "HAMMOCK_SCREEN_PROFILE": "a", "HAMMOCK_PORT": "1"]) { $1 }
        let proxy = SystemProxy.manual(url: "http://proxy.example:1", bypass: ["localhost"])
        let host = HostLaunch.command(base: base, paths: paths, product: product, proxy: proxy, port: 3951), settings = HostLaunch.settingsCommand(base: base, paths: paths, product: product, proxy: proxy)
        #expect(settings.arguments == host.arguments.dropLast() + ["/Applications/Hammock.app/Contents/Resources/app/host/settings.mjs"])
        #expect(settings.executable == host.executable && settings.workingDirectory == host.workingDirectory)
        #expect(settings.environment == host.environment.filter { $0.key != "HAMMOCK_PORT" })
    }

    @Test func settingsFolderFollowsTheOverride() {
        #expect(paths.config(environment: [:]).path == "/Users/someone/.config/hammock")
        #expect(paths.config(environment: ["HAMMOCK_CONFIG_DIR": "/tmp/c"]).path == "/tmp/c")
    }

    /// 几个目录都跟着名字走，别的名字的锁和引导的记录不混进来。
    @Test func theFoldersFollowTheName() {
        #expect(paths.lockFile.path == "/Users/someone/Library/Application Support/Hammock/app.lock")
        #expect(paths.logFile.path == "/Users/someone/Library/Logs/Hammock/hammock.log")
        #expect(paths.firstRun.path == "/Users/someone/Library/Application Support/Hammock/first-run.json")
        let other = AppPaths(contents: paths.contents, home: paths.home, name: "Pond")
        #expect(other.firstRun.path == "/Users/someone/Library/Application Support/Pond/first-run.json")
        #expect(other.logFile.path == "/Users/someone/Library/Logs/Pond/pond.log")
        #expect(other.lockFile(of: "Hammock") == paths.lockFile)
    }
}

@Suite("主机说的话")
struct HostEventTests {
    @Test func parsesWhatTheEntryReports() {
        #expect(HostEvent.parse("@hammock {\"type\":\"voice\",\"available\":true,\"state\":\"live\",\"muted\":true}")
            == .voice(VoiceStatus(available: true, state: "live", muted: true)))
        #expect(HostEvent.parse(#"@hammock {"type":"voice","available":true,"state":"ended","muted":false,"reason":"error","code":"mic_denied"}"#)
            == .voice(VoiceStatus(available: true, state: "ended", muted: false, reason: "error", code: "mic_denied")))
        #expect(HostEvent.parse("[hammock-host] listening on http://127.0.0.1:3952") == .listening(port: 3952))
        #expect(HostEvent.parse("plain log line") == nil)
    }

    @Test func parsesTheNewerMessages() {
        #expect(HostEvent.parse(#"@hammock {"type":"activity","busy":true}"#) == .activity(busy: true))
        #expect(HostEvent.parse(#"@hammock {"type":"activity","busy":false}"#) == .activity(busy: false))
        #expect(HostEvent.parse(#"@hammock {"type":"done"}"#) == .done)
        for page in ["general", "model", "voice", "access", "privacy", "about"] {
            #expect(HostEvent.parse(#"@hammock {"type":"open","page":"\#(page)"}"#) == .open(SettingsPage(rawValue: page)!))
        }
        for line in [#"{"type":"open"}"#, #"{"type":"open","page":"someday"}"#] { #expect(HostEvent.parse("@hammock " + line) == .open(nil), "没写、没听说过的页，打开总比没反应好") }
    }

    @Test func parsesWhatTheCapsuleSays() {
        #expect(HostEvent.parse(#"@hammock {"type":"quit"}"#) == .quit)
        #expect(HostEvent.parse(#"@hammock {"type":"capsule","hidden":false}"#) == .capsule(hidden: nil))
        for was in ["live", "muted", "off"] {
            #expect(HostEvent.parse(#"@hammock {"type":"capsule","hidden":true,"listening":"\#(was)"}"#) == .capsule(hidden: Listening(rawValue: was)!))
        }
        #expect(HostEvent.parse(#"@hammock {"type":"capsule","hidden":true}"#) == .capsule(hidden: .off), "没说藏之前在不在听，叫回来就不听")
        #expect(HostEvent.parse(#"@hammock {"type":"capsule"}"#) == .unknown(type: "capsule"))
    }

    /// 只留种类，原文一个字不带：里面可能有用户说的话。
    @Test func whatItDoesNotKnowIsReducedToItsType() {
        #expect(HostEvent.parse(#"@hammock {"type":"someday","text":"用户说的话"}"#) == .unknown(type: "someday"))
        #expect(HostEvent.parse(#"@hammock {"type":"activity"}"#) == .unknown(type: "activity"), "认识的种类，缺了要紧的一项")
        #expect(HostEvent.parse(#"@hammock {"type":"voice","available":true}"#) == .unknown(type: "voice"))
        for odd in ["@hammock not json", "@hammock []", "@hammock {}", #"@hammock {"type":"用户说的话"}"#, #"@hammock {"type":"\#(String(repeating: "a", count: 41))"}"#] {
            #expect(HostEvent.parse(odd) == .unknown(type: "?"), "\(odd)")
        }
    }
}

@Suite("替他说一句")
struct SayingTests {
    @Test func isOneLineOfJSON() {
        #expect(Saying.line("打开备忘录") == #"{"text":"打开备忘录","type":"say"}"#)
        #expect(Saying.line(" 说\"好\"\n再说一遍 ") == #"{"text":"说\"好\"\n再说一遍","type":"say"}"#, "里面有引号、换行也还是一行")
    }

    /// 主机最长收 200 字，照它数字数的办法数。
    @Test func whatTheHostWouldNotTakeIsNotSent() {
        #expect(Saying.line(String(repeating: "字", count: 200)) != nil && Saying.line(String(repeating: "字", count: 201)) == nil)
        #expect(Saying.line(String(repeating: "\u{1F600}", count: 200)) != nil, "一个表情在那边也只算一个字")
        #expect(Saying.line("") == nil && Saying.line(" \n") == nil)
    }
}

@Suite("菜单上写什么")
struct MenuModelTests {
    private func model(_ s: Supervisor.Status?, _ v: VoiceStatus? = nil, _ settings: SettingsStatus? = nil) -> MenuModel { MenuModel(host: s, voice: v, settings: settings) }
    /// 按主机真会说的样子：一行 @hammock。
    private func model(after line: String, _ settings: SettingsStatus? = nil) -> MenuModel? {
        if case .voice(let voice) = HostEvent.parse("@hammock " + line) { model(.ready, voice, settings) } else { nil }
    }
    private func model(_ code: String, _ settings: SettingsStatus? = nil) throws -> MenuModel {
        try #require(model(after: #"{"type":"voice","available":true,"state":"ended","muted":false,"reason":"error","code":"\#(code)"}"#, settings))
    }

    @Test func listening() {
        let m = model(.ready, VoiceStatus(available: true, state: "live", muted: false))
        #expect(m.status == "正在聆听" && m.toggle == "静音" && m.action == .mute && !m.alert && m.remedy == nil)
    }
    @Test func muted() {
        let m = model(.ready, VoiceStatus(available: true, state: "live", muted: true))
        #expect(m.status == "已静音" && m.toggle == "取消静音" && m.action == .unmute && !m.alert)
    }
    @Test func startingUp() {
        #expect(model(.starting).status == "正在启动…")
        #expect(model(.starting).toggle == nil && model(.starting).capsule == nil && !model(.starting).alert, "还没起来时没有麦克风可静，也没有胶囊可藏")
        #expect(model(.ready).status == "正在启动…", "主机起来了，外壳和音频还没报到")
        let connecting = model(.ready, VoiceStatus(available: true, state: "connecting", muted: false))
        #expect(connecting.status == "正在连接麦克风…" && connecting.toggle == nil && connecting.capsule == "隐藏胶囊")
    }
    /// 等他退出旧的那个：状态那一行照实说，没有别的可点；静音也没有东西可静。
    @Test func waitingForTheOldAppToQuit() {
        let m = model(.yielding, nil, SampleStatus.fresh.status)
        #expect(m.status == "请先退出 \(OldApp.name)" && m.fix == nil && m.toggle == nil && m.capsule == nil)
    }
    @Test func theAimTestOpensOnlyWhileTheHostRuns() {
        #expect(model(.ready).running)
        #expect(![.starting, .stopped, .waiting(1, failures: 1), .yielding].contains { model($0).running })
    }
    @Test func notListening() {
        let m = model(.ready, VoiceStatus(available: true, state: "off", muted: false))
        #expect(m.status == "未聆听" && m.toggle == "开始聆听" && m.action == .start && !m.alert)
    }

    /// 藏着的时候，主机起没起来都叫得回来；没藏、又没起来的，没有这一行。
    @Test func theCapsuleComesAndGoes() {
        #expect(model(.ready).capsule == "隐藏胶囊")
        for host in [.starting, .ready, .waiting(30, failures: 6), .yielding] as [Supervisor.Status] {
            var m = model(host)
            m.hidden = true
            #expect(m.capsule == "显示胶囊")
        }
    }

    /// 出了错，reason 一律是 error，是哪一种在 code 里（host/voice/front/errors.mjs）。哪一种都不能只说“语音已断开”。
    @Test(arguments: Trouble.voiceCodes)
    func eachErrorHasItsOwnWords(code: String) throws {
        let m = try model(code), others = try Trouble.voiceCodes.filter { $0 != code }.map { try model($0).status }
        #expect(!others.contains(m.status) && m.status != "语音已断开", "\(m.status)")
        #expect(m.fix == (code == "mic_denied" ? .microphoneSettings : .settings(.voice)), "下面那一行，就到改得了它的地方")
        #expect(m.remedy == (code == "mic_denied" ? "打开系统设置…" : "打开语音设置…"))
        #expect(m.alert && m.toggle == "开始聆听" && m.action == .start)
    }

    /// 菜单和设置窗口左下角是同一句，问到了设置就说得出是哪一家。
    @Test(arguments: Trouble.voiceCodes)
    func theMenuAndTheWindowSayTheSame(code: String) throws {
        let settings = SampleStatus.live.status, voice = VoiceStatus(available: true, state: "ended", muted: false, reason: "error", code: code)
        #expect(try model(code, settings).status == Standing(host: .ready, voice: voice, permissions: nil, status: settings).title)
    }

    @Test func itNamesTheServiceOnceSettingsAreKnown() throws {
        #expect(try model("offline").status == "无法连接服务商")
        #expect(try model("offline", SampleStatus.live.status).status == "无法连接 Google")
        #expect(try model("busy", SampleStatus.three.status).status == "MOSS 繁忙")
    }

    /// 早先的主机不带 code，以后的会带这一版不认识的。
    @Test func anErrorItCannotName() throws {
        #expect(model(after: #"{"type":"voice","available":true,"state":"ended","muted":false,"reason":"error"}"#)?.status == "语音已断开")
        #expect(try model("someday").status == "语音已断开")
    }

    /// 听得见，可说了也没有谁来做。
    @Test func withoutAModelItIsNotReallyListening() {
        let listening = VoiceStatus(available: true, state: "live", muted: false), m = model(.ready, listening, SampleStatus.fresh.status)
        #expect(m.status == "未连接模型" && m.remedy == "连接模型…" && m.fix == .settings(.model) && m.alert)
        #expect(m.model == nil, "还没有模型，就没有“更换”")
        #expect(m.toggle == "静音" && m.action == .mute, "麦克风开着，还是关得掉")
        let fine = model(.ready, listening, SampleStatus.deepseek.status)
        #expect(fine.status == "正在聆听" && fine.remedy == nil && fine.model == "更换模型…")
    }

    /// 自己停的、说了再见、闲得太久、到了服务商的时限：不是出错。
    @Test(arguments: ["user", "agent", "idle", "limit"])
    func anOrdinaryEndIsNotAnError(reason: String) throws {
        let m = try #require(model(after: #"{"type":"voice","available":true,"state":"ended","muted":false,"reason":"\#(reason)"}"#))
        #expect(m.status == "未聆听" && m.fix == nil && !m.alert && m.action == .start)
    }

    @Test func choosingNotToListenIsNotAFault() throws {
        let m = try #require(model(after: #"{"type":"voice","available":false,"state":"off","reason":"disabled"}"#))
        #expect(m.status == "仅文字输入" && !m.alert && m.toggle == nil && m.fix == nil && m.running)
    }

    @Test func settingUpIsNotFinished() {
        let m = model(nil)
        #expect(m.status == "设置未完成" && m.remedy == "继续设置…" && m.fix == .onboarding && m.action == nil && !m.running)
        #expect(!m.hasSettings && m.model == nil && m.capsule == nil && !m.alert, "没走完不是出错")
    }
    @Test func aBadPlaceComesFirst() {
        let m = MenuModel(host: nil, voice: nil, settings: nil, mustMove: true)
        #expect(m.status == "无法在此位置运行" && m.remedy == "移到“应用程序”…" && m.fix == .move && m.alert && m.action == nil && !m.running && !m.hasSettings)
    }
    @Test func voiceNotSetUp() {
        let m = model(.ready, VoiceStatus(available: false, state: "off", muted: false))
        #expect(m.status == "语音未启动" && m.remedy == "打开语音设置…" && m.fix == .settings(.voice) && m.toggle == nil)
    }
    @Test func keepsFailing() {
        let once = model(.waiting(1, failures: 1)), down = model(.waiting(30, failures: 6))
        #expect(once.status == "正在重新连接…" && once.remedy == nil && !once.alert, "偶尔掉一次，自己就重起了")
        #expect(down.status == "启动失败" && down.remedy == "重试" && down.alert, "秒数只报一次，写出来就一直停在那儿")
        #expect((1...8).map { Supervisor.Status.waiting(1, failures: $0).isDown } == [false, false, false, true, true, true, true, true])
        #expect((1...8).allSatisfy { (model(.waiting(1, failures: $0)).status == "启动失败") == (model(.waiting(1, failures: $0)).fix == .retry) }, "说了启动失败，才有“重试”")
    }
}

@Suite("放在哪儿")
struct PlaceTests {
    private let home = URL(fileURLWithPath: "/Users/someone")
    private func place(_ path: String, isDiskImage: Bool = false) -> Place { Place.of(URL(fileURLWithPath: path), home: home) { _ in isDiskImage } }

    /// 桌面、文稿、下载是系统看着的文件夹：应用放在那里，它起的子进程读自己的文件都可能被问一次。
    @Test func knowsTheProtectedFolders() {
        for p in ["Desktop/x/Hammock.app", "Documents/Hammock.app", "Downloads/Hammock.app", "Library/Mobile Documents/com~apple~CloudDocs/Hammock.app"] {
            #expect(place("/Users/someone/" + p) == .better, "\(p)")
        }
        #expect(place("/Volumes/USB/Hammock.app") == .better)
        #expect(place("/Applications/Hammock.app") == .fine)
        #expect(place("/Users/someone/Applications/Hammock.app") == .fine)
        #expect(place("/Users/someone/DesktopTools/Hammock.app") == .fine)
    }

    @Test func aTemporaryPlaceHasToBeLeft() {
        #expect(place("/private/var/folders/ab/cd/T/AppTranslocation/0A1B2C3D/d/Hammock.app") == .mustMove(.translocated))
        #expect(place("/Volumes/Hammock/Hammock.app", isDiskImage: true) == .mustMove(.diskImage))
    }

    @Test func theStartupDiskIsNotADiskImage() {
        #expect(!Place.isDiskImage(URL(fileURLWithPath: "/Applications")))
        #expect(!Place.isDiskImage(URL(fileURLWithPath: "/Volumes/nonexistent/Hammock.app")))
    }
}
