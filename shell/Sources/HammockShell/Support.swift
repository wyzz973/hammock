import AppKit
import Foundation
import ShellCore

/// 日志只写标准错误；标准输出留给 contract 消息，一行一个 JSON。
enum Log {
    nonisolated(unsafe) static var verbose = false

    static func info(_ message: String) {
        guard verbose else { return }
        write("hammock-shell: \(message)")
    }

    static func warn(_ message: String) {
        write("hammock-shell: \(message)")
    }

    static func write(_ line: String) {
        FileHandle.standardError.write(Data((line + "\n").utf8))
    }
}

/// 外壳内部统一用开机以来的秒数（和 NSEvent.timestamp、Carbon 的 EventTime 同一个基准）。
enum Clock {
    static var now: Double { ProcessInfo.processInfo.systemUptime }
}

extension RGBA {
    var cgColor: CGColor { CGColor(srgbRed: r, green: g, blue: b, alpha: a) }
    var nsColor: NSColor { NSColor(srgbRed: r, green: g, blue: b, alpha: a) }
}

extension FontSpec {
    var nsFont: NSFont {
        let w: NSFont.Weight
        switch weight {
        case .regular: w = .regular
        case .medium: w = .medium
        case .semibold: w = .semibold
        case .bold: w = .bold
        }
        return monospaced ? NSFont.monospacedSystemFont(ofSize: size, weight: w) : NSFont.systemFont(ofSize: size, weight: w)
    }
}

/// 系统的辅助设置：减少动态效果、增强对比度、减少透明度（规格第 12 节）。命令行可以强制打开，方便快照和测试。
@MainActor final class SystemPreferences {
    static let shared = SystemPreferences()

    var forceReduceMotion = false
    var forceIncreaseContrast = false
    var forceReduceTransparency = false
    /// 用户在我们自己的设置里定的（shell.json 的 reduceMotion）；nil 是跟着系统走。
    var chosenReduceMotion: Bool?
    var onChange: (() -> Void)?

    var reduceMotion: Bool { forceReduceMotion || (chosenReduceMotion ?? NSWorkspace.shared.accessibilityDisplayShouldReduceMotion) }
    var increaseContrast: Bool { forceIncreaseContrast || NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast }
    var reduceTransparency: Bool { forceReduceTransparency || NSWorkspace.shared.accessibilityDisplayShouldReduceTransparency }
    var voiceOverEnabled: Bool { NSWorkspace.shared.isVoiceOverEnabled }

    private var observer: NSObjectProtocol?

    func start() {
        guard observer == nil else { return }
        observer = NSWorkspace.shared.notificationCenter.addObserver(
            forName: NSWorkspace.accessibilityDisplayOptionsDidChangeNotification, object: nil, queue: .main
        ) { _ in
            MainActor.assumeIsolated { SystemPreferences.shared.onChange?() }
        }
    }

    func theme(from base: Theme) -> Theme {
        base.adjusted(increaseContrast: increaseContrast, reduceTransparency: reduceTransparency)
    }
}
