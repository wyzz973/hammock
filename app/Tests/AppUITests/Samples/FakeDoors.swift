import AppCore
import AppUI
import CoreGraphics
import Foundation

/// 假的几扇门：不开麦克风、不装听写、不找真的窗口、不往屏幕上摆东西、不碰访达、不退出。叫过什么都记着。
@MainActor
package final class FakeDoors {
    package let microphone = FakeMicrophone(), dictation = FakeDictation(), finder = FakeFinder()
    /// 出过的浮条，按先后。
    package private(set) var bars: [FakeBar] = []
    package private(set) var revealed: [URL] = []
    /// 打开过几次日志、请过几次“退出再打开”。
    package private(set) var logs = 0, reopens = 0
    /// 窗口让开（true）、回来（false），按先后。
    package private(set) var asides: [Bool] = []
    package var proxy = SystemProxy.none
    package var mustReopen = false
    package var waits = Waits()
    package static let app = URL(fileURLWithPath: "/Applications/Hammock.app")

    package init() {}

    package var doors: Doors {
        Doors(microphone: microphone, dictation: dictation, finder: finder, bar: { [self] scene in
            let bar = FakeBar(scene)
            bars.append(bar)
            return bar
        }, app: Self.app, reveal: { [self] in revealed += $0 }, proxy: { [self] in proxy }, log: { [self] in logs += 1 }, reopen: { [self] in reopens += 1 },
           aside: { [self] in asides.append($1) }, mustReopen: mustReopen, waits: waits)
    }
}

extension Waits {
    /// 测试里都等得很短。
    package static var quick: Waits {
        var waits = Waits()
        (waits.ask, waits.look, waits.patience, waits.nod, waits.stay, waits.quiet) = (0.02, 0.01, 0.12, 0.05, 0.08, 0.1)
        (waits.answer, waits.beat, waits.settle, waits.glance, waits.proud) = (0.15, 0.05, 0.03, 0.08, 0.3)
        return waits
    }
}

@MainActor
package final class FakeMicrophone: Microphone {
    package var allowed = Permissions.Microphone.notAsked
    /// 系统问他时，他怎么答。
    package var answer = Permissions.Microphone.granted
    /// 问着，他一直没答。
    package var pending = false
    package var device: String? = "MacBook Pro 麦克风"
    package private(set) var asked = 0
    package private(set) var listening = false
    private var heard: (Sound) -> Void = { _ in }

    package func ask() async -> Bool {
        asked += 1
        while pending, !Task.isCancelled { try? await Task.sleep(for: .milliseconds(5)) }
        if allowed == .notAsked, !Task.isCancelled { allowed = answer }
        return allowed == .granted
    }

    package func listen(_ heard: @escaping @MainActor (Sound) -> Void) {
        (listening, self.heard) = (true, heard)
        sound(0)
    }

    package func stop() { (listening, heard) = (false, { _ in }) }

    /// 他出了这么大一声。
    package func sound(_ level: Double) { heard(Sound(level: level, device: device)) }
}

@MainActor
package final class FakeDictation: Dictation {
    package var ear = FirstRun.Facts.Ear.ready
    /// 装的时候报到几成。
    package var steps = [0.2, 0.6, 1]
    /// 报完了也不结束，等着被取消或者放开。
    package var pending = false
    package var failure: (any Error)?
    /// 问它装没装，一直不答。
    package var silent = false
    /// 问过哪几种话装没装，按先后。
    package private(set) var asked: [String] = []
    package private(set) var installs: [String] = []
    package private(set) var cancelled = 0

    package func state(_ locale: String) async -> FirstRun.Facts.Ear {
        asked.append(locale)
        while silent, !Task.isCancelled { try? await Task.sleep(for: .milliseconds(5)) }
        return ear
    }

    package func install(_ locale: String, progress: @escaping @MainActor (Double) -> Void) async throws {
        installs.append(locale)
        for step in steps {
            try await Task.sleep(for: .milliseconds(5))
            progress(step)
        }
        while pending {
            do { try await Task.sleep(for: .milliseconds(5)) } catch {
                cancelled += 1
                throw error
            }
        }
        if let failure { throw failure }
        ear = .ready
    }
}

/// 假的系统设置窗口：开在哪儿、还在不在，都由测试说。
@MainActor
package final class FakeFinder: SettingsFinder {
    package var windows: [SettingsSpot] = []
    package var screens = [CGRect(x: 0, y: 0, width: 1440, height: 875)]
    package private(set) var following: CGWindowID?
    private var moved: () -> Void = {}

    package func inSight() -> [SettingsSpot] { windows.filter(\.visible) }
    package func spot(_ id: CGWindowID) -> SettingsSpot? { windows.first { $0.id == id } }
    package func follow(_ id: CGWindowID, moved: @escaping @MainActor () -> Void) { (following, self.moved) = (id, moved) }
    package func unfollow() { (following, moved) = (nil, {}) }

    /// 他拖着这扇窗走到了这儿。
    package func drag(_ id: CGWindowID, to origin: CGPoint) {
        guard let n = windows.firstIndex(where: { $0.id == id }) else { return }
        windows[n].frame.origin = origin
        if following == id { moved() }
    }
}

/// 假的浮条：大小照真的量，只是不摆出来。
@MainActor
package final class FakeBar: TrayBar {
    package let scene: TrayScene
    /// 摆过的地方，和挨在谁上面。
    package private(set) var shows: [(place: TrayPlace, above: CGWindowID?)] = []
    package private(set) var isUp = false
    package private(set) var closed = false

    package init(_ scene: TrayScene) { self.scene = scene }

    package func size(narrow: Bool) -> CGSize { TrayView.size(scene, narrow: narrow) }

    package func show(above window: CGWindowID?) {
        isUp = true
        if let place = scene.place, shows.last?.place != place || shows.last?.above != window { shows.append((place, window)) }
    }

    package func hide() { isUp = false }
    package func close() { (isUp, closed) = (false, true) }
}
