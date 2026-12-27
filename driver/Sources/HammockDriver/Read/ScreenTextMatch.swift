// 几个字在一堆字里的哪儿，给 `locateText` 用。模型抄屏幕上的字，标点、空格、大小写常常对不上；一句话会断在两行里；认字也会认错一两个。
import CoreGraphics
import Foundation

/// 比字用的样子：空白和标点去掉，大小写、全角半角当一样。每个字记着原来在哪儿（UTF-16），好换回去要位置。
struct TextFold: Sendable, Equatable {
    private(set) var letters: [Character] = []
    private(set) var places: [NSRange] = []

    /// `punctuation`：标点也算。只有要找的本身就是标点时才用。
    init(_ text: String, punctuation: Bool = false) {
        var at = 0
        for character in text {
            let length = character.utf16.count
            defer { at += length }
            if character.isWhitespace || (!punctuation && character.isPunctuation) { continue }
            for letter in Self.plain(character) {
                letters.append(letter)
                places.append(NSRange(location: at, length: length))
            }
        }
    }

    /// 要找的字。全是标点的照原样找；只有空白的什么都不剩。
    static func needle(_ text: String) -> (fold: TextFold, punctuation: Bool) {
        let fold = TextFold(text)
        return fold.letters.isEmpty ? (TextFold(text, punctuation: true), true) : (fold, false)
    }

    /// 要找的字头上、尾上写着的标点和空白。全是标点的，要找的就是它们，不算。
    static func marks(_ text: String) -> (lead: [Character], tail: [Character]) {
        let isMark = { (character: Character) in character.isWhitespace || character.isPunctuation }
        guard !text.allSatisfy(isMark) else { return ([], []) }
        return (Array(text.prefix(while: isMark)), Array(text.reversed().prefix(while: isMark).reversed()))
    }

    /// 这一段前后真挨着这几个标点的，一起算上：“三点。”要正好选中三个字，少了句号，接着打字就多出一个。
    static func edged(_ range: NSRange, in text: String, lead: [Character], tail: [Character]) -> NSRange {
        guard !lead.isEmpty || !tail.isEmpty else { return range }
        var from = range.location, to = NSMaxRange(range)
        for (found, mark) in zip(text[String.Index(utf16Offset: to, in: text)...], tail) {
            guard plain(found) == plain(mark) else { break }
            to += found.utf16.count
        }
        for (found, mark) in zip(text[..<String.Index(utf16Offset: from, in: text)].reversed(), lead.reversed()) {
            guard plain(found) == plain(mark) else { break }
            from -= found.utf16.count
        }
        return NSRange(location: from, length: to - from)
    }

    private static func plain(_ character: Character) -> String {
        if let ascii = character.asciiValue { return ascii >= 65 && ascii <= 90 ? String(UnicodeScalar(ascii + 32)) : String(character) }
        // 汉字没有大小写和全半角，占了大多数，不必去问。
        if let scalar = character.unicodeScalars.first, character.unicodeScalars.count == 1, (0x4E00...0x9FFF).contains(scalar.value) { return String(character) }
        return String(character).folding(options: [.caseInsensitive, .widthInsensitive, .diacriticInsensitive], locale: nil)
    }

    /// 这几个字在原文里占哪一段。
    func source(_ range: Range<Int>) -> NSRange {
        let first = places[range.lowerBound], last = places[range.upperBound - 1]
        return NSRange(location: first.location, length: NSMaxRange(last) - first.location)
    }
}

/// 几段字连着找。`next` 是一段的下一段：下一行，或者紧跟着的那一段。
struct TextStrip {
    struct Part: Equatable { var index: Int; var letters: Range<Int> }
    struct Hit: Equatable { var parts: [Part]; var errors = 0 }

    let folds: [TextFold]
    let next: [Int?]

    init(_ folds: [TextFold], next: [Int?]? = nil) {
        self.folds = folds
        self.next = next ?? folds.indices.map { $0 + 1 < folds.count ? $0 + 1 : nil }
    }

    /// 一模一样的。一段里就有的先算；一段里都没有，才看断在几段里的：上一行末尾和下一行开头碰巧连成的不可靠。
    func exact(_ needle: [Character]) -> [Hit] {
        guard !needle.isEmpty else { return [] }
        let whole = folds.indices.flatMap { index in Self.matches(needle, in: folds[index].letters).map { Hit(parts: [Part(index: index, letters: $0)]) } }
        if !whole.isEmpty { return whole }
        return folds.indices.flatMap { index -> [Hit] in
            let (letters, owners) = run(from: index, letters: folds[index].letters.count + needle.count)
            guard owners.count > 1 else { return [] }
            return Self.matches(needle, in: letters).filter { $0.lowerBound < folds[index].letters.count && $0.upperBound > folds[index].letters.count }.map { Hit(parts: split($0, owners)) }
        }
    }

