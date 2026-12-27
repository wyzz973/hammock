// `locateText`：比字、问控件要位置、在画面里认字、先后和到点。控件树和画面都是写在这里、画在这里的，不看用户的屏幕。
import AppKit
import CoreGraphics
import CoreText
import Foundation
import Testing
@testable import HammockDriver

private func letters(_ text: String) -> [Character] { TextFold(text).letters }

// ───── 比字 ─────

@Test func foldingForgetsWhatPeopleCopyWrong() {
    #expect(letters("Shopping  List") == letters("shopping list"))
    #expect(letters("“采购清单”，共３项") == letters("采购清单 共3项"))
    #expect(letters("Ｃａｆé") == letters("cafe"))
    #expect(letters("C++") != letters("C"))
    // 换得回原文的位置：表情占两个 UTF-16。
    let text = "👋 你好，世界！", fold = TextFold(text)
    let hit = TextStrip.matches(letters("好世"), in: fold.letters)
    #expect(hit.map { (text as NSString).substring(with: fold.source($0)) } == ["好，世"])
    // 要找的本身就是标点，就照标点找。
    #expect(TextFold.needle("……").fold.letters.count == 2 && TextFold.needle("……").punctuation)
    #expect(TextFold.needle("Q3").punctuation == false)
    #expect(TextFold.needle(" \n").fold.letters.isEmpty)
}

private func hits(_ needle: String, in rows: [String], near: Bool = false) -> [String] {
    let strip = TextStrip(rows.map { TextFold($0) })
    return (near ? strip.near(letters(needle)) : strip.exact(letters(needle))).map { $0.parts.map { "\($0.index):\($0.letters.lowerBound)-\($0.letters.upperBound)" }.joined(separator: "+") }
}

@Test func aSentenceBrokenAcrossLinesIsStillFound() {
    #expect(hits("设计组开会", in: ["周五下午和设计", "组开会，带上稿子"]) == ["0:5-7+1:0-3"])
    #expect(hits("甲乙丙丁戊己", in: ["甲乙", "丙丁", "戊己庚"]) == ["0:0-2+1:0-2+2:0-2"])
    // 一行里就有的先算：上一行末尾和下一行开头碰巧连成的不要。
    #expect(hits("取消", in: ["争取", "消息", "取消"]) == ["2:0-2"])
    #expect(hits("没有的", in: ["甲乙", "丙丁"]).isEmpty)
}

@Test func aMisreadLetterOrTwoIsForgiven() {
    #expect(hits("Chengdu", in: ["Book flights to Chengau, window seat"], near: true) == ["0:13-20"])
    // 漏认了一个字。
    #expect(hits("第二版的配色", in: ["还是第二版配色更好看"], near: true) == ["0:2-7"])
    #expect(hits("把第三季度的预算表发给王敏", in: ["把第三季度的预", "算表友给王敏"], near: true) == ["0:0-7+1:0-6"])
    // 差得少的那一处才算。
    #expect(hits("example.com", in: ["exarnple.com", "examp1e.com", "exemple.com"], near: true) == ["2:0-10"])
}

/// 差一个字就是另一回事：点错一行，比找不到糟。
@Test func lettersThatChangeTheMeaningAreNotForgiven() {
    #expect(hits("第三季度预算", in: ["第二季度预算"], near: true).isEmpty)
    #expect(hits("report 12 final", in: ["report 13 final"], near: true).isEmpty)
    #expect(hits("周五上午开会", in: ["周五下午开会"], near: true).isEmpty)
    #expect(hits("Plan A", in: ["Plan B"], near: true).isEmpty)
    // 太短的不猜。
    #expect(hits("保存", in: ["保在"], near: true).isEmpty)
    #expect(hits("分享按钮", in: ["分享接钮"], near: true).isEmpty)
}

@Test func theNearestPlaceWins() {
    let a = [CGRect(x: 0, y: 0, width: 40, height: 20)], b = [CGRect(x: 0, y: 100, width: 40, height: 20)], c = [CGRect(x: 300, y: 2, width: 40, height: 20)]
    #expect(TextNear.pick([a, b, c], near: CGPoint(x: 20, y: 90)) == b)
    // 都没碰着时比距离；都盖着这一点时比中心。
    #expect(TextNear.pick([a, [CGRect(x: 0, y: 0, width: 400, height: 20)]], near: CGPoint(x: 21, y: 10)) == a)
    // 没给位置：从上到下、从左到右的头一处。
    #expect(TextNear.pick([b, c, a], near: nil) == a)
}

