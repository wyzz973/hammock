// Shared helper admission preserves connection settings and private runtime ownership.
import Foundation
import Darwin
import Testing
@testable import HammockDriver

private let runtimeKey = String(repeating: "a", count: 64)

private func hello(overrides: [String: JSONValue] = [:], token: JSONValue? = nil) throws -> Data {
    var config: [String: JSONValue] = [
        "maxRequestBytes": .number(4096), "maxResponseBytes": .number(8192), "axTimeoutMs": .number(250), "timeoutMs": .number(8000), "graceMs": .number(500),
    ]
    config.merge(overrides) { _, value in value }
    var fields: [String: JSONValue] = ["type": .string("hello"), "protocol": .number(1), "runtimeKey": .string(runtimeKey), "config": .object(config)]
    fields["token"] = token
    return try JSONEncoder().encode(JSONValue.object(fields))
}

@Test func admitsPerConnectionConfiguration() throws {
    let configuration = try HelperConfiguration(hello: hello(), runtimeKey: runtimeKey)
    #expect(configuration.maxRequestBytes == 4096)
    #expect(configuration.maxResponseBytes == 8192)
    #expect(configuration.axTimeoutSeconds == 0.25)
    #expect(configuration.timeoutSeconds == 8)
    #expect(configuration.shutdownGraceSeconds == 0.5)
    #expect(throws: NativeFailure.self) {
        try HelperConfiguration(hello: hello(), runtimeKey: String(repeating: "b", count: 64))
    }
}

@Test(arguments: [
    ("maxRequestBytes", JSONValue.number(1023)), ("maxResponseBytes", .number(1.5)),
    ("axTimeoutMs", .number(0)), ("timeoutMs", .string("8000")), ("graceMs", .number(-1)),
    ("unexpected", .bool(true)), ("recentActivityWindowMs", .number(1001)),
])
func refusesInvalidSharedConfiguration(_ name: String, _ value: JSONValue) throws {
    #expect(throws: NativeFailure.self) { try HelperConfiguration(hello: hello(overrides: [name: value]), runtimeKey: runtimeKey) }
}

@Test func runtimeDirectoryComesFromTheCommandLineNeverFromAClient() throws {
    #expect(try HelperConfiguration(arguments: []).runtimeDirectory == "/tmp/hammock-driver-\(getuid())")
    #expect(try HelperConfiguration(arguments: ["--runtime-directory", "/tmp/mine"]).runtimeDirectory == "/tmp/mine")
    #expect(throws: NativeFailure.self) { try HelperConfiguration(hello: hello(overrides: ["runtimeDirectory": .string("/tmp/mine")]), runtimeKey: runtimeKey) }
}

@Test func rejectsSharedHelloFieldsAndProtocolVersions() throws {
    let base = try JSONDecoder().decode(JSONValue.self, from: hello())
    for (name, value) in [("protocol", JSONValue.number(2)), ("type", .string("request")), ("extra", .null)] {
        var fields = try #require(base.object)
        fields[name] = value
        let data = try JSONEncoder().encode(JSONValue.object(fields))
        #expect(throws: NativeFailure.self) { try HelperConfiguration(hello: data, runtimeKey: runtimeKey) }
    }
}

@Test func versionLocksStayExclusiveUntilOwnerRelease() throws {
    let directory = "/tmp/cua-\(UUID().uuidString.prefix(12))"
    let options = try SharedHelperOptions(arguments: ["--ensure-shared", "--runtime-key", runtimeKey,
                                                     "--runtime-directory", directory, "--startup-timeout-ms", "1000"])
    try options.prepareDirectory()
    defer { try? FileManager.default.removeItem(atPath: directory) }
    var first = try SharedHelperLock(path: options.versionLockPath)
    #expect(first != nil)
    try withExtendedLifetime(first) {
        let competing = try SharedHelperLock(path: options.versionLockPath)
        #expect(competing == nil)
    }
    first = nil
    let successor = try SharedHelperLock(path: options.versionLockPath)
    #expect(successor != nil)
}

