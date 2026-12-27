import Foundation

// 你说的那一行里，和断句、数字数有关的规则。
// 哪些标点算一段的结尾、哪些算一个字、前 n 个字到哪儿为止，和主机的 host/core/clauses.mjs 是同一套：voice_intent 交出去的
// 就是按那一套切出来的，两边对不上，深浅就会断在字中间。那边改了规则，这里要跟着改；TalkTextTests 里的例子两边应该得到一样的结果。
// 接续词（“然后”“再点”）在这里只是找位置时的线索，没有照搬那边“前一段像不像一句完整的话”的判断。
// 下标一律是 UTF-16 的（和 JavaScript 的字符串下标一样），范围都不含右端。

public enum TalkText {
    /// 转写改了前面的字之后，勾在前后这么多个字符以内找标点靠上去。
    public static let reach = 3

    /// 有几个字（不算标点、空格）。
    public static func countWords(_ text: String) -> Int {
        Words(text, final: true).count
    }

    // MARK: 字符

    /// 断句的标点（clauses.mjs 的 HARD）：，。；！？;!? 和换行。顿号不算，“赵桂英、郭明”是一件事。
    static func isHard(_ c: UInt16) -> Bool {
        switch c {
        case 0xFF0C, 0x3002, 0xFF1B, 0xFF01, 0xFF1F, 0x3B, 0x21, 0x3F, 0x0A: true
        default: false
        }
    }

    static func isDigit(_ u: [UInt16], _ i: Int) -> Bool {
        i >= 0 && i < u.count && u[i] >= 0x30 && u[i] <= 0x39
    }

    static func isSpace(_ c: UInt16) -> Bool {
        switch c {
        case 0x09...0x0D, 0x20, 0xA0, 0x1680, 0x2000...0x200A, 0x2028, 0x2029, 0x202F, 0x205F, 0x3000, 0xFEFF: true
        default: false
        }
    }

    /// 断句的标点后面连着的空格、右引号、右括号并进这一段（clauses.mjs 里的 [\s”’"')）》]）。
    static func isCloser(_ c: UInt16) -> Bool {
        if isSpace(c) { return true }
        switch c {
        case 0x201D, 0x2019, 0x22, 0x27, 0x29, 0xFF09, 0x300B: return true
        default: return false
        }
    }

    /// 标点、空格、符号：不算字（clauses.mjs 的 SKIP）。
    static func isSkip(_ s: Unicode.Scalar) -> Bool {
        switch s.value {
        // 最常见的几段先答掉：汉字、数字、字母。
        case 0x4E00...0x9FFF, 0x30...0x39, 0x41...0x5A, 0x61...0x7A: return false
        case 0...0xFFFF where isSpace(UInt16(s.value)): return true
        default: break
        }
        switch s.properties.generalCategory {
        case .connectorPunctuation, .dashPunctuation, .openPunctuation, .closePunctuation, .initialPunctuation, .finalPunctuation, .otherPunctuation,
             .mathSymbol, .currencySymbol, .modifierSymbol, .otherSymbol: return true
        default: return false
        }
    }

    /// 左引号、左括号：它们属于后面那一段。
    static func isOpening(_ c: UInt16) -> Bool {
        guard let category = Unicode.Scalar(c)?.properties.generalCategory else { return false }
        return category == .openPunctuation || category == .initialPunctuation
    }

    // MARK: 接续词

    private static let connectives = ["然后", "接着", "随后", "而后", "并且"]
    /// “最后一行”“滚到最后的”里的“最后”不是接续词。
    private static let notAfterLast = Set("一二三四五六七八九十两几0123456789个的那这行条页名次\n")
    /// “再”后面跟着动作才算（“再见”“再次”不算）。
    private static let afterAgain = ["把", "将", "点", "勾", "选", "打开", "切", "填", "输", "按", "滚", "往", "向", "去", "给", "写", "删", "改", "设", "搜", "关",
                                     "拖", "复制", "粘贴", "剪切", "新建", "保存", "看", "回", "来", "帮", "取消", "双击", "右键"]
    private static let englishConnectives = [["and", "then"], ["then"], ["after", "that"], ["and", "finally"], ["finally"]]

