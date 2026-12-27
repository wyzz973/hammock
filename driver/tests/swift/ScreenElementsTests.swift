// 读控件：列什么、不列什么、怎么裁、到点怎么交差。控件树是写在这里的，不问真的应用。
import CoreGraphics
import Foundation
import Testing
@testable import HammockDriver

/// 纸上的一棵控件树。节点是编号，问过哪些都记着。
private final class PaperTree {
    private(set) var facts: [Int: ElementFacts<Int>] = [:]
    private(set) var reads: [Int] = []
    private var parents: [Int: Int] = [:]
    var pages: [Int: Bool] = [:]
    var marks: Set<Int> = []
    var pressable: Set<Int> = []
    var ranges: [Int: (Double?, Double?)] = [:]
    private(set) var ranged: [Int] = []
    var chosen: [Int: Int] = [:]
    private(set) var choosing: [Int] = []
    var slow: [Int: UInt32] = [:]

    @discardableResult
    func add(_ role: String, _ title: String? = nil, _ box: [Double]? = [0, 0, 100, 20], _ children: [Int] = [], change: (inout ElementFacts<Int>) -> Void = { _ in }) -> Int {
        let id = facts.count + 1
        var node = ElementFacts<Int>(role: role, title: title, bounds: box.map { CGRect(x: $0[0], y: $0[1], width: $0[2], height: $0[3]) }, children: children)
        change(&node)
        facts[id] = node
        for child in children { parents[child] = id }
        return id
    }

    @discardableResult
    func text(_ words: String, _ box: [Double] = [0, 0, 100, 20]) -> Int { add("AXStaticText", nil, box) { $0.value = words } }

    func link(_ parent: Int, to child: Int) { facts[parent]?.children.append(child) }

    var access: ElementAccess<Int> {
        ElementAccess(facts: { [self] node, _ in
            reads.append(node)
            if let wait = slow[node] { usleep(wait) }
            return facts[node]
        }, loaded: { [self] in pages[$0] }, marked: { [self] in marks.contains($0) }, parent: { [self] in parents[$0] }, pressable: { [self] in pressable.contains($0) },
                      range: { [self] in ranged.append($0); return ranges[$0] ?? (nil, nil) }, picked: { [self] in choosing.append($0); return chosen[$0] })
    }

    func harvest(_ root: Int, window: CGRect = CGRect(x: 0, y: 0, width: 1000, height: 700), screen: CGRect = CGRect(x: 0, y: 0, width: 2000, height: 1200), focus: Int? = nil,
                 maxElements: Int = 250, maxTexts: Int = 120, ms: Double = 5000) -> ElementHarvest.Crop {
        let harvest = ElementHarvest(maxElements: maxElements, maxTexts: maxTexts, deadline: EventClock.uptimeNanoseconds() + UInt64(ms * 1_000_000))
        let walk = ElementWalk(access: access, harvest: harvest, screen: screen, focus: focus)
        walk.focusFirst(within: window)
        walk.walk(root, clip: window)
        harvest.end()
        return harvest.take(until: .max)
    }

    func control(at point: CGPoint, hit: Int) -> ElementControl? {
        let harvest = ElementHarvest(deadline: EventClock.uptimeNanoseconds() + 5_000_000_000)
        return ElementWalk(access: access, harvest: harvest, screen: .infinite).control(at: point, hit: hit)
    }
}

private func box(_ rect: CGRect) -> [Double] { [rect.minX, rect.minY, rect.width, rect.height] }

// ───── 列什么 ─────

@Test func controlsAndTextsAreListedAndCutToWhatShows() {
    let tree = PaperTree()
    let save = tree.add("AXButton", "保存", [900, 650, 200, 40]) // 右边伸出窗口
    let half = tree.text("露出一半", [120, 90, 200, 20])
    let gone = tree.text("滚上去了", [120, 40, 200, 20])
    let scroll = tree.add("AXScrollArea", nil, [100, 100, 300, 200], [gone, half])
    let crop = tree.harvest(tree.add("AXWindow", "窗口", [0, 0, 1000, 700], [scroll, save]))
    #expect(crop.controls.map(\.label) == ["保存"])
    #expect(crop.controls.first.map { box($0.bounds) } == [900, 650, 100, 40])
    #expect(crop.words.map(\.text) == ["露出一半"])
    #expect(crop.words.first.map { box($0.bounds) } == [120, 100, 200, 10])
    #expect(!crop.truncated && !crop.loading)
}

@Test func whatIsOutsideTheWindowIsNotWalkedInto() {
    let tree = PaperTree()
    let hidden = (0..<30).map { tree.text("看不见 \($0)", [0, 900 + Double($0) * 20, 100, 20]) }
    let below = tree.add("AXGroup", nil, [0, 900, 1000, 600], hidden)
    // Chrome 把滚出去的贴在边上，留一个像素。
    let edge = tree.add("AXGroup", nil, [0, 699, 1000, 1], [tree.text("贴边的", [0, 699, 100, 1])])
    // 自己没有大小、孩子看得见的，照样进去。
    let hollow = tree.add("AXGroup", nil, [0, 0, 0, 0], [tree.text("看得见", [10, 10, 100, 20])])
    let crop = tree.harvest(tree.add("AXWindow", nil, [0, 0, 1000, 700], [below, edge, hollow]))
    #expect(crop.words.map(\.text) == ["看得见"])
    #expect(tree.reads.count == 5)
}