@Test func refusesRuntimeDirectoriesOthersCanEnter() throws {
    let directory = "/tmp/cua-\(UUID().uuidString.prefix(12))"
    guard mkdir(directory, 0o700) == 0, chmod(directory, 0o750) == 0 else { throw SharedSocket.failure("Creating fixture directory") }
    defer { rmdir(directory) }
    let options = try SharedHelperOptions(arguments: ["--ensure-shared", "--runtime-key", runtimeKey,
                                                     "--runtime-directory", directory, "--startup-timeout-ms", "1000"])
    #expect(throws: NativeFailure.self) { try options.prepareDirectory() }
}

@Test func refusesSymlinkRuntimeDirectories() throws {
    let directory = "/tmp/cua-\(UUID().uuidString.prefix(12))"
    guard symlink("/tmp", directory) == 0 else { throw SharedSocket.failure("Creating fixture symlink") }
    defer { unlink(directory) }
    let options = try SharedHelperOptions(arguments: ["--ensure-shared", "--runtime-key", runtimeKey,
                                                     "--runtime-directory", directory, "--startup-timeout-ms", "1000"])
    #expect(throws: NativeFailure.self) { try options.prepareDirectory() }
}

@Test func validatesSharedLaunchIdentityAndSocketPath() throws {
    for arguments in [
        ["--ensure-shared", "--runtime-key", "invalid", "--runtime-directory", "/tmp/cua", "--startup-timeout-ms", "1000"],
        ["--serve", "--runtime-key", runtimeKey, "--runtime-directory", "relative", "--startup-timeout-ms", "1000"],
        ["--serve", "--runtime-key", runtimeKey, "--runtime-directory", "/tmp/cua", "--startup-timeout-ms", "1000", "--startup-id", "invalid"],
        ["--ensure-shared", "--runtime-key", runtimeKey, "--runtime-directory", "/tmp/cua", "--startup-timeout-ms", "1000", "--startup-id", UUID().uuidString],
        ["--serve", "--runtime-key", runtimeKey, "--runtime-directory", "/tmp/cua", "--startup-timeout-ms", "0"],
        ["--serve", "--runtime-key", runtimeKey, "--runtime-directory", "/" + String(repeating: "x", count: 100), "--startup-timeout-ms", "1000"],
    ] {
        #expect(throws: NativeFailure.self) { try SharedHelperOptions(arguments: arguments) }
    }
}

@Test func startupFailuresAreScopedToOneLaunchAttempt() throws {
    let directory = "/tmp/cua-\(UUID().uuidString.prefix(12))"
    let arguments = ["--serve", "--runtime-key", runtimeKey, "--runtime-directory", directory,
                     "--startup-timeout-ms", "5000", "--startup-id"]
    let options = try SharedHelperOptions(arguments: arguments + [UUID().uuidString])
    try options.prepareDirectory()
    defer { try? FileManager.default.removeItem(atPath: directory) }
    let other = try SharedHelperOptions(arguments: arguments + [UUID().uuidString])
    try options.recordStartupFailure(NativeFailure(code: "NATIVE_RUNTIME_CONFLICT", message: "path is occupied"))
    let failure = try SharedHelperOptions.startupFailure(at: options.failurePath)
    #expect(failure?.code == "NATIVE_RUNTIME_CONFLICT")
    #expect(failure?.message == "path is occupied")
    #expect(try SharedHelperOptions.startupFailure(at: other.failurePath) == nil)
    var info = stat()
    let path = try #require(options.failurePath)
    #expect(lstat(path, &info) == 0)
    #expect(info.st_mode & 0o777 == 0o600)
}

