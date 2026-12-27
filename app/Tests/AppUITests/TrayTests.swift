import AppCore
import AppKit
import AppUISamples
import SwiftUI
import Testing
@testable import AppUI

@Suite("浮条摆在哪儿")
@MainActor
struct TrayPlaceTests {
    private let wide = CGSize(width: 380, height: 114), narrow = CGSize(width: 204, height: 230)
    private let screen = CGRect(x: 0, y: 0, width: 1440, height: 875)

    private func place(_ window: CGRect?, _ screens: [CGRect]? = nil, steps: Bool = false) -> TrayPlace { .of(window, on: screens ?? [screen], wide: wide, narrow: narrow, steps: steps) }

    @Test func 平时贴在下面正中() {
        // 920×640 的一块屏，系统设置离顶 34、离左 150；浮条离顶 482
        let place = place(CGRect(x: 150, y: 174, width: 620, height: 432), [CGRect(x: 0, y: 0, width: 920, height: 640)])
        #expect(place.side == .below && !place.narrow)
        #expect(place.bar.origin == CGPoint(x: 270, y: 640 - 482 - 114) && place.bar.midX == 460)
        #expect(place.arrow?.from == CGPoint(x: 312, y: 640 - 500))
        #expect(abs(place.arrow!.to.x - 367) < 1 && abs(place.arrow!.to.y - (640 - 34 - 254.9)) < 1)
    }

    @Test func 下面放不下换到上面再换到两边() {
        #expect(place(CGRect(x: 300, y: 60, width: 720, height: 560)).side == .above)
        // 上下都没地方了，宽的放得下就还用宽的
        let right = place(CGRect(x: 20, y: 40, width: 720, height: 800))
        #expect(right.side == .right && !right.narrow)
        let left = place(CGRect(x: 700, y: 40, width: 720, height: 800))
        #expect(left.side == .left && !left.narrow)
        // 两边也窄，用窄的
        let thin = place(CGRect(x: 300, y: 40, width: 850, height: 800))
        #expect(thin.side == .right && thin.narrow)
    }

    @Test func 占满一整块屏时盖在左边那一栏的底下() {
        let window = CGRect(x: 0, y: 0, width: 1440, height: 875), place = place(window)
        #expect(place.side == .inside && place.narrow)
        #expect(place.bar.maxX < window.width * 0.25, "右边的列表和按钮都露着")
        #expect(window.contains(place.bar))
    }

    @Test func 没找到窗口就在主屏底下正中不画箭头() {
        let place = place(nil, [CGRect(x: 0, y: 70, width: 1440, height: 805), CGRect(x: 1440, y: 0, width: 1920, height: 1080)])
        #expect(place.side == .alone && place.arrow == nil)
        #expect(place.bar.midX == 720)
        #expect(place.bar.minY == 110, "在程序坞上面")
    }

    @Test func 跟到它在的那块屏上() {
        let second = CGRect(x: -1920, y: 200, width: 1920, height: 1055)
        let there = place(CGRect(x: -1500, y: 500, width: 720, height: 560), [screen, second])
        #expect(there.side == .below && second.contains(there.bar))
        // 跨在两块屏中间的，跟着露得多的那一边
        let across = place(CGRect(x: -500, y: 500, width: 720, height: 360), [screen, second])
        #expect(second.contains(across.bar))
    }