// ───── 认出来的几行 ─────

/// 每个字一样宽的一行。
private func line(_ text: String, _ x: Double, _ y: Double, letter: Double = 10, height: Double = 16) -> TextLine {
    TextLine(text: text, bounds: CGRect(x: x, y: y, width: Double(text.utf16.count) * letter, height: height)) { range in
        CGRect(x: x + Double(range.location) * letter, y: y, width: Double(range.length) * letter, height: height)
    }
}

@Test func wordsAreFoundInWhatWasRead() {
    let page = [line("牛奶两盒，鸡蛋一打", 100, 100), line("鸡蛋打折", 100, 300), line("第二版配色", 400, 100)]
    #expect(TextPage.find(TextFold("鸡蛋"), in: page, near: CGPoint(x: 160, y: 110)) == [CGRect(x: 150, y: 100, width: 20, height: 16)])
    #expect(TextPage.find(TextFold("鸡蛋"), in: page, near: CGPoint(x: 160, y: 290)) == [CGRect(x: 100, y: 300, width: 20, height: 16)])
    #expect(TextPage.find(TextFold("鸡蛋"), in: page, near: nil) == [CGRect(x: 150, y: 100, width: 20, height: 16)])
    #expect(TextPage.find(TextFold("第二版的配色"), in: page, near: nil) == [CGRect(x: 400, y: 100, width: 50, height: 16)])
    #expect(TextPage.find(TextFold("面包"), in: page, near: nil) == nil)
}

@Test func aWrappedSentenceGetsOneBoxPerLine() {
    // 右边那一栏和左边的字挨得近，但不是它的下一行。
    let page = [line("周五下午三点和设计", 100, 100), line("另一栏的字", 400, 112), line("组开会，带上稿子", 100, 122), line("脚注", 100, 400)]
    #expect(TextPage.find(TextFold("设计组开会"), in: page, near: nil) == [CGRect(x: 170, y: 100, width: 20, height: 16), CGRect(x: 100, y: 122, width: 30, height: 16)])
    #expect(TextPage.following(page.map(\.bounds)) == [2, nil, nil, nil])
}

/// `screenText` 把隔得开的两段拆成了两行。要找的话正好跨在中间，接回一行再找；隔得太远的不接。
@Test func wordsOnBothSidesOfAGapAreJoinedAgain() throws {
    let page = [line("外观", 146, 101), line("消息", 100, 100), line("帮助", 400, 100), line("消息", 100, 140)]
    #expect(TextPage.find(TextFold("消息 外观"), in: page, near: nil) == nil)
    let rows = try #require(TextPage.rows(page))
    #expect(TextPage.find(TextFold("消息 外观"), in: rows, near: nil) == [CGRect(x: 100, y: 100, width: 66, height: 17)])
    #expect(TextPage.find(TextFold("外观帮助"), in: rows, near: nil) == nil)
    #expect(TextPage.rows([page[0], page[3]]) == nil)
}

// ───── 问控件 ─────

/// 纸上的几段字：每个字 10×20，到了框的右边就折行。
private final class PaperWords {
    struct Node { var role: String; var text: String?; var box: CGRect; var children: [Int] = []; var measured = true; var name: String? }
    var nodes: [Node] = []
    var windows: [Int: (Int, Int)] = [:]
    private(set) var asked = 0

    func add(_ role: String, _ text: String?, _ box: [Double], _ children: [Int] = [], measured: Bool = true, name: String? = nil) -> Int {
        nodes.append(Node(role: role, text: text, box: CGRect(x: box[0], y: box[1], width: box[2], height: box[3]), children: children, measured: measured, name: name))
        return nodes.count - 1
    }

    func place(_ node: Int, _ range: NSRange) -> CGRect? {
        asked += 1
        let own = nodes[node], columns = Int(own.box.width / 10)
        guard own.measured, NSMaxRange(range) <= (own.text ?? "").utf16.count else { return nil }
        // 跨行时和系统一样，给一个包住几行的大框。
        return (range.location..<NSMaxRange(range)).map { CGRect(x: own.box.minX + Double($0 % columns) * 10, y: own.box.minY + Double($0 / columns) * 20, width: 10, height: 20) }.reduce(CGRect.null) { $0.union($1) }
    }