@Test func aRowIsNamedByItsFirstTextWhichIsNotRepeated() {
    let tree = PaperTree()
    let tick = tree.add("AXCheckBox", nil, [10, 10, 16, 16]) { $0.value = "1" }
    let name = tree.add("AXCell", nil, [30, 10, 200, 20], [tree.text("报销单.xlsx", [30, 10, 200, 20])])
    let size = tree.add("AXCell", nil, [240, 10, 100, 20], [tree.text("45 KB", [240, 10, 100, 20])])
    let row = tree.add("AXRow", nil, [0, 10, 400, 20], [tree.add("AXCell", nil, [10, 10, 20, 20], [tick]), name, size]) { $0.selected = true }
    let crop = tree.harvest(tree.add("AXTable", nil, [0, 0, 400, 300], [row]))
    #expect(crop.controls.map(\.role) == ["AXRow", "AXCheckBox"])
    #expect(crop.controls.first?.label == "报销单.xlsx")
    #expect(crop.controls.first?.selected == true)
    #expect(crop.controls.last?.checked == .bool(true))
    #expect(crop.words.map(\.text) == ["45 KB"])
    // 找名字时看过的，走到时不再问一遍。
    #expect(Set(tree.reads).count == tree.reads.count)
}

/// 访达列表里的文件名是文本框，只有改名的时候才真的能打字。
@Test func aNameFieldInARowIsTextUntilItIsBeingEdited() {
    let tree = PaperTree()
    let name = tree.add("AXTextField", nil, [30, 10, 200, 20]) { $0.value = "报销单.xlsx" }
    let kind = tree.add("AXTextField", nil, [240, 10, 100, 20]) { $0.value = "表格" }
    let table = tree.add("AXOutline", nil, [0, 0, 400, 300], [tree.add("AXRow", nil, [0, 10, 400, 20], [name, kind])])
    let idle = tree.harvest(table)
    #expect(idle.controls.map(\.role) == ["AXRow"])
    #expect(idle.words.map(\.text) == ["表格"])
    let renaming = tree.harvest(table, focus: name)
    #expect(renaming.controls.first.map { [$0.role, $0.value ?? ""] } == ["AXTextField", "报销单.xlsx"])
    #expect(renaming.controls.first?.focused == true)
}

@Test func webRowsAreListedOnlyWhenSelected() {
    let tree = PaperTree()
    let rows = [false, true].enumerated().map { index, chosen in
        tree.add("AXRow", nil, [0, Double(index) * 30, 400, 30], [tree.add("AXCell", nil, [0, Double(index) * 30, 400, 30], [tree.text("第 \(index) 行", [0, Double(index) * 30, 400, 30])])]) { $0.selected = chosen }
    }
    let page = tree.add("AXWebArea", nil, [0, 0, 1000, 700], [tree.add("AXTable", nil, [0, 0, 400, 60], rows)])
    let crop = tree.harvest(page)
    #expect(crop.controls.map(\.label) == ["第 1 行"])
    #expect(crop.words.map(\.text) == ["第 0 行"])
}

@Test func controlsWithoutANameBorrowOne() {
    let tree = PaperTree()
    let titled = tree.add("AXButton", "导出", nil) { $0.bounds = CGRect(x: 0, y: 0, width: 60, height: 20); $0.description = "导出成表格" }
    let inner = tree.add("AXButton", nil, [0, 30, 60, 20], [tree.add("AXGroup", nil, [0, 30, 60, 20], [tree.text("提交  \n 审批", [0, 30, 60, 20])])])
    let icon = tree.add("AXButton", nil, [0, 60, 20, 20]) { $0.help = "刷新" }
    let pictured = tree.add("AXButton", nil, [0, 90, 20, 20], [tree.add("AXImage", "齿轮", [0, 90, 20, 20])])
    let close = tree.add("AXButton", nil, [0, 120, 14, 14]) { $0.subrole = "AXCloseButton" }
    let empty = tree.add("AXTextField", nil, [0, 150, 200, 20]) { $0.placeholder = "搜索" ; $0.subrole = "AXSearchField" }
    let nameless = tree.add("AXButton", nil, [0, 180, 20, 20])
    let crop = tree.harvest(tree.add("AXWindow", nil, [0, 0, 1000, 700], [titled, inner, icon, pictured, close, empty, nameless]))
    #expect(crop.controls.map(\.label) == ["导出成表格", "提交 审批", "刷新", "齿轮", "关闭窗口", "搜索", nil])
    #expect(crop.controls[5].role == "AXSearchField")
    #expect(crop.words.isEmpty)
}

/// 标签页的 × 也叫“关闭”：窗口左上角的三个说清楚是整个窗口的，应用自己给了名字也一样。
@Test func theWindowsOwnButtonsSayTheyAreTheWindows() {
    let tree = PaperTree()
    let light = { (subrole: String, title: String?, x: Double) in tree.add("AXButton", title, [x, 0, 14, 14]) { $0.subrole = subrole } }
    let window = tree.add("AXWindow", nil, [0, 0, 1000, 700], [
        light("AXCloseButton", "关闭", 0), light("AXMinimizeButton", nil, 20), light("AXZoomButton", nil, 40), tree.add("AXButton", "关闭", [200, 0, 14, 14]),
    ])
    #expect(tree.harvest(window).controls.map(\.label) == ["关闭窗口", "最小化窗口", "缩放窗口", "关闭"])
}

