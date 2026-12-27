import Foundation
import Testing
@testable import AppCore
@testable import AppUI

/// 启动器这一头和主机那一头是两种语言写的，这里把它们接起来跑一遍：看护的是真的 node、真的入口（app/host/entry.mjs）
/// 和真的接线（host/app/launcher.mjs）。主机和外壳是假的（只听一个端口、把收到的话写进文件），不出界面。
@Suite("从启动器到外壳，整条线", .enabled(if: node != nil, "PATH 里没有 node"))
struct WholeChainTests {
    private func fakeHost(_ dir: TempDir) throws -> HostCommand {
        let root = dir.file("root"), app = root.appendingPathComponent("host/app")
        try FileManager.default.createDirectory(at: app, withIntermediateDirectories: true)
        try """
        import { appendFileSync } from 'node:fs'
        appendFileSync('\(dir.file("pids").path)', process.pid + '\\n')
        process.stdin.on('data', (d) => appendFileSync('\(dir.file("got").path)', d)); process.stdin.on('end', () => process.exit(0))
        // 一起来就当用户在卡片上点了“打开设置”
        for (const said of [{ type: 'hello', pid: process.pid, windowIds: [] }, { type: 'open', page: 'voice' }]) console.log(JSON.stringify(said))
        """.write(to: dir.file("shell.mjs"), atomically: true, encoding: .utf8)
        try """
        import http from 'node:http'
        import { appendFileSync } from 'node:fs'
        import { NativeShellPort } from '\(repo.appendingPathComponent("host/shell/native-shell.mjs").absoluteString)'
        import { connectLauncher } from '\(repo.appendingPathComponent("host/app/launcher.mjs").absoluteString)'
        appendFileSync('\(dir.file("pids").path)', process.pid + '\\n')
        export async function start({ launcher }) {
          const port = connectLauncher(new NativeShellPort({ shellPath: process.execPath, args: ['\(dir.file("shell.mjs").path)'] }), launcher)
          const say = (voice) => port.send({ type: 'voice', available: true, screen: 'off', ...voice })
          // 菜单里点什么，就照前台真会说的样子回什么
          port.onMessage = (m) => {
            if (m.action === 'mute') say({ state: 'live', muted: true })
            if (m.action === 'start') say({ state: 'ended', reason: 'error', error: { code: 'mic_denied', message: '用户说的话' } })
            if (m.action === 'unmute') { launcher.report({ type: 'activity', busy: true }); port.send({ type: 'done', text: '用户说的话' }) }
          }
          const server = http.createServer()
          await new Promise((done) => server.listen(Number(process.env.HAMMOCK_PORT), '127.0.0.1', done))
          process.on('SIGTERM', async () => { await port.stop(); process.exit(0) })
          console.log(`[hammock-host] listening on http://127.0.0.1:${server.address().port} (fake)`)
          port.start()
          say({ state: 'live', muted: false })
        }
        """.write(to: app.appendingPathComponent("main.mjs"), atomically: true, encoding: .utf8)
        return HostCommand(executable: node!, arguments: ["--no-warnings", "--disable-sigusr1", repo.appendingPathComponent("app/host/entry.mjs").path, root.path],
                           environment: ["PATH": "/usr/bin:/bin", "HOME": dir.url.path, "HAMMOCK_PORT": "0"], workingDirectory: dir.url.path)
    }

    private func supervise(_ recorder: Recorder, _ command: HostCommand) -> Supervisor {
        var options = Supervisor.Options()
        options.backoff = Backoff(delays: [0.05])
        return Supervisor(options: options, makeCommand: { command },
                          isReady: { if case .listening = HostEvent.parse($0) { true } else { false } },
                          onLine: { _, line in recorder.line(line) }, onStatus: { recorder.status($0) })
    }

    private func voice(_ line: String?) -> VoiceStatus? { if case .voice(let v)? = line.flatMap(HostEvent.parse) { v } else { nil } }
    /// 主机和外壳每起一次各记一个。
    private func pids(_ dir: TempDir) -> [pid_t] { dir.read("pids").split(separator: "\n").compactMap { pid_t($0) } }