    func find(_ needle: String, _ root: Int, near point: CGPoint? = nil, box: CGRect = CGRect(x: 0, y: 0, width: 1000, height: 1000), covers: [CGRect] = []) -> TextFound? {
        let access = ElementAccess<Int>(facts: { [self] id, _ in
            let node = nodes[id]
            return ElementFacts(role: node.role, title: node.name, value: node.text, bounds: node.box, children: node.children)
        }, loaded: { _ in nil }, marked: { _ in false }, parent: { _ in nil }, pressable: { _ in false }, range: { _ in (nil, nil) })
        let walk = ElementWalk(access: access, harvest: ElementHarvest(deadline: EventClock.uptimeNanoseconds() + 5_000_000_000), screen: box)
        let scope = TextScope(pid: 7, surfaces: [], covers: covers, box: box, point: point, needle: TextFold(needle), lead: TextFold.marks(needle).lead, tail: TextFold.marks(needle).tail)
        return TextHunt(walk: walk, access: TextAccess(exposed: { [self] id in
            windows[id].map { (((nodes[id].text ?? "") as NSString).substring(with: NSRange(location: $0.0, length: $0.1)), $0.0) }
        }, bounds: { [self] in place($0, $1) }), scope: scope).find(root, clip: box)
    }
}

@Test func aWordInsideAControlGetsItsOwnBox() {
    let paper = PaperWords()
    let field = paper.add("AXTextField", "牛奶两盒，鸡蛋一打", [100, 100, 300, 20])
    let window = paper.add("AXWindow", nil, [0, 0, 1000, 1000], [field])
    #expect(paper.find("鸡蛋", window) == TextFound(rects: [CGRect(x: 150, y: 100, width: 20, height: 20)]))
    #expect(paper.find("鸡蛋。", window, near: CGPoint(x: 300, y: 300))?.rects == [CGRect(x: 150, y: 100, width: 20, height: 20)])
    #expect(paper.find("面包", window) == nil)
}

/// 写了头尾的标点，原文里真挨着的一起算上；原文里没有的、对不上的不算；半角写成全角的也认。
@Test func marksAtTheEdgesAreKeptWhenTheyAreReallyThere() {
    let paper = PaperWords()
    let field = paper.add("AXTextField", "改到“下午三点”。地点在二楼", [100, 100, 300, 20])
    let window = paper.add("AXWindow", nil, [0, 0, 1000, 1000], [field])
    func columns(_ needle: String) -> [Double]? { paper.find(needle, window)?.rects.first.map { [($0.minX - 100) / 10, $0.width / 10] } }
    #expect(columns("下午三点") == [3, 4])
    #expect(columns("“下午三点”。") == [2, 7])
    #expect(columns("下午三点”，") == [3, 5])
    #expect(columns("，下午三点。") == [3, 4])
    #expect(columns("二楼。") == [12, 2])
    let half = paper.add("AXWindow", nil, [0, 0, 1000, 1000], [paper.add("AXTextField", "三点，彩排", [100, 100, 300, 20])])
    #expect(paper.find("三点,", half)?.rects == [CGRect(x: 100, y: 100, width: 30, height: 20)])
}

@Test func theNearestOfSeveralIsTaken() {
    let paper = PaperWords()
    let far = paper.add("AXStaticText", "备注和备注", [100, 100, 300, 20]), near = paper.add("AXStaticText", "备注", [100, 400, 300, 20])
    let window = paper.add("AXWindow", nil, [0, 0, 1000, 1000], [far, near])
    #expect(paper.find("备注", window, near: CGPoint(x: 110, y: 380))?.rects == [CGRect(x: 100, y: 400, width: 20, height: 20)])
    // 同一段里有两处的，也挑近的。
    #expect(paper.find("备注", window, near: CGPoint(x: 160, y: 110))?.rects == [CGRect(x: 130, y: 100, width: 20, height: 20)])
    // 近的那一段里已经有了，远的不用再问。
    let before = paper.asked
    _ = paper.find("备注", window, near: CGPoint(x: 110, y: 410))
    #expect(paper.asked - before <= 2)
}