@Test func decorationsAndSeparatorsAreLeftOut() {
    let tree = PaperTree()
    let menu = tree.add("AXMenu", nil, [10, 10, 200, 200], [tree.add("AXMenuItem", "拷贝", [10, 10, 200, 20]), tree.add("AXMenuItem", nil, [10, 30, 200, 10]) { $0.enabled = false },
                                                         tree.add("AXMenuItem", "粘贴", [10, 40, 200, 20]) { $0.enabled = false }])
    let window = tree.add("AXWindow", nil, [0, 0, 1000, 700], [menu, tree.add("AXImage"), tree.add("AXImage", "公司标志"), tree.add("AXScrollBar", nil, [990, 0, 10, 700], [tree.add("AXButton", "上一页")]), tree.text("   ")])
    let crop = tree.harvest(window)
    #expect(crop.controls.map(\.label) == ["拷贝", "粘贴", "公司标志"])
    #expect(crop.controls.map(\.enabled) == [true, false, true])
    #expect(crop.words.isEmpty)
}

@Test func passwordsAreNeverGivenOut() {
    let tree = PaperTree()
    let secret = tree.add("AXTextField", "密码", [0, 0, 200, 20]) { $0.subrole = "AXSecureTextField"; $0.value = "hunter2" }
    let crop = tree.harvest(tree.add("AXWindow", nil, [0, 0, 1000, 700], [secret]), focus: secret)
    #expect(crop.controls.count == 1)
    #expect(crop.controls.first?.role == "AXSecureTextField")
    #expect(crop.controls.first?.value == "•••••••")
}

@Test func statesAreReported() {
    let tree = PaperTree()
    let mixed = tree.add("AXCheckBox", "全选", [0, 0, 20, 20]) { $0.value = "2" }
    let toggle = tree.add("AXCheckBox", "勿扰", [0, 30, 20, 20]) { $0.subrole = "AXSwitch"; $0.value = "0" }
    let marked = tree.add("AXMenuItem", "按名称", [0, 60, 20, 20])
    let plain = tree.add("AXMenuItem", "按日期", [0, 90, 20, 20])
    let slider = tree.add("AXSlider", "音量", [0, 120, 20, 20]) { $0.value = "0.5" }
    let button = tree.add("AXButton", "好", [0, 150, 20, 20]) { $0.value = "1"; $0.selected = false }
    let option = tree.add("AXStaticText", nil, [0, 180, 60, 20]) { $0.value = "北京"; $0.selected = true }
    tree.marks = [marked]
    let crop = tree.harvest(tree.add("AXWindow", nil, [0, 0, 1000, 700], [mixed, toggle, marked, plain, slider, button, option]))
    #expect(crop.controls.map(\.checked) == [.string("mixed"), .bool(false), .bool(true), nil, nil, nil, nil])
    #expect(ElementControl.checked(role: "AXRadioButton", value: "1") == .bool(true) && ElementControl.checked(role: "AXCheckBox", value: "1") == .bool(true))
    #expect(crop.controls.map(\.value) == ["2", "0", nil, nil, "0.5", nil, nil])
    #expect(crop.controls.map(\.role)[1] == "AXSwitch")
    #expect(crop.controls.map(\.selected) == [nil, nil, nil, nil, nil, nil, true])
}

/// 会话按两头的数算出该拖到哪儿。读不到的不带，别的角色不去问。
@Test func theFocusedFieldSaysHowMuchIsPicked() {
    let tree = PaperTree()
    let body = tree.add("AXTextArea", "正文", [0, 0, 400, 300]) { $0.value = "周四下午三点彩排" }
    let title = tree.add("AXTextField", "标题", [0, 310, 400, 20]) { $0.value = "周会" }
    let row = tree.add("AXButton", "发送", [0, 340, 60, 20])
    tree.chosen = [body: 4, title: 2, row: 1]
    let root = tree.add("AXWindow", nil, [0, 0, 1000, 700], [body, title, row])
    let crop = tree.harvest(root, focus: body)
    #expect(crop.controls.map(\.picked) == [4, nil, nil])
    #expect(Set(tree.choosing) == [body]) // 没有焦点的不问
    #expect(crop.controls[0].fields["picked"]?.number == 4 && crop.controls[1].fields["picked"] == nil)
    // 光标在里面、一个字都没选，不说；有焦点的不是文本框，不问。
    tree.chosen[body] = 0
    #expect(tree.harvest(root, focus: body).controls[0].picked == nil)
    #expect(tree.harvest(root, focus: row).controls[2].picked == nil && !tree.choosing.contains(row))
}

