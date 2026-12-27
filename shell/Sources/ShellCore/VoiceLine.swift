import Foundation

// 对话条上你说的那一行（docs/UX.md 第 6 节“边说边做”）。纯数据和规则，不碰画法，也不看时钟：时间由调用方传进来。
// 一行里有三种深浅，从左到右：做完的（doneEnd 之前，次要字色）、听清了还没做完的（heardEnd 之前，主文字色）、
// 还在听的（弱字色）；哪一段做完了，它后面的标点换成一个勾。
// 位置都是 UTF-16 下标，不含右端。

/// 你说的那一行里的一个勾：它前面的那一段做完了。
public struct TalkTick: Sendable, Equatable {
    /// 同一个勾编号不变：文字改了、位置挪了也还是它，绘制层据此接着画，不重来一遍。
    public var id: Int
    /// 它前面有几个字（不算标点、空格）。转写回头改了前面的字，靠它重新找位置。
    public var words: Int
    /// 那几个字的指纹：一个字都没变，就还在原来的位置，不用再找。
    var print: UInt64 = 0
    /// 那一段到哪儿为止；这一行暂时变短了、轮不到它时为 nil（先不画，也不丢）。
    public var end: Int?
    /// 勾顶替掉的几个字符（标点和空格）；空的范围是插在字中间。
    public var range: Range<Int>
    /// 什么时候开始画，和 Clock.now 同一个基准。
    public var startsAt: Double

    public init(id: Int, words: Int = 0, end: Int? = nil, range: Range<Int>, startsAt: Double) {
        self.id = id
        self.words = words
        self.end = end
        self.range = range
        self.startsAt = startsAt
    }
}

/// 你说的那一行：文字、做到哪儿了、勾打在哪。
public struct VoiceLine: Sendable, Equatable {
    /// 一次 voice_text 对这一行意味着什么。
    public enum Update: Sendable, Equatable {
        /// 和这一行无关：空的，或者是前面某一句迟到的更新。
        case ignored
        /// 还是这一句：变长了、改了、定稿了。
        case same
        /// 新的一句开始了。
        case began
    }

    /// 定稿的部分和还没定稿的部分。
    public private(set) var finalText = ""
    public private(set) var partialText = ""
    /// 这一句定稿了：下一次不是接着它往下说，就是新的一句。
    public private(set) var closed = false
    /// 第几句：换成下一句时加一，绘制层据此做换句的动效。
    public private(set) var serial = 0

    /// 这一句的编号，和 voice_intent 里的对得上。没带的为 nil。
    public private(set) var turnId: String?
    /// 从左到右的勾。做完一次打一个：做完了同一句又接着往下说，再做完时后面又多一个。
    public private(set) var ticks: [TalkTick] = []
    /// 做完的到哪儿为止。
    public private(set) var doneEnd = 0
    /// 听清了的到哪儿为止（不小于 doneEnd）。
    public private(set) var heardEnd = 0
    /// 这句话（或者它已经说完的几段）交给会话了。
    public private(set) var handedOver = false
    /// 定稿的整句也交了。
    public private(set) var handedFinal = false
    /// 交出去的还没有结果。没说完、手上又没有步骤可做时会话报的是 listening，靠它知道事情还没完。
    public private(set) var inFlight = false
    /// 事情在对话条上就做完了：整行都算做完，停一会儿淡掉。
    public private(set) var finished = false

    /// 最近一次交给会话的文字，从这一行的开头写起：交出去了的都算听清了。
    private var handed = ""
    /// 交给会话的那件事从这一行的哪儿开始。平常是 0；“停，改成郭明”里停之后的那件事从“改成”开始。
    private var skipped = 0
    /// 重新接通之前的编号：交出去的、做完了的还认它，新来的字不认。
    private var formerId: String?
    /// 前面几句的编号：它们迟到的消息不算数。
    private var past: [String] = []
    private var tickCounter = 0

    /// 没说完就收起来的那一句和它打着的勾（说到一半喊停，或者停了很久）。你接着往下说，整句话会回来，勾也跟着回来。
    private struct Paused: Sendable, Equatable {
        var id: String
        var ticks: [TalkTick]
    }
    private var paused: Paused?

    private static let pastLimit = 8

    public init() {}

    public var isEmpty: Bool { finalText.isEmpty && partialText.isEmpty }
    public var text: String { finalText + partialText }
    /// 画得出来的勾有几个，也就是做完了几段。
    public var doneClauses: Int { ticks.count { $0.end != nil } }
    /// 整句都做完了。
    public var allDone: Bool { closed && !isEmpty && doneEnd >= text.utf16.count }