@Test func wrappedWordsGetOneBoxPerLine() {
    let paper = PaperWords()
    // 一行六个字：甲乙丙丁戊己 / 庚辛壬癸子丑 / 寅卯
    let area = paper.add("AXTextArea", "甲乙丙丁戊己庚辛壬癸子丑寅卯", [100, 100, 60, 60])
    let window = paper.add("AXWindow", nil, [0, 0, 1000, 1000], [area])
    #expect(paper.find("戊己庚辛", window)?.rects == [CGRect(x: 140, y: 100, width: 20, height: 20), CGRect(x: 100, y: 120, width: 20, height: 20)])
    #expect(paper.find("戊己庚辛壬癸子丑寅", window)?.rects == [CGRect(x: 140, y: 100, width: 20, height: 20), CGRect(x: 100, y: 120, width: 60, height: 20), CGRect(x: 100, y: 140, width: 10, height: 20)])
}

@Test func onlyWhatShowsCounts() {
    let paper = PaperWords()
    let above = paper.add("AXStaticText", "滚上去的备注", [100, 60, 200, 20]), shown = paper.add("AXStaticText", "看得见的备注", [100, 300, 200, 20])
    let scroll = paper.add("AXScrollArea", nil, [100, 100, 300, 400], [above, shown])
    let window = paper.add("AXWindow", nil, [0, 0, 1000, 1000], [scroll])
    #expect(paper.find("备注", window)?.rects == [CGRect(x: 140, y: 300, width: 20, height: 20)])
    // 被别的窗口盖住了。
    #expect(paper.find("备注", window, covers: [CGRect(x: 0, y: 280, width: 500, height: 100)]) == nil)
    // 往右滚出去的：露着的给露着的那一块，大半在外面的不算。每个字宽 10，右边到 500 为止。
    let row = paper.add("AXStaticText", "合计两千元", [470, 600, 50, 20])
    let table = paper.add("AXWindow", nil, [0, 0, 1000, 1000], [paper.add("AXScrollArea", nil, [100, 600, 400, 40], [row])])
    #expect(paper.find("两千", table)?.rects == [CGRect(x: 490, y: 600, width: 10, height: 20)])
    #expect(paper.find("两千元", table) == nil)
    // 长文稿只看露出来的那一段；位置要从整篇的开头算。
    let long = paper.add("AXTextArea", "备注。" + String(repeating: "字", count: 57) + "这里有备注", [500, 100, 100, 200])
    paper.windows[long] = (60, 5)
    let other = paper.add("AXWindow", nil, [0, 0, 1000, 1000], [paper.add("AXScrollArea", nil, [500, 200, 100, 100], [long])])
    #expect(paper.find("备注", other)?.rects == [CGRect(x: 530, y: 220, width: 20, height: 20)])
}

@Test func wordsSplitIntoPiecesAreJoined() {
    let paper = PaperWords()
    let a = paper.add("AXStaticText", "请看", [100, 100, 20, 20]), b = paper.add("AXStaticText", "设计稿", [120, 100, 30, 20]), c = paper.add("AXStaticText", "再回复", [150, 100, 30, 20])
    let link = paper.add("AXLink", nil, [120, 100, 30, 20], [b])
    let window = paper.add("AXWindow", nil, [0, 0, 1000, 1000], [a, link, c])
    #expect(paper.find("看设计稿再", window)?.rects == [CGRect(x: 110, y: 100, width: 50, height: 20)])
    // 隔得远的两段不算一句话。
    let far = paper.add("AXWindow", nil, [0, 0, 1000, 1000], [a, paper.add("AXStaticText", "设计稿", [600, 500, 30, 20])])
    #expect(paper.find("请看设计稿", far) == nil)
}