@Test func slidersComeWithTheirRange() {
    let tree = PaperTree()
    let volume = tree.add("AXSlider", "音量", [0, 0, 200, 20]) { $0.value = "50" }
    let stepper = tree.add("AXIncrementor", "份数", [0, 30, 20, 20]) { $0.value = "1" }
    let button = tree.add("AXButton", "好", [0, 60, 40, 20])
    tree.ranges = [volume: (0, 100), stepper: (1, nil), button: (0, 1)]
    let root = tree.add("AXWindow", nil, [0, 0, 1000, 700], [volume, stepper, button])
    let crop = tree.harvest(root)
    #expect(crop.controls.map(\.min) == [0, 1, nil] && crop.controls.map(\.max) == [100, nil, nil])
    #expect(crop.controls[0].fields["value"]?.string == "50" && crop.controls[0].fields["max"]?.number == 100)
    #expect(crop.controls[1].fields["max"] == nil)
    #expect(tree.ranged == [volume, stepper])
    let found = tree.control(at: CGPoint(x: 20, y: 10), hit: volume)
    #expect(found?.min == 0 && found?.max == 100)
}

@Test func theFieldBeingTypedInComesFirst() {
    let tree = PaperTree()
    let buttons = (0..<5).map { tree.add("AXButton", "按钮 \($0)", [Double($0) * 50, 0, 40, 20]) }
    let field = tree.add("AXTextArea", "正文", [0, 100, 400, 200]) { $0.value = "写到一半"; $0.focused = true }
    let crop = tree.harvest(tree.add("AXWindow", nil, [0, 0, 1000, 700], buttons + [field]), focus: field, maxElements: 2)
    #expect(crop.controls.map(\.label) == ["正文", "按钮 0"])
    #expect(crop.controls.map(\.focused) == [true, false])
    #expect(crop.truncated)
}

@Test func anOpenSheetHidesWhatIsUnderIt() {
    let tree = PaperTree()
    let under = tree.add("AXButton", "发送", [10, 600, 60, 20])
    let sheet = tree.add("AXSheet", nil, [200, 30, 400, 200], [tree.add("AXButton", "不保存", [220, 180, 80, 24]), tree.add("AXButton", "取消", [320, 180, 80, 24])])
    let crop = tree.harvest(tree.add("AXWindow", nil, [0, 0, 1000, 700], [under, sheet]))
    #expect(crop.controls.map(\.label) == ["不保存", "取消"])
}

@Test func aPopoverMayReachOutsideItsWindow() {
    let tree = PaperTree()
    let popover = tree.add("AXPopover", nil, [950, 100, 300, 200], [tree.add("AXButton", "明天", [1100, 120, 80, 24])])
    let crop = tree.harvest(tree.add("AXWindow", nil, [0, 0, 1000, 700], [tree.add("AXButton", "日期", [940, 80, 50, 20], [popover]), popover]))
    #expect(crop.controls.map(\.label) == ["日期", "明天"])
    #expect(crop.controls.last.map { box($0.bounds) } == [1100, 120, 80, 24])
}

@Test func anEditorListsWhatIsInsideIt() {
    let tree = PaperTree()
    let inside = [tree.text("第一段", [0, 100, 400, 20]), tree.add("AXCheckBox", "买牛奶", [0, 130, 20, 20]) { $0.value = "0" }, tree.add("AXLink", "详情", [0, 160, 60, 20])]
    let editor = tree.add("AXTextArea", "页面", [0, 90, 600, 400], inside) { $0.value = "第一段 买牛奶 详情" }
    let crop = tree.harvest(tree.add("AXWebArea", nil, [0, 0, 1000, 700], [editor]))
    #expect(crop.controls.map(\.label) == ["页面", "买牛奶", "详情"])
    #expect(crop.words.map(\.text) == ["第一段"])
}

@Test func aNamedGroupWithNothingInsideIsListed() {
    let tree = PaperTree()
    let drawn = tree.add("AXGroup", "点赞", [0, 0, 30, 30])
    let region = tree.add("AXGroup", "评论区", [0, 40, 400, 300], [tree.text("第一条评论", [0, 40, 200, 20])])
    let crop = tree.harvest(tree.add("AXWebArea", nil, [0, 0, 1000, 700], [drawn, region]))
    #expect(crop.controls.map(\.label) == ["点赞"])
    #expect(crop.words.map(\.text) == ["第一条评论"])
}

// ───── 快和不漏 ─────

@Test func aLongPageIsSearchedInsteadOfScanned() {
    let tree = PaperTree()
    // 一千段，滚到中间：看得见的是第 500 段起的二十来段。
    let lines = (0..<1000).map { tree.text("第 \($0) 段", [0, (Double($0) - 500) * 30, 600, 30]) }
    let crop = tree.harvest(tree.add("AXWebArea", nil, [0, 0, 1000, 700], lines))
    #expect(crop.words.first?.text == "第 500 段")
    #expect(crop.words.last?.text == "第 523 段")
    #expect(crop.words.count == 24)
    #expect(tree.reads.count < 60)
    #expect(!crop.truncated)
}

@Test func theTopAndTheEndOfALongPageAreFoundToo() {
    for (shift, first, last) in [(0.0, "第 0 段", "第 23 段"), (176.0, "第 176 段", "第 199 段")] {
        let tree = PaperTree()
        let lines = (0..<200).map { tree.text("第 \($0) 段", [0, (Double($0) - shift) * 30, 600, 30]) }
        let crop = tree.harvest(tree.add("AXWebArea", nil, [0, 0, 1000, 700], lines))
        #expect(crop.words.first?.text == first)
        #expect(crop.words.last?.text == last)
        #expect(tree.reads.count < 60)
    }
}