    /// 几千扇大小位置都不一样的窗：浮条总在屏幕里，除了实在没地方的，都不挡系统设置；箭头总指着那扇窗里面。
    @Test func 随便怎么摆都不挡() {
        var random = SystemRandomNumberGenerator()
        let screens = [screen, CGRect(x: 1440, y: -205, width: 1920, height: 1080), CGRect(x: -1024, y: 100, width: 1024, height: 738)]
        for n in 0..<4000 {
            let home = screens[n % 3], size = CGSize(width: .random(in: 640...900, using: &random), height: .random(in: 420...1000, using: &random))
            let window = CGRect(origin: CGPoint(x: .random(in: home.minX - 200...home.maxX - 200, using: &random), y: .random(in: home.minY - 200...home.maxY - 200, using: &random)), size: size)
            for steps in [false, true] {
                let place = place(window, screens, steps: steps)
                #expect(screens.contains { $0.contains(place.bar) }, "\(window)")
                if place.side == .inside { #expect(place.bar.width < 300) } else { #expect(!TrayView.frame(place).intersects(window.insetBy(dx: 0.01, dy: 0.01)), "连影子那一圈也不压着它，不然那儿点不动：\(window) \(place.side)") }
                if let arrow = place.arrow {
                    #expect(window.insetBy(dx: -1, dy: -1).contains(arrow.to), "\(window)")
                    #expect(arrow.frame.contains(arrow.from) && arrow.frame.contains(arrow.to), "画箭头的那扇窗装得下它")
                }
            }
        }
    }
}

extension Screens {
@Suite("拖动授权")
@MainActor
struct TrayTests {
    private let home = CGRect(x: 300, y: 250, width: 720, height: 560)

    private final class Told { var gone: [Bool] = [] }

    private func open(_ way: TrayScene.Way = .drag, permission: Permission = .screenRecording, windows: [SettingsSpot]? = nil) -> (guide: TrayGuide, door: FakeDoors, told: Told) {
        Offscreen.prepare()
        let door = FakeDoors(), told = Told()
        door.waits = .quick
        door.finder.windows = windows ?? [SettingsSpot(id: 7, frame: home)]
        let guide = TrayGuide(TrayScene(permission, way, name: "Hammock", app: FakeDoors.app), door.doors) { told.gone.append($0) }
        return (guide, door, told)
    }

    @Test func 找到窗口就贴上去停稳了才画箭头() async {
        let (guide, door, _) = open(), bar = door.bars[0]
        defer { guide.close() }
        await TestWindow.wait { guide.scene.shown }
        #expect(bar.isUp && bar.shows.last?.above == 7, "叠在系统设置那扇窗上面，不盖住别的应用")
        #expect(bar.shows.last?.place.side == .below)
        #expect(!guide.scene.pointing, "刚摆好，还没画箭头")
        await TestWindow.wait { guide.scene.pointing }
        #expect(guide.scene.pointing)
        #expect(door.finder.following == 7)
    }

    @Test func 窗口走到哪儿跟到哪儿() async {
        let (guide, door, _) = open()
        defer { guide.close() }
        await TestWindow.wait { guide.scene.pointing }
        let before = guide.scene.place!.bar
        door.finder.drag(7, to: CGPoint(x: home.minX + 60, y: home.minY + 40))
        #expect(guide.scene.place!.bar == before.offsetBy(dx: 60, dy: 40), "他拖着走的时候当场跟，不等下一次看")
        #expect(!guide.scene.pointing, "动着的时候箭头先收起来")
        await TestWindow.wait { guide.scene.pointing }
        #expect(guide.scene.pointing, "停稳了再画")
    }

    @Test func 切走了先藏起来回来再贴上() async {
        let (guide, door, told) = open(), bar = door.bars[0]
        defer { guide.close() }
        await TestWindow.wait { guide.scene.shown }
        door.finder.windows[0].visible = false
        await TestWindow.wait { !bar.isUp }
        #expect(!bar.isUp && !bar.closed && !guide.scene.shown)
        await TestWindow.pass(0.3)
        #expect(!bar.isUp, "藏着的时候也不跑到屏幕底下去")
        door.finder.windows[0].visible = true
        await TestWindow.wait { guide.scene.shown }
        #expect(bar.isUp)
        #expect(told.gone.isEmpty)
    }

    @Test func 系统设置关了就跟着收掉() async {
        let (guide, door, told) = open()
        await TestWindow.wait { guide.scene.shown }
        door.finder.windows = []
        await TestWindow.wait { door.bars[0].closed }
        #expect(door.bars[0].closed)
        #expect(told.gone == [false], "不是他点的返回，不把引导抢到最前面")
        #expect(door.finder.following == nil)
    }

    @Test func 点返回() async {
        let (guide, door, told) = open()
        await TestWindow.wait { guide.scene.shown }
        guide.scene.back()
        #expect(told.gone == [true])
        await TestWindow.wait { door.bars[0].closed }
        #expect(door.bars[0].closed)
    }