/// 有的应用不给几个字的位置，有的答非所问。宁可去画面里认，也不给一个错的。
@Test func applicationsThatCannotMeasureAreNotTrusted() {
    let paper = PaperWords()
    let mute = paper.add("AXStaticText", "第三季度预算", [100, 100, 60, 20], measured: false)
    #expect(paper.find("预算", paper.add("AXWindow", nil, [0, 0, 1000, 1000], [mute])) == nil)
    // 整段就是它，又只有一行：这一段的框就是字的框。
    #expect(paper.find("第三季度预算", paper.add("AXWindow", nil, [0, 0, 1000, 1000], [mute]))?.rects == [CGRect(x: 100, y: 100, width: 60, height: 20)])
    let tall = paper.add("AXStaticText", "第三季度预算第三季度预算第三季度预算", [100, 100, 60, 60], measured: false)
    #expect(paper.find("第三季度预算第三季度预算第三季度预算", paper.add("AXWindow", nil, [0, 0, 1000, 1000], [tall])) == nil)

    let walk = { (rect: CGRect) -> TextFound? in
        let access = ElementAccess<Int>(facts: { _, _ in ElementFacts(role: "AXStaticText", value: "甲乙丙丁戊己庚辛", bounds: CGRect(x: 0, y: 0, width: 80, height: 20)) }, loaded: { _ in nil },
                                        marked: { _ in false }, parent: { _ in nil }, pressable: { _ in false }, range: { _ in (nil, nil) })
        let everywhere = CGRect(x: 0, y: 0, width: 500, height: 500)
        return TextHunt(walk: ElementWalk(access: access, harvest: ElementHarvest(deadline: .max), screen: everywhere), access: TextAccess(exposed: { _ in nil }, bounds: { _, _ in rect }),
                        scope: TextScope(pid: 7, surfaces: [], box: everywhere, point: nil, needle: TextFold("丙丁"))).find(0, clip: everywhere)
    }
    #expect(walk(CGRect(x: 20, y: 0, width: 20, height: 20)) != nil)
    #expect(walk(.zero) == nil)
    #expect(walk(CGRect(x: 300, y: 400, width: 20, height: 20)) == nil)
    #expect(walk(CGRect(x: 0, y: 0, width: 80, height: 20)) == nil) // 不管要哪几个字都给整段的框
}

/// 按钮的框比字大：先记着，画面里认不出来才用它。密码框里的字不找。
@Test func aButtonsOwnBoxIsOnlyTheFallback() {
    let paper = PaperWords()
    let button = paper.add("AXButton", nil, [200, 700, 120, 40], name: "保存"), secret = paper.add("AXSecureTextField", "保存", [200, 100, 100, 20])
    let window = paper.add("AXWindow", "保存", [0, 0, 1000, 1000], [button, secret], name: "保存")
    #expect(paper.find("保存", window) == TextFound(rects: [CGRect(x: 200, y: 700, width: 120, height: 40)], loose: true))
    let inside = paper.add("AXStaticText", "保存", [250, 710, 20, 20])
    let web = paper.add("AXWindow", nil, [0, 0, 1000, 1000], [paper.add("AXButton", nil, [200, 700, 120, 40], [inside], name: "保存")])
    #expect(paper.find("保存", web) == TextFound(rects: [CGRect(x: 250, y: 710, width: 20, height: 20)]))
}

// ───── 在哪儿找 ─────

private let left = LookDisplay(id: 1, frame: CGRect(x: 0, y: 0, width: 1000, height: 800), scale: 2, main: true)
private let right = LookDisplay(id: 2, frame: CGRect(x: 1000, y: 0, width: 1000, height: 800), scale: 1)

@Test func theBoxIsCutToTheDisplayAndTheWindowUnderThePointIsAsked() throws {
    let shell = DeskWindow(id: 1, pid: 66, frame: CGRect(x: 0, y: 0, width: 1000, height: 800)), float = DeskWindow(id: 2, pid: 8, frame: CGRect(x: 700, y: 100, width: 200, height: 200), layer: 3)
    let notes = DeskWindow(id: 3, pid: 7, title: "便笺", frame: CGRect(x: 100, y: 100, width: 700, height: 600)), dock = DeskWindow(id: 4, pid: 9, owner: "Dock", frame: left.frame, layer: 20)
    let desk = DeskSnapshot(displays: [left, right], cursor: .zero, frontPID: 7, windows: [dock, shell, float, notes])
    let near = try #require(ScreenText.place(LocateOptions(text: "字", point: CGPoint(x: 950, y: 400)), desk, [66]))
    #expect(near == ScreenText.Place(box: CGRect(x: 770, y: 220, width: 230, height: 360), display: left))
    let inside = try #require(ScreenText.place(LocateOptions(text: "字", point: CGPoint(x: 300, y: 300)), desk, [66]))
    #expect(inside.pid == 7 && inside.surfaces == [notes] && inside.covers == [float.frame] && inside.box == CGRect(x: 120, y: 120, width: 360, height: 360))
    #expect(ScreenText.place(LocateOptions(text: "字", point: CGPoint(x: 750, y: 150)), desk, [66])?.pid == 8)
    let front = try #require(ScreenText.place(LocateOptions(text: "字"), desk, [66]))
    #expect(front.pid == 7 && front.box == notes.frame && front.display == left)
    #expect(ScreenText.place(LocateOptions(text: "字", point: CGPoint(x: -50, y: 10)), desk, []) == nil)
    // 系统弹窗在最前面：找的还是底下那个窗口。
    #expect(ScreenText.place(LocateOptions(text: "字"), DeskSnapshot(displays: [left, right], cursor: .zero, frontPID: 8, windows: [shell, float, notes]), [66], dialogs: [8])?.pid == 7)
}

