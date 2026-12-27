import Foundation
import Testing
@testable import AppCore

/// 约定第 4 节 status 的样子：每一种格子都有一个，另外混进几样这一版不认识的。
private let sample = #"""
{ "broken": [{ "file": "config.json", "path": "/somewhere/.config/hammock/config.json", "using": "backup" }], "someday": { "a": 1 },
  "vendors": [
    { "id": "openai", "name": "OpenAI", "blurb": "GPT", "kinds": ["model", "ear", "live", "someday"], "keyUrl": "https://openai.example/keys", "keyRequired": true, "verified": null, "pick": "gpt-6.1-terra", "someday": [],
      "fields": [{ "id": "workspace", "name": "业务空间编号", "hint": "在控制台右上角看", "url": "https://openai.example/console", "kinds": ["ear", "someday", "live"] }] },
    { "id": "compatible", "name": "其他", "blurb": "自己填地址", "kinds": ["model"], "keyUrl": null, "keyRequired": false, "verified": "2026-12-25", "pick": null } ],
  "connections": [
    { "id": "openai", "vendor": "openai", "name": "OpenAI", "hasKey": true, "tail": "4f2a", "from": "credentials", "host": "gateway.example" },
    { "id": "c_7f3a", "vendor": "compatible", "name": "我的服务", "baseUrl": "http://localhost:11434/v1", "hasKey": false, "tail": null, "from": null, "fields": { "workspace": "llm-1" } } ],
  "choices": {
    "model": [{ "id": "m_1", "label": "Qwen3-VL", "model": "qwen3-vl:32b", "connection": "c_7f3a", "vendor": "compatible", "ready": true, "mine": true }],
    "ear": [{ "id": "on-device", "label": "本机听写", "model": "SpeechTranscriber", "connection": "on-device", "vendor": null, "ready": true, "mine": false, "verified": "2026-12-25" }],
    "live": [{ "id": "gemini-live", "label": "Gemini Live", "model": "g", "connection": "gemini", "vendor": "gemini", "ready": false, "mine": false, "verified": null, "vision": true, "textOnly": true, "more": true }] },
  "roles": {
    "hands": { "value": "m_1", "from": "config", "using": "m_1", "why": "chosen" },
    "careful": { "value": "off", "from": "env", "using": null, "why": "off" },
    "standby": { "value": null, "from": "someday", "using": null, "why": "someday" } },
  "voice": { "mode": "live", "value": "gemini-live", "from": "config", "using": null, "why": "no_key", "locale": "zh-CN", "sound": false, "screen": true },
  "sees": [{ "who": "OpenAI（经 gateway.example）", "what": "screen", "when": ["icons", "hands_down", "someday"] }, { "who": "MOSS", "what": "someday", "when": ["always"] }],
  "settings": {
    "voiceLocale": { "value": null, "from": "default", "using": "zh-CN" },
    "screenHiddenApps": { "value": ["com.example.diary"], "from": "config", "using": ["com.example.diary"] },
    "screenSearchUrl": { "value": null, "from": "default", "using": null },
    "screenKeepAwake": { "value": false, "from": "env", "using": false },
    "voiceSound": { "value": false, "from": "config", "using": false },
    "systemProxy": { "value": null, "from": "default", "using": false },
    "systemCertificates": { "value": true, "from": "config", "using": true },
    "checkUpdates": { "value": null, "from": "default", "using": true },
    "someday": { "value": 1, "from": "default", "using": 1 } },
  "shell": { "hotkey": "cmd+shift+k", "reduceMotion": true },
  "restart": true, "importable": true }