    /// 从 i 开始是一个接续词：后面是新的一件事。
    static func startsConnective(_ u: [UInt16], at i: Int) -> Bool {
        guard i > 0, i < u.count, !isSpace(u[i]) else { return false }
        let tail = String(decoding: u[i..<min(u.count, i + 16)], as: UTF16.self)
        if connectives.contains(where: { tail.hasPrefix($0) }) { return true }
        if tail.hasPrefix("最后") {
            guard let next = tail.dropFirst(2).first else { return false }
            return !notAfterLast.contains(next)
        }
        if tail.hasPrefix("再") {
            let rest = tail.dropFirst()
            return afterAgain.contains { rest.hasPrefix($0) }
        }
        guard isSpace(u[i - 1]) else { return false }
        let words = tail.lowercased().split(whereSeparator: \.isWhitespace)
        return englishConnectives.contains { pattern in
            guard words.count >= pattern.count else { return false }
            return zip(pattern, words).enumerated().allSatisfy { n, pair in
                // 最后一个词后面可以直接跟标点或中文（“finally,”“then点”），但不能是更长的词（“thenar”）。
                guard n == pattern.count - 1 else { return pair.0 == pair.1 }
                guard pair.1.hasPrefix(pair.0) else { return false }
                guard let after = pair.1.dropFirst(pair.0.count).first else { return true }
                return !(after.isASCII && (after.isLetter || after.isNumber || after == "_"))
            }
        }
    }

    // MARK: 一段文字

    /// 一段文字和里面的字：每个字从哪儿到哪儿、从头到它为止的指纹。标点、空格、符号不算字；
    /// 夹在数字中间的小数点算（“128.5”和“1285”不是一回事）。不分大小写和全角半角。
    struct Words {
        let u: [UInt16]
        /// 不会再往后长了（定稿了，或者就是交出去的那几段）：末尾也是一段的结尾。
        let final: Bool
        private(set) var starts: [Int] = []
        private(set) var ends: [Int] = []
        /// prints[n]：前 n 个字的指纹。两段文字的前 n 个字一样，这个数就一样。
        private(set) var prints: [UInt64] = [0xCBF2_9CE4_8422_2325]

        var count: Int { ends.count }

        init(_ text: String, final: Bool) {
            u = Array(text.utf16)
            self.final = final
            starts.reserveCapacity(u.count)
            ends.reserveCapacity(u.count)
            prints.reserveCapacity(u.count + 1)
            var i = 0
            while i < u.count {
                let c = u[i]
                var next = i + 1
                var scalar = Unicode.Scalar(c)
                if UTF16.isLeadSurrogate(c), next < u.count, UTF16.isTrailSurrogate(u[next]) {
                    scalar = Unicode.Scalar((UInt32(c & 0x3FF) << 10 | UInt32(u[next] & 0x3FF)) + 0x10000)
                    next += 1
                }
                if let scalar {
                    if c == 0x2E && isDigit(u, i - 1) && isDigit(u, next) || !isSkip(scalar) { add(scalar, i..<next) }
                } else {
                    // 落单的代理对：JavaScript 那边也算一个字。
                    add(UInt32(c), i..<next)
                }
                i = next
            }
        }

        private mutating func add(_ word: UInt32, _ range: Range<Int>) {
            starts.append(range.lowerBound)
            ends.append(range.upperBound)
            prints.append((prints[prints.count - 1] ^ UInt64(word)) &* 0x100_0000_01B3)
        }

        /// 统一全角半角和大小写；“㎡”这类会拆成好几个字。
        private mutating func add(_ s: Unicode.Scalar, _ range: Range<Int>) {
            switch s.value {
            case 0x41...0x5A: add(s.value + 0x20, range)
            case 0...0x7E, 0x3041...0x3096, 0x30A1...0x30FA, 0x3400...0x4DBF, 0x4E00...0x9FFF: add(s.value, range)
            default: for part in String(s).precomposedStringWithCompatibilityMapping.lowercased().unicodeScalars { add(part.value, range) }
            }
        }

        // MARK: 断句