// ───── 先后和到点 ─────

/// 一台只有一个窗口的假电脑：控件那边多久答、答什么，画面里认出什么，都写在这里。
private final class ReadingDesk: @unchecked Sendable {
    var controls: (ms: UInt32, found: TextFound?) = (0, nil)
    var lines: (ms: UInt32, page: [TextLine]) = (0, [])
    /// 有它的时候，认字要等它放行。
    var gate: DispatchSemaphore?
    var trusted = true
    var patchFailure: NativeFailure?
    /// `screenText` 已经认好的。
    var ready: [TextLine]?
    var locked = false
    var hidden: Set<String> = []
    private let lock = NSLock()
    private var notes: [String] = []
    private var active = 0
    var log: [String] { lock.withLock { notes } }
    private func note(_ text: String) { lock.withLock { notes.append(text) } }

    lazy var service: ScreenText = {
        let window = DeskWindow(id: 3, pid: 7, title: "便笺", frame: CGRect(x: 100, y: 100, width: 700, height: 600))
        let desktop = ScreenDesktop(displays: { [left] }, cursor: { .zero }, frontPID: { 7 }, windows: { [window] }, application: { _ in DeskApplication(bundleID: "com.example.notes") }, owner: { _ in nil }, running: { _ in [] })
        let eye = TextEye { [self] patch, _ in
            #expect(lock.withLock { active += 1; return active } == 1) // 同时只认一块
            let gate = gate
            note("认字")
            usleep(lines.ms * 1000)
            gate?.wait()
            lock.withLock { active -= 1 }
            return lines.page
        }
        return ScreenText(desktop: desktop, source: TextSource(trusted: { [self] in trusted }, find: { [self] _, _ in
            note("问控件")
            usleep(controls.ms * 1000)
            return controls.found
        }), eye: eye, patch: { [self] box, _, _, _ in
            if let patchFailure { throw patchFailure }
            return TextPatch(width: 1, height: 1, bytes: [0, 0, 0, 0], frame: box)
        }, ready: { [self] _, _, _, _ in ready }, hidden: { [self] in hidden }, locked: { [self] in locked })
    }()

    func locate(_ text: String = "预算", at point: CGPoint? = nil, ms: Double = 400, ticket: ScreenTicket = ScreenTicket()) throws -> (rects: [[Double]], via: String?, took: Double) {
        var options = LocateOptions(text: text, point: point)
        options.timeoutMs = ms
        let reply = try service.locate(options, ticket: ticket)
        guard case .array(let rects) = reply["rects"] else { return ([], "没有 rects", 0) }
        return (rects.map { rect in (0..<4).compactMap { index in if case .array(let sides) = rect { return sides[index].number }; return nil } }, reply["via"].string, reply["tookMs"].number ?? -1)
    }
}

private let here = CGPoint(x: 200, y: 200)
private let exactly = TextFound(rects: [CGRect(x: 190, y: 195, width: 20, height: 16)])

@Test func controlsAnswerFirstAndNothingIsReadFromThePicture() throws {
    let desk = ReadingDesk()
    desk.controls = (5, exactly)
    let found = try desk.locate(at: here)
    #expect(found.rects == [[190, 195, 20, 16]] && found.via == "ax" && found.took < 80 * slack)
    #expect(desk.log == ["问控件"])
}

@Test func thePictureIsReadWhenControlsDoNotKnow() throws {
    let desk = ReadingDesk()
    desk.lines = (5, [line("第三季度预算", 180, 200)])
    let found = try desk.locate(at: here)
    #expect(found.rects == [[220, 200, 20, 16]] && found.via == "ocr")
    #expect(desk.log == ["问控件", "认字"])
    // 没有辅助功能权限，照样能认字。
    desk.trusted = false
    #expect(try desk.locate().via == "ocr")
    #expect(try desk.locate("没有这几个字").rects.isEmpty)
    #expect(try desk.locate("没有这几个字").via == nil)
}