"""#

private func status(_ json: String) throws -> SettingsStatus { try JSONDecoder().decode(SettingsStatus.self, from: Data(json.utf8)) }

@Suite("设置的样子")
struct SettingsStatusTests {
    @Test func readsEverythingTheContractLists() throws {
        let s = try status(sample)
        #expect(s.broken == [.init(file: "config.json", path: "/somewhere/.config/hammock/config.json", using: .backup)])
        #expect(s.vendors.map(\.id) == ["openai", "compatible"] && s.vendors[0].kinds == [.model, .ear, .live] && s.vendors[0].pick == "gpt-6.1-terra")
        #expect(s.vendors[0].fields == [.init(id: "workspace", name: "业务空间编号", hint: "在控制台右上角看", url: "https://openai.example/console", kinds: [.ear, .live])])
        #expect(s.vendors[1].verified == "2026-12-25" && !s.vendors[1].keyRequired && s.vendors[1].keyUrl == nil && s.vendors[1].fields.isEmpty)
        #expect(s.connections[0].tail == "4f2a" && s.connections[0].from == .credentials && s.connections[0].host == "gateway.example")
        #expect(s.connections[1].baseUrl == "http://localhost:11434/v1" && s.connections[1].from == nil && s.connections[1].fields == ["workspace": "llm-1"])
        #expect(s.choices[.model][0].mine && !s.choices[.model][0].vision && s.choices[.ear][0].verified == "2026-12-25")
        #expect(s.choices[.live][0].vision && s.choices[.live][0].textOnly && s.choices[.live][0].more)
        #expect(s.roles.hands == .init(value: "m_1", from: .config, using: "m_1", why: .chosen))
        #expect(s.roles.careful == .init(value: "off", from: .env, using: nil, why: .off))
        #expect(s.voice == .init(mode: .live, value: "gemini-live", from: .config, using: nil, why: .noKey, locale: "zh-CN", sound: false, screen: true))
        #expect(s.settings.screenHiddenApps.using == ["com.example.diary"] && s.settings.screenKeepAwake == .init(value: false, from: .env, using: false))
        #expect(s.settings.screenSearchUrl.using == nil && s.settings.systemCertificates.using && s.settings.checkUpdates.using)
        #expect(s.shell == .init(hotkey: "cmd+shift+k", reduceMotion: true) && s.restart && s.importable)
    }

    /// 主机那边先加了一个代号，设置窗口不能因此整个打不开。
    @Test func aWordItHasNotHeardOfIsNotTheEnd() throws {
        let s = try status(sample)
        #expect(s.roles.standby.why == .unknown && s.roles.standby.from == .unknown)
        #expect(s.sees[0].when == [.icons, .handsDown, .unknown] && s.sees[1].what == .unknown)
    }

    /// 平时的回答里没有的几格，等于什么都没改过。
    @Test func whatIsLeftOutHasItsDefault() throws {
        var json = try #require(try JSONSerialization.jsonObject(with: Data(sample.utf8)) as? [String: Any])
        json["broken"] = NSNull()
        for key in ["shell", "restart", "importable"] { json[key] = nil }
        var voice = json["voice"] as! [String: Any], settings = json["settings"] as! [String: Any]
        for key in ["sound", "screen", "why"] { voice[key] = nil }
        settings["voiceSound"] = nil
        (json["voice"], json["settings"]) = (voice, settings)
        let s = try status(String(decoding: try JSONSerialization.data(withJSONObject: json), as: UTF8.self))
        #expect(s.broken == nil && s.shell == .init(hotkey: nil, reduceMotion: nil) && !s.restart && !s.importable)
        #expect(s.voice.sound && !s.voice.screen && s.settings.voiceSound == .init(value: nil, from: .default, using: true), "没写就是出声，和以前一样")
    }

    @Test func survivesARoundTrip() throws {
        let s = try status(sample)
        #expect(try JSONDecoder().decode(SettingsStatus.self, from: JSONEncoder().encode(s)) == s)
    }
}

/// 那头是个 sh 脚本：把听到的记在 got 里，有 <op>.steps 就先报过程，再照 <op>.json 回。
@Suite("带类型的问法", .serialized, .timeLimit(.minutes(1)))
@MainActor
struct SettingsServiceTests {
    private let dir = TempDir()
    private let log = Lines()

    private func service(_ answers: [String: String], steps: [String: [String]] = [:]) throws -> any SettingsService {
        for (op, answer) in answers { try answer.replacing("\n", with: " ").write(to: dir.file("\(op).json"), atomically: true, encoding: .utf8) }
        for (op, lines) in steps { try lines.joined(separator: "\n").appending("\n").write(to: dir.file("\(op).steps"), atomically: true, encoding: .utf8) }
        let log = log, command = dir.script(#"""
        while IFS= read -r line; do
          printf '%s\n' "$line" >> $DIR/got
          id=$(printf '%s' "$line" | sed 's/.*"id":\([0-9]*\).*/\1/'); op=$(printf '%s' "$line" | sed 's/.*"op":"\([^"]*\)".*/\1/')
          [ -f $DIR/$op.steps ] && while read -r step; do printf '{"id":%s,"progress":%s}\n' "$id" "$step"; done < $DIR/$op.steps
          [ -f $DIR/$op.json ] && printf '{"id":%s,"ok":true,"result":%s}\n' "$id" "$(cat $DIR/$op.json)"
        done
        """#)
        return SettingsClient(makeCommand: { command }, note: { log.add($0) })
    }
    /// 送过去的，不算编号。
    private func got() -> [NSDictionary] {
        dir.read("got").split(separator: "\n").compactMap {
            var said = try? JSONSerialization.jsonObject(with: Data($0.utf8)) as? [String: Any]
            said?["id"] = nil
            return said as NSDictionary?
        }
    }

    @Test func changesAreSentUnderTheirOwnNames() async throws {
        let s = try service(["set": sample])
        #expect(try await s.set(.voiceProfile("gemini-live"), .voiceSound(false), .screenKeepAwake(nil)).restart)
        _ = try await s.set(.screenProfile("a"), .screenCarefulProfile("off"), .screenStandbyProfile(nil), .voiceLocale("en-US"), .screenHiddenApps(["com.example.diary"]),
                            .screenSearchUrl("https://find.example/?q=%s"), .systemProxy(true), .systemCertificates(false), .checkUpdates(nil))
        #expect(got() == [
            ["op": "set", "patch": ["voiceProfile": "gemini-live", "voiceSound": false, "screenKeepAwake": NSNull()]],
            ["op": "set", "patch": ["screenProfile": "a", "screenCarefulProfile": "off", "screenStandbyProfile": NSNull(), "voiceLocale": "en-US", "screenHiddenApps": ["com.example.diary"],
                                    "screenSearchUrl": "https://find.example/?q=%s", "systemProxy": true, "systemCertificates": false, "checkUpdates": NSNull()]],
        ], "null 是恢复缺省；没提到的不在里面")
        s.close()
    }

    /// 先问再存：送的和真的存一模一样，多一个 dry，回的是改了以后会有的样子。
    @Test func askingFirstSaysSoOnTheWire() async throws {
        let answer = "{ \"status\": \(sample) }", s = try service(["set": answer, "connection.save": answer])
        #expect(try await s.preview([.screenCarefulProfile("gpt-6.1-terra"), .voiceSound(nil)]) == status(sample))
        #expect(try await s.preview(ConnectionDraft(vendor: "openai", fields: ["workspace": "llm-1"], key: "fake-key-for-tests")) == status(sample))
        #expect(got() == [
            ["op": "set", "dry": true, "patch": ["screenCarefulProfile": "gpt-6.1-terra", "voiceSound": NSNull()]],
            ["op": "connection.save", "dry": true, "vendor": "openai", "fields": ["workspace": "llm-1"], "key": "fake-key-for-tests"],
        ])
        s.close()
    }

    @Test func connectionsAndModels() async throws {
        let connection = #"{ "id": "c_1", "vendor": "compatible", "name": "我的服务", "baseUrl": "http://localhost:1/v1", "hasKey": true, "tail": "t3st", "from": "credentials" }"#
        let choice = #"{ "id": "m_1", "label": "试试", "model": "a", "connection": "c_1", "vendor": "compatible", "ready": true, "mine": true }"#
        let s = try service([
            "connection.save": "{ \"connection\": \(connection), \"restart\": false }", "connection.remove": #"{ "restart": true }"#,
            "connection.models": #"[{ "id": "a", "vision": true }, { "id": "b", "vision": null }]"#,
            "model.save": "{ \"model\": \(choice), \"restart\": true }", "model.remove": #"{ "restart": false }"#, "reset": sample, "import": sample,
        ])
        let saved = try await s.save(ConnectionDraft(vendor: "compatible", name: "我的服务", baseUrl: "http://localhost:1/v1", key: "fake-key-for-tests"))
        #expect(saved.connection.id == "c_1" && saved.connection.from == .credentials && !saved.restart)
        _ = try await s.save(ConnectionDraft(connection: "qwen", fields: ["workspace": "llm-1"]))
        #expect(try await s.models(of: ConnectionDraft(connection: "c_1")).map(\.vision) == [true, nil])
        let model = try await s.save(ModelDraft(kind: .model, connection: "c_1", model: "a", label: "试试"))
        #expect(model.model.id == "m_1" && model.restart)
        #expect(try await s.remove(model: "m_1") == Removed(restart: false))
        #expect(try await s.remove(connection: "c_1") == Removed(restart: true))
        #expect(try await s.reset([.keys, .settings]).restart)
        #expect(try await s.bringOld() == status(sample))
        #expect(got() == [
            ["op": "connection.save", "vendor": "compatible", "name": "我的服务", "baseUrl": "http://localhost:1/v1", "key": "fake-key-for-tests"],
            ["op": "connection.save", "connection": "qwen", "fields": ["workspace": "llm-1"]],
            ["op": "connection.models", "connection": "c_1"],
            ["op": "model.save", "kind": "model", "connection": "c_1", "model": "a", "label": "试试"],
            ["op": "model.remove", "model": "m_1"], ["op": "connection.remove", "connection": "c_1"], ["op": "reset", "what": ["settings", "keys"]],
            ["op": "import"],
        ])
        s.close()
    }

    /// 旧设置有几份没带成的，回答里带着是哪几份；平时问现状没有这一格。
    @Test func bringingTheOldOnesSaysWhichStayedBehind() async throws {
        let left = #", "left": [{ "file": "config.json", "why": "broken" }, { "file": "secrets.env", "why": "unreadable" }, { "file": "shell.json", "why": "someday" }] }"#
        let s = try service(["status": sample, "import": String(sample.dropLast(2)) + left])
        #expect(try await s.status().left.isEmpty)
        #expect(try await s.bringOld().left == [.init(file: "config.json", why: .broken), .init(file: "secrets.env", why: .unreadable), .init(file: "shell.json", why: .unknown)])
        s.close()
    }

    /// 设置文件坏了的，说得出是哪一个。
    @Test func aBrokenFileIsNamed() async throws {
        let command = dir.script(#"""
        while IFS= read -r line; do echo '{"id":1,"ok":false,"error":{"code":"settings_broken","message":"设置文件不是合法的 JSON","path":"/somewhere/config.json"}}'; done
        """#)
        let s = SettingsClient(makeCommand: { command })
        await #expect(throws: SettingsClient.Failure.refused(.settingsBroken, message: "设置文件不是合法的 JSON", path: "/somewhere/config.json")) { try await s.set(.voiceSound(true)) }
        s.close()
    }

    @Test func tryingOneOutReportsEachStepFirst() async throws {
        let s = try service(["connection.check": #"{ "ok": true, "code": null, "ms": 640, "vision": null, "coordSpace": null, "precise": null, "text": "打开备忘录", "taskMs": 1800 }"#],
                            steps: ["connection.check": ["connect", "key", "words", "task", "someday"].map { #"{"step":"\#($0)","ok":true}"# }])
        var steps: [CheckStep.Step] = []
        let result = try await s.check(ConnectionDraft(vendor: "gemini", key: "fake-key-for-tests"), kind: .live, model: "g") { steps.append($0.step) }
        #expect(steps == [.connect, .key, .words, .task, .unknown], "回答到的时候，过程已经报完了")
        #expect(result.ok && result.code == nil && result.ms == 640 && result.text == "打开备忘录" && result.taskMs == 1800)
        #expect(got() == [["op": "connection.check", "vendor": "gemini", "key": "fake-key-for-tests", "kind": "live", "model": "g"]])
        s.close()
    }

    /// 界面上的“取消”就是取消那个 Task。
    @Test func cancellingIsCancellingTheTask() async throws {
        let s = try service([:])
        let trying = Task { try await s.check(ConnectionDraft(connection: "openai"), kind: .model, model: "a") { _ in } }
        #expect(try await soon { got().count == 1 })
        trying.cancel()
        await #expect(throws: CancellationError.self) { try await trying.value }
        #expect(try await soon { got().last == ["op": "cancel", "target": 1] })
        s.close()
    }

    /// 回答不是约定的样子：记下是哪一格，不记里面写了什么。
    @Test func anOddAnswerIsNamedNotQuoted() async throws {
        let s = try service(["connection.save": #"{ "connection": { "id": "c_1", "vendor": "x", "name": "机密的话", "hasKey": "机密的话" }, "restart": false }"#, "status": "{}"])
        await #expect(throws: SettingsClient.Failure.broken("connection.save 的回答和约定的不一样")) { try await s.save(ConnectionDraft(vendor: "x")) }
        await #expect(throws: SettingsClient.Failure.self) { try await s.status() }
        #expect(log.all == ["设置命令：connection.save 的回答和约定的不一样，在 connection.hasKey", "设置命令：status 的回答和约定的不一样，在 vendors"])
        s.close()
    }

    @Test func aDraftNeverShowsItsKey() {
        let draft = ConnectionDraft(vendor: "openai", key: "fake-key-for-tests")
        #expect("\(draft)" == "openai，填了密钥" && "\(ConnectionDraft(connection: "c_1"))" == "c_1")
    }

    /// 约定里的代号一个不少；没听说过的不当成别的。
    @Test func knowsEveryCodeInTheContract() throws {
        let contract = try String(contentsOf: repo.appendingPathComponent("docs/dev/product-contract.md"), encoding: .utf8)
        // 试这台 Mac 的听写，另有两个写在第 7 节
        let lines = contract.split(separator: "\n").filter { $0.hasPrefix("错误代号") || $0.contains("听写坏了分两个代号") }
        let listed = Set(lines.flatMap { $0.matches(of: /`([a-z_]+)`/).map { String($0.1) } })
        #expect(listed.count > 15 && listed == Set(SettingsCode.allCases.map(\.rawValue)).subtracting(["unknown"]))
        #expect(try JSONDecoder().decode([SettingsCode].self, from: Data(#"["someday"]"#.utf8)) == [.unknown])
    }
}