@Test func readinessUsesTheRemainingStartupBudget() throws {
    let directory = "/tmp/cua-\(UUID().uuidString.prefix(12))"
    let options = try SharedHelperOptions(arguments: ["--ensure-shared", "--runtime-key", runtimeKey,
        "--runtime-directory", directory, "--startup-timeout-ms", "5000"])
    try options.prepareDirectory()
    defer { try? FileManager.default.removeItem(atPath: directory) }
    let start = DispatchTime.now().uptimeNanoseconds
    do {
        _ = try options.existingReady(deadline: start)
        Issue.record("Expired startup returned readiness")
    } catch let error as NativeFailure { #expect(error.code == "NATIVE_STARTUP_TIMEOUT") }
    #expect(Double(DispatchTime.now().uptimeNanoseconds - start) / 1_000_000 < 1000 * slack)
}

@Test func exitedStartupProcessFailsWithoutRunningTheMainRunLoop() throws {
    let directory = "/tmp/cua-\(UUID().uuidString.prefix(12))"
    let options = try SharedHelperOptions(arguments: ["--ensure-shared", "--runtime-key", runtimeKey,
        "--runtime-directory", directory, "--startup-timeout-ms", "5000"])
    try options.prepareDirectory()
    defer { try? FileManager.default.removeItem(atPath: directory) }
    let child = Process()
    child.executableURL = URL(fileURLWithPath: "/usr/bin/true")
    try child.run()
    child.waitUntilExit()
    let start = DispatchTime.now().uptimeNanoseconds
    do {
        _ = try options.existingReady(deadline: options.startupDeadline(), launchedPID: child.processIdentifier)
        Issue.record("Exited startup returned readiness")
    } catch let error as NativeFailure { #expect(error.code == "NATIVE_STARTUP") }
    #expect(Double(DispatchTime.now().uptimeNanoseconds - start) / 1_000_000 < 1000 * slack)
}

// ───── 直接从别的应用包里起：一次性的口令 ─────

private let token = String(repeating: "0f", count: 32)

private func serve(_ extra: [String] = [], timeoutMs: Int = 1000, mode: String = "--serve") throws -> SharedHelperOptions {
    try SharedHelperOptions(arguments: [mode, "--runtime-key", runtimeKey, "--runtime-directory", "/tmp/cua-token", "--startup-timeout-ms", String(timeoutMs)] + extra)
}

private func code(_ body: () throws -> Void) -> String? {
    do { try body(); return nil } catch { return (error as? NativeFailure)?.code ?? "\(error)" }
}

@Test func onlyServerModeReadsALaunchTokenFromAnInheritedDescriptor() throws {
    #expect(try serve().tokenDescriptor == nil && serve().readToken() == nil)
    #expect(try serve(["--token-fd", "0"]).tokenDescriptor == 0)
    #expect(try serve(["--token-fd", "7"]).tokenDescriptor == 7)
    for value in ["1", "2", "-1", "0x0", "stdin", ""] { #expect(throws: NativeFailure.self, "\(value)") { try serve(["--token-fd", value]) } }
    #expect(throws: NativeFailure.self) { try serve(["--token-fd", "0"], mode: "--ensure-shared") }
}

private let writtenTokens: [(String, Bool)] = [
    ("\(token)\n", true), ("\(token)\nmore", true),
    ("", false), ("\n", false), (token, false), ("\(token.dropLast())\n", false), ("\(token)0\n", false), ("\(token.uppercased())\n", false),
    ("\(token.dropLast())g\n", false),
]
@Test(arguments: writtenTokens)
func aLaunchTokenIsOneLineOfSixtyFourHexDigits(written: String, accepted: Bool) throws {
    var ends: [Int32] = [0, 0]
    try #require(pipe(&ends) == 0)
    _ = written.withCString { Darwin.write(ends[1], $0, strlen($0)) }
    close(ends[1])
    let options = try serve(["--token-fd", String(ends[0])])
    if accepted { #expect(try options.readToken() == token) } else { #expect(code { _ = try options.readToken() } == "NATIVE_TOKEN") }
}

@Test func theTokenPipeIsClosedOnceRead() throws {
    var ends: [Int32] = [0, 0]
    try #require(pipe(&ends) == 0)
    defer { close(ends[1]) }
    _ = fcntl(ends[1], F_SETNOSIGPIPE, 1)
    _ = "\(token)\n".withCString { Darwin.write(ends[1], $0, strlen($0)) }
    #expect(try serve(["--token-fd", String(ends[0])]).readToken() == token)
    #expect(Darwin.write(ends[1], "x", 1) == -1 && errno == EPIPE)
}

@Test func aLaunchTokenThatNeverComesEndsTheStart() throws {
    var ends: [Int32] = [0, 0]
    try #require(pipe(&ends) == 0)
    defer { close(ends[1]) }
    let options = try serve(["--token-fd", String(ends[0])], timeoutMs: 200)
    let started = ContinuousClock.now
    #expect(code { _ = try options.readToken() } == "NATIVE_TOKEN")
    #expect(ContinuousClock.now - started < .seconds(5))
}

@Test func aHelperStartedWithATokenAdmitsOnlyClientsThatPresentIt() throws {
    func admit(_ hello: Data, token: String?) -> String? { code { _ = try HelperConfiguration(hello: hello, runtimeKey: runtimeKey, token: token) } }
    #expect(admit(try hello(token: .string(token)), token: token) == nil)
    #expect(try HelperConfiguration(hello: hello(token: .string(token)), runtimeKey: runtimeKey, token: token).maxRequestBytes == 4096)
    for wrong in [nil, .null, .string(""), .string(String(repeating: "0", count: 64)), .string(token + "0"), .string(String(token.dropLast())), .number(1)] as [JSONValue?] {
        #expect(admit(try hello(token: wrong), token: token) == "NATIVE_TOKEN", "\(String(describing: wrong))")
    }
    // 口令对了，别的规矩照旧。
    let other = try JSONDecoder().decode(JSONValue.self, from: hello(token: .string(token)))
    var fields = try #require(other.object)
    fields["extra"] = .null
    #expect(admit(try JSONEncoder().encode(JSONValue.object(fields)), token: token) == "NATIVE_PROTOCOL")
    // 没带口令起的驱动照旧：多一个字段就拒绝，哪怕叫口令。
    #expect(admit(try hello(), token: nil) == nil)
    #expect(admit(try hello(token: .string(token)), token: nil) == "NATIVE_PROTOCOL")
}

/// 嵌在别的应用包里的，看屏幕用的是外层应用的授权：没有口令就谁都能把它单独起来用。
@Test func aNestedHelperStartsOnlyWithAToken() {
    let nested = URL(fileURLWithPath: "/Applications/Outer.app/Contents/Helpers/Helper.app"), alone = URL(fileURLWithPath: "/tmp/generation/Helper.app")
    #expect(code { try SharedHelperOptions.requireToken(nil, application: nested) } == "NATIVE_TOKEN")
    #expect(code { try SharedHelperOptions.requireToken(token, application: nested) } == nil)
    #expect(code { try SharedHelperOptions.requireToken(nil, application: alone) } == nil)
    #expect(code { try SharedHelperOptions.requireToken(nil, application: URL(fileURLWithPath: "/tmp/build/Debug")) } == nil)
}

// ───── 直接起的只收起它的那个进程 ─────

private func dial(_ path: String) throws -> SharedSocket {
    let channel = SharedSocket(descriptor: socket(AF_UNIX, SOCK_STREAM, 0))
    var address = sockaddr_un()
    address.sun_family = sa_family_t(AF_UNIX)
    address.sun_len = UInt8(MemoryLayout<sockaddr_un>.size)
    withUnsafeMutableBytes(of: &address.sun_path) { $0.copyBytes(from: Array(path.utf8) + [0]) }
    let connected = withUnsafePointer(to: &address) {
        $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { connect(channel.descriptor, $0, socklen_t(MemoryLayout<sockaddr_un>.size)) }
    }
    guard connected == 0 else { throw SharedSocket.failure("Connecting fixture client") }
    return channel
}

private func frame(_ channel: SharedSocket) throws -> JSONValue { try JSONDecoder().decode(JSONValue.self, from: channel.readHello(timeout: 10)) }

/// 起一份编出来的驱动（就在测试包旁边），口令是 `token`。
private func startHelper(in directory: String) throws -> (process: Process, socket: String) {
    var info = Dl_info()
    try #require(dladdr(#dsohandle, &info) != 0)
    let bundle = URL(fileURLWithPath: String(cString: info.dli_fname)).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
    let helper = Process(), input = Pipe(), output = Pipe()
    helper.executableURL = bundle.deletingLastPathComponent().appendingPathComponent("hammock-driver")
    helper.arguments = ["--serve", "--runtime-key", runtimeKey, "--runtime-directory", directory, "--startup-timeout-ms", "10000", "--token-fd", "0"]
    helper.standardInput = input
    helper.standardOutput = output
    try helper.run()
    try input.fileHandleForWriting.write(contentsOf: Data("\(token)\n".utf8))
    #expect(try frame(SharedSocket(descriptor: dup(output.fileHandleForReading.fileDescriptor)))["type"] == .string("ready"))
    return (helper, "\(directory)/\(runtimeKey).sock")
}

/// 从另一个进程连过去，把 `hello` 发出去，回它听到的。
private func fromAnotherProcess(_ path: String, _ hello: Data) throws -> String {
    let other = Process(), input = Pipe(), output = Pipe()
    other.executableURL = URL(fileURLWithPath: "/usr/bin/nc")
    other.arguments = ["-U", path]
    other.standardInput = input
    other.standardOutput = output
    try other.run()
    try input.fileHandleForWriting.write(contentsOf: hello + Data([10]))
    try input.fileHandleForWriting.close()
    let said = try output.fileHandleForReading.readToEnd() ?? Data()
    other.waitUntilExit()
    return String(decoding: said, as: UTF8.self)
}

/// 真的起一份、真的从两个进程去连。只握手，不问权限、不看屏。
@Test(.timeLimit(.minutes(1))) func aHelperStartedWithATokenServesOnlyTheProcessThatStartedIt() throws {
    let directory = "/tmp/cua-\(UUID().uuidString.prefix(12))"
    defer { try? FileManager.default.removeItem(atPath: directory) }
    let (helper, path) = try startHelper(in: directory)
    defer { if helper.isRunning { helper.terminate() } }
    let known = try hello(token: .string(token))

    let own = try dial(path)
    try own.write(known + Data([10]), timeout: 10)
    #expect(try frame(own)["type"] == .string("ready"))

    // 口令是对的，可起它的不是这个进程。
    let refused = try fromAnotherProcess(path, known)
    #expect(refused.contains("NATIVE_PEER") && !refused.contains("ready"), "\(refused)")

    // 进来了的不受影响；它一走，驱动就退。
    try own.write(Data(#"{"id":"still-here","method":"protocol-absent","params":{}}"#.utf8) + Data([10]), timeout: 10)
    #expect(try frame(own)["id"] == .string("still-here"))
    own.shutdown()
    helper.waitUntilExit()
    #expect(helper.terminationReason == .exit && helper.terminationStatus == 0)
}

@Test func aConnectionWhoseOwnerIsGoneBelongsToNobody() throws {
    var ends: [Int32] = [0, 0]
    try #require(socketpair(AF_UNIX, SOCK_STREAM, 0, &ends) == 0)
    let (channel, peer) = (SharedSocket(descriptor: ends[0]), SharedSocket(descriptor: ends[1]))
    #expect(code { try SharedHelperOptions.requireLauncher(getpid(), on: channel) } == nil)
    #expect(code { try SharedHelperOptions.requireLauncher(getppid(), on: channel) } == "NATIVE_PEER")
    peer.shutdown()
    #expect(code { try SharedHelperOptions.requireLauncher(getpid(), on: channel) } == "NATIVE_PEER")
    channel.shutdown()
    #expect(channel.peerProcess == nil)
}