    @Test func 一直没找到就在屏幕底下等找到了再贴过去() async {
        let (guide, door, _) = open(windows: []), bar = door.bars[0]
        defer { guide.close() }
        #expect(!bar.isUp, "头几秒系统设置可能还没开好，先不出来")
        await TestWindow.wait { guide.scene.shown }
        #expect(guide.scene.place?.side == .alone && guide.scene.place?.arrow == nil)
        #expect(bar.shows.last?.above == nil)
        door.finder.windows = [SettingsSpot(id: 9, frame: home)]
        await TestWindow.wait { guide.scene.place?.side == .below && guide.scene.shown }
        #expect(bar.shows.last?.above == 9)
    }

    @Test func 认最大的那扇弹出来的对话框不顶替它() async {
        let (guide, door, _) = open(windows: [SettingsSpot(id: 3, frame: CGRect(x: 500, y: 400, width: 420, height: 260)), SettingsSpot(id: 7, frame: home)])
        defer { guide.close() }
        await TestWindow.wait { guide.scene.shown }
        #expect(door.finder.following == 7)
        // 选文件的框：在那扇窗里面的不碍事，压到浮条了就让开，关了再回来
        door.finder.windows.append(SettingsSpot(id: 11, frame: home.insetBy(dx: 100, dy: 40)))
        await TestWindow.pass(0.1)
        #expect(door.bars[0].isUp && door.bars[0].shows.last?.above == 7)
        door.finder.windows[2].frame = home.offsetBy(dx: 0, dy: -80)
        await TestWindow.wait { !door.bars[0].isUp }
        #expect(!door.bars[0].isUp && !door.bars[0].closed)
        door.finder.windows.removeLast()
        await TestWindow.wait { guide.scene.shown }
        #expect(door.bars[0].isUp)
    }

    @Test func 拖起来换话松手放进去了() async {
        let (guide, door, _) = open(), scene = guide.scene
        defer { guide.close() }
        await TestWindow.wait { scene.shown }
        scene.began()
        #expect(scene.stage == .dragging && scene.slot == .empty)
        #expect(scene.words(narrow: false) == "松开以添加")
        let before = scene.place
        door.finder.windows[0].frame.origin.x += 50
        await TestWindow.pass(0.1)
        #expect(scene.place == before, "手里正拖着，浮条不挪")
        scene.ended(false)
        #expect(scene.stage == .ready, "没放进去，图标回来接着等")
        scene.began()
        scene.ended(true)
        #expect(scene.stage == .dropped && scene.slot == .icon, "放进去了，要是没成还能再拖一次")
        #expect(scene.words(narrow: false) == "等待授权…")
        await TestWindow.wait { scene.place != before }
        #expect(scene.place != before)
    }

    @Test func 给了打勾停一会儿再收() async {
        let (guide, door, told) = open(), bar = door.bars[0]
        await TestWindow.wait { guide.scene.shown }
        let done = Task { await guide.finish() }
        await TestWindow.wait { guide.scene.stage == .done }
        #expect(guide.scene.slot == .done && guide.scene.words(narrow: false) == "已授权")
        #expect(!bar.closed)
        await TestWindow.wait { bar.closed }
        #expect(bar.closed)
        await done.value
        #expect(told.gone.isEmpty)
    }

    @Test func 只写要做的那一句浮条在哪一边都一样() {
        let scene = TrayScene(.screenRecording, .drag, name: "Hammock", app: FakeDoors.app)
        #expect(scene.words(narrow: false) == "将图标拖到列表中", "还没找到窗口")
        for window in [CGRect(x: 300, y: 250, width: 720, height: 560), CGRect(x: 300, y: 20, width: 720, height: 560), CGRect(x: 20, y: 40, width: 720, height: 800), CGRect(x: 700, y: 40, width: 720, height: 800)] {
            scene.place = .of(window, on: [CGRect(x: 0, y: 0, width: 1440, height: 875)], wide: CGSize(width: 380, height: 114), narrow: CGSize(width: 204, height: 230))
            #expect(scene.words(narrow: false) == "将图标拖到列表中" && scene.words(narrow: true) == "将图标\n拖到列表中")
        }
        #expect(TrayScene(.microphone, .toggle, name: "Hammock", app: FakeDoors.app).words(narrow: false) == "打开 Hammock 的开关", "已经在列表里的，不用拖")
    }

