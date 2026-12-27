import Foundation
import Testing
@testable import AppCore

/// 那头是临时目录里的 sh 脚本，不起真的设置命令。脚本把听到的每一行记在 got 里。
@Suite("问设置命令", .serialized, .timeLimit(.minutes(1)))
struct SettingsClientTests {
    private struct Name: Decodable, Equatable { var name: String }
    private let dir = TempDir()
    private let log = Lines()

    private static let script = #"""
    echo $$ >> $DIR/pids
    say() { printf '%s\n' "$1"; }
    while IFS= read -r line; do
      printf '%s\n' "$line" >> $DIR/got
      id=$(printf '%s' "$line" | sed 's/.*"id":\([0-9]*\).*/\1/')
      case "$line" in
        *'"op":"name"'*) say "{\"id\":$id,\"ok\":true,\"result\":{\"name\":\"n$id\"}}" ;;
        *'"op":"check"'*)
          say "{\"id\":$id,\"progress\":{\"step\":\"connect\",\"ok\":true}}"
          say "{\"id\":$id,\"progress\":{\"step\":\"key\",\"ok\":false}}"
          say "{\"id\":$id,\"ok\":true,\"result\":{\"name\":\"checked\"}}" ;;
        *'"op":"refuse"'*) say "{\"id\":$id,\"ok\":false,\"error\":{\"code\":\"bad_key\",\"message\":\"x\"}}" ;;
        *'"op":"hold"'*) held=$id ;;
        *'"op":"release"'*) say "{\"id\":$id,\"ok\":true,\"result\":{\"name\":\"second\"}}"; say "{\"id\":$held,\"ok\":true,\"result\":{\"name\":\"first\"}}" ;;
        *'"op":"cancel"'*) say "{\"id\":$held,\"ok\":true,\"result\":{\"name\":\"too late\"}}" ;;
        *'"op":"big"'*) say "{\"id\":$id,\"ok\":true,\"result\":{\"name\":\"$(head -c 2000000 /dev/zero | tr '\0' a)\"}}" ;;
        *'"op":"mutter"'*) say "what was said"; say '{"ok":true}'; say "{\"id\":$id,\"ok\":true}" ;;
        *'"op":"complain"'*) say "bad request: $line" >&2; say "{\"id\":$id,\"ok\":true,\"result\":{\"name\":\"ok\"}}" ;;
        *'"op":"die"'*) say "dying" >&2; exit 1 ;;
      esac
    done
    echo bye >> $DIR/bye
    """#

    private func client(_ script: String = Self.script) -> SettingsClient {
        let command = dir.script(script), log = log
        return SettingsClient(makeCommand: { command }, note: { log.add($0) })
    }
    private func got() -> [NSDictionary] {
        dir.read("got").split(separator: "\n").compactMap { try? JSONSerialization.jsonObject(with: Data($0.utf8)) as? NSDictionary }
    }
    private var starts: Int { dir.read("pids").split(separator: "\n").count }

    @Test func oneQuestionOneAnswer() async throws {
        struct Patch: Encodable { var patch: [String: String?] }
        let c = client()
        #expect(starts == 0, "用到才起")
        #expect(try await c.ask("name", as: Name.self) == Name(name: "n1"))
        #expect(try await c.ask("name", Patch(patch: ["voiceProfile": "someone", "voiceLocale": nil]), as: Name.self) == Name(name: "n2"))
        #expect(got() == [["id": 1, "op": "name"], ["id": 2, "op": "name", "patch": ["voiceProfile": "someone", "voiceLocale": NSNull()]]], "null 是恢复缺省，不能丢")
        #expect(starts == 1, "起一次一直用")
        c.close()
    }

    @Test func progressComesBeforeTheAnswer() async throws {
        let c = client(), seen = Lines()
        let answer = try await c.ask("check", as: Name.self) { seen.add("\($0.step) \($0.ok)") }
        #expect(answer == Name(name: "checked"))
        #expect(seen.all == ["connect true", "key false"])
        c.close()
    }

    @Test func aRefusalCarriesItsCode() async {
        let c = client()
        await #expect(throws: SettingsClient.Failure.refused(.badKey, message: "x")) { try await c.ask("refuse") }
        c.close()
    }

    @Test func answersFindTheirOwnQuestions() async throws {
        let c = client()
        let first = Task { try await c.ask("hold", as: Name.self) }
        #expect(eventually { got().count == 1 })
        #expect(try await c.ask("release", as: Name.self) == Name(name: "second"))
        #expect(try await first.value == Name(name: "first"))
        c.close()
    }

    /// 取消要马上还给界面，不等那头。那头后来又答了，也不能落到别的问题上。
    @Test func cancellingReturnsAtOnceAndTellsTheOtherSide() async throws {
        let c = client()
        let task = Task { try await c.ask("hold") }
        #expect(eventually { got().count == 1 })
        task.cancel()
        await #expect(throws: CancellationError.self) { try await task.value }
        #expect(try await c.ask("name", as: Name.self) == Name(name: "n2"))
        #expect(got()[1] == ["op": "cancel", "target": 1])
        c.close()
    }

    @Test func aTaskAlreadyCancelledDoesNotHang() async throws {
        let c = client()
        let task = Task {
            withUnsafeCurrentTask { $0?.cancel() }
            return try await c.ask("hold")
        }
        await #expect(throws: CancellationError.self) { try await task.value }
        #expect(try await c.ask("name", as: Name.self) == Name(name: "n2"))
        c.close()
    }

    @Test func whenItDiesTheNextQuestionStartsANewOne() async throws {
        let c = client()
        let waiting = Task { try await c.ask("hold") }
        #expect(eventually { got().count == 1 })
        await #expect(throws: SettingsClient.Failure.self) { try await c.ask("die") }
        await #expect(throws: SettingsClient.Failure.self) { try await waiting.value }
        #expect(try await c.ask("name", as: Name.self) == Name(name: "n3"))
        #expect(starts == 2)
        #expect(log.all.contains("设置命令：dying"), "它最后说的话进日志")
        c.close()
    }

    @Test func aCommandThatCannotStartSaysSo() async throws {
        let good = dir.script(Self.script), broken = Counter()
        let c = SettingsClient(makeCommand: {
            broken.bump()
            return broken.value == 1 ? HostCommand(executable: "/nonexistent/node", arguments: [], environment: [:], workingDirectory: nil) : good
        })
        await #expect { try await c.ask("name") } throws: { "\($0)".contains("/nonexistent/node") }
        #expect(try await c.ask("name", as: Name.self) == Name(name: "n2"))
        c.close()
    }

    @Test func anAnswerOfTheWrongShapeIsAnError() async {
        struct Other: Decodable { var number: Int }
        let c = client()
        await #expect(throws: SettingsClient.Failure.broken("name 的回答和约定的不一样")) { try await c.ask("name", as: Other.self) }
        c.close()
    }

    /// 模型多的服务，一份名单就有几百 KB。
    @Test func aLongAnswerArrivesWhole() async throws {
        let c = client()
        #expect(try await c.ask("big", as: Name.self).name.count == 2_000_000)
        c.close()
    }

    /// 密钥只往那头写。那头要是把它带进了报错，进日志之前也要抹掉，长得不像密钥的也一样。
    @Test func aKeyNeverReachesTheLog() async throws {
        struct Save: Encodable { var vendor = "someone"; var key = "FAKE.not/a+real_key" }
        let c = client()
        _ = try await c.ask("complain", Save())
        #expect(got()[0]["key"] as? String == "FAKE.not/a+real_key")
        #expect(eventually { log.all.contains { $0.contains("bad request") } })
        #expect(log.all.allSatisfy { !$0.contains("real_key") }, "\(log.all)")
        c.close()
    }

    @Test func whatItCannotReadIsCountedNotQuoted() async throws {
        let c = client()
        _ = try await c.ask("mutter")
        #expect(log.all == ["设置命令说了一句看不懂的（13 个字节）", "设置命令说了一句看不懂的（11 个字节）"])
        c.close()
    }

    @Test func closingHangsUpAndAskingAgainStartsOver() async throws {
        let c = client()
        let waiting = Task { try await c.ask("hold") }
        #expect(eventually { got().count == 1 })
        c.close()
        await #expect(throws: SettingsClient.Failure.broken("关掉了")) { try await waiting.value }
        #expect(eventually { dir.read("bye") == "bye\n" }, "断了标准输入，它自己退")
        #expect(try await c.ask("name", as: Name.self) == Name(name: "n2"))
        #expect(starts == 2)
        c.close()
    }

    @Test func oneThatWillNotLeaveIsEnded() async throws {
        let c = client("trap '' TERM; echo $$ >> $DIR/pids; read -r line; echo '{\"id\":1,\"ok\":true}'; while :; do sleep 0.05; done")
        _ = try await c.ask("name")
        let pid = pid_t(dir.read("pids").trimmingCharacters(in: .whitespacesAndNewlines)) ?? -1
        #expect(isAlive(pid))
        c.close()
        #expect(eventually(4) { !isAlive(pid) })
    }

    @Test func lettingGoOfTheClientEndsTheCommand() async throws {
        var c: SettingsClient? = client()
        _ = try await c!.ask("name")
        c = nil
        #expect(eventually { dir.read("bye") == "bye\n" })
    }
}

final class Lines: @unchecked Sendable {
    private let lock = NSLock()
    private var lines: [String] = []
    func add(_ line: String) { lock.withLock { lines.append(line) } }
    var all: [String] { lock.withLock { lines } }
}