    // MARK: 文字

    /// 一条 voice_text。带编号的按编号对；没带的有两种发法，都收：
    /// - 每句话从头累计，定稿之后下一句从头开始（contract 的写法）：新的一句换掉旧的一句；
    /// - 一直累计整轮的话：下一次以定稿的部分开头，定稿的留着，后面接着的是这次的。
    @discardableResult
    public mutating func apply(_ incoming: String, final: Bool, turnId id: String?) -> Update {
        if let id, past.contains(id) { return .ignored }
        let text = incoming.trimmingCharacters(in: .whitespacesAndNewlines)
        let wasEmpty = isEmpty

        if let id, let turnId {
            guard id == turnId else {
                guard !text.isEmpty else { return .ignored }
                // 交出去过、没定稿，新来的又从这一行的开头写起：你停了很久又接着说，主机给这一句换了编号。
                // 不当成新的一句，不做换句的动效。
                let renamed = handedOver && !closed && !isEmpty && text.hasPrefix(self.text)
                if renamed {
                    renumber(from: 0)
                    self.turnId = id
                    open()
                } else {
                    begin(id)
                }
                set(text, final: final)
                return renamed ? .same : .began
            }
            // 定稿之后同一句又来：定稿的是修订；没定稿的要比定稿的长才算（一轮话分几次定稿），否则是迟到的。
            if closed {
                guard !text.isEmpty, final || TalkText.countWords(text) > TalkText.countWords(finalText) else { return .ignored }
            }
        } else if closed || !finalText.isEmpty, finalText.isEmpty || !text.hasPrefix(finalText) {
            // 上一句定稿了，或者对不上前面定稿的部分：新的一句。空的更新不换句。
            guard !text.isEmpty else { return .ignored }
            begin(id)
            set(text, final: final)
            return .began
        } else if let id {
            turnId = id
        }
        if wasEmpty, !text.isEmpty { open() }
        set(text, final: final)
        return wasEmpty && !isEmpty ? .began : .same
    }

    private mutating func set(_ text: String, final: Bool) {
        if final {
            finalText = text
            partialText = ""
        } else if !finalText.isEmpty, text.hasPrefix(finalText) {
            partialText = String(text.dropFirst(finalText.count))
        } else {
            finalText = ""
            partialText = text
        }
        closed = final
        // 做完之后同一句又接着往下说：没有做完。
        if !final { finished = false }
        refresh()
    }

    /// 换成新的一句。
    private mutating func begin(_ id: String?) {
        if let turnId { remember(turnId) }
        if !isEmpty { serial += 1 }
        forget()
        turnId = id
        open()
    }

    /// 这一句的字来了：收起来之前打的勾拿回来。
    private mutating func open() {
        if let paused, paused.id == turnId { ticks = paused.ticks }
        paused = nil
    }

    /// 这一句不再显示了（变成了状态条、停了、做完淡掉了）。定稿的那一句迟到的消息从此不算；
    /// 没定稿的不记：你接着往下说，还要看得到自己的话和打过的勾。
    public mutating func clear() {
        if closed, let turnId { remember(turnId) }
        if !isEmpty {
            serial += 1
            paused = closed ? nil : turnId.map { Paused(id: $0, ticks: ticks.filter { $0.end != nil }) }
        }
        forget()
    }

    /// 新的一次对话：编号可能从头数起，前面的都忘掉。
    public mutating func reset() {
        clear()
        settle()
        past = []
        paused = nil
    }

    /// 断了又接上：编号可能从头数起。定稿的那一句留着看，新来的字不再认它的编号；它做完了照样打勾。
    public mutating func reconnected() {
        past = []
        paused = nil
        guard closed, let turnId else { return }
        formerId = turnId
        self.turnId = nil
    }

    private mutating func forget() {
        finalText = ""
        partialText = ""
        closed = false
        turnId = nil
        ticks = []
        doneEnd = 0
        heardEnd = 0
        handedOver = false
        handedFinal = false
        inFlight = false
        finished = false
        handed = ""
        skipped = 0
        formerId = nil
    }

    private mutating func remember(_ id: String) {
        past.removeAll { $0 == id }
        past.append(id)
        if past.count > Self.pastLimit { past.removeFirst(past.count - Self.pastLimit) }
    }

    // MARK: 交给会话、做完了

