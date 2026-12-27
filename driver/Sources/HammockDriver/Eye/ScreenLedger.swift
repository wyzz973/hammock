// 一块屏的认字账：哪几格认过了、认出来什么、画面变了之后哪几格要重认。
// 按格子的指纹记：底下的像素和现在这一帧一模一样的行才给出去，所以不会给过期的字，也不会把没变的地方再认一遍。
// 只记账、只判断：画面、时刻都由外面给。时刻一律是毫秒。
import CoreGraphics
import Foundation

struct ReadLedger: Sendable {
    /// 一格记得住从前的几个样子。光标一闪一闪、按钮亮了又灭，来回都是认过的，不用再认。
    static let memory = 4
    /// 刚认完又变了、接连这么多回的，是在滚动或者在放视频：等它停这么久再认，认了也没用。
    static let restless = 2
    static let stillMs = 120.0
    /// 动了这么久还不停的就是视频，不等它了。
    static let endlessMs = 1000.0
    /// 从前的样子最多记这么多行。
    static let shelfLimit = 600

    /// 认出来的一行，连着它底下那几格当时的指纹。
    struct Piece: Sendable {
        var line: ReadLine
        var cells: PixelRect
        var print: UInt64
        /// 左边、右边是不是被切口切断的。
        var cutLeft = false
        var cutRight = false
    }

    private(set) var cells: InkCells?
    private(set) var pieces: [Piece] = []
    private var shelf: [Piece] = []
    private var known: [UInt64] = []
    private var open: [Bool] = []
    /// 第几眼。先后靠它比，不靠时刻。
    private var turn = 0
    private var readTurn: [Int32] = [], movedTurn: [Int32] = []
    private var movedAt: [Double] = [], restlessAt: [Double] = []
    private var stale: [UInt8] = []

    // ───── 来了一帧 ─────

    /// 拿这一帧对账。`at` 是这一帧出现的时刻。
    mutating func look(_ next: InkCells, at: Double, now: Double) {
        turn += 1
        guard let last = cells, last.columns == next.columns, last.rows == next.rows else { return start(next, at) }
        cells = next
        var fresh = [Bool](repeating: false, count: next.prints.count), isFresh = false
        for index in next.prints.indices {
            let print = next.prints[index]
            if print != last.prints[index] {
                if readTurn[index] >= movedTurn[index] {
                    stale[index] = min(stale[index] + 1, UInt8(Self.restless))
                    if stale[index] == Self.restless, restlessAt[index] == 0 { restlessAt[index] = now }
                }
                movedAt[index] = at
                movedTurn[index] = Int32(turn)
            }
            if now - movedAt[index] >= Self.stillMs { stale[index] = 0; restlessAt[index] = 0 }
            open[index] = next.busy[index] && !isKnown(index, print)
            if open[index], print != last.prints[index] { fresh[index] = true; isFresh = true }
        }
        settle(next, fresh: isFresh ? fresh : nil)
    }

    private mutating func start(_ next: InkCells, _ at: Double) {
        let count = next.prints.count
        cells = next
        pieces = []
        shelf = []
        known = [UInt64](repeating: 0, count: count * Self.memory)
        open = next.busy
        readTurn = [Int32](repeating: -1, count: count)
        movedTurn = [Int32](repeating: Int32(turn), count: count)
        movedAt = [Double](repeating: at, count: count)
        restlessAt = [Double](repeating: 0, count: count)
        stale = [UInt8](repeating: 0, count: count)
    }

    private func isKnown(_ index: Int, _ print: UInt64) -> Bool {
        for slot in index * Self.memory..<(index + 1) * Self.memory where known[slot] == print { return true }
        return false
    }

    private mutating func forget(_ index: Int) {
        for slot in index * Self.memory..<(index + 1) * Self.memory { known[slot] = 0 }
    }

    /// 底下变了的行收起来，变回从前样子的拿出来；收起来的那些行所在的地方要重认。
    private mutating func settle(_ next: InkCells, fresh: [Bool]?) {
        var gone: [Piece] = []
        let back = shelf.filter { next.print(of: $0.cells) == $0.print }
        if !back.isEmpty { shelf.removeAll { next.print(of: $0.cells) == $0.print } }
        pieces.removeAll { piece in
            // 紧挨着冒出来新的字：多半是接着往下写的，整行重认，别认出半行来。
            guard next.print(of: piece.cells) == piece.print, !(fresh.map { Self.touches(piece, $0, next) } ?? false) else { gone.append(piece); return true }
            return false
        }
        pieces += back
        guard !gone.isEmpty else { return }
        shelf = (shelf + gone).suffix(Self.shelfLimit)
        var held = [Bool](repeating: false, count: next.prints.count)
        for piece in pieces { each(piece.cells, next) { held[$0] = true } }
        for piece in gone { each(piece.cells, next) { index in
            guard next.busy[index], !held[index] else { return }
            forget(index)
            open[index] = true
        } }
    }

