import AppKit
import AppUISamples
import SwiftUI
import Testing
@testable import AppUI

/// 要用主线程的测试都放在它下面，一条一条跑：“谁在最前面”只有一份，画图又会占住主线程，互相插队就量不准。
@Suite("界面", .serialized) enum Screens {}

/// 把一块界面放进真的窗口，让它以为自己在最前面。没有上屏。
@MainActor
enum TestWindow {
    static func open(_ content: some View, closed: @escaping () -> Void = {}) -> RoomWindow {
        Offscreen.prepare()
        let window = SampleWindows.room(content, closed: closed)
        Pretend.front(window)
        return window
    }

    static func pass(_ seconds: Double) async { await Offscreen.pass(seconds) }
    static func wait(_ done: () -> Bool) async { await Offscreen.wait(2, done) }
}