    /// 一条 voice_intent：这句话（没定稿时是已经说完的那几段）交给会话了。
    /// 编号没见过的有两种：还是这一行上的话，主机给它换了编号；或者是另一件事，没有单独的 voice_text，这时它就是新的一句。
    @discardableResult
    public mutating func handOver(_ incoming: String, final: Bool, turnId id: String?) -> Update {
        guard let id else {
            // 没带编号，或者语音模型自己交来的：文字是改写过的，只记下交出去了。
            guard !isEmpty else { return .ignored }
            handedOver = true
            if final { handedFinal = true }
            return .same
        }
        guard !past.contains(id) else { return .ignored }
        let text = incoming.trimmingCharacters(in: .whitespacesAndNewlines)
        var update = Update.same
        // voice_text 没带编号时，刚说完的这一句就靠它认领。
        if !isEmpty, isMine(id) || turnId == nil && formerId == nil {
            skipped = offset(of: text) ?? 0
        } else if !isEmpty, let at = offset(of: text) {
            // 换了编号，说的还是这一行上的话。
            renumber(from: at)
        } else {
            // 你正说着别的：不拿它盖掉你的话。
            guard !text.isEmpty, isEmpty || closed else { return .ignored }
            begin(id)
            set(text, final: final)
            update = .began
        }
        if formerId != id { turnId = id }
        handedOver = true
        if final { handedFinal = true }
        if !finished { inFlight = true }
        handed = String(decoding: self.text.utf16.prefix(skipped), as: UTF16.self) + incoming.drop { $0.isWhitespace }
        refresh()
        return update
    }

    /// 这一行还在，编号换了：从 at 开始的算新的一件事。它前面做完的还是做完了，勾留着
    /// （“切到待审批，停，改成勾选郭明”：停下的是后面的，切到待审批没有白做）。
    private mutating func renumber(from at: Int) {
        if let turnId { remember(turnId) }
        ticks.removeAll { ($0.end ?? .max) > at }
        skipped = at
        finished = false
    }

    /// 交出去的这几个字从这一行的哪儿开始；不在这一行上为 nil。
    private func offset(of text: String) -> Int? {
        if self.text.hasPrefix(text) { return 0 }
        return closed && self.text.hasSuffix(text) ? self.text.utf16.count - text.utf16.count : nil
    }

    /// 这个编号说的是这一行。voice_text 没带编号时，按正在说的这一句对；说完的不对：那是下一句，字还没到。
    private func isMine(_ id: String) -> Bool {
        turnId.map { $0 == id } ?? (formerId == id || !closed)
    }

    /// 事情做完了：整行都算做完，末尾打一个勾（已经有了就不重画）。返回最后一个勾什么时候开始画。
    @discardableResult
    public mutating func finish(now: Double) -> Double {
        let line = TalkText.Words(text, final: true)
        if line.count > 0, ticks.last(where: { $0.end != nil })?.end != line.u.count {
            ticks.removeAll { $0.end == nil }
            tickCounter += 1
            var tick = TalkTick(id: tickCounter, words: line.count, range: 0..<0, startsAt: now)
            tick.print = line.prints[line.count]
            ticks.append(tick)
        }
        finished = true
        inFlight = false
        refresh()
        return ticks.last { $0.end != nil }?.startsAt ?? now
    }

    /// 会话手上没有事了（停了、做完了、回到待命）。
    public mutating func settle() {
        inFlight = false
    }

    /// 会话在听。整句都交出去了还在听，是停下来问你，不是两段之间的空档。
    public mutating func waitsForAnswer() {
        if handedFinal { inFlight = false }
    }

    /// 文字变了，或者刚打了勾：重新算每个勾在哪、三种深浅到哪儿为止。
    private mutating func refresh() {
        let line = TalkText.Words(text, final: closed)
        let length = line.u.count
        var floor = 0, taken = 0, done = 0
        for i in ticks.indices {
            let end = line.place(ticks[i].words, print: ticks[i].print, after: floor)
            guard let end, end > floor else {
                // 这一行变短了、到不了它那儿（现在看得到的都做完了），或者改过之后和前一个勾落在同一处：先不画，也不丢。
                if end == nil { done = length }
                ticks[i].end = nil
                ticks[i].range = length..<length
                continue
            }
            let range = line.tickRange(end: end)
            ticks[i].end = end
            ticks[i].range = max(taken, range.lowerBound)..<max(taken, range.upperBound)
            floor = end
            taken = ticks[i].range.upperBound
            done = max(done, end, taken)
        }
        doneEnd = finished ? length : done
        if closed {
            heardEnd = length
        } else {
            var given = 0
            if !handed.isEmpty {
                let words = TalkText.Words(handed, final: true)
                given = words.count == 0 ? 0 : line.place(words.count, print: words.prints[words.count], after: 0) ?? length
            }
            heardEnd = min(length, max(finalText.utf16.count, line.lastStop, given, doneEnd))
        }
    }
}
