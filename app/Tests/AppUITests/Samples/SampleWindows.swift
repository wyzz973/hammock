import AppCore
import AppKit
import AppUI
import SwiftUI

/// 用假数据建好的两扇窗，没有摆到屏幕上。
@MainActor
public enum SampleWindows {
    /// 不是现状本身、而是和它打交道时的几种样子。
    public enum Odd: String, CaseIterable, Sendable {
        /// 问了很久还没回话。
        case loading
        /// 没问出来。
        case unreadable
        /// 刚才那一下没做成。
        case complaint
    }

    public static func settings(_ sample: SampleStatus, look: Look = Look()) -> NSWindow { settings(FakeSettings(sample.status), page: sample == .live ? .voice : .model, look: look) }

    public static func settings(_ odd: Odd) -> NSWindow {
        let service = FakeSettings(SampleStatus.deepseek.status)
        switch odd {
        case .loading: service.delay = .seconds(60)
        case .unreadable: service.failure = SettingsClient.Failure.broken("假的")
        case .complaint: service.refuse = SettingsClient.Failure.refused(.notSaved, message: "")
        }
        return settings(service, page: .general, change: odd == .complaint, settle: odd == .loading ? 0.9 : 0.4)
    }

    private static func settings(_ service: FakeSettings, page: SettingsPage, look: Look = Look(), change: Bool = false, settle: TimeInterval = 0) -> NSWindow {
        let settings = SettingsWindow(service: service, outside: FakeOutside().outside, own: FakeOwn().own, launcher: FakeLauncher(), updates: nil, showLog: {}, guideAgain: {}, login: LoginItem(FakeLogin()), doors: FakeDoors().doors)
        settings.around.page = page
        settings.hostChanged(.ready)
        settings.hostSaid(.voice(VoiceStatus(available: true, state: "live", muted: false)))
        let window = settings.make(look: look, clock: .still(0))
        window.contentView?.layoutSubtreeIfNeeded()
        Offscreen.spin(settle)
        if change { settings.model.change(.screenKeepAwake(false)) }
        return window
    }

    /// 随便一块界面，装进真的窗口。
    package static func room(_ content: some View, look: Look = Look(), service: FakeSettings = FakeSettings(SampleStatus.fresh.status), closed: @escaping () -> Void = {}) -> RoomWindow {
        let window = RoomWindow("试", name: "test", canMinimize: true, model: SettingsModel(service: service) {}, look: look, clock: .still(0), content: content, closed: closed)
        window.contentView?.layoutSubtreeIfNeeded()
        Offscreen.spin(0.1)
        return window
    }
}