/// 弹层常和正文并排放在最外面，位置和次序没有关系：找不出一段来的，全看一遍。
@Test func siblingsOutOfOrderAreAllRead() {
    let tree = PaperTree()
    let page = tree.add("AXGroup", nil, [0, 0, 1000, 700], [tree.text("正文", [0, 0, 100, 20])])
    var layers = [page] + (0..<60).map { _ in tree.add("AXGroup", nil, [0, 0, 0, 0]) }
    layers.insert(tree.add("AXGroup", nil, [300, 200, 400, 300], [tree.add("AXButton", "确定", [400, 400, 80, 30])]), at: 37)
    let crop = tree.harvest(tree.add("AXWebArea", nil, [0, 0, 1000, 700], layers))
    #expect(crop.controls.map(\.label) == ["确定"])
}

@Test func reachingALimitSaysSo() {
    let tree = PaperTree()
    let texts = (0..<10).map { tree.text("字 \($0)", [0, Double($0) * 20, 100, 20]) }
    let root = tree.add("AXWindow", nil, [0, 0, 1000, 700], texts)
    #expect(tree.harvest(root, maxTexts: 10).truncated == false)
    let short = tree.harvest(root, maxTexts: 4)
    #expect(short.words.count == 4 && short.truncated)
}

@Test func aTreeThatLoopsStillEnds() {
    let tree = PaperTree()
    let inner = tree.add("AXGroup", nil, [0, 0, 100, 100], [tree.add("AXButton", "好")])
    let outer = tree.add("AXGroup", nil, [0, 0, 100, 100], [inner])
    tree.link(inner, to: outer)
    #expect(tree.harvest(outer).controls.map(\.label) == ["好"])
}

@Test func runningOutOfTimeKeepsWhatWasRead() {
    let tree = PaperTree()
    let first = tree.add("AXButton", "先读到的", [0, 0, 60, 20])
    let slow = tree.add("AXGroup", nil, [0, 30, 60, 20])
    let late = tree.add("AXButton", "来不及的", [0, 60, 60, 20])
    let root = tree.add("AXGroup", nil, [0, 0, 100, 100], [first, slow, late])
    tree.slow[slow] = 60_000
    let crop = tree.harvest(root, ms: 40)
    #expect(crop.controls.map(\.label) == ["先读到的"])
    #expect(crop.truncated)
}

// ───── 网页出来了没有 ─────

@Test func onlyTheOutermostPageCountsAsLoading() {
    for (outer, inner, loading) in [(false, true, true), (true, false, false), (true, true, false)] {
        let tree = PaperTree()
        let advert = tree.add("AXWebArea", nil, [0, 300, 300, 250], [tree.text("广告", [0, 300, 100, 20])])
        let page = tree.add("AXWebArea", nil, [0, 0, 1000, 700], [advert])
        tree.pages = [page: outer, advert: inner]
        #expect(tree.harvest(page).loading == loading)
    }
    let tree = PaperTree()
    #expect(!tree.harvest(tree.add("AXWebArea", nil, [0, 0, 1000, 700])).loading) // 读不到就不说
}

@Test func progressDecidesWhenChromeGivesIt() {
    #expect(ScreenAXReader.loaded(false, progress: 0.85) == true)
    #expect(ScreenAXReader.loaded(false, progress: 0.3) == false)
    #expect(ScreenAXReader.loaded(nil, progress: 0.3) == false)
    #expect(ScreenAXReader.loaded(false, progress: nil) == false)
    #expect(ScreenAXReader.loaded(true, progress: nil) == true)
    #expect(ScreenAXReader.loaded(nil, progress: nil) == nil)
}

@Test func valuesAreReadableNumbers() {
    #expect(ScreenAXReader.value(NSNumber(value: Float(0.3))) == "0.3")
    #expect(ScreenAXReader.value(NSNumber(value: 1)) == "1")
    #expect(ScreenAXReader.value(NSNumber(value: 0.000125)) == "0.000125")
    #expect(ScreenAXReader.value(NSNumber(value: 33.33333333)) == "33.333")
    #expect(ScreenAXReader.value(kCFBooleanTrue) == "1")
    #expect(ScreenAXReader.value("字" as CFString) == "字")
    #expect(ScreenAXReader.value(nil) == nil)
    #expect(ScreenAXReader.boolean(NSNumber(value: 0)) == false)
}

// ───── 一点上的 ─────

@Test func aPointInsideAButtonIsTheButton() {
    let tree = PaperTree()
    let words = tree.text("发送", [10, 10, 40, 16])
    let wrapper = tree.add("AXGroup", nil, [8, 8, 44, 20], [words])
    tree.add("AXWindow", nil, [0, 0, 500, 500], [tree.add("AXButton", "发送", [0, 0, 60, 30], [wrapper]) { $0.enabled = false }])
    let found = tree.control(at: CGPoint(x: 20, y: 15), hit: words)
    #expect(found?.role == "AXButton" && found?.label == "发送" && found?.enabled == false)
    #expect(found.map { box($0.bounds) } == [0, 0, 60, 30])
}