    private static func touches(_ piece: Piece, _ fresh: [Bool], _ cells: InkCells) -> Bool {
        let reach = piece.cells.grown(max(1, Int((piece.line.bounds.height / Double(InkCells.side)).rounded(.up))), 0).intersection(cells.bounds)
        let row = min(max(Int(piece.line.bounds.midY) / InkCells.side, 0), cells.rows - 1)
        return (reach.x..<reach.maxX).contains { fresh[row * cells.columns + $0] }
    }

    private func each(_ rect: PixelRect, _ cells: InkCells, _ body: (Int) -> Void) {
        for row in rect.y..<rect.maxY { for column in rect.x..<rect.maxX { body(row * cells.columns + column) } }
    }

    // ───── 还差哪些 ─────

    /// 此刻该认的格子。`region` 是像素，不给就是整块屏。
    func pending(in region: PixelRect? = nil, now: Double) -> [Bool]? {
        guard let cells else { return nil }
        var marks = [Bool](repeating: false, count: open.count), some = false
        let area = region.map { stretch(cells.covering($0), cells) } ?? cells.bounds
        each(area, cells) { index in
            guard open[index], stale[index] < Self.restless || now - movedAt[index] >= Self.stillMs else { return }
            marks[index] = true
            some = true
        }
        return some ? marks : nil
    }

    /// 还在动、等它停下来再认的：到哪一刻再来看。一直动个不停的不算。
    func waiting(in region: PixelRect? = nil, now: Double) -> Double? {
        guard let cells else { return nil }
        var until: Double?
        each(region.map { cells.covering($0) } ?? cells.bounds, cells) { index in
            guard open[index], stale[index] >= Self.restless, now - movedAt[index] < Self.stillMs, now - restlessAt[index] < Self.endlessMs else { return }
            until = max(until ?? 0, movedAt[index] + Self.stillMs)
        }
        return until
    }

    /// 只要一小块时，骑在边上的行也要认整的：左右接着往外找，直到一道空白。
    private func stretch(_ area: PixelRect, _ cells: InkCells) -> PixelRect {
        guard !area.isEmpty else { return area }
        func blank(_ column: Int) -> Bool { (area.y..<area.maxY).allSatisfy { !cells.busy[$0 * cells.columns + column] } }
        func reach(_ from: Int, _ step: Int) -> Int {
            var column = from, gap = 0, edge = from
            while column >= 0, column < cells.columns, abs(column - from) < 60 {
                if blank(column) { gap += 1; if gap >= 3 { return edge } } else { gap = 0; edge = column }
                column += step
            }
            return edge
        }
        return PixelRect(from: reach(area.x, -1), area.y, to: reach(area.maxX - 1, 1) + 1, area.maxY)
    }

    // ───── 认完一块 ─────

    /// 记下来。`from` 是抄这一块时那一帧的格子：认的工夫里画面可能又变了。
    mutating func file(_ lines: [ReadLine], tile: ReadTile, from: InkCells, turn: Int, frame: PixelRect) {
        guard let now = cells, now.columns == from.columns, now.rows == from.rows else { return }
        each(from.covering(tile.home), from) { index in
            let slots = index * Self.memory..<(index + 1) * Self.memory, print = from.prints[index]
            if !isKnown(index, print) {
                for slot in slots.dropFirst().reversed() { known[slot] = known[slot - 1] }
                known[slots.lowerBound] = print
            }
            readTurn[index] = Int32(turn)
            open[index] = now.busy[index] && !isKnown(index, now.prints[index])
        }
        // 同样的像素只留最新认的这一份。
        func replaced(_ piece: Piece) -> Bool { tile.home.contains(Int(piece.line.bounds.midX), Int(piece.line.bounds.midY)) && from.print(of: piece.cells) == piece.print }
        pieces.removeAll(where: replaced)
        shelf.removeAll(where: replaced)
        let home = tile.home.grown(4, 4)
        for line in lines where home.contains(Int(line.bounds.midX), Int(line.bounds.midY)) {
            let under = from.covering(PixelRect(covering: line.bounds)), near = line.bounds.height * 1.2
            let piece = Piece(line: line, cells: under, print: from.print(of: under),
                              cutLeft: tile.crop.x > frame.x && line.bounds.minX < Double(tile.crop.x) + near, cutRight: tile.crop.maxX < frame.maxX && line.bounds.maxX > Double(tile.crop.maxX) - near)
            if now.print(of: under) == piece.print { pieces.append(piece) } else { shelf.append(piece) }
        }
    }

    var lookTurn: Int { turn }

    // ───── 拼成一行一行 ─────

    var lines: [ReadLine] { Self.join(pieces) }