    /// 认错了一两个字的。五个字里最多错一个，头尾两个字要对；数字和“上下左右、第几”这种一字之差就是另一回事的，一个都不能错。
    func near(_ needle: [Character]) -> [Hit] {
        let allowed = needle.count / 5
        guard allowed > 0 else { return [] }
        let telling = needle.filter(Self.isTelling)
        var found: [Hit] = []
        for index in folds.indices where !folds[index].letters.isEmpty {
            let (letters, owners) = run(from: index, letters: folds[index].letters.count + needle.count + allowed)
            guard let best = Self.closest(needle, in: letters, starts: folds[index].letters.count, allowed: allowed) else { continue }
            let text = letters[best.range]
            guard text.first == needle.first, text.last == needle.last, text.filter(Self.isTelling) == telling else { continue }
            found.append(Hit(parts: split(best.range, owners), errors: best.errors))
        }
        guard let least = found.map(\.errors).min() else { return [] }
        return found.filter { $0.errors == least }
    }

    private static let telling = Set("一二三四五六七八九十百千万零两上下左右前后大小东南西北甲乙丙丁正负开关男女进出早晚内外新旧加减买卖")
    private static func isTelling(_ letter: Character) -> Bool { letter.isNumber || telling.contains(letter) }

    /// 从这一段起连着往下，凑够这么多字。
    private func run(from index: Int, letters wanted: Int) -> (letters: [Character], owners: [(index: Int, from: Int)]) {
        var letters: [Character] = [], owners: [(index: Int, from: Int)] = [], current: Int? = index
        while let index = current, letters.count < wanted, owners.count < 60 {
            owners.append((index, letters.count))
            letters.append(contentsOf: folds[index].letters)
            current = next[index]
        }
        return (letters, owners)
    }

    private func split(_ range: Range<Int>, _ owners: [(index: Int, from: Int)]) -> [Part] {
        owners.compactMap { index, from in
            let own = range.clamped(to: from..<(from + folds[index].letters.count))
            return own.isEmpty ? nil : Part(index: index, letters: (own.lowerBound - from)..<(own.upperBound - from))
        }
    }

    static func matches(_ needle: [Character], in letters: [Character]) -> [Range<Int>] {
        guard let first = needle.first, letters.count >= needle.count else { return [] }
        var found: [Range<Int>] = [], at = 0
        while at + needle.count <= letters.count {
            if letters[at] == first, letters[at..<(at + needle.count)].elementsEqual(needle) {
                found.append(at..<(at + needle.count))
                at += needle.count
            } else { at += 1 }
        }
        return found
    }

    /// 差得最少的那一段（多一个、少一个、换一个各算错一个），要从前 `starts` 个字里开始。
    static func closest(_ needle: [Character], in letters: [Character], starts: Int, allowed: Int) -> (range: Range<Int>, errors: Int)? {
        // cost[j]：needle 的前 j 个字对到当前这个字为止，最少错几个；from[j]：那一段从哪儿开始。
        var cost = Array(0...needle.count), from = [Int](repeating: 0, count: needle.count + 1)
        var best: (range: Range<Int>, errors: Int)?
        for (index, letter) in letters.enumerated() {
            var diagonal = (cost[0], from[0])
            cost[0] = index + 1 < starts ? 0 : allowed + 1
            from[0] = index + 1
            for j in 1...needle.count {
                let above = (cost[j], from[j])
                var pick = (diagonal.0 + (letter == needle[j - 1] ? 0 : 1), diagonal.1)
                if above.0 + 1 < pick.0 { pick = (above.0 + 1, above.1) }
                if cost[j - 1] + 1 < pick.0 { pick = (cost[j - 1] + 1, from[j - 1]) }
                (cost[j], from[j]) = pick
                diagonal = above
            }
            let errors = cost[needle.count], start = from[needle.count]
            if errors <= allowed, start <= index, errors < best?.errors ?? Int.max { best = (start..<(index + 1), errors) }
        }
        return best
    }
}

/// 离得多近。
enum TextNear {
    static func distance(_ point: CGPoint, _ rect: CGRect) -> Double {
        hypot(max(rect.minX - point.x, 0, point.x - rect.maxX), max(rect.minY - point.y, 0, point.y - rect.maxY))
    }

    static func distance(_ point: CGPoint, _ rects: [CGRect]) -> Double { rects.map { distance(point, $0) }.min() ?? .infinity }