@Test func plainTextStaysText() {
    let tree = PaperTree()
    let words = tree.text("合计 1280 元", [10, 10, 100, 16])
    tree.add("AXWindow", "报销单", [0, 0, 500, 500], [tree.add("AXGroup", nil, [0, 0, 500, 500], [words])])
    let found = tree.control(at: CGPoint(x: 20, y: 15), hit: words)
    #expect(found?.role == "AXStaticText" && found?.label == "合计 1280 元")
}

@Test func anUnnamedGroupIsLookedInto() {
    let tree = PaperTree()
    let left = tree.add("AXButton", "上一步", [0, 0, 60, 30]), right = tree.add("AXButton", "下一步", [70, 0, 60, 30])
    let group = tree.add("AXGroup", nil, [0, 0, 200, 30], [left, right])
    tree.add("AXWindow", nil, [0, 0, 500, 500], [group])
    #expect(tree.control(at: CGPoint(x: 80, y: 10), hit: group)?.label == "下一步")
    #expect(tree.control(at: CGPoint(x: 150, y: 10), hit: group) == nil)
}

@Test func aNamedGroupCountsWhenItCanBePressed() {
    let tree = PaperTree()
    let card = tree.add("AXGroup", "打开项目", [0, 0, 200, 80])
    tree.add("AXWindow", nil, [0, 0, 500, 500], [card])
    #expect(tree.control(at: CGPoint(x: 20, y: 20), hit: card) == nil)
    tree.pressable = [card]
    #expect(tree.control(at: CGPoint(x: 20, y: 20), hit: card)?.label == "打开项目")
}

// ───── 哪几个窗口 ─────

private let mainWindow = DeskWindow(id: 10, pid: 7, title: "采购清单", frame: CGRect(x: 100, y: 100, width: 900, height: 600))
private let popoverWindow = DeskWindow(id: 11, pid: 7, frame: CGRect(x: 800, y: 150, width: 300, height: 200))
private let menuWindow = DeskWindow(id: 12, pid: 7, frame: CGRect(x: 300, y: 200, width: 180, height: 240), layer: 101)
private let otherWindow = DeskWindow(id: 20, pid: 8, title: "聊天", frame: CGRect(x: 0, y: 0, width: 800, height: 700))
private let deskScreen = LookDisplay(id: 1, frame: CGRect(x: 0, y: 0, width: 1728, height: 1117), scale: 2, main: true)

private func deskOf(_ windows: [DeskWindow], front: Int32? = 7) -> DeskSnapshot { DeskSnapshot(displays: [deskScreen], cursor: .zero, frontPID: front, windows: windows) }

@Test func aPopoverDoesNotTakeTheTitleAway() {
    let desk = deskOf([popoverWindow, mainWindow, otherWindow])
    #expect(desk.front(excluding: [])?.id == 10)
    // 没有标题但比后面的大，或者不挨着的，就是它自己。
    let sheetless = DeskWindow(id: 13, pid: 7, frame: CGRect(x: 1100, y: 800, width: 300, height: 200))
    #expect(deskOf([sheetless, mainWindow]).front(excluding: [])?.id == 13)
}

@Test func menusAndPopoversAreReadBeforeTheWindow() {
    let desk = deskOf([menuWindow, otherWindow, popoverWindow, mainWindow, DeskWindow(id: 14, pid: 7, title: "另一个", frame: mainWindow.frame)])
    #expect(desk.surfaces(desk.front(excluding: []), pid: 7).map(\.id) == [12, 11, 10])
    #expect(deskOf([menuWindow]).surfaces(nil, pid: 7).map(\.id) == [12])
}

@Test func systemPanelsAreRecognised() {
    let control = DeskWindow(id: 30, pid: 90, frame: CGRect(x: 1400, y: 40, width: 320, height: 500), layer: 101)
    let icon = DeskWindow(id: 31, pid: 90, frame: CGRect(x: 1500, y: 0, width: 40, height: 24), layer: 25)
    let veil = DeskWindow(id: 32, pid: 91, frame: deskScreen.frame, layer: 21)
    let stranger = DeskWindow(id: 33, pid: 92, frame: control.frame, layer: 101)
    let names: [Int32: String] = [90: "com.apple.controlcenter", 91: "com.apple.notificationcenterui", 92: "com.example.pet"]
    #expect(deskOf([control, icon, veil, stranger, mainWindow]).panels(excluding: 7) { names[$0] }.map(\.id) == [30])
}

@Test func theOwnerOfAPointSkipsOverlays() {
    let bar = DeskWindow(id: 40, pid: 1, owner: "Window Server", frame: CGRect(x: 0, y: 0, width: 1728, height: 30), layer: 24)
    let veil = DeskWindow(id: 41, pid: 91, frame: deskScreen.frame, layer: 25)
    let shell = DeskWindow(id: 42, pid: 66, frame: deskScreen.frame, layer: 1000)
    let desk = deskOf([shell, veil, bar, mainWindow, otherWindow])
    #expect(desk.owners(at: CGPoint(x: 400, y: 10), excluding: [66]) == [7, 8])
    #expect(desk.owners(at: CGPoint(x: 400, y: 300), excluding: [66]) == [7, 8])
    #expect(desk.owners(at: CGPoint(x: 1600, y: 900), excluding: [66]) == [])
}

