// 整屏认字的几件活：分格对账、切块、分段、接上切断的行、只重认变了的。多数不用真的认字：认出来的行是写在这里的。
import CoreGraphics
import Foundation
import Testing
@testable import HammockDriver

/// 一行字：每个字一样宽，从 `x` 起（像素）。`gaps`：第几个字前面多空出多少。
private func line(_ text: String, _ x: Double, _ y: Double, each: Double = 26, height: Double = 30, gaps: [Int: Double] = [:], confidence: Double = 1) -> ReadLine {
    var letters: [ReadLine.Letter] = [], at = 0, left = x
    for (index, letter) in text.enumerated() {
        left += gaps[index] ?? 0
        if !letter.isWhitespace { letters.append(.init(at: at, length: letter.utf16.count, minX: left, maxX: left + each)) }
        left += each
        at += letter.utf16.count
    }
    return ReadLine(text: text, bounds: CGRect(x: x, y: y, width: left - x, height: height), confidence: confidence, letters: letters)
}

private func box(_ x: Int, _ y: Int, _ w: Int, _ h: Int) -> PixelRect { PixelRect(x: x, y: y, width: w, height: h) }

// ───── 分格对账 ─────

@Test func oneChangedPixelTouchesOnlyItsCell() {
    let canvas = EyeCanvas(105, 53)
    canvas.fill(40, 20, 6, 6, 0x222222)
    let before = InkCells(canvas.view)
    #expect(before.columns == 14 && before.rows == 7)
    canvas.fill(104, 52, 0.5, 0.5, 0xFEFEFE)
    let after = InkCells(canvas.view)
    #expect(zip(before.prints, after.prints).enumerated().filter { $1.0 != $1.1 }.map(\.offset) == [6 * 14 + 13])
    #expect(before.busy.enumerated().filter(\.element).map(\.offset) == [2 * 14 + 5, 3 * 14 + 5])
    #expect(after.busy == before.busy)
}

/// 渐变的底不算有东西，免得一片空地也拿去认。
@Test func aGradientHasNothingToRead() {
    let canvas = EyeCanvas(600, 400)
    canvas.gradient(0x7C3AED, 0xDB2777)
    #expect(!InkCells(canvas.view).busy.contains(true))
}

// ───── 切块 ─────

/// 切口要落在行与行之间：拦腰切断一行，整块都会认倒。
@Test func cutsFallBetweenLinesOfText() {
    let canvas = EyeCanvas(700, 1000)
    for row in 0..<40 { canvas.text("第三季度预算 \(row) 把表发给王敏", 40, 10 + Double(row) * 24.7) }
    let tiles = ReadPlan.split(canvas.view.bounds, in: canvas.view, scale: 2)
    #expect(tiles.count == 2 && tiles[0].maxY == tiles[1].y && tiles[1].maxY == canvas.height)
    #expect(Ink.across(canvas.view, row: tiles[1].y, from: 0, to: canvas.width) == 0)
}