    @Test func 不收拖动的那一页几步写全() {
        #expect(Granting.steps("Hammock", again: false) == ["点按“+”，选择 Hammock", "选择“绕过系统保护”", "用触控 ID 或密码确认"])
        #expect(Granting.steps("Hammock", again: true).first == "选中 Hammock，点按“−”" && Granting.steps("Hammock", again: true).count == 4, "只授权了几个应用的，先移除再加")
    }

    @Test func 拖出去的是应用自己的文件() throws {
        let scene = TrayScene(.screenRecording, .drag, name: "Hammock", app: FakeDoors.app), view = DragView(scene, icon: NSImage(size: CGSize(width: 78, height: 78)))
        let item = DragView.item(FakeDoors.app, NSImage(size: CGSize(width: 78, height: 78)), CGRect(x: 0, y: 0, width: 78, height: 78))
        let written = try #require(item.item as? any NSPasteboardWriting)
        #expect(written.writableTypes(for: NSPasteboard(name: NSPasteboard.Name("hammock-test"))).contains(.fileURL))
        #expect(item.item as? NSURL == FakeDoors.app as NSURL)
        #expect(item.draggingFrame.size == CGSize(width: 78, height: 78))
        #expect(view.acceptsFirstMouse(for: nil), "系统设置还在最前面，头一下就得拖得动")
        #expect(!view.mouseDownCanMoveWindow)

        var revealed = 0
        scene.reveal = { revealed += 1 }
        #expect(view.accessibilityRole() == .button && view.accessibilityLabel() == "Hammock 图标")
        #expect(view.accessibilityPerformPress())
        #expect(revealed == 1, "用旁白的拖不了，按一下在访达里找到它")
    }

    @Test func 真的那两扇窗不抢键盘也不进录屏() {
        Offscreen.prepare()
        let scene = TrayScene(.screenRecording, .drag, name: "Hammock", app: FakeDoors.app), panels = TrayPanels(scene)
        defer { panels.close() }
        let sizes = [false, true].map(panels.size)
        #expect(sizes[0].width == 380 && abs(sizes[0].height - 114) < 1, "\(sizes[0])")
        #expect(sizes[1].width == 204 && abs(sizes[1].height - 184) < 1, "\(sizes[1])")
        scene.place = .of(home, on: [CGRect(x: 0, y: 0, width: 1440, height: 875)], wide: sizes[0], narrow: sizes[1])
        panels.arrange()
        for panel in [panels.bar, panels.pen] {
            #expect(!panel.canBecomeKey && !panel.canBecomeMain && panel.styleMask.contains(.nonactivatingPanel))
            #expect(panel.sharingType == .none && panel.level == .normal && !panel.hidesOnDeactivate)
            #expect(!panel.isVisible)
        }
        #expect(panels.pen.ignoresMouseEvents, "箭头盖在系统设置上，点得穿")
        #expect(!panels.bar.ignoresMouseEvents)
        #expect(panels.bar.frame == TrayView.frame(scene.place!) && panels.pen.frame == scene.place!.arrow!.frame)
        #expect(Offscreen.onScreen == 0)
    }

    @Test(arguments: [1, 1.15, 1.35]) func 字放大了浮条跟着长高不截断(_ scale: CGFloat) {
        Offscreen.prepare()
        for way in [TrayScene.Way.drag, .toggle, .steps(Granting.steps("Hammock", again: true))] {
            let scene = TrayScene(.control, way, name: "Hammock", app: FakeDoors.app)
            for narrow in [false, true] {
                let view = NSHostingView(rootView: Looking(fixed: Look(scale: scale)) { TrayView(scene, narrow: narrow) }), size = view.fittingSize
                let width: CGFloat = narrow ? 204 : 380
                #expect(size.width == width + 52)
                #expect(size.height >= 114 + 56, "\(way) \(narrow)")
                #expect(size.height < 520, "再小的屏幕也放得下：\(way) \(narrow) \(size.height)")
            }
        }
    }
}
}
