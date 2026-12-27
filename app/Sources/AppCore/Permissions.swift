import ApplicationServices
import AVFoundation
import Foundation

/// 三样权限现在给了没有。
public struct Permissions: Codable, Equatable, Sendable {
    public enum Microphone: String, Codable, Sendable { case notAsked, granted, denied, restricted }
    /// some：只给了选中的几个应用（macOS 27.3 起有这一档）。驱动那边也是这么分的（ControlAccess）。
    public enum Control: String, Codable, Sendable {
        case all, some, none

        /// everywhere：是不是对全部应用都有效。更早的系统没有这一问，是 nil：给了就是全部。
        init(trusted: Bool, everywhere: () -> Bool?) {
            self = !trusted ? .none : everywhere() == false ? .some : .all
        }
    }

    public var mic: Microphone
    public var control: Control
    public var screenRecording: Bool

    public init(mic: Microphone, control: Control, screenRecording: Bool) {
        self.mic = mic
        self.control = control
        self.screenRecording = screenRecording
    }

    /// 在这个进程里现问系统，都不弹询问。
    public static func ask() -> Permissions {
        let mic: Microphone = switch AVCaptureDevice.authorizationStatus(for: .audio) {
        case .authorized: .granted
        case .notDetermined: .notAsked
        case .restricted: .restricted
        default: .denied
        }
        return Permissions(mic: mic, control: Control(trusted: AXIsProcessTrusted(), everywhere: controlsEverything), screenRecording: CGPreflightScreenCaptureAccess())
    }

    /// 27.3 起，只给了几个应用，AXIsProcessTrusted 也说“给了”，要另外问一句是不是全部。
    private static func controlsEverything() -> Bool? {
        guard let target = constant("kAXTrustedCheckOptionTargetBundleIdentifier"), let all = constant("kAXTrustedCheckTargetAllApplications") else { return nil }
        return AXIsProcessTrustedWithOptions([target: all] as CFDictionary)
    }

    /// 系统的一个字符串常量，运行时按名字找：上面那两个更早的系统里没有。
    static func constant(_ name: String) -> CFString? {
        dlsym(UnsafeMutableRawPointer(bitPattern: -2), name)?.load(as: CFString.self) // RTLD_DEFAULT
    }
}

/// 起一个短命的自己去问权限（--probe-permissions）：打印一行 JSON 就退，不出界面、不抢锁、不弹询问。
///
/// 不在启动器自己这儿问，是因为录屏那一项每个进程只问系统一次，之后一直是旧答案：开着的时候他去打开了开关，这边看不见。
/// 只有 DriverInPlace 的包才能拿它判断录屏和控制电脑；别的包里这两样记在驱动名下，要问驱动。
public enum PermissionProbe {
    public static let flag = "--probe-permissions"

    /// 被起的那一头：问一句，写成一行。
    public static func answer() throws -> String {
        let encoder = JSONEncoder()
        encoder.outputFormatting = .sortedKeys
        return String(decoding: try encoder.encode(Permissions.ask()), as: UTF8.self)
    }

    /// 答不上来（起不来、超时、话不对）是 nil。
    ///
    /// 让它自己负责，不算在启动器头上：算在老进程头上的，拿到的还是旧答案。但应用放在桌面、下载这些系统看着的文件夹里时不能这么起，
    /// 系统会先单独问它能不能读这个文件夹，它就卡在加载自己那一步等人回答；这时照常起，一直答“没有”就得请他重开一次应用。
    public static func run(_ executable: URL, at place: Place, environment: [String: String], timeout: TimeInterval = 5) async -> Permissions? {
        let command = HostCommand(executable: executable.path, arguments: [flag], environment: HostLaunch.inherited(environment), workingDirectory: nil)
        let queue = DispatchQueue(label: "hammock.app.probe"), answer = Answer()
        return await withCheckedContinuation { done in
            queue.async {
                do {
                    let child = try ChildProcess.spawn(command, ownIdentity: place == .fine, queue: queue,
                        onLine: { stream, line in if stream == .out { answer.read(line) } },
                        onExit: { child in
                            child.reap()
                            done.resume(returning: answer.permissions)
                        })
                    queue.asyncAfter(deadline: .now() + timeout) { child.signalGroup(SIGKILL) }
                } catch {
                    done.resume(returning: nil)
                }
            }
        }
    }

    /// 只在探针自己的队列上读写。
    private final class Answer: @unchecked Sendable {
        var permissions: Permissions?
        func read(_ line: String) { permissions = (try? JSONDecoder().decode(Permissions.self, from: Data(line.utf8))) ?? permissions }
    }
}
