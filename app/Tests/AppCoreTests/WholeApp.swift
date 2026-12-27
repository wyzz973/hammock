import AppKit
import AppUISamples
import Testing
@testable import AppCore
@testable import AppUI
@testable import HammockApp

/// 把整个启动器开起来的几组测试都放在它下面，一条一条跑：都要在主线程上转运行循环，一起跑会插进对方的一节里。
@Suite("开起整个启动器", .serialized) enum WholeApps {}

/// 整个启动器，在一个假的应用包里开起来。
///
/// 真的：启动器自己、两扇窗、看护、设置命令（包里的 node 是个脚本，叫它跑设置命令时换成真的 node、真的 app/host/settings.mjs）。
/// 假的：主机（要真的见 Host）、麦克风、系统的权限、菜单栏和登录项。家目录是临时的，窗建好了也不上屏。
@MainActor
final class WholeApp {
    static let name = "Hammock"

    enum Host {
        /// 一个脚本：起来报一声，记下自己会用哪个模型，把听到的记在 heard 里，say 里写什么它就说什么。
        case script
        /// 仓库里真的那个，从入口到规划器都是。它自己起的三个子进程，屏幕、胶囊、麦克风，换成假的。
        /// said：开了麦克风，他说这一句；这台 Mac 自己的听写听成这样。
        case real(said: String? = nil)
    }

    let dir: TempDir, product: Product, paths: AppPaths, app: AppDelegate
    let doors = FakeDoors(), own = FakeOwn(), outside: FakeOutside
    /// 拦在前面问过的话，和他每次怎么答：真是点头一个按钮。
    private(set) var questions: [String] = []
    var answers: [() -> Bool] = []
    /// 正问着的那件事，是不是不用他答就过去了。
    private(set) var over: @MainActor () -> Bool = { false }
    /// 系统说改名以前的那个应用在哪儿开着；没开着是 nil。真的那个这会儿开没开，测试不问。
    var oldApp: URL?
    /// 系统说一声：有应用开了，或者退了。
    private(set) var appsChanged: @MainActor () -> Void = {}
    /// 点开菜单的时候按着 Option。
    var optionHeld = false
    private(set) var quits = 0, gone = 0

    /// translocated：系统把它放在一个随机的只读位置跑。home、identifier：同一个应用开第二份时，和头一份的一样。
    init(_ host: Host = .script, translocated: Bool = false, home: TempDir = TempDir(), identifier: String = "io.example.\(UUID().uuidString)", permissions: Permissions = Permissions(mic: .notAsked, control: .none, screenRecording: false)) throws {
        Offscreen.prepare()
        dir = home
        product = Product(info: ["CFBundleName": Self.name, "CFBundleShortVersionString": "9.9.9", "CFBundleIdentifier": identifier, "DriverInPlace": true])
        let bundle = home.file((translocated ? "AppTranslocation/0/d/" : "Applications/") + Self.name + ".app")
        paths = AppPaths(contents: bundle.appendingPathComponent("Contents"), home: home.url, name: Self.name)
        if !FileManager.default.fileExists(atPath: paths.node.path) { try Self.pack(paths, home, host) }

        outside = FakeOutside(permissions: permissions)
        (doors.microphone.allowed, doors.waits) = (permissions.mic, .quick)
        var reach = Reach(outside: outside.outside, doors: doors.doors, own: own.own, login: LoginItem(FakeLogin()), statusItem: { nil }, optionHeld: { false }, oldApp: { nil }, watchApps: { _ in nil }, ask: { _, _ in false }, quit: {}, gone: {})
        reach.outside.product = product
        let later = Later()
        reach.oldApp = { later.oldApp() }
        reach.optionHeld = { later.optionHeld() }
        reach.watchApps = { later.watch($0); return nil }
        reach.ask = { later.ask($0, $1) }
        reach.quit = { later.quit() }
        reach.gone = { later.gone() }
        app = AppDelegate(product: product, paths: paths, environment: ["HOME": home.url.path, "PATH": "/usr/bin:/bin", "HAMMOCK_PORT": "\(Int.random(in: 20000...50000))"], reach: reach)
        later.oldApp = { [unowned self] in oldApp }
        later.optionHeld = { [unowned self] in optionHeld }
        later.watch = { [unowned self] in appsChanged = $0 }
        later.ask = { [unowned self] in
            questions.append("\($0.messageText)\n\($0.informativeText)")
            over = $1
            return answers.isEmpty ? false : answers.removeFirst()()
        }
        later.quit = { [unowned self] in quits += 1 }
        later.gone = { [unowned self] in gone += 1 }
    }