@Test func nearbyChangesAreReadTogetherAndFarOnesApart() {
    let canvas = EyeCanvas(1700, 1100)
    canvas.text("左上", 40, 40); canvas.text("也在左上", 200, 90); canvas.text("右下", 1600, 1040)
    let cells = InkCells(canvas.view), tiles = ReadPlan.tiles(cells.busy, cells, in: canvas.view, scale: 2)
    #expect(tiles.count == 2)
    #expect(tiles.contains { $0.home.contains(box(90, 100, 400, 90)) } && tiles.contains { $0.home.contains(box(3210, 2090, 50, 16)) })
    for tile in tiles { #expect(tile.crop.contains(tile.home) && canvas.view.bounds.contains(tile.crop)) }
    // 一格都没有要认的。
    #expect(ReadPlan.tiles([Bool](repeating: false, count: cells.busy.count), cells, in: canvas.view, scale: 2).isEmpty)
}

// ───── 分段 ─────

private func drawn(_ blocks: [(Double, Double)], rules: [Double] = []) -> EyeCanvas {
    let canvas = EyeCanvas(600, 60)
    for (x, w) in blocks { canvas.fill(x, 20, w, 12, 0x222222) }
    for x in rules { canvas.fill(x, 0, 1, 60, 0xC4C4C4) }
    return canvas
}

@Test func aWideGapSplitsTheLineAndANarrowOneMakesWords() throws {
    // “文件”“编辑”隔 20 点，字高 15：是两个菜单项。
    let menu = drawn([(20, 12), (34, 12), (66, 12), (80, 12)])
    let items = Reading.segments(line("文件编辑", 38, 36, each: 28, gaps: [2: 36]), in: menu.view)
    #expect(items.map(\.text) == ["文件", "编辑"] && items.allSatisfy { $0.words.isEmpty })
    #expect(items.map(\.bounds.minX) == [40, 132] && items.map(\.bounds.maxX) == [92, 184])
    // 隔 9 点：还是一行，分两段。
    let pair = drawn([(20, 12), (34, 12), (55, 12), (69, 12)])
    let whole = try #require(Reading.segments(line("消息外观", 38, 36, each: 28, gaps: [2: 14]), in: pair.view).first)
    #expect(whole.text == "消息外观" && whole.words.map(\.text) == ["消息", "外观"])
    #expect(whole.words.map(\.bounds.minX) == [40, 110] && whole.words.map(\.bounds.maxX) == [92, 162])
    // 英文一个词一段；字和字之间的缝不算。
    let words = drawn([(20, 6), (27, 6), (38, 6), (45, 6)])
    let english = try #require(Reading.segments(line("Ab cd", 40, 36, each: 14, gaps: [3: -5]), in: words.view).first)
    #expect(english.words.map(\.text) == ["Ab", "cd"] && english.words.map(\.bounds) == [CGRect(x: 40, y: 36, width: 26, height: 30), CGRect(x: 76, y: 36, width: 26, height: 30)])
    #expect(Reading.segments(line("甲乙", 38, 36, each: 28), in: menu.view).first?.words.isEmpty == true)
}

/// 全角逗号后面本来就空着半个字；格子线隔开的两格，线不算笔画。
@Test func punctuationDoesNotBreakAWordButATableRuleDoes() {
    let comma = drawn([(20, 12), (34, 3), (48, 12)])
    #expect(Reading.segments(line("好，走", 38, 36, each: 28), in: comma.view).map(\.words.count) == [0])
    let cells = drawn([(20, 12), (34, 12), (66, 12), (80, 12)], rules: [56])
    #expect(Reading.segments(line("名称大小", 38, 36, each: 28, gaps: [2: 36]), in: cells.view).map(\.text) == ["名称", "大小"])
}

/// 图标常被念成一个字，那不是字，找图形时不能把它盖掉。
@Test func onlyRealWordsCountAsText() {
    var mixed = line("亩 报表", 40, 36)
    mixed.breaks = [1]
    #expect(mixed.solid == [CGRect(x: 92, y: 36, width: 52, height: 30)])
    #expect(line("1-3★", 40, 36).solid == [CGRect(x: 40, y: 36, width: 78, height: 30)])
    #expect(line("JO", 40, 36, confidence: 0.3).solid.isEmpty && line("OK", 40, 36).solid.count == 1)
    #expect(line("★", 40, 36).solid.isEmpty && line("※※", 40, 36).solid.isEmpty && line("买", 40, 36).solid.isEmpty)
}

// ───── 接上切断的行 ─────

private func piece(_ line: ReadLine, cutLeft: Bool = false, cutRight: Bool = false) -> ReadLedger.Piece {
    ReadLedger.Piece(line: line, cells: box(0, 0, 1, 1), print: 0, cutLeft: cutLeft, cutRight: cutRight)
}

@Test func aLineCutInTwoIsJoinedWhereBothSidesAgree() throws {
    let whole = "这是一段随便写的说明文字只是为了占地方", all = Array(whole)
    func part(_ range: Range<Int>, _ last: String? = nil) -> ReadLine { line(String(all[range].dropLast(last == nil ? 0 : 1)) + (last ?? ""), 100 + Double(range.lowerBound) * 26, 40) }
    // 左半截的最后一个字被切掉一半，认错了。
    let joined = ReadLedger.join([piece(part(7..<19), cutLeft: true), piece(part(0..<11, "乂"), cutRight: true)])
    #expect(joined.map(\.text) == [whole])
    let row = try #require(joined.first)
    #expect(row.bounds == CGRect(x: 100, y: 40, width: 19 * 26, height: 30) && row.letters.count == 19)
    #expect(row.part((whole as NSString).range(of: "占地方")) == CGRect(x: 100 + 16 * 26, y: 40, width: 78, height: 30))
    // 一个字也对不上：从重叠的正中间接，不重也不漏多少。
    let odd = ReadLedger.join([piece(line("ABCDEF", 100, 40), cutRight: true), piece(line("uvwxyz", 100 + 4 * 26, 40), cutLeft: true)])
    #expect(odd.map(\.text) == ["ABCDEvwxyz"])
}

@Test func joinedLinesKeepTheirWords() throws {
    var left = line("Pick up the pa", 100, 40, each: 14), right = line("the package now", 100 + 8 * 14, 40, each: 14)
    left.breaks = [4, 6, 9]
    right.breaks = [3, 10]
    let joined = try #require(ReadLedger.join([piece(left, cutRight: true), piece(right, cutLeft: true)]).first)
    #expect(joined.text == "Pick up the package now" && joined.words.map(\.text) == ["Pick", "up", "the", "package", "now"])
}

@Test func theSameLineReadTwiceIsKeptOnce() {
    let good = line("归档箱", 100, 40), again = line("归档葙", 102, 41, confidence: 0.3), half = line("档箱", 126, 40)
    #expect(ReadLedger.join([piece(again), piece(good), piece(half, cutLeft: true)]).map(\.text) == ["归档箱"])
    // 上下两行、同一排的两段都留着，按从上到下、从左到右排。
    let rows = ReadLedger.join([piece(line("丙", 100, 90)), piece(line("乙", 300, 44)), piece(line("甲", 100, 40))])
    #expect(rows.map(\.text) == ["甲", "乙", "丙"])
}

// ───── 只重认变了的 ─────

/// 假装在认字的账本：画面上有几行字，说得出哪些要重认。
private struct Book {
    var ledger = ReadLedger()
    var now = 0.0

    mutating func look(_ canvas: EyeCanvas, after milliseconds: Double = 500) {
        now += milliseconds
        ledger.look(InkCells(canvas.view), at: now, now: now)
    }

    /// 把要认的都“认”一遍，返回认了哪几行。
    @discardableResult
    mutating func read(_ canvas: EyeCanvas, _ lines: [ReadLine]) -> [String] {
        guard let open = ledger.pending(now: now), let cells = ledger.cells else { return [] }
        var found: [String] = []
        for tile in ReadPlan.tiles(open, cells, in: canvas.view, scale: 2) {
            let own = lines.filter { tile.crop.contains(PixelRect(covering: $0.bounds)) && tile.home.contains(Int($0.bounds.midX), Int($0.bounds.midY)) }
            ledger.file(own, tile: tile, from: cells, turn: ledger.lookTurn, frame: canvas.view.bounds)
            found += own.map(\.text)
        }
        return found.sorted()
    }

    var texts: [String] { ledger.lines.map(\.text) }
}

/// 在画布上画出这几行字占的地方（像素）。
private func paint(_ canvas: EyeCanvas, _ lines: [ReadLine], _ rgb: UInt32 = 0x222222) {
    for line in lines { for letter in line.letters { canvas.fill(letter.minX / 2 + 1, line.bounds.minY / 2 + 1, (letter.maxX - letter.minX) / 2 - 2, line.bounds.height / 2 - 2, rgb) } }
}

@Test func onlyWhatChangedIsReadAgain() {
    let canvas = EyeCanvas(900, 600), top = line("采购清单", 80, 80), middle = line("牛奶两盒", 80, 400), side = line("聊天", 1400, 80)
    paint(canvas, [top, middle, side])
    var book = Book()
    book.look(canvas)
    #expect(book.read(canvas, [top, middle, side]) == ["牛奶两盒", "聊天", "采购清单"].sorted() && book.ledger.pending(now: book.now) == nil)
    book.look(canvas)
    #expect(book.ledger.pending(now: book.now) == nil && book.texts.count == 3)
    // 中间那一行换了字：别的两行一直在，换掉的那行马上就不给了。
    canvas.fill(20, 195, 200, 30, 0xFFFFFF)
    let changed = line("鸡蛋一打", 80, 400)
    paint(canvas, [changed], 0x2563EB)
    book.look(canvas)
    #expect(book.texts == ["采购清单", "聊天"])
    #expect(book.read(canvas, [top, changed, side]) == ["鸡蛋一打"])
    #expect(book.texts == ["采购清单", "聊天", "鸡蛋一打"])
}

/// 闪回从前的样子：那时候认过的还算数，不用再认。
@Test func aBlinkBackNeedsNoReading() {
    let canvas = EyeCanvas(900, 600), field = line("预算", 80, 400)
    paint(canvas, [field])
    var book = Book()
    book.look(canvas); book.read(canvas, [field])
    canvas.fill(70, 200, 1, 14, 0x222222)
    book.look(canvas)
    #expect(book.read(canvas, [field]) == ["预算"])
    for _ in 0..<3 {
        canvas.fill(70, 200, 1, 14, 0xFFFFFF); book.look(canvas)
        #expect(book.ledger.pending(now: book.now) == nil && book.texts == ["预算"])
        canvas.fill(70, 200, 1, 14, 0x222222); book.look(canvas)
        #expect(book.ledger.pending(now: book.now) == nil && book.texts == ["预算"])
    }
}

/// 接着往下打字：整行重认，不能只认出后来的那半行。
@Test func typingOnReadsTheWholeLineAgain() {
    let canvas = EyeCanvas(900, 600), short = line("你好", 80, 400), long = line("你好世界", 80, 400)
    paint(canvas, [short])
    var book = Book()
    book.look(canvas); book.read(canvas, [short])
    paint(canvas, [line("世界", 132, 400)])
    book.look(canvas)
    #expect(book.texts.isEmpty)
    #expect(book.read(canvas, [long]) == ["你好世界"] && book.texts == ["你好世界"])
}

/// 刚认完又变、接连两回：在滚动，等它停稳再认；一直不停的是视频，不等。
@Test func scrollingIsReadOnceItSettles() throws {
    let canvas = EyeCanvas(900, 600)
    var book = Book(), step = 0
    // 一页字往上滚，每回滚不到一行。
    func frame() { step += 1; canvas.fill(0, 0, 900, 600, 0xFFFFFF); paint(canvas, (0..<20).map { line("滚动的字", 80, Double(40 + $0 * 56 - step * 18 % 56)) }) }
    frame(); book.look(canvas); book.read(canvas, [])
    for _ in 0..<2 { frame(); book.look(canvas, after: 60); if book.ledger.pending(now: book.now) != nil { book.read(canvas, []) } }
    frame(); book.look(canvas, after: 60)
    let moving = box(0, 0, 400, 400)
    #expect(book.ledger.waiting(in: moving, now: book.now) != nil)
    let until = try #require(book.ledger.waiting(now: book.now))
    #expect(until == book.now + ReadLedger.stillMs && book.ledger.pending(now: until) != nil)
    for _ in 0..<20 { frame(); book.look(canvas, after: 60); if book.ledger.pending(now: book.now) != nil { book.read(canvas, []) } }
    #expect(book.ledger.waiting(now: book.now) == nil)
}

/// 只要一小块：骑在边上的行往外接到整行为止。
@Test func aRegionTakesInTheWholeLineAtItsEdge() throws {
    let canvas = EyeCanvas(900, 600), long = line("把第三季度的预算表发给王敏", 80, 400), far = line("别处", 1500, 1000)
    paint(canvas, [long, far])
    var book = Book()
    book.look(canvas)
    let open = try #require(book.ledger.pending(in: box(200, 390, 60, 60), now: book.now)), cells = try #require(book.ledger.cells)
    let tiles = ReadPlan.tiles(open, cells, in: canvas.view, scale: 2)
    #expect(tiles.count == 1 && tiles[0].crop.contains(PixelRect(covering: long.bounds)) && !tiles[0].crop.contains(PixelRect(covering: far.bounds)))
}

// ───── 真的认一次 ─────

/// 切口拦腰切断一行字的那种切法：切口不收拾，这一块会整个认倒，一个字也对不上。
@Test func aLineCutByTheEdgeDoesNotSpoilTheRest() throws {
    let canvas = EyeCanvas(420, 420)
    let names = ["叶青", "方圆", "林晚", "唐果", "温言", "罗一舟", "周牧野", "邱泽"]
    for (index, name) in names.enumerated() { canvas.text(name, 60, 10 + Double(index) * 50, size: 16); canvas.text("这是一段随便写的说明文字", 60, 32 + Double(index) * 50, size: 13, 0x777777) }
    // 上边切在“叶青”的正中间，下边切在“邱泽”的正中间。
    let rect = box(40, 36, 760, 704), tile = ReadTile(home: rect, crop: rect)
    let texts = try Reading.lines(ReadCrop(tile, from: canvas.view, scale: 2)).map(\.text)
    #expect(names[1..<7].allSatisfy(texts.contains), "\(texts)")
}

@Test func aMenuBarReadsAsSeparateItems() throws {
    let canvas = EyeCanvas(420, 60)
    var places: [CGRect] = [], x = 20.0
    for item in ["文件", "编辑", "显示", "窗口"] { places.append(canvas.text(item, x, 20, size: 14)); x += 48 }
    var ledger = ReadLedger()
    let cells = InkCells(canvas.view)
    ledger.look(cells, at: 0, now: 0)
    for tile in ReadPlan.tiles(try #require(ledger.pending(now: 0)), cells, in: canvas.view, scale: 2) {
        ledger.file(try Reading.lines(ReadCrop(tile, from: canvas.view, scale: 2)), tile: tile, from: cells, turn: ledger.lookTurn, frame: canvas.view.bounds)
    }
    #expect(ledger.pending(now: 0) == nil && ledger.lines.count == 4, "\(ledger.lines.map(\.text))")
    for (line, place) in zip(ledger.lines, places) {
        let own = CGRect(x: line.bounds.minX / 2, y: line.bounds.minY / 2, width: line.bounds.width / 2, height: line.bounds.height / 2)
        #expect(abs(own.minX - place.minX) < 2 && abs(own.maxX - place.maxX) < 2 && abs(own.midY - place.midY) < 4, "\(line.text) \(own) \(place)")
    }
}