/// 这一帧的字已经有人认好了，就不再认一遍；里面没有的也不再去认。
@Test func wordsAlreadyReadAreNotReadAgain() throws {
    let desk = ReadingDesk()
    desk.ready = [line("第三季度预算", 180, 200)]
    let found = try desk.locate(at: here)
    #expect(found.rects == [[220, 200, 20, 16]] && found.via == "ocr" && desk.log == ["问控件"])
    #expect(try desk.locate("没有这几个字").rects.isEmpty && !desk.log.contains("认字"))
}

@Test func aSlowApplicationDoesNotHoldUpTheReading() throws {
    let desk = ReadingDesk()
    desk.controls = (300, exactly)
    desk.lines = (10, [line("预算", 180, 200)])
    let found = try desk.locate(at: here)
    #expect(found.via == "ocr" && found.took >= 80 && found.took < 250 * slack)
    // 认字的工夫控件答上来了，用控件的。
    desk.controls = (110, exactly)
    desk.lines = (120, [line("预算", 180, 200)])
    #expect(try desk.locate(at: here).via == "ax")
}

/// 画出来的字控件里没有：控件说的那一处离得远，就看看画面里有没有更近的。
@Test func aFarControlLosesToANearerWordInThePicture() throws {
    let desk = ReadingDesk()
    desk.controls = (0, TextFound(rects: [CGRect(x: 190, y: 350, width: 20, height: 16)]))
    desk.lines = (0, [line("预算", 195, 205)])
    #expect(try desk.locate(at: here).via == "ocr")
    desk.lines = (0, [])
    #expect(try desk.locate(at: here).rects == [[190, 350, 20, 16]])
    desk.lines = (0, [line("预算", 195, 360)])
    #expect(try desk.locate(at: here).via == "ax")
}

@Test func aLooseBoxIsUsedOnlyWhenThePictureHasNothing() throws {
    let desk = ReadingDesk()
    desk.controls = (0, TextFound(rects: [CGRect(x: 180, y: 190, width: 120, height: 40)], loose: true))
    desk.lines = (0, [line("预算", 230, 202)])
    #expect(try desk.locate(at: here).via == "ocr")
    desk.lines = (0, [])
    let found = try desk.locate(at: here)
    #expect(found.via == "ax" && found.rects == [[180, 190, 120, 40]])
}

@Test func withoutScreenRecordingOnlyControlsAreAsked() throws {
    let desk = ReadingDesk()
    desk.patchFailure = NativeFailure(code: "PERMISSION_DENIED", message: "没有录屏权限")
    #expect(try desk.locate(at: here).via == nil)
    // 控件答得慢也等它到点。
    desk.controls = (150, exactly)
    #expect(try desk.locate(at: here).via == "ax")
    #expect(!desk.log.contains("认字"))
}

/// 不进画面的应用，控件也不问。
@Test func controlsOfHiddenApplicationsAreNotAsked() throws {
    let desk = ReadingDesk()
    desk.controls = (0, exactly)
    desk.hidden = ["com.example.notes"]
    #expect(try desk.locate(at: here).rects.isEmpty)
    #expect(desk.log == ["认字"])
}

@Test func theTimeLimitHoldsAndLateReadersAreSkipped() throws {
    let desk = ReadingDesk(), gate = DispatchSemaphore(value: 0)
    desk.gate = gate
    desk.lines = (0, [line("预算", 180, 200)])
    let first = try desk.locate(at: here, ms: 120)
    #expect(first.rects.isEmpty && first.via == nil && first.took >= 120 && first.took < 220 * slack)
    // 前一块还在认：后来的排队，轮到时已经没人要了就不做。
    #expect(try desk.locate(at: here, ms: 60).rects.isEmpty)
    desk.gate = nil
    gate.signal()
    #expect(try desk.locate(at: here, ms: 2000).via == "ocr")
    #expect(desk.log.filter { $0 == "认字" }.count == 2)
}

@Test func locatingStopsAtOnceWhenCancelled() {
    let desk = ReadingDesk(), ticket = ScreenTicket()
    desk.controls = (500, nil)
    desk.lines = (500, [])
    DispatchQueue.global().asyncAfter(deadline: .now() + 0.05) { ticket.cancel(CancellationLatch.stopped) }
    let start = EventClock.uptimeNanoseconds()
    #expect { try desk.locate(at: here, ms: 3000, ticket: ticket) } throws: { ($0 as? NativeFailure)?.code == "NATIVE_STOPPED" }
    #expect(Double(EventClock.uptimeNanoseconds() - start) / 1_000_000 < 250 * slack)
    desk.locked = true
    #expect { try desk.locate(at: here) } throws: { ($0 as? NativeFailure)?.code == "SESSION_LOCKED" }
}

