import AVFoundation
import Darwin
import Testing
@testable import AppCore

@Suite("权限那几页")
struct PermissionPageTests {
    private func page(_ permission: Permission, _ major: Int, _ minor: Int = 0) -> PermissionPage {
        PermissionPage.of(permission, on: OperatingSystemVersion(majorVersion: major, minorVersion: minor, patchVersion: 0))
    }

    /// 同一项权限，名字换过两次；27.3 起那一页不收拖动。
    @Test(arguments: [
        (15, 0, "辅助功能", true), (26, 0, "辅助功能", true), (26, 5, "辅助功能", true),
        (27, 0, "设备控制和数据访问", true), (27, 2, "设备控制和数据访问", true),
        (27, 3, "系统与 App 保护覆盖", false), (28, 0, "系统与 App 保护覆盖", false),
    ])
    func controlIsCalledDifferentThings(major: Int, minor: Int, name: String, takesDrops: Bool) {
        #expect(page(.control, major, minor).name == name && page(.control, major, minor).takesDrops == takesDrops)
    }

    @Test func theOtherTwoStayTheSame() {
        for (major, minor) in [(26, 0), (27, 0), (27, 3), (28, 0)] {
            #expect(page(.screenRecording, major, minor).takesDrops)
            #expect(!page(.microphone, major, minor).takesDrops, "麦克风那一页没有加号，也不收拖动，只能开关")
        }
    }

    /// 菜单里“没有麦克风权限”点下去，和以前去的是同一页。
    @Test func theMicrophoneLinkHasNotMoved() {
        #expect(PermissionPage.of(.microphone).link == "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone")
    }

    @Test func everyLinkIsAUsableAddress() {
        for permission in Permission.allCases { #expect(URL(string: page(permission, 27).link)?.scheme == "x-apple.systempreferences") }
    }
}

/// 被问的那一头是假的小程序；最后一条才在测试自己的进程里问一次系统，只读，不弹询问。
@Suite("问三样权限", .serialized, .timeLimit(.minutes(1)))
struct PermissionProbeTests {
    private let dir = TempDir()
    private func program(_ body: String) throws -> URL {
        let file = dir.file("app")
        try "#!/bin/sh\ncd \"\(dir.url.path)\"\n\(body)\n".write(to: file, atomically: true, encoding: .utf8)
        try FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: file.path)
        return file
    }

    @Test(arguments: [Place.fine, .better])
    func readsTheAnswer(place: Place) async throws {
        let app = try program(#"echo "$@" > args; env > env; echo noise >&2; echo '{"control":"some","mic":"granted","screenRecording":false}'"#)
        let answer = await PermissionProbe.run(app, at: place, environment: ["PATH": "/usr/bin:/bin", "HOME": "/h", "HAMMOCK_SECRETS_FILE": "/x", "SOME_KEY": "x"])
        #expect(answer == Permissions(mic: .granted, control: .some, screenRecording: false))
        #expect(dir.read("args") == "--probe-permissions\n")
        #expect(dir.read("env").contains("HOME=/h"))
        #expect(!dir.read("env").contains("SECRETS") && !dir.read("env").contains("SOME_KEY"))
    }

    @Test func noAnswerIsNil() async throws {
        #expect(await PermissionProbe.run(try program("echo something else"), at: .fine, environment: ["PATH": "/bin"]) == nil)
        #expect(await PermissionProbe.run(try program("exit 1"), at: .fine, environment: ["PATH": "/bin"]) == nil)
        #expect(await PermissionProbe.run(URL(fileURLWithPath: "/nonexistent/app"), at: .fine, environment: [:]) == nil)
    }

    @Test func oneThatHangsIsNotWaitedFor() async throws {
        let app = try program("echo $$ > pid; while :; do sleep 0.05; done"), began = Date()
        #expect(await PermissionProbe.run(app, at: .fine, environment: ["PATH": "/bin"], timeout: 0.5) == nil)
        #expect(Date().timeIntervalSince(began) < 3)
        #expect(!isAlive(pid_t(dir.read("pid").trimmingCharacters(in: .whitespacesAndNewlines)) ?? -1))
    }

    /// 位置正常时让它自己负责，不算在老进程头上；放在系统看着的文件夹里时不能这么起。
    @Test func answersForItselfOnlyWhereThatIsSafe() async throws {
        guard let symbol = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "responsibility_get_pid_responsible_for_pid") else { return }
        let responsible = unsafeBitCast(symbol, to: (@convention(c) (pid_t) -> pid_t).self)
        for (place, itself) in [(Place.fine, true), (.better, false), (.mustMove(.diskImage), false)] {
            try? FileManager.default.removeItem(at: dir.file("pid"))
            let app = try program("echo $$ > pid; sleep 1")
            let answer = Task { await PermissionProbe.run(app, at: place, environment: ["PATH": "/bin"]) }
            #expect(eventually { dir.read("pid").hasSuffix("\n") })
            let pid = pid_t(dir.read("pid").trimmingCharacters(in: .whitespacesAndNewlines)) ?? -1
            #expect((responsible(pid) == pid) == itself, "\(place)")
            #expect(await answer.value == nil)
        }
    }

    @Test func controlHasThreeAnswers() {
        #expect(Permissions.Control(trusted: true) { true } == .all)
        #expect(Permissions.Control(trusted: true) { nil } == .all, "早先的系统只有给和没给")
        #expect(Permissions.Control(trusted: true) { false } == .some)
        #expect(Permissions.Control(trusted: false) { true } == .none)
    }

    /// 27.3 才有的那两个常量是运行时按名字找的。这里拿一个早就有的来试这种找法。
    @Test func looksUpConstantsByName() {
        #expect(Permissions.constant("AVMediaTypeAudio") as String? == AVMediaType.audio.rawValue)
        #expect(Permissions.constant("kThereIsNoSuchConstant") == nil)
    }

    /// 写的那头和读的那头是同一种写法。
    @Test func bothEndsAgreeOnTheForm() throws {
        let line = try PermissionProbe.answer()
        #expect(!line.contains("\n"))
        #expect(try JSONDecoder().decode(Permissions.self, from: Data(line.utf8)) == Permissions.ask())
    }
}
