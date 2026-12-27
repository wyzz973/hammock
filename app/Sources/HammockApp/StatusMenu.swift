import AppCore
import AppKit

/// 菜单栏上的图标和它的菜单。写什么由 MenuModel 定，这里只管画出来和把点击报上去。
@MainActor
final class StatusMenu: NSObject, NSMenuDelegate {
    enum Choice: Equatable {
        case toggle(MenuModel.Action), fix(MenuModel.Fix), capsule(hidden: Bool)
        case model, settings, checkUpdates, update, move, aim, log, quit
    }

    /// 有地方可查新版本的时候才有那一行。
    enum Update: Equatable { case check, found(String) }

    let menu = NSMenu()
    private let item: NSStatusItem?
    private let name: String
    private let optionHeld: () -> Bool
    private let choose: (Choice) -> Void

    private let status = NSMenuItem()
    private lazy var remedy = row("", #selector(fixIt))
    private lazy var toggle = row("", #selector(toggleIt))
    private lazy var capsule = row("", #selector(hideOrShow))
    private lazy var model = row("更换模型…", #selector(changeModel))
    private lazy var settings = row("设置…", #selector(openSettings), key: ",")
    private lazy var update = row("检查更新…", #selector(checkUpdates))
    private lazy var move = row(Place.move, #selector(moveIt))
    private lazy var log = row("打开日志", #selector(openLog))
    private lazy var aim = row("点击精度测试…", #selector(openAim))
    private let line = NSMenuItem.separator()

    private let canMove: Bool
    private var shown: MenuModel?
    private var news: Update?

    /// item：菜单栏上的一格；没有的话只有菜单，屏幕上什么也看不见。canMove：应用放的地方不太好，多一行请用户挪它。
    init(_ item: NSStatusItem?, name: String, canMove: Bool, optionHeld: @escaping () -> Bool, choose: @escaping (Choice) -> Void) {
        (self.item, self.name, self.canMove, self.optionHeld, self.choose) = (item, name, canMove, optionHeld, choose)
        super.init()
        menu.autoenablesItems = false
        menu.delegate = self
        status.isEnabled = false
        for row in [status, remedy, toggle, capsule, line, model, settings, update, move, log, aim, .separator(), row("退出 \(name)", #selector(quit), key: "q")] { menu.addItem(row) }
        item?.menu = menu
        arrange()
    }

    func show(_ model: MenuModel) {
        guard model != shown else { return }
        shown = model
        arrange()
        item?.button?.image = Mark.image(alert: model.alert, says: "\(name)：\(model.status)")
        item?.button?.toolTip = "\(name)：\(model.status)"
    }

    /// nil：没有地方可查。
    func show(update: Update?) {
        news = update
        arrange()
    }

    /// 每次打开都重新排一遍：给开发者看的那两行，按着 Option 打开才有。
    func menuNeedsUpdate(_ menu: NSMenu) { arrange() }

    private func arrange() {
        guard let now = shown else { return menu.items.forEach { $0.isHidden = true } }
        status.title = now.status
        status.isHidden = false
        for (row, title) in [(remedy, now.remedy), (toggle, now.toggle), (capsule, now.capsule), (model, now.model)] {
            row.title = title ?? ""
            row.isHidden = title == nil
        }
        settings.isHidden = !now.hasSettings
        update.title = if case .found(let version) = news { "更新到 \(version)…" } else { "检查更新…" }
        update.isHidden = news == nil || !now.hasSettings
        move.isHidden = !canMove || now.fix == .move
        let more = optionHeld()
        log.isHidden = !more
        aim.isHidden = !more || !now.running
        line.isHidden = [model, settings, update, move, log, aim].allSatisfy(\.isHidden)
        for row in menu.items.suffix(2) { row.isHidden = false } // 退出，和它上面那条线：什么时候都有
    }

    private func row(_ title: String, _ action: Selector, key: String = "") -> NSMenuItem {
        let entry = NSMenuItem(title: title, action: action, keyEquivalent: key)
        entry.target = self
        return entry
    }

    @objc private func fixIt() { if let fix = shown?.fix { choose(.fix(fix)) } }
    @objc private func toggleIt() { if let action = shown?.action { choose(.toggle(action)) } }
    @objc private func hideOrShow() { if let shown { choose(.capsule(hidden: !shown.hidden)) } }
    @objc private func changeModel() { choose(.model) }
    @objc private func openSettings() { choose(.settings) }
    @objc private func checkUpdates() { if case .found = news { choose(.update) } else { choose(.checkUpdates) } }
    @objc private func moveIt() { choose(.move) }
    @objc private func openLog() { choose(.log) }
    @objc private func openAim() { choose(.aim) }
    @objc private func quit() { choose(.quit) }
}