@Test func theRequestIsCheckedBeforeLooking() throws {
    func options(_ fields: [String: JSONValue]) throws -> LocateOptions {
        try LocateOptions(RequestParameters(NativeRequest(data: JSONEncoder().encode(JSONValue.object(["id": .string("a"), "method": .string("locateText"), "params": .object(fields)])))))
    }
    let given = try options(["text": .string("预算"), "x": .number(1), "y": .number(2), "radius": .number(40), "timeoutMs": .number(500)])
    #expect(given.point == CGPoint(x: 1, y: 2) && given.radius == 40 && given.timeoutMs == 500)
    #expect(try options(["text": .string("预算")]).point == nil)
    for bad in [["text": .string("  ")], ["text": .string("预算"), "x": .number(1)], ["text": .string("预算"), "radius": .number(0)], [:]] as [[String: JSONValue]] {
        #expect { try options(bad) } throws: { ($0 as? NativeFailure)?.code == "INVALID_ARGUMENT" }
    }
}

// ───── 排队和热身 ─────

@Test func theReaderWarmsUpOnceAndIsToldToStopWhenNobodyWaits() {
    let count = Heard2()
    let eye = TextEye { patch, halt in
        count.add(patch.width > 1 ? "热身" : "认字")
        halt { count.add("叫停") }
        usleep(30_000)
        return []
    }
    eye.warmUp()
    eye.warmUp()
    let answer = Answer<[TextLine]>()
    eye.read(into: answer) { TextPatch(width: 1, height: 1, bytes: [0, 0, 0, 0], frame: .zero) }
    while !count.list.contains("认字") { usleep(1000) }
    #expect(answer.take(until: 0) == nil)
    let last = Answer<[TextLine]>()
    eye.read(into: last) { TextPatch(width: 1, height: 1, bytes: [0, 0, 0, 0], frame: .zero) }
    #expect(last.take(until: .max)?.isEmpty == true)
    #expect(count.list == ["热身", "认字", "叫停", "认字", "叫停"])
}

private final class Heard2: @unchecked Sendable {
    private let lock = NSLock()
    private var items: [String] = []
    var list: [String] { lock.withLock { items } }
    func add(_ item: String) { lock.withLock { items.append(item) } }
}

// ───── 真的认一次 ─────

/// 画两行字，用系统的认字认一遍：位置要对得上画的地方。只认自己画的图。
@Test func theSystemReaderPutsWordsWhereTheyWereDrawn() throws {
    let width = 720, height = 240, frame = CGRect(x: 500, y: 300, width: 360, height: 120)
    var bytes = [UInt8](repeating: 255, count: width * height * 4)
    let font = NSFont.systemFont(ofSize: 15), space = try #require(CGColorSpace(name: CGColorSpace.sRGB))
    try bytes.withUnsafeMutableBytes { memory in
        let context = try #require(CGContext(data: memory.baseAddress, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4, space: space,
                                             bitmapInfo: CGImageAlphaInfo.noneSkipFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue))
        context.scaleBy(x: 2, y: 2)
        for (text, top) in [("把第三季度的预算表发给王敏", 20.0), ("Pick up the package", 60.0)] {
            context.textPosition = CGPoint(x: 20, y: 120 - top - 15)
            CTLineDraw(CTLineCreateWithAttributedString(NSAttributedString(string: text, attributes: [.font: font])), context)
        }
    }
    let page = try TextEye.vision(TextPatch(width: width, height: height, bytes: bytes, frame: frame)) { _ in }
    let budget = try #require(TextPage.find(TextFold("预算表"), in: page, near: nil)?.first), package = try #require(TextPage.find(TextFold("package"), in: page, near: nil)?.first)
    func across(_ text: String) -> Double { (text as NSString).size(withAttributes: [.font: font]).width }
    #expect(abs(budget.minX - (520 + across("把第三季度的"))) < 8 && abs(budget.width - across("预算表")) < 10)
    #expect(abs(budget.midY - 330) < 5)
    #expect(abs(package.minX - (520 + across("Pick up the "))) < 8 && abs(package.midY - 371) < 6)
}
