import AppCore
import CoreGraphics

/// 陪他在系统设置里给一样权限：浮条贴着那扇窗走，他拖起来、松手、给了，跟着换样子。
///
/// 那扇窗关了就收掉；切到别处、最小化了先藏起来，回来再贴上；一直没找到，就在屏幕底下正中等着。
@MainActor
package final class TrayGuide {
    package let scene: TrayScene
    private let finder: any SettingsFinder
    private let bar: any TrayBar
    private let waits: Waits
    /// 不是因为给了才收的：他按了返回（returning），或者关了系统设置。
    private let gone: (_ returning: Bool) -> Void

    /// 认准了的那一扇。它弹出来的对话框不顶替它。
    private var pinned: CGWindowID?
    /// 摆出来了，当时那扇窗在哪儿。
    private var up = false, last: CGRect?
    private var watching: Task<Void, Never>?
    private var drawing: Task<Void, Never>?
    private var sizes: (wide: CGSize, narrow: CGSize)?

    package init(_ scene: TrayScene, _ doors: Doors, gone: @escaping (_ returning: Bool) -> Void) {
        self.scene = scene
        finder = doors.finder
        bar = doors.bar(scene)
        waits = doors.waits
        self.gone = gone
        scene.reveal = { doors.reveal([doors.app]) }
        scene.back = { [weak self] in self?.leave(returning: true) }
        scene.began = { [weak self] in self?.scene.stage = .dragging }
        scene.ended = { [weak self] taken in
            if let scene = self?.scene, scene.stage == .dragging { scene.stage = taken ? .dropped : .ready }
        }
        watching = Task { [weak self, waits] in
            var waited = 0.0
            while !Task.isCancelled {
                self?.look(waited: waited)
                waited += waits.look
                try? await Task.sleep(for: .seconds(waits.look))
            }
        }
    }

    /// 给了：打个勾，停一会儿，收掉。
    package func finish() async {
        stop()
        scene.stage = .done
        if up { try? await Task.sleep(for: .seconds(waits.nod)) }
        await fade()
    }

    /// 马上收掉。
    package func close() {
        stop()
        bar.close()
        (up, scene.shown, scene.pointing) = (false, false, false)
    }

    private func leave(returning: Bool) {
        stop()
        Task { await fade() }
        gone(returning)
    }

    private func stop() {
        watching?.cancel()
        drawing?.cancel()
        finder.unfollow()
    }

    private func fade() async {
        (scene.shown, scene.pointing) = (false, false)
        if up { try? await Task.sleep(for: .seconds(0.2)) }
        close()
    }

    // MARK: 跟着那扇窗

    private func look(waited: Double) {
        guard scene.stage != .dragging else { return } // 手正按着图标，别挪
        if let pinned {
            guard let spot = finder.spot(pinned) else { return leave(returning: false) }
            if spot.visible, !crowded { place(by: spot.frame) } else { hide() }
        } else if let found = finder.inSight().max(by: { $0.frame.width * $0.frame.height < $1.frame.width * $1.frame.height }) {
            if up { return hide() } // 在屏幕底下等着的，先收一下，下一回再到它旁边露面，不横着跳过去
            pinned = found.id
            finder.follow(found.id) { [weak self] in
                if let self, up, scene.stage != .dragging, let spot = finder.spot(found.id), spot.visible { place(by: spot.frame) }
            }
            place(by: found.frame)
        } else if waited >= waits.patience {
            place(by: nil)
        }
    }

    /// 它弹出来的框（选文件、问密码）正好压在浮条那儿：让开，别挡着上面的按钮。
    private var crowded: Bool {
        guard let bar = scene.place?.bar else { return false }
        return finder.inSight().contains { $0.id != pinned && $0.frame.intersects(bar) }
    }

    private func hide() {
        guard up else { return }
        drawing?.cancel()
        bar.hide()
        (up, scene.shown, scene.pointing) = (false, false, false)
    }

    private func place(by window: CGRect?) {
        if !up || window != last {
            last = window
            let sizes = sizes ?? (bar.size(narrow: false), bar.size(narrow: true))
            self.sizes = sizes
            var steps = false
            if case .steps = scene.way { steps = true }
            scene.place = .of(window, on: finder.screens, wide: sizes.wide, narrow: sizes.narrow, steps: steps)
            appear()
        }
        bar.show(above: window == nil ? nil : pinned)
        up = true
    }

    /// 先摆好，再浮上来；停稳了才画箭头，一动就收起来重画。
    private func appear() {
        drawing?.cancel()
        scene.pointing = false
        drawing = Task { [scene] in
            try? await Task.sleep(for: .seconds(0.04))
            if Task.isCancelled { return }
            scene.shown = true
            try? await Task.sleep(for: .seconds(0.35))
            if !Task.isCancelled { scene.pointing = true }
        }
    }
}
