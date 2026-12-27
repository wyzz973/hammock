// 窗口服务器的通知订阅、截图选择排除和窗口圆角读取，改写自
// dsh-native/cua-animations/macos/WindowFeedback.swift（DeepSeek Harness 的动画进程）。原许可如下：
//
// MIT License
//
// Copyright (c) 2026 DeepSeek
//
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files (the "Software"), to deal
// in the Software without restriction, including without limitation the rights
// to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
// copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions:
//
// The above copyright notice and this permission notice shall be included in all
// copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
// IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
// FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
// AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
// LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
// OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
// SOFTWARE.

import AppKit
import CoreGraphics

enum LoginSession {
    /// 锁屏了没有；读不到状态也算锁着。锁屏时不显示任何覆盖层。
    static func isLocked() -> Bool {
        guard let session = CGSessionCopyCurrentDictionary() as? [String: Any] else { return true }
        func flag(_ key: String) -> Bool { (session[key] as? NSNumber)?.boolValue == true }
        return flag("CGSSessionScreenIsLocked") || !flag("kCGSSessionOnConsoleKey") || !flag("kCGSessionLoginDoneKey")
    }
}

/// 窗口服务器的私有接口。
@MainActor final class WindowServer {
    static let shared = WindowServer()

    private typealias Connection = @convention(c) () -> Int32
    private typealias SetProperty = @convention(c) (Int32, UInt32, CFString, CFTypeRef) -> Int32

    private let library = dlopen("/System/Library/PrivateFrameworks/SkyLight.framework/SkyLight", RTLD_LAZY)
    private lazy var connection = symbol("SLSMainConnectionID", Connection.self)
    private lazy var setProperty = symbol("SLSSetWindowProperty", SetProperty.self)

    private func symbol<T>(_ name: String, _: T.Type) -> T? {
        library.flatMap { dlsym($0, name) }.map { unsafeBitCast($0, to: T.self) }
    }

    /// 截图选择器（⇧⌘4 选窗口）可能选中点击穿透的面板；第一次显示之前让它跳过。
    /// 失败时返回原因，面板照常工作。
    func excludeFromScreenshotSelection(_ windowNumber: Int) -> String? {
        guard let id = UInt32(exactly: windowNumber), id != 0 else { return "面板还没有窗口编号" }
        guard let connection, let setProperty else { return "拿不到截图选择排除接口" }
        let status = setProperty(connection(), id, "IgnoreForScreencaptureWindowSelection" as CFString, kCFBooleanTrue)
        return status == 0 ? nil : "截图选择排除失败，状态 \(status)"
    }
}