    /// 几块拼起来：两边都认出来的只留一份，被切口切断的接上，按从上到下、从左到右排好。
    static func join(_ pieces: [Piece]) -> [ReadLine] {
        func cuts(_ piece: Piece) -> Int { (piece.cutLeft ? 1 : 0) + (piece.cutRight ? 1 : 0) }
        func sameRow(_ a: CGRect, _ b: CGRect) -> Bool { min(a.maxY, b.maxY) - max(a.minY, b.minY) > min(a.height, b.height) * 0.5 }
        func covers(_ a: CGRect, _ b: CGRect) -> Bool { sameRow(a, b) && min(a.maxX, b.maxX) - max(a.minX, b.minX) > b.width * 0.7 }
        var kept: [Piece] = []
        for piece in pieces.sorted(by: { (cuts($0), -$0.line.confidence, -$0.line.bounds.width) < (cuts($1), -$1.line.confidence, -$1.line.bounds.width) }) {
            guard !kept.contains(where: { covers($0.line.bounds, piece.line.bounds) }) else { continue }
            if cuts(piece) == 0 { kept.removeAll { covers(piece.line.bounds, $0.line.bounds) } }
            kept.append(piece)
        }
        var index = 0
        while index < kept.count {
            let left = kept[index].line.bounds
            let partner = kept[index].cutRight ? kept.indices.filter { other in
                let right = kept[other].line.bounds
                return other != index && kept[other].cutLeft && sameRow(left, right) && right.minX > left.minX && right.maxX > left.maxX && right.minX < left.maxX + left.height * 0.6
            }.min { kept[$0].line.bounds.minX < kept[$1].line.bounds.minX } : nil
            guard let partner else { index += 1; continue }
            kept[index].line = splice(kept[index].line, kept[partner].line)
            kept[index].cutRight = kept[partner].cutRight
            kept.remove(at: partner)
            if partner < index { index -= 1 }
        }
        return ordered(kept.map(\.line))
    }

    /// 同一行字的左半截和右半截，中间有几个字两边都认出来了：对上了就从那儿接。
    static func splice(_ left: ReadLine, _ right: ReadLine) -> ReadLine {
        guard !left.letters.isEmpty else { return right }
        guard !right.letters.isEmpty else { return left }
        let a = left.text as NSString, b = right.text as NSString, near = max(left.bounds.height, right.bounds.height) * 0.7
        func same(_ i: Int, _ j: Int) -> Bool {
            let (p, q) = (left.letters[i], right.letters[j])
            return abs(p.minX - q.minX) < near && a.substring(with: NSRange(location: p.at, length: p.length)) == b.substring(with: NSRange(location: q.at, length: q.length))
        }
        // 左边留前 i 个字，右边从第 j 个字接上。
        var best = (length: 0, i: 0, j: 0)
        for i in left.letters.indices where left.letters[i].maxX > right.bounds.minX - near {
            for j in right.letters.indices where right.letters[j].minX < left.bounds.maxX + near {
                var length = 0
                while i + length < left.letters.count, j + length < right.letters.count, same(i + length, j + length) { length += 1 }
                if length > best.length { best = (length, i + length, j + length) }
            }
        }
        if best.length == 0 {
            // 一个也对不上：从重叠的正中间接。
            let middle = (max(right.bounds.minX, left.bounds.minX) + min(left.bounds.maxX, right.bounds.maxX)) / 2
            best.i = max(1, left.letters.count { ($0.minX + $0.maxX) / 2 < middle })
            best.j = min(right.letters.count, right.letters.count { ($0.minX + $0.maxX) / 2 < middle })
        }
        let head = left.letters[..<best.i], tail = right.letters[best.j...], end = head.last!.at + head.last!.length
        guard let next = tail.first else { return left.slice(0..<best.i, minX: left.bounds.minX, maxX: max(head.last!.maxX, right.bounds.maxX), breaks: left.breaks.filter { $0 < best.i }) }
        let from = best.j > 0 ? right.letters[best.j - 1].at + right.letters[best.j - 1].length : next.at
        let middle = b.substring(with: NSRange(location: from, length: next.at - from)), offset = end + (middle as NSString).length - next.at
        let bounds = left.bounds.union(right.bounds)
        return ReadLine(text: a.substring(to: end) + middle + b.substring(from: next.at), bounds: bounds, confidence: min(left.confidence, right.confidence),
                        letters: head + tail.map { .init(at: $0.at + offset, length: $0.length, minX: $0.minX, maxX: $0.maxX) },
                        breaks: left.breaks.filter { $0 < best.i } + right.breaks.filter { $0 >= best.j && $0 > 0 }.map { $0 - best.j + best.i })
    }

    /// 从上到下、同一排的从左到右。
    static func ordered(_ lines: [ReadLine]) -> [ReadLine] {
        var rows: [[ReadLine]] = []
        for line in lines.sorted(by: { $0.bounds.midY < $1.bounds.midY }) {
            if let first = rows.last?.first, line.bounds.midY - first.bounds.midY < min(first.bounds.height, line.bounds.height) * 0.5 { rows[rows.count - 1].append(line) } else { rows.append([line]) }
        }
        return rows.flatMap { $0.sorted { $0.bounds.minX < $1.bounds.minX } }
    }
}