    /// 好几处里挑一处：离这一点最近的；没给位置就按从上到下、从左到右的头一处。
    static func pick(_ places: [[CGRect]], near point: CGPoint?) -> [CGRect]? {
        guard let point else {
            return places.min { a, b in
                guard let a = a.first, let b = b.first else { return false }
                // 同一行里字的高矮不一，差半行以内算一行。
                return abs(a.midY - b.midY) < min(a.height, b.height) / 2 ? a.minX < b.minX : a.midY < b.midY
            }
        }
        func rank(_ rects: [CGRect]) -> (Double, Double) {
            let box = rects.reduce(CGRect.null) { $0.union($1) }
            return (distance(point, rects), hypot(box.midX - point.x, box.midY - point.y))
        }
        return places.min { rank($0) < rank($1) }
    }

    /// 同一行上挨着的并成一块。
    static func joined(_ rects: [CGRect]) -> [CGRect] {
        var lines: [CGRect] = []
        for rect in rects {
            if let last = lines.last, abs(last.midY - rect.midY) < min(last.height, rect.height) / 2 { lines[lines.count - 1] = last.union(rect) } else { lines.append(rect) }
        }
        return lines
    }
}

// ───── 画面里认出来的 ─────

/// 认出来的一行。
struct TextLine: Sendable {
    let text: String
    /// 整行占的地方，全局屏幕点。
    let bounds: CGRect
    /// 其中几个字（UTF-16）占的地方。
    let part: @Sendable (NSRange) -> CGRect?
}

enum TextPage {
    /// 这几个字在哪儿，一行一块。先找一模一样的，再找认错了一两个字的。
    static func find(_ needle: TextFold, punctuation: Bool = false, in lines: [TextLine], near point: CGPoint?) -> [CGRect]? {
        let strip = TextStrip(lines.map { TextFold($0.text, punctuation: punctuation) }, next: following(lines.map(\.bounds)))
        for hits in [strip.exact(needle.letters), strip.near(needle.letters)] where !hits.isEmpty {
            let places = hits.map { hit in
                hit.parts.compactMap { part -> CGRect? in
                    let line = lines[part.index], fold = strip.folds[part.index]
                    // 整行都是它：用整行的框，比拆开要的准。
                    if part.letters.count == fold.letters.count { return line.bounds }
                    return line.part(fold.source(part.letters)) ?? line.bounds
                }
            }
            return TextNear.pick(places.map(TextNear.joined), near: point)
        }
        return nil
    }

    /// 同一排上离得不远的几行接成一行：`screenText` 把隔得开的两段拆成了两行，要找的字可能正跨在上面。没有可接的是 nil。
    static func rows(_ lines: [TextLine]) -> [TextLine]? {
        var rows: [[TextLine]] = []
        for line in lines.sorted(by: { $0.bounds.minX < $1.bounds.minX }) {
            let beside = rows.firstIndex { row in
                guard let last = row.last?.bounds else { return false }
                let height = min(last.height, line.bounds.height), gap = line.bounds.minX - last.maxX
                return abs(last.midY - line.bounds.midY) < height / 2 && gap > -height && gap < height * 2.5
            }
            if let beside { rows[beside].append(line) } else { rows.append([line]) }
        }
        guard rows.contains(where: { $0.count > 1 }) else { return nil }
        return rows.map { row in
            guard row.count > 1 else { return row[0] }
            var text = "", places: [(from: Int, line: TextLine)] = []
            for line in row {
                if !text.isEmpty { text += " " }
                places.append((text.utf16.count, line))
                text += line.text
            }
            let known = places
            return TextLine(text: text, bounds: row.map(\.bounds).reduce(CGRect.null) { $0.union($1) }) { range in
                let parts = known.compactMap { from, line -> CGRect? in
                    let start = max(range.location, from), end = min(NSMaxRange(range), from + line.text.utf16.count)
                    return end > start ? line.part(NSRange(location: start - from, length: end - start)) : nil
                }
                return parts.isEmpty ? nil : parts.reduce(CGRect.null) { $0.union($1) }
            }
        }
    }

    /// 每一行的下一行：正下方挨着的、差不多高的那一行。
    static func following(_ rows: [CGRect]) -> [Int?] {
        rows.indices.map { index in
            let row = rows[index]
            return rows.indices.filter { other in
                let below = rows[other], gap = below.minY - row.maxY, overlap = min(row.maxX, below.maxX) - max(row.minX, below.minX)
                return other != index && below.midY > row.midY + row.height / 2 && gap < row.height * 1.3 && overlap > 0.3 * min(row.width, below.width)
                    && below.height < row.height * 1.7 && row.height < below.height * 1.7
            }.min { rows[$0].minY < rows[$1].minY }
        }
    }
}