        /// u[i] 是不是断句的标点。夹在数字中间的逗号、句点不算（“1,280”“128.5”）；
        /// 还没定稿时，末尾的“.”和数字后面的“,”也不算：后面可能还有数字。
        func isStop(_ i: Int) -> Bool {
            let c = u[i]
            if isHard(c) { return true }
            if c == 0x2C {
                if isDigit(u, i - 1), isDigit(u, i + 1) { return false }
                return final || i + 1 < u.count || !isDigit(u, i - 1)
            }
            if c == 0x2E {
                if isDigit(u, i + 1) { return false }
                return i + 1 < u.count ? isSpace(u[i + 1]) : final
            }
            return false
        }

        /// 最后一个断句的标点为止，后面连着的标点、空格、右引号右括号算进去。
        var lastStop: Int {
            var i = u.count - 1
            while i >= 0 {
                if isStop(i) {
                    var end = i + 1
                    while end < u.count, isHard(u[end]) || isCloser(u[end]) { end += 1 }
                    return end
                }
                i -= 1
            }
            return 0
        }

        /// p 是不是一段的结尾：前面（跳过空格、右引号、右括号）是断句的标点，或者后面紧跟着接续词，或者就是末尾。
        func isClauseEnd(_ p: Int) -> Bool {
            guard p > 0, p <= u.count else { return false }
            if p == u.count, final { return true }
            // 后面还连着标点、空格：这一段还没到头。
            if p < u.count, isHard(u[p]) || isCloser(u[p]) { return false }
            var k = p
            // 换行既是空白又断句：碰到它就不再往回跳。
            while k > 0, isCloser(u[k - 1]), !isHard(u[k - 1]) { k -= 1 }
            if k > 0, isStop(k - 1) { return true }
            return startsConnective(u, at: p)
        }

        // MARK: 找位置

        /// 第 n 个字是一段的最后一个字时，那一段到哪儿为止：后面的标点、空格、右引号右括号算这一段的，左引号左括号是下一段的
        /// （“点保存，“撤销””的第三个字：到逗号为止）。n 超过总数时是全长。
        func end(ofWord n: Int) -> Int {
            guard n > 0 else { return 0 }
            guard n <= count else { return u.count }
            let next = n < count ? max(starts[n], ends[n - 1]) : u.count
            return (ends[n - 1]..<next).first { isOpening(u[$0]) } ?? next
        }

        /// 离 position 最近的一段的结尾，前后 reach 个字符以内，要在 floor 之后；一样近时取后面的。附近没有就还是它自己。
        func snap(_ position: Int, after floor: Int) -> Int {
            let p = min(position, u.count)
            func natural(_ q: Int) -> Bool { q > floor && isClauseEnd(q) }
            if natural(p) { return p }
            for d in 1...reach {
                if natural(p + d) { return p + d }
                if natural(p - d) { return p - d }
            }
            return p
        }

        /// 前面有 n 个字（指纹是 print）的那一段，在这段文字里到哪儿为止。
        /// 前面的字一个没变，就在第 n 个字后面；变过了，再在附近靠到一段的结尾上。
        /// 这段文字比它短不到 reach 个字时放在末尾附近；再短就是还轮不到它，返回 nil。
        func place(_ n: Int, print: UInt64, after floor: Int) -> Int? {
            guard n > 0, n <= count + reach else { return nil }
            let p = end(ofWord: n)
            if n <= count, prints[n] == print { return p }
            return snap(p, after: floor)
        }

        // MARK: 勾放在哪

        /// 勾可以顶替的标点：断句的那几个，加上顿号、冒号、省略号。夹在数字中间的不算（“128.5”“8:30”）。
        func isMark(_ i: Int) -> Bool {
            switch u[i] {
            case 0x2C, 0x2E, 0x3A: !(isDigit(u, i - 1) && isDigit(u, i + 1))
            case 0x3001, 0xFF1A, 0x2026: true
            default: isHard(u[i])
            }
        }

        /// 段尾在 end 的那个勾占掉哪几个字符：
        /// - 前面是标点（后面可以带空格）或空格：顶替它们；
        /// - 后面是标点或空格：顶替后面的；
        /// - 都不是：空的范围，插在 end 处。
        func tickRange(end: Int) -> Range<Int> {
            var start = end
            while start > 0, isSpace(u[start - 1]) { start -= 1 }
            while start > 0, isMark(start - 1) { start -= 1 }
            if start < end { return start..<end }
            var upper = end
            while upper < u.count, isMark(upper) || isSpace(u[upper]) { upper += 1 }
            return end..<upper
        }
    }
}