    @Test func whatTheMenuSaysReachesTheShellAndQuittingLeavesNothing() throws {
        let dir = TempDir(), r = Recorder(), command = try fakeHost(dir)
        let s = supervise(r, command)
        s.start()
        #expect(r.wait(10) { st, lines in st.last == .ready && lines.contains { voice($0) == VoiceStatus(available: true, state: "live", muted: false) } })
        #expect(s.send(#"{"type":"voice","action":"mute"}"#))
        #expect(r.wait { _, lines in lines.contains { voice($0)?.muted == true } })
        #expect(s.send(#"{"type":"capsule","hidden":true}"#))
        #expect(eventually { dir.read("got").contains(#"{"type":"capsule","hidden":true}"#) })
        #expect(stopAndWait(s))
        #expect(pids(dir).count == 2)
        #expect(pids(dir).allSatisfy { !isAlive($0) })
    }

    /// 前台发的是一条带 error 的消息，到了菜单上得是“哪一种、怎么办”。别的话（里面有用户说的）一个字都不能过来。
    @Test func whatHappensOnTheOtherSideReachesTheLauncher() throws {
        let dir = TempDir(), r = Recorder(), command = try fakeHost(dir)
        let s = supervise(r, command)
        s.start()
        #expect(r.wait(10) { st, lines in st.last == .ready && lines.contains { voice($0)?.state == "live" } })
        #expect(r.wait { _, lines in lines.compactMap(HostEvent.parse).contains(.open(.voice)) }, "卡片上点的“打开设置”")
        #expect(s.send(#"{"type":"voice","action":"unmute"}"#))
        #expect(r.wait { _, lines in [.activity(busy: true), .done].allSatisfy(lines.compactMap(HostEvent.parse).contains) })
        #expect(s.send(#"{"type":"voice","action":"start"}"#))
        #expect(r.wait { _, lines in lines.contains { voice($0)?.state == "ended" } })
        let menu = MenuModel(host: .ready, voice: r.lines.compactMap { voice($0) }.last, settings: nil)
        #expect(menu.status == "麦克风未授权" && menu.fix == .microphoneSettings)
        #expect(r.lines.allSatisfy { !$0.contains("用户说的话") })
        #expect(stopAndWait(s))
    }

    /// 改了设置换一个新的主机：外壳跟着换，屏幕上不会有两只胶囊。
    @Test func replacingTheHostReplacesTheShellToo() throws {
        let dir = TempDir(), r = Recorder(), command = try fakeHost(dir)
        let s = supervise(r, command)
        s.start()
        #expect(r.wait(10) { st, _ in st.last == .ready } && eventually { pids(dir).count == 2 })
        let old = pids(dir)
        s.restart()
        #expect(eventually(10) { pids(dir).count == 4 && r.statuses.last == .ready })
        #expect(old.allSatisfy { !isAlive($0) })
        #expect(!r.statuses.contains { if case .waiting = $0 { true } else { false } }, "不算掉了")
        #expect(stopAndWait(s))
        #expect(pids(dir).allSatisfy { !isAlive($0) })
    }

    /// 启动器自己崩了：没人发信号，只有标准输入断了。
    @Test func aCrashedLauncherTakesTheHostAndShellWithIt() throws {
        let dir = TempDir(), command = try fakeHost(dir)
        let p = Process()
        p.executableURL = URL(fileURLWithPath: command.executable)
        p.arguments = command.arguments
        p.environment = command.environment
        let input = Pipe()
        p.standardInput = input
        p.standardOutput = FileHandle.nullDevice
        p.standardError = FileHandle.nullDevice
        try p.run()
        #expect(eventually(10) { pids(dir).count == 2 })
        try input.fileHandleForWriting.close()
        #expect(eventually(6) { pids(dir).allSatisfy { !isAlive($0) } })
        p.waitUntilExit()
    }
}