// ───── 两个方法 ─────

private func service(_ windows: [DeskWindow] = [mainWindow, otherWindow], front: Int32? = 7, trusted: Bool = true, locked: Bool? = false, shell: Set<Int32> = [], hidden: Set<String> = [],
                     read: @escaping @Sendable (ElementScope, ElementHarvest) -> Void = { _, _ in },
                     at: @escaping @Sendable (CGPoint, [Int32], Set<Int32>, UInt64) -> ElementSpot = { _, _, _, _ in ElementSpot() }) -> ScreenElements {
    let names: [Int32: DeskApplication] = [7: DeskApplication(bundleID: "com.example.notes", name: "备忘录"), 8: DeskApplication(bundleID: "com.example.chat", name: "聊天"),
                                           50: DeskApplication(bundleID: "com.apple.finder", name: "访达"), 60: DeskApplication(bundleID: "com.apple.dock", name: "程序坞")]
    let desktop = ScreenDesktop(displays: { [deskScreen] }, cursor: { .zero }, frontPID: { front }, windows: { windows }, application: { names[$0] ?? DeskApplication() },
                                owner: { _ in nil }, running: { bundle in names.filter { $0.value.bundleID == bundle }.map(\.key) })
    return ScreenElements(desktop: desktop, source: ElementSource(trusted: { trusted }, front: read, at: at), shell: { shell }, hidden: { hidden }, locked: { locked })
}

private func milliseconds(_ body: () throws -> Void) rethrows -> Double {
    let start = EventClock.uptimeNanoseconds()
    try body()
    return Double(EventClock.uptimeNanoseconds() - start) / 1_000_000
}

@Test func frontElementsNamesTheWindowAndNumbersTheControls() throws {
    let elements = service { scope, harvest in
        #expect(scope.pid == 7 && scope.surfaces.map(\.id) == [10])
        harvest.add(ElementControl(role: "AXButton", label: "保存", bounds: CGRect(x: 10.4, y: 20.6, width: 80, height: 24)))
        harvest.add(ElementControl(role: "AXCheckBox", label: "完成", value: "1", checked: .bool(true), bounds: CGRect(x: 10, y: 60, width: 16, height: 16)))
        harvest.add(.init(text: "牛奶两盒", bounds: CGRect(x: 10, y: 90, width: 100, height: 18)))
    }
    let reply = try #require(try elements.front(ElementOptions(), ticket: ScreenTicket()).object)
    #expect(reply["pid"]?.number == 7 && reply["windowId"]?.string == "10" && reply["title"]?.string == "采购清单")
    #expect(reply["truncated"] == .bool(false) && reply["loading"] == nil)
    guard case .array(let list)? = reply["elements"], case .array(let texts)? = reply["texts"] else { Issue.record("没有列表"); return }
    #expect(list.map { $0["id"].string } == ["1", "2"])
    #expect(list.first?["bounds"] == .array([.number(10), .number(21), .number(80), .number(24)]))
    #expect(list.last?["checked"] == .bool(true))
    #expect(texts == [.object(["text": .string("牛奶两盒"), "bounds": .array([.number(10), .number(90), .number(100), .number(18)])])])
}

/// 系统弹窗在最前面：读的是底下那个应用的控件。
@Test func controlsAreReadFromUnderASystemDialog() throws {
    let dialog = DeskWindow(id: 77, pid: 700, owner: "UserNotificationCenter", frame: CGRect(x: 300, y: 200, width: 320, height: 200))
    let elements = service([dialog, mainWindow, otherWindow], front: 700) { scope, harvest in
        #expect(scope.pid == 7 && scope.surfaces.map(\.id) == [10])
        harvest.add(ElementControl(role: "AXButton", label: "保存", bounds: CGRect(x: 10, y: 20, width: 80, height: 24)))
    }
    let reply = try #require(try elements.front(ElementOptions(), ticket: ScreenTicket()).object)
    #expect(reply["pid"]?.number == 7 && reply["windowId"]?.string == "10")
    guard case .array(let list)? = reply["elements"] else { Issue.record("没有列表"); return }
    #expect(list.count == 1)
}

/// 应用卡住了：读到的先回来，不超过 timeoutMs + 50。
@Test func aHungApplicationDoesNotHoldTheReply() throws {
    let elements = service { _, harvest in
        harvest.add(ElementControl(role: "AXButton", label: "先读到的", bounds: CGRect(x: 0, y: 0, width: 10, height: 10)))
        harvest.stillLoading()
        usleep(600_000)
        harvest.add(ElementControl(role: "AXButton", label: "太晚了", bounds: CGRect(x: 0, y: 0, width: 10, height: 10)))
    }
    var options = ElementOptions()
    options.timeoutMs = 100
    var reply: [String: JSONValue] = [:]
    let took = try milliseconds { reply = try elements.front(options, ticket: ScreenTicket()).object ?? [:] }
    #expect(took >= 95 && took < 150 * slack)
    #expect(reply["truncated"] == .bool(true) && reply["loading"] == .bool(true))
    guard case .array(let list)? = reply["elements"] else { Issue.record("没有列表"); return }
    #expect(list.map { $0["label"].string } == ["先读到的"])
}