    /// 建好了自己才填得上的几样。
    private final class Later {
        var oldApp: () -> URL? = { nil }, optionHeld = { false }, watch: (@escaping @MainActor () -> Void) -> Void = { _ in }
        var ask: (NSAlert, @escaping @MainActor () -> Bool) -> Bool = { _, _ in false }, quit = {}, gone = {}
    }

    /// 冒充 node 的脚本：设置命令换成真的，别的就当是主机。
    private static func pack(_ paths: AppPaths, _ home: TempDir, _ host: Host) throws {
        let files = FileManager.default, at = home.url.path
        for folder in [paths.node.deletingLastPathComponent(), paths.product.deletingLastPathComponent()] { try files.createDirectory(at: folder, withIntermediateDirectories: true) }
        try files.copyItem(at: repo.appendingPathComponent("packaging/product.json"), to: paths.product)
        func tool(_ path: URL, _ body: String) throws {
            try files.createDirectory(at: path.deletingLastPathComponent(), withIntermediateDirectories: true)
            try "#!/bin/sh\n\(body)\n".write(to: path, atomically: true, encoding: .utf8)
            try files.setAttributes([.posixPermissions: 0o755], ofItemAtPath: path.path)
        }
        let start = """
        case "$*" in *settings.mjs*) echo x >> "\(at)/asked"; exec "\(node!)" "$1" "$2" "\(repo.path)/app/host/settings.mjs";; esac
        echo "$HAMMOCK_PRODUCT_NAME $*" >> "\(at)/started"
        echo "${HAMMOCK_CAPSULE_HIDDEN:-shown}" >> "\(at)/capsules"
        echo $$ > "\(at)/pid"
        """
        if case .real(let said) = host {
            let heard = said.map { #"[{"at":600,"n":0,"text":"\#($0.prefix(3))","final":false,"silenceMs":0},{"at":1500,"n":0,"text":"\#($0)","final":true,"silenceMs":222}]"# } ?? "[]"
            // 不许它让屏幕亮着：那是真的屏幕
            try tool(paths.node, #"\#(start)\#nHAMMOCK_KEEP_AWAKE=0 exec "\#(node!)" "$1" "$2" "\#(repo.path)/app/host/entry.mjs""#)
            // 他在胶囊上点了什么，写进 clicked，一行一条
            try tool(paths.shell, """
            : > "\(at)/clicked"
            tail -n +1 -f "\(at)/clicked" &
            FAKE_SHELL_ECHO=0 FAKE_SHELL_LOG="\(at)/shell" FAKE_SHELL_ARGS="\(at)/capsule-arguments" exec "\(node!)" "\(repo.path)/host/shell/testing/fake-shell.mjs" "$@"
            """)
            try tool(paths.audio, #"FAKE_AUDIO_HEARD='\#(heard)' exec "\#(node!)" "\#(repo.path)/host/voice/testing/fake-audio-helper.mjs""#)
            return try tool(paths.driver, #"exec "\#(node!)" --no-warnings "\#(repo.path)/host/screen/testing/stub-driver.mjs" "\#(at)/screen" "$@""#)
        }
        try """
        import { loadConfig } from '\(repo.appendingPathComponent("host/settings/store.mjs").absoluteString)'
        import { resolveProvider } from '\(repo.appendingPathComponent("host/models/providers.mjs").absoluteString)'
        import { listUserProfiles } from '\(repo.appendingPathComponent("host/models/profiles.mjs").absoluteString)'
        import { rolesNow } from '\(repo.appendingPathComponent("host/models/roles.mjs").absoluteString)'
        const { using } = (await rolesNow(await loadConfig())).hands, mine = listUserProfiles().find((p) => p.id === using)
        const at = mine && await resolveProvider(mine.provider)
        console.log(at ? `${mine.model} ${at.baseUrl} ${at.apiKey}` : using)
        """.write(to: home.file("uses.mjs"), atomically: true, encoding: .utf8)
        try tool(paths.node, """
        \(start)
        "\(node!)" --no-warnings "\(at)/uses.mjs" >> "\(at)/uses" 2>&1
        : > "\(at)/say"
        tail -n +1 -f "\(at)/say" &
        echo '[hammock-host] listening on http://127.0.0.1:1 (fake)'
        echo '@hammock {"type":"voice","available":true,"state":"live","muted":false}'
        exec cat >> "\(at)/heard"
        """)
    }

    // MARK: 开之前摆好

    var record: FirstRun.Record? { FirstRun.Store(file: paths.firstRun).read() }
    func remember(_ record: FirstRun.Record) throws { try FirstRun.Store(file: paths.firstRun).write(record) }

    /// 设置目录；和改名以前的那个，它的名字不跟着产品改。
    nonisolated static let config = ".config/hammock", oldConfig = ".config/skydive"

    /// 设置目录里先放一份东西。
    func settings(_ name: String, _ text: String, in place: String = config) throws {
        let folder = dir.file(place)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try Data(text.utf8).write(to: folder.appendingPathComponent(name))
    }

    func open() { app.applicationDidFinishLaunching(Notification(name: NSApplication.didFinishLaunchingNotification)) }

    // MARK: 现在什么样

    /// 主机起过几次。
    var starts: Int { dir.read("started").split(separator: "\n").count }
    /// 现在这个假主机的进程号。
    var host: pid_t { pid_t(dir.read("pid").trimmingCharacters(in: .whitespacesAndNewlines))! }
    /// 设置命令起过几次。
    var asked: Int { dir.read("asked").split(separator: "\n").count }
    /// 起来的时候，照设置它会用谁来动手。
    var uses: [String] { dir.read("uses").split(separator: "\n").map(String.init) }
    var heard: [String] { dir.read("heard").split(separator: "\n").map(String.init) }
    /// 每次起主机，胶囊是藏着起的（藏之前在不在听），还是照常。
    var capsules: [String] { dir.read("capsules").split(separator: "\n").map(String.init) }
    /// 真的主机发给胶囊的、发给驱动的，一条一个。
    func sent(to child: String) -> [[String: Any]] { dir.read(child).split(separator: "\n").compactMap { try? JSONSerialization.jsonObject(with: Data($0.utf8)) as? [String: Any] } }
    /// 主机没起，也没有谁碰过麦克风。
    var isQuiet: Bool { app.supervisor == nil && starts == 0 && !doors.microphone.listening && doors.microphone.asked == 0 }
    /// 摆到最前面过的窗，按先后。
    var windows: [String] { outside.presented.compactMap { $0.identifier?.rawValue } }
    var flow: OnboardingFlow? { app.onboarding.flow }
    /// 点开菜单看见的几行，头一行是状态。
    var menu: [String] { rows.filter { !$0.isSeparatorItem }.map(\.title) }
    private var rows: [NSMenuItem] {
        guard let menu = app.menu?.menu else { return [] }
        menu.delegate?.menuNeedsUpdate?(menu)
        return menu.items.filter { !$0.isHidden }
    }
    /// 设置目录里有哪几份；没有这个目录也是空的。
    var files: [String] { ((try? FileManager.default.contentsOfDirectory(atPath: dir.file(Self.config).path)) ?? []).sorted() }
    var log: String { dir.read("Library/Logs/\(Self.name)/\(Self.name.lowercased()).log") }

    func until(_ seconds: TimeInterval = 10, _ done: () -> Bool) async -> Bool { await Offscreen.wait(seconds, done) }
    /// 过了好一会儿还是这样。
    func stays(_ so: () -> Bool) async -> Bool { await !Offscreen.wait(0.6) { !so() } }

    // MARK: 他做的

    func choose(_ title: String) {
        guard let row = rows.first(where: { $0.title == title && $0.isEnabled }), let menu = row.menu else { Issue.record("菜单里没有“\(title)”可点：\(menu)"); return }
        menu.performActionForItem(at: menu.index(of: row))
    }

    /// 他在胶囊上点了什么：外壳会发给主机的那一行。只有真的主机才接着假外壳。
    func onCapsule(_ json: String) throws { try add(json, to: "clicked") }

    /// 主机说一句。
    func say(_ json: String) throws { try add("@hammock \(json)", to: "say") }

    private func add(_ line: String, to name: String) throws {
        let file = try FileHandle(forWritingTo: dir.file(name))
        try file.seekToEnd()
        try file.write(contentsOf: Data("\(line)\n".utf8))
        try file.close()
    }

    /// 这个进程退了没有，最多等一会儿。不让出主线程：问话正拦在前面的时候用。
    func gone(_ pid: pid_t) -> Bool {
        for _ in 0..<400 where kill(pid, 0) == 0 { usleep(20_000) }
        return kill(pid, 0) != 0
    }

    /// 测试完了：把起过的主机收掉。
    func close() async {
        app.onboarding.close()
        app.settings.close()
        guard let supervisor = app.supervisor else { return }
        await withCheckedContinuation { done in supervisor.stop { done.resume() } }
        // 假驱动等着主机来连；还没连上主机就停了的，它一直等下去。临时目录的名字只有这一台有
        let sweep = Process()
        (sweep.executableURL, sweep.arguments) = (URL(fileURLWithPath: "/usr/bin/pkill"), ["-f", dir.url.lastPathComponent])
        try? sweep.run()
        sweep.waitUntilExit()
    }
}

/// 一家假的服务，只听在这台电脑自己身上：node 跑一段脚本，开好了打一行网址。
class FakeService {
    fileprivate(set) var url = ""
    fileprivate let dir = TempDir()
    private let process = Process()

    fileprivate func open(_ script: String) throws {
        try "\(script)\nprocess.stdin.resume().on('end', () => process.exit())".write(to: dir.file("service.mjs"), atomically: true, encoding: .utf8)
        let out = Pipe(), input = Pipe()
        process.executableURL = URL(fileURLWithPath: node!)
        process.arguments = [dir.file("service.mjs").path]
        (process.standardOutput, process.standardInput) = (out, input)
        try process.run()
        url = String(decoding: out.fileHandleForReading.availableData, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
    }
    deinit { process.terminate() }
}

/// 看图的模型。密钥对了才答；试的时候问什么，就照画的位置一样一样点；真的做事时依次答 answers 里的，答完了就说做完了。
final class FakeModels: FakeService {
    static let key = "sk-fake-for-the-whole-chain-7Qx2", model = "fake-vl"

    init(answers: [String] = []) throws {
        super.init()
        // 十二样东西画在哪儿，从它自己的源码里抄
        try open("""
        import { appendFileSync, readFileSync } from 'node:fs'
        import { createServer } from 'node:http'
        const spots = [...readFileSync('\(repo.path)/host/models/probe.mjs', 'utf8').matchAll(/\\['(.)', '(圆|方块)', (\\d+), (\\d+)\\]/g)]
        const trial = spots.map(([, color, shape, x, y]) => `click [${color}色的${shape}] ${x},${y}\\n`).join('') + 'done "点完了"'
        const answers = \(String(decoding: try JSONEncoder().encode(answers), as: UTF8.self))
        const server = createServer(async (req, res) => {
          let body = ''
          for await (const chunk of req) body += chunk
          const known = req.headers.authorization === 'Bearer \(Self.key)'
          appendFileSync('\(dir.file("asked").path)', `${known ? '' : '不认得 '}${req.method} ${req.url}\\n`)
          if (!known) return res.writeHead(401).end('{"error":{"message":"no such key"}}')
          if (req.method === 'GET') return res.end('{"data":[{"id":"\(Self.model)"}]}')
          const trying = body.includes('把这几样挨个点一下'), content = trying ? trial : answers.shift() ?? 'done "做完了"'
          if (!trying) appendFileSync('\(dir.file("told").path)', `${JSON.stringify(JSON.parse(body).messages.at(-1).content.map((part) => part.text ?? '').join('\\n'))}\\n`)
          res.writeHead(200, { 'content-type': 'text/event-stream' }).end(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content } }] })}\\n\\ndata: [DONE]\\n\\n`)
        })
        server.listen(0, '127.0.0.1', () => console.log(`http://127.0.0.1:${server.address().port}/v1`))
        """)
    }

    /// 依次被问过什么。
    var asked: [String] { dir.read("asked").split(separator: "\n").map(String.init) }
    /// 真的做事时，依次对它说了什么；画面不算。
    var told: [String] { dir.read("told").split(separator: "\n").map { try! JSONDecoder().decode(String.self, from: Data($0.utf8)) } }
}

/// MOSS，密钥对了才接；听见声音，就说听到的是 hears。
final class FakeMoss: FakeService {
    static let key = "sk-fake-moss-for-the-whole-road"

    init(hears: String) throws {
        super.init()
        try open("""
        import { setTimeout as sleep } from 'node:timers/promises'
        import { startFakeMossLive } from '\(repo.appendingPathComponent("host/voice/connectors/testing/fake-moss-live.mjs").absoluteString)'
        const fake = await startFakeMossLive({ apiKey: '\(Self.key)' })
        console.log(fake.url.replace('ws:', 'http:'))
        fake.nextSession({ timeoutMs: 60_000 }).then(async (s) => {
          while (s.audioFrames.length < 10) await sleep(10)
          s.send('input.speech.started')
          await sleep(500)
          s.send('input.speech.stopped')
          s.send('input.transcript.done', { text: '\(hears)', turn: '1' })
        }, () => {})
        """)
    }
}