/// 一边写、另一边读的两样东西，都拿那一头真的代码来对。不联网。
@Suite("另一头是 JavaScript 的", .enabled(if: node != nil, "PATH 里没有 node"), .timeLimit(.minutes(1)))
struct OtherHalfTests {
    /// 跑一小段脚本，拿它打印的 JSON。
    private func run(_ script: String, _ arguments: [String], environment: [String: String] = [:]) throws -> Data {
        let process = Process(), out = Pipe()
        process.executableURL = URL(fileURLWithPath: node!)
        process.arguments = ["--input-type=module", "--eval", "const args = process.argv.slice(1); \(script)", "--"] + arguments
        process.environment = environment
        process.standardOutput = out
        try process.run()
        let data = out.fileHandleForReading.readDataToEndOfFile()
        process.waitUntilExit()
        return data
    }
    private func module(_ path: String) -> String { repo.appendingPathComponent(path).absoluteString }

    private func routes(_ settings: [String: Any], to hosts: [String]) throws -> [String?] {
        try JSONDecoder().decode([String?].self, from: run("""
        import { applyNet, proxyFor } from '\(module("host/core/net.mjs"))'
        applyNet({ systemProxy: true })
        console.log(JSON.stringify(args.map((host) => proxyFor(host, 443)?.href ?? null)))
        """, hosts, environment: SystemProxy.of(settings).environment))
    }

    /// 系统的代理在这边读，在 host/core/net.mjs 那边用：变量的名字、名单的写法，两边得是一回事。
    @Test func theHostTakesTheSameRoadAsTheSystem() throws {
        let settings: [String: Any] = ["HTTPSEnable": 1, "HTTPSProxy": "proxy.example", "HTTPSPort": 8080, "ExceptionsList": ["*.local", "17.5/16", "*.corp.example", "plain.example"]]
        let proxy = "http://proxy.example:8080/"
        #expect(try routes(settings, to: ["api.example", "a.plain.example", "17.6.0.1"]) == [proxy, proxy, proxy])
        #expect(try routes(settings, to: ["a.corp.example", "plain.example", "17.5.9.9", "a.local", "localhost", "127.0.0.1"]) == [nil, nil, nil, nil, nil, nil])
        #expect(try routes(settings.merging(["HTTPSProxy": "2001:db8::1"]) { $1 }, to: ["api.example"]) == ["http://[2001:db8::1]:8080/"])
        #expect(try routes(["ProxyAutoConfigEnable": 1, "ProxyAutoConfigURLString": "http://pac.example/x.pac"], to: ["api.example"]) == [nil])
    }

    /// 对话为什么断了：那边报代号，给人看的话在这边。那边多一种，这边也要多一句，不然一律说成“对话断了”。
    @Test func everyReasonATalkEndsHasItsWords() throws {
        let data = try run("import { VOICE_END_ERRORS, earError } from '\(module("host/voice/front/errors.mjs"))'; console.log(JSON.stringify([...Object.keys(VOICE_END_ERRORS), ...args.map((why) => earError(why).code)]))", ["没有装", "不支持"])
        #expect(try Set(JSONDecoder().decode([String].self, from: data)) == Set(Trouble.voiceCodes))
    }

    /// latest.json 由发版的脚本写，在这边读。
    @Test func theAppReadsWhatAReleaseWrites() throws {
        let dir = TempDir(), image = dir.file("Pond-0.2.0.dmg")
        try Data("假的安装映像".utf8).write(to: image)
        let data = try run("""
        import { latest } from '\(module("scripts/lib/latest.mjs"))'
        const product = { name: 'Pond', version: '0.2.0', build: 8, minimumSystem: '26.0', repository: 'https://example.com/a/b' }
        console.log(JSON.stringify(latest(args[0], { commit: '0', notes: '修了几样', product })))
        """, [image.path])
        func newer(than build: Int, on major: Int) throws -> Updates.Release? {
            try Updates.newer(in: data, than: build, on: OperatingSystemVersion(majorVersion: major, minorVersion: 0, patchVersion: 0), from: "https://example.com/a/b")
        }
        #expect(try newer(than: 7, on: 26) == .init(version: "0.2.0", build: 8, notes: "修了几样", page: URL(string: "https://example.com/a/b/releases/tag/v0.2.0")!))
        #expect(try newer(than: 8, on: 26) == nil)
        #expect(try newer(than: 7, on: 25) == nil)
    }
}

