import AppCore
import AppUI
import Foundation

/// 一整套假的引导：设置、权限、启动器、几扇门、记录文件都是假的，从头走到尾什么都不碰。
@MainActor
package final class GuideStand {
    package let settings: FakeSettings, outside: FakeOutside, launcher = FakeLauncher(), door: FakeDoors
    package let record: FirstRun.Store
    package let onboarding: OnboardingWindow
    package let flow: OnboardingFlow
    private let folder = FileManager.default.temporaryDirectory.appendingPathComponent("hammock-guide-\(UUID().uuidString)")

    /// 缺省是头一次打开：什么都没接，什么权限都没给。
    package init(_ start: OnboardingFlow.Start = .guide(resume: false), _ status: SettingsStatus = SampleStatus.fresh.status, permissions: Permissions? = Permissions(mic: .notAsked, control: .none, screenRecording: false),
                 system: OperatingSystemVersion = OperatingSystemVersion(majorVersion: 26, minorVersion: 1, patchVersion: 0), before: FirstRun.Record? = nil, prepare: (FakeSettings, FakeDoors) -> Void = { _, _ in }) {
        settings = FakeSettings(status)
        outside = FakeOutside(permissions: permissions, system: system)
        door = FakeDoors()
        if let permissions { door.microphone.allowed = permissions.mic }
        prepare(settings, door)
        record = FirstRun.Store(file: folder.appendingPathComponent("first-run.json"))
        if let before { try! record.write(before) }
        onboarding = OnboardingWindow(service: settings, outside: outside.outside, record: record, doors: door.doors)
        flow = onboarding.flow(start, launcher)
    }

    deinit { try? FileManager.default.removeItem(at: folder) }

    /// 他在系统设置里给了这一样。
    package func give(_ permission: Permission) {
        switch permission {
        case .microphone:
            outside.permissions?.mic = .granted
            door.microphone.allowed = .granted
        case .screenRecording: outside.permissions?.screenRecording = true
        case .control: outside.permissions?.control = .all
        }
    }

    // MARK: 往前走

    /// 问清现状，点“开始”。
    package func start() async {
        await flow.begin()
        flow.go()
    }

    /// 在挑好的那一家里填上假密钥，试通、存好（或者没成）。
    package func join() async {
        guard let joining = flow.hearing.joining ?? flow.thinking.joining else { return }
        joining.now.key = "sk-test-not-a-key"
        joining.go()
        await pass(0.02) // 上一次的结果这时候才收掉
        await until { joining.done != nil || joining.trouble != nil }
    }

    package func pass(_ seconds: Double) async { await Offscreen.pass(seconds) }
    package func until(_ done: () -> Bool) async { await Offscreen.wait(3, done) }
}