@Test func stoppingEndsTheReadAtOnce() throws {
    let elements = service { _, harvest in while !harvest.isOver { usleep(1000) } }
    let ticket = ScreenTicket()
    DispatchQueue.global().asyncAfter(deadline: .now() + 0.03) { ticket.cancel(CancellationLatch.stopped) }
    var options = ElementOptions()
    options.timeoutMs = 3000
    let took = milliseconds { #expect(throws: NativeFailure.self) { try elements.front(options, ticket: ticket) } }
    #expect(took < 300 * slack)
}

@Test func readingControlsNeedsPermissionAndAnUnlockedScreen() {
    for (elements, code) in [(service(trusted: false), "PERMISSION_DENIED"), (service(locked: true), "SESSION_LOCKED")] {
        #expect { try elements.front(ElementOptions(), ticket: ScreenTicket()) } throws: { ($0 as? NativeFailure)?.code == code }
        #expect { try elements.at(.zero, ticket: ScreenTicket()) } throws: { ($0 as? NativeFailure)?.code == code }
    }
}

@Test func anApplicationWithoutWindowsStillAnswers() throws {
    let reply = try #require(try service([otherWindow]).front(ElementOptions(), ticket: ScreenTicket()).object)
    #expect(reply["pid"]?.number == 7 && reply["windowId"] == .null && reply["title"] == .null)
}

@Test func elementAtTellsWhoseControlItIs() throws {
    let elements = service(at: { point, owners, _, _ in
        #expect(owners == [7, 8])
        return ElementSpot(pid: 7, control: ElementControl(role: "AXButton", label: "保存", bounds: CGRect(x: point.x - 5, y: point.y - 5, width: 10, height: 10)))
    })
    let reply = try #require(try elements.at(CGPoint(x: 400, y: 300), ticket: ScreenTicket()).object)
    #expect(reply["element"]?["label"].string == "保存")
    #expect(reply["bundleId"]?.string == "com.example.notes" && reply["name"]?.string == "备忘录" && reply["windowId"]?.string == "10")
}

/// 程序坞没有普通窗口；桌面归访达；应用不回话时，至少说得出这是谁的窗口。
@Test func elementAtFallsBackToTheWindowOwner() throws {
    let dock = service(at: { _, _, _, _ in ElementSpot(pid: 60, control: ElementControl(role: "AXDockItem", label: "备忘录", bounds: CGRect(x: 0, y: 0, width: 50, height: 50))) })
    let icon = try #require(try dock.at(CGPoint(x: 400, y: 300), ticket: ScreenTicket()).object)
    #expect(icon["bundleId"]?.string == "com.apple.dock" && icon["windowId"] == .null)
    let desktop = try #require(try service().at(CGPoint(x: 1600, y: 1000), ticket: ScreenTicket()).object)
    #expect(desktop["bundleId"]?.string == "com.apple.finder" && desktop["element"] == .null)
    let hung = service(at: { _, _, _, _ in usleep(500_000); return ElementSpot(pid: 8) })
    var reply: [String: JSONValue] = [:]
    let took = try milliseconds { reply = try hung.at(CGPoint(x: 400, y: 300), timeoutMs: 60, ticket: ScreenTicket()).object ?? [:] }
    #expect(took < 110 * slack)
    #expect(reply["name"]?.string == "备忘录" && reply["windowId"]?.string == "10" && reply["element"] == .null)
}

/// 不进画面的应用（密码管理器），控件和标题也不读出来；是谁的窗口照说，会话要知道点下去是它。
@Test func controlsOfHiddenApplicationsAreNotRead() throws {
    let elements = service(hidden: ["com.example.notes"], read: { _, _ in Issue.record("不该去读") },
                           at: { _, _, _, _ in ElementSpot(pid: 7, control: ElementControl(role: "AXTextField", label: "主密码", value: "hunter2", bounds: CGRect(x: 0, y: 0, width: 10, height: 10))) })
    let front = try #require(try elements.front(ElementOptions(), ticket: ScreenTicket()).object)
    #expect(front["pid"]?.number == 7 && front["windowId"]?.string == "10" && front["title"] == .string("") && front["hidden"] == .bool(true))
    #expect(front["elements"] == .array([]) && front["texts"] == .array([]) && front["truncated"] == .bool(false))
    let spot = try elements.at(CGPoint(x: mainWindow.frame.midX, y: mainWindow.frame.midY), ticket: ScreenTicket())
    #expect(spot["element"] == .null && spot["bundleId"].string == "com.example.notes" && spot["hidden"] == .bool(true))
    // 别的应用照读，也不多说一句。
    let other = try service(hidden: ["com.example.chat"]).front(ElementOptions(), ticket: ScreenTicket())
    #expect(other["title"].string == "采购清单" && other["hidden"] == .null)
    // 还没看过第一眼，那份名单是空的：读的时候自己带上。
    let request = try NativeRequest(data: Data(#"{"id":"1","method":"frontElements","params":{"excludeBundleIds":["com.example.notes"]}}"#.utf8))
    let early = try service(read: { _, _ in Issue.record("不该去读") }).front(ElementOptions(RequestParameters(request)), ticket: ScreenTicket())
    #expect(early["title"] == .string("") && early["hidden"] == .bool(true))
}