/// 设置命令（app/host/settings.mjs）也是两种语言写的两头。命令是真的，设置目录是临时的，密钥是假的，要连的服务是这台电脑自己身上的假网站。
@Suite("从启动器到设置命令", .enabled(if: node != nil, "PATH 里没有 node"), .timeLimit(.minutes(1)))
struct SettingsChainTests {
    private func client(_ dir: TempDir, _ log: Lines) -> SettingsClient {
        let paths = AppPaths(contents: dir.file("Contents"), home: dir.url, name: "Hammock")
        let base = ["PATH": "/usr/bin:/bin", "HOME": dir.url.path, "HAMMOCK_CONFIG_DIR": dir.file("settings").path]
        let planned = HostLaunch.settingsCommand(base: base, paths: paths, product: Product(info: [:]), proxy: .none)
        let command = HostCommand(executable: node!, arguments: planned.arguments.dropLast() + [repo.appendingPathComponent("app/host/settings.mjs").path],
                                  environment: planned.environment, workingDirectory: planned.workingDirectory)
        return SettingsClient(makeCommand: { command }, note: { log.add($0) })
    }

    @MainActor
    @Test func asksChangesAndHangsUp() async throws {
        let dir = TempDir(), log = Lines(), key = "sk-fake-key/for-tests-Zq7w", client = client(dir, log), settings: any SettingsService = client
        try FileManager.default.createDirectory(at: dir.file("settings"), withIntermediateDirectories: true)
        try Data(#"{ "anchor": "top", "hotkey": "cmd+shift+k", "reduceMotion": true }"#.utf8).write(to: dir.file("settings/shell.json")) // 外壳自己存的那份
        let first = try await settings.status()
        #expect(first.broken == nil && !first.restart && first.connections.isEmpty)
        #expect(first.vendors.contains { $0.id == "compatible" && !$0.keyRequired } && first.choices[.model].contains { $0.id == first.roles.hands.using })
        #expect(first.voice.mode == .ear && first.voice.why != .unknown && first.roles.careful.why == .noKey && !first.sees.contains { $0.what == .unknown || $0.when.contains(.unknown) })
        #expect(first.settings.checkUpdates == .init(value: nil, from: .default, using: true) && first.settings.screenSearchUrl.using == nil)
        #expect(first.voice.sound && !first.voice.screen && first.settings.voiceSound == .init(value: nil, from: .default, using: true))
        #expect(first.shell == .init(hotkey: "cmd+shift+k", reduceMotion: true))

        let changed = try await settings.set(.voiceLocale("en-US"), .screenKeepAwake(false), .screenHiddenApps(["com.example.diary"]), .voiceSound(false), .systemProxy(true), .systemCertificates(true))
        #expect(changed.voice.locale == "en-US" && changed.settings.screenKeepAwake == .init(value: false, from: .config, using: false) && changed.restart)
        #expect(changed.settings.screenHiddenApps.using == ["com.example.diary"] && !changed.voice.sound && changed.settings.systemProxy.using && changed.settings.systemCertificates.using)
        #expect(try await settings.set(.voiceLocale(nil)).voice.locale == "zh-CN", "nil 是恢复缺省")
        let quiet = try await settings.set(.checkUpdates(false))
        #expect(!quiet.settings.checkUpdates.using && !quiet.restart, "只有启动器自己看的，不用重启主机")

        let saved = try await settings.save(ConnectionDraft(vendor: "openai", key: key)).connection
        #expect(saved.id == "openai" && saved.hasKey && saved.tail == "Zq7w" && saved.from == .credentials)
        let hears = try await settings.set(.voiceProfile("openai-ear"))
        #expect(hears.voice.using == "openai-ear" && Set(hears.sees.filter { $0.when == [.listening] }.map(\.what)) == [.audio, .names], "听的那一家还收到几个名字")
        #expect(!hears.sees.contains { $0.what == .unknown || $0.when.contains(.unknown) })
        let own = try await settings.save(ConnectionDraft(vendor: "compatible", name: "我的服务", baseUrl: "http://127.0.0.1:1/v1")).connection
        #expect(own.id.hasPrefix("c_") && own.baseUrl == "http://127.0.0.1:1/v1" && !own.hasKey && own.from == nil)
        let asks = try #require(first.vendors.first { !$0.fields.isEmpty }), field = asks.fields[0]
        #expect(!field.name.isEmpty && !field.kinds.isEmpty)
        #expect(try await settings.save(ConnectionDraft(vendor: asks.id, fields: [field.id: "llm-fake"], key: key)).connection.fields == [field.id: "llm-fake"])
        let model = try await settings.save(ModelDraft(kind: .model, connection: own.id, model: "a", label: "试试")).model
        #expect(model.mine && model.ready && model.label == "试试" && model.vendor == "compatible")
        #expect(try await settings.set(.screenProfile(model.id)).roles.hands == .init(value: model.id, from: .config, using: model.id, why: .chosen))
        await #expect { try await settings.remove(connection: own.id) } throws: { if case SettingsClient.Failure.refused(.inUse, _, _) = $0 { true } else { false } }
        #expect(try await settings.set(.screenProfile(nil)).restart)
        #expect(try await settings.remove(model: model.id) == Removed(restart: false))
        #expect(try await settings.remove(connection: own.id) == Removed(restart: false))
        await #expect { try await settings.set(.screenProfile("no-such-model")) } throws: { if case SettingsClient.Failure.refused(.badRequest, _, _) = $0 { true } else { false } }
        await #expect { try await client.ask("no.such.op") } throws: { if case SettingsClient.Failure.refused(.badRequest, _, _) = $0 { true } else { false } }
        settings.close()
        #expect(log.all.isEmpty, "平平安安的时候没有话要进日志：\(log.all)")
        #expect(dir.read("settings/credentials.json").contains(key))
    }

    /// 哪个文件写坏了，两头说的是同一个位置。
    @MainActor
    @Test func namesTheBrokenFile() async throws {
        let dir = TempDir(), settings: any SettingsService = client(dir, Lines()), file = dir.file("settings/config.json")
        try FileManager.default.createDirectory(at: dir.file("settings"), withIntermediateDirectories: true)
        try Data(#"{ "voiceProfile": "moss-ear", }"#.utf8).write(to: file)
        #expect(try await settings.status().broken == [.init(file: "config.json", path: file.path, using: .defaults)])
        await #expect { try await settings.set(.voiceSound(false)) } throws: { if case SettingsClient.Failure.refused(.settingsBroken, _, let path) = $0 { path == file.path } else { false } }
        settings.close()
    }

    @MainActor
    @Test func looksAroundAService() async throws {
        let dir = TempDir(), log = Lines(), site = FakeSite(), settings: any SettingsService = client(dir, log)
        site.put(.text(#"{ "data": [{ "id": "a" }, { "id": "b", "capabilities": { "image_input": { "supported": true } } }] }"#), at: "/v1/models")
        let found = try await settings.models(of: ConnectionDraft(vendor: "compatible", baseUrl: "http://127.0.0.1:\(site.port)/v1"))
        #expect(found == [RemoteModel(id: "a", vision: nil), RemoteModel(id: "b", vision: true)])

        var steps: [CheckStep] = []
        let result = try await settings.check(ConnectionDraft(vendor: "compatible", baseUrl: "http://127.0.0.1:1/v1"), kind: .model, model: "a") { steps.append($0) }
        #expect(!result.ok && result.code == .offline && steps == [CheckStep(step: .connect, ok: false)], "那个端口没有人听")
        settings.close()
        #expect(log.all.isEmpty)
    }
}
