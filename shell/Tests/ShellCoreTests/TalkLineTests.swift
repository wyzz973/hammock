import Testing
@testable import ShellCore

// 你说的那一行：勾打在哪、三种深浅到哪儿为止、哪些消息算这一句的。规则见 docs/UX.md 第 6 节“边说边做”。

/// 把那一行写成看得懂的样子：勾写成 ✓（顶替掉它占的标点），做完的在【】里，听清了还没做完的照写，还在听的在（）里。
func drawn(_ line: VoiceLine) -> String {
    let u = Array(line.text.utf16)
    func piece(_ from: Int, _ to: Int) -> String {
        var out = "", i = from
        for t in line.ticks where t.end != nil && t.range.lowerBound >= from && (t.range.lowerBound < to || (t.range.isEmpty && t.range.lowerBound == to)) {
            guard t.range.lowerBound >= i else { continue }
            out += String(decoding: u[i..<t.range.lowerBound], as: UTF16.self) + "✓"
            i = t.range.upperBound
        }
        return i < to ? out + String(decoding: u[i..<to], as: UTF16.self) : out
    }
    var s = ""
    if line.doneEnd > 0 { s += "【" + piece(0, line.doneEnd) + "】" }
    if line.heardEnd > line.doneEnd { s += String(decoding: u[line.doneEnd..<line.heardEnd], as: UTF16.self) }
    if u.count > line.heardEnd { s += "（" + String(decoding: u[line.heardEnd...], as: UTF16.self) + "）" }
    return s
}

/// 一句话说到 `text` 这儿。`done` 里的每个数：说到第几个字符时停过一下，那一段定稿、交出去、做完了，然后同一句又接着往下说。
private func said(_ text: String, final: Bool = false, handed: String? = nil, done: [Int] = []) -> VoiceLine {
    var line = VoiceLine()
    for end in done {
        let part = String(decoding: text.utf16.prefix(end), as: UTF16.self)
        line.apply(part, final: true, turnId: "a")
        line.handOver(part, final: true, turnId: "a")
        line.finish(now: 0)
    }
    if let end = done.last, end < text.utf16.count { line.apply(text, final: false, turnId: "a") }
    line.apply(text, final: final, turnId: "a")
    if let handed { line.handOver(handed, final: final, turnId: "a") }
    return line
}

@Suite("边说边做：勾打在哪")
struct TalkTickTests {
    @Test("做完一段、接着往下说、再做完：勾一个一个地加，前面的不变")
    func oneByOne() {
        var line = said("把状态筛选切到待审批，", final: true, handed: "把状态筛选切到待审批，")
        #expect(drawn(line) == "把状态筛选切到待审批，")
        line.finish(now: 5)
        #expect(drawn(line) == "【把状态筛选切到待审批✓】" && line.allDone)
        let first = line.ticks[0]
        #expect(first.startsAt == 5)
        line.apply("把状态筛选切到待审批，勾选赵桂英和郭明，点批", final: false, turnId: "a")
        #expect(drawn(line) == "【把状态筛选切到待审批✓】勾选赵桂英和郭明，（点批）")
        #expect(line.doneClauses == 1 && !line.allDone && !line.finished)
        line.apply("把状态筛选切到待审批，勾选赵桂英和郭明，点批量通过。", final: true, turnId: "a")
        line.finish(now: 7)
        #expect(drawn(line) == "【把状态筛选切到待审批✓勾选赵桂英和郭明，点批量通过✓】", "中间没单独做完的逗号不打勾，字一样退浅")
        #expect(line.ticks[0] == first, "前面的勾还是那一个，不重画")
        #expect(line.ticks[1].id != first.id && line.ticks[1].startsAt == 7)
    }

    @Test("位置前面是标点：顶替它（英文的句点带着空格）", arguments: [
        ("点保存，撤销", 4, "【点保存✓】撤销"),
        ("点保存。撤销", 4, "【点保存✓】撤销"),
        ("Click Next. Then scroll down.", 12, "【Click Next✓】Then scroll down."),
        ("Click Next, then scroll down.", 12, "【Click Next✓】then scroll down."),
        ("点导出，，。再见", 6, "【点导出✓】再见"),
        ("点保存\u{3000}撤销", 4, "【点保存✓】撤销"),
    ])
    func replacesTheMarkBefore(_ text: String, _ done: Int, _ expected: String) {
        #expect(drawn(said(text, final: true, done: [done])) == expected)
    }

    @Test("位置后面是标点：顶替后面的那个")
    func replacesTheMarkAfter() {
        // 那一段定稿时还没有标点，接着说了才有。
        let line = said("点保存，撤销", final: true, done: [3])
        #expect(line.ticks[0].range == 3..<4)
        #expect(drawn(line) == "【点保存✓】撤销")
    }

    @Test("没有标点（接续词断开的、话尾没有句号的）：插一个勾")
    func insertsWhenThereIsNoMark() {
        let text = "把状态筛选切到待审批然后勾选赵桂英再点批量通过"
        let line = said(text, final: true, done: [10, 17, 23])
        #expect(line.ticks.map(\.range) == [10..<10, 17..<17, 23..<23])
        #expect(drawn(line) == "【把状态筛选切到待审批✓然后勾选赵桂英✓再点批量通过✓】")
    }

    @Test("小数点、千分位、时间里的冒号不是标点，不顶替")
    func numbersAreNotMarks() {
        let text = "把金额改成1,280.5再点导出"
        let line = said(text, final: true, done: [12])
        #expect(line.ticks[0].range == 12..<12)
        let time = "改到8:30然后保存"
        #expect(said(time, final: true, done: [6]).ticks[0].range == 6..<6)
    }

    @Test("右引号不顶替，后面的左引号归下一段")
    func quotes() {
        let a = "写上“明天开会。”再点保存"
        #expect(drawn(said(a, final: true, done: [9])) == "【写上“明天开会。”✓】再点保存")
        let b = "点保存，“撤销”也点一下"
        #expect(drawn(said(b, final: true, done: [4])) == "【点保存✓】“撤销”也点一下")
    }

    @Test("整句长度：话尾的句号变成勾")
    func wholeSentence() {
        let line = said("点下一页。", final: true, done: [5])
        #expect(drawn(line) == "【点下一页✓】")
        #expect(line.allDone)
    }
}

@Suite("边说边做：转写回头改字，勾重新找位置")
struct TalkRevisionTests {
    @Test("后面接着长：勾一动不动")
    func growing() {
        var line = said("切到待审批，", done: [6])
        let tick = line.ticks[0]
        for more in ["切到待审批，勾", "切到待审批，勾选赵", "切到待审批，勾选赵桂英和郭明，点"] {
            line.apply(more, final: false, turnId: "a")
            #expect(line.ticks == [tick])
        }
    }

    @Test("前面多了一个字、少了一个字：靠回那个逗号", arguments: [
        ("把状态筛选切换到待审批，勾选赵桂英", 12),
        ("把状态筛选到待审批，勾选赵桂英", 10),
        ("请把状态的筛选切到待审批，勾选赵桂英", 13),
        ("状态筛选切到待审，勾选赵桂英", 9),
    ])
    func wordsChangedBefore(_ revised: String, _ end: Int) {
        var line = said("把状态筛选切到待审批，勾选赵桂英", done: [11])
        let id = line.ticks[0].id
        line.apply(revised, final: false, turnId: "a")
        #expect(line.ticks.map(\.end) == [end])
        #expect(line.ticks[0].range == end - 1..<end)
        #expect(line.ticks[0].id == id, "还是那个勾：挪过去，不重画")
    }

    @Test("只改了标点：不算改，位置跟着字走")
    func onlyMarksChanged() {
        var line = said("打开设置。切到通用，", done: [5])
        line.apply("打开“设置”，切到通用，关掉", final: false, turnId: "a")
        #expect(line.ticks[0].end == 7)
        #expect(line.ticks[0].range == 6..<7)
        line.apply("打开设置切到通用，关掉", final: false, turnId: "a")
        #expect(line.ticks[0].range == 4..<4, "标点没了就插一个")
    }

    @Test("改过又改回来：回到原来的位置")
    func changedBackAgain() {
        var line = said("把状态筛选切到待审批，勾选赵桂英", done: [11])
        let before = line.ticks
        line.apply("把状态筛选切", final: false, turnId: "a")
        #expect(line.ticks[0].end == nil, "一行比它短多了：先不画，也不丢")
        #expect(line.doneEnd == 6, "看得到的都做完了")
        #expect(line.doneClauses == 0)
        line.apply("把状态筛选切到待审批，勾选赵桂英", final: false, turnId: "a")
        #expect(line.ticks == before)
    }

    @Test("短的一段刚说完、标点还没出来：勾在它后面，不吸到前一个逗号上")
    func shortClauseAtTheEnd() {
        var line = said("点保存，撤销", done: [4, 6])
        #expect(line.ticks.map(\.end) == [4, 6])
        #expect(drawn(line) == "【点保存✓撤销✓】")
        line.apply("点保存，撤销，往下", final: false, turnId: "a")
        #expect(line.ticks.map(\.range) == [3..<4, 6..<7], "标点出来了就顶替它")
        #expect(drawn(line) == "【点保存✓撤销✓】（往下）")
    }

    @Test("两个勾改到一处去了：只画一个，再分开时又出来")
    func neverOverlap() {
        var line = said("点保存，撤销，往下滚", done: [4, 7])
        line.apply("点保存往下滚", final: false, turnId: "a")
        let ranges = line.ticks.filter { $0.end != nil }.map(\.range)
        for (a, b) in zip(ranges, ranges.dropFirst()) { #expect(a.upperBound <= b.lowerBound) }
        line.apply("点保存，撤销，往下滚", final: false, turnId: "a")
        #expect(line.ticks.map(\.end) == [4, 7])
    }

    @Test("定稿也会改字：勾跟着，听清的算到末尾")
    func finalRevision() {
        var line = said("勾选赵贵英和郭明，点批量通", done: [9])
        line.apply("勾选赵桂英、和郭明，点批量通过。", final: true, turnId: "a")
        #expect(drawn(line) == "【勾选赵桂英、和郭明✓】点批量通过。")
        #expect(line.ticks[0].end == 10)
    }

    @Test("做完以后定稿又改短了：勾还在末尾")
    func finalIsShorter() {
        var line = said("把状态筛选切到待审批，勾选赵桂英和郭明。", final: true, done: [20])
        line.apply("把状态筛选切到待审批，勾选赵桂英。", final: true, turnId: "a")
        #expect(drawn(line) == "【把状态筛选切到待审批，勾选赵桂英✓】")
        #expect(line.ticks.count == 1 && line.finished)
    }

    @Test("开头的空格去掉了，位置照样对得上")
    func leadingSpaces() {
        var line = said("  Click Next. Then", done: [14])
        #expect(drawn(line) == "【Click Next✓】（Then）")
        line.handOver("  Click Next. Then scroll. ", final: false, turnId: "a")
        line.apply("  Click Next. Then scroll. Now", final: false, turnId: "a")
        #expect(drawn(line) == "【Click Next✓】Then scroll. （Now）")
        line = said("  Click Next. Then scroll. Now", done: [14, 27])
        #expect(drawn(line) == "【Click Next✓Then scroll✓】（Now）")
    }
}

@Suite("边说边做：三种深浅")
struct TalkShadeTests {
    @Test("没定稿：断句的标点之前算听清了，后面的还在听")
    func heardUpToTheLastStop() {
        #expect(drawn(said("把状态筛选切到待审批，勾选赵桂")) == "把状态筛选切到待审批，（勾选赵桂）")
        #expect(drawn(said("把状态筛")) == "（把状态筛）")
        #expect(drawn(said("把金额改成128.")) == "（把金额改成128.）", "小数点不算断句")
        #expect(drawn(said("把金额改成1,280")) == "（把金额改成1,280）")
    }

    @Test("没有标点、按接续词交出去的：算到交出去的长度")
    func heardUpToWhatWasHandedOver() {
        var line = said("把状态筛选切到待审批然后勾选赵", handed: "把状态筛选切到待审批")
        #expect(drawn(line) == "把状态筛选切到待审批（然后勾选赵）")
        line.apply("把状态的筛选切到待审批然后勾选赵桂英", final: false, turnId: "a")
        #expect(drawn(line) == "把状态的筛选切到待审批（然后勾选赵桂英）", "前面改了字，照样到那一段为止")
    }

    @Test("定稿后全算听清，做完的退浅")
    func finalIsAllHeard() {
        let line = said("把状态筛选切到待审批，点批量通过", final: true, done: [11])
        #expect(line.heardEnd == 16)
        #expect(drawn(line) == "【把状态筛选切到待审批✓】点批量通过")
    }

    @Test("都做完了：没有深色的字")
    func finished() {
        var line = said("点下一页", final: true)
        let start = line.finish(now: 4)
        #expect(start == 4)
        #expect(drawn(line) == "【点下一页✓】")
        #expect(line.finished && line.allDone && !line.inFlight)
        // 又报了一遍做完了：末尾已经有勾，还是那个勾，不重画。
        let again = line.finish(now: 9)
        #expect(again == 4 && line.ticks.count == 1)
    }
}

@Suite("边说边做：哪些消息算这一句的")
struct TalkTurnTests {
    @Test("voice_text 没带编号：交给会话的那个编号就是正在说的这一句的")
    func adoptsTheIdItWasHandedOverWith() {
        var line = VoiceLine()
        line.apply("点保存，撤销，", final: false, turnId: nil)
        let taken = line.handOver("点保存，", final: false, turnId: "x")
        #expect(taken == .same && line.turnId == "x" && line.inFlight)
        let same = line.apply("点保存，撤销，往下", final: false, turnId: "x")
        #expect(same == .same && line.serial == 0)
    }

    @Test("断线又接上：说完的那一句做完了照样打勾；同一个编号的新字是新的一句")
    func reconnectedWhileWorking() {
        var line = said("点保存，撤销。", final: true, handed: "点保存，撤销。", done: [4])
        line.reconnected()
        line.finish(now: 1)
        #expect(drawn(line) == "【点保存✓撤销✓】")
        let update = line.apply("往下滚", final: false, turnId: "a")
        #expect(update == .began)
        #expect(drawn(line) == "（往下滚）")
    }

    @Test("换成下一句：勾和做到哪儿都清掉，上一句迟到的消息不算")
    func nextSentence() {
        var line = said("点保存，撤销。", final: true, handed: "点保存，撤销。", done: [4])
        #expect(line.ticks.count == 1 && line.inFlight)
        let update4 = line.apply("往下滚", final: false, turnId: "b")
        #expect(update4 == .began)
        #expect(line.serial == 1 && line.ticks.isEmpty && line.doneEnd == 0 && !line.handedOver && !line.inFlight)
        let update5 = line.apply("点保存，撤销。", final: true, turnId: "a")
        #expect(update5 == .ignored)
        let taken7 = line.handOver("点保存，撤销。", final: true, turnId: "a")
        #expect(taken7 == .ignored)
        #expect(line.text == "往下滚" && line.turnId == "b")
    }

    @Test("带了新编号就是新的一句，哪怕上一句没定稿、开头也一样")
    func newIdAlwaysBegins() {
        var line = said("往下滚")
        let update8 = line.apply("往下滚一点", final: false, turnId: "b")
        #expect(update8 == .began)
        #expect(line.serial == 1)
        let update9 = line.apply("", final: false, turnId: "c")
        #expect(update9 == .ignored, "空的不换句")
        #expect(line.text == "往下滚一点")
    }

    @Test("收起来的那一句：定稿的不再冒出来，没定稿的你接着说还看得到")
    func clearing() {
        var line = said("点保存。", final: true)
        line.clear()
        let update10 = line.apply("点保存。", final: true, turnId: "a")
        #expect(update10 == .ignored)
        #expect(line.isEmpty)
        var open = said("点保存，然后")
        open.clear()
        let update11 = open.apply("点保存，然后关掉", final: false, turnId: "a")
        #expect(update11 == .began)
        #expect(open.text == "点保存，然后关掉")
    }

    @Test("没说完就收起来的（喊停、停了很久），接着往下说：打过的勾跟着回来，不重画")
    func ticksComeBack() {
        var line = said("切到待审批，勾选赵桂英，停", handed: "切到待审批，勾选赵桂英，", done: [6])
        let tick = line.ticks[0]
        line.clear()
        #expect(line.ticks.isEmpty)
        line.apply("切到待审批，勾选赵桂英，停，改成", final: false, turnId: "a")
        #expect(drawn(line) == "【切到待审批✓】勾选赵桂英，停，（改成）")
        #expect(line.ticks[0].id == tick.id && line.ticks[0].startsAt == tick.startsAt)
        // 再收起来一次：只回到同一句上，换了一句就不要了。
        line.clear()
        line.apply("往下滚", final: false, turnId: "b")
        #expect(line.ticks.isEmpty)
        line.apply("切到待审批，勾选赵桂英，停，改成勾选", final: false, turnId: "a")
        #expect(line.ticks.isEmpty, "中间说过别的，前面那一句的勾不留")
    }

    @Test("新的一次对话、断线又接上：编号从头数，收起来的那一句的勾不会跑到新的一句上")
    func ticksDoNotCrossConversations() {
        for again in [{ (line: inout VoiceLine) in line.reset() }, { (line: inout VoiceLine) in line.reconnected() }] {
            var line = said("切到待审批，勾", done: [6])
            line.clear()
            again(&line)
            line.apply("切到待审批，勾", final: false, turnId: "a")
            #expect(line.ticks.isEmpty)
        }
    }

    @Test("定稿之后没定稿的旧消息不算；真的又往下说了才接着")
    func lateNonFinal() {
        var line = said("点保存，撤销。", final: true)
        let update12 = line.apply("点保存，撤", final: false, turnId: "a")
        #expect(update12 == .ignored)
        #expect(line.closed)
        line.finish(now: 0)
        let update13 = line.apply("点保存，撤销。再往下滚", final: false, turnId: "a")
        #expect(update13 == .same)
        #expect(!line.closed && !line.finished)
        #expect(drawn(line) == "【点保存，撤销✓】（再往下滚）")
    }

    @Test("断线又接上、新开一次对话：编号可能从头数，旧的都不认")
    func idsStartOver() {
        var line = said("点保存。", final: true)
        line.reconnected()
        #expect(line.text == "点保存。", "你说的话留着看")
        let update14 = line.apply("往下滚", final: false, turnId: "a")
        #expect(update14 == .began, "同一个编号，新的一句")
        line.apply("往下滚。", final: true, turnId: "a")
        line.reset()
        let update15 = line.apply("撤销", final: false, turnId: "a")
        #expect(update15 == .began)
        #expect(line.text == "撤销")
    }

    @Test("老路径的 voice_intent 不带编号：只记下交出去了，不拿它的文字对位置")
    func oldIntentHasNoPositions() {
        var line = VoiceLine()
        line.apply("帮我把这封邮件转发给张三", final: true, turnId: nil)
        let taken16 = line.handOver("把这封邮件转发给张三（原话：……）", final: true, turnId: nil)
        #expect(taken16 == .same)
        #expect(line.handedOver && line.handedFinal && !line.inFlight)
        #expect(drawn(line) == "帮我把这封邮件转发给张三")
        var empty = VoiceLine()
        let taken17 = empty.handOver("点保存", final: true, turnId: nil)
        #expect(taken17 == .ignored, "这一行是空的：没有哪一句可记")
    }
}

@Suite("边说边做：交给会话时换了编号")
struct TalkRenumberedTests {
    @Test("“停，改成郭明”：停之后的那件事另起编号，勾照样打在这一行上")
    func restAfterStop() {
        var line = said("停，改成郭明。", final: true)
        let update = line.handOver("改成郭明。", final: true, turnId: "b")
        #expect(update == .same && line.serial == 0)
        #expect(drawn(line) == "停，改成郭明。")
        line.finish(now: 0)
        #expect(drawn(line) == "【停，改成郭明✓】")
        let late = line.apply("停，改成郭明。", final: true, turnId: "a")
        #expect(late == .ignored)
    }

    @Test("“停，改成郭明”：停之前做完的还是做完了，勾留着，不重画；没做的不打")
    func doneBeforeTheStopStaysDone() {
        var line = said("切到待审批，勾选赵桂英，停，改成勾选郭明，点导出。", final: true, done: [6])
        let first = line.ticks[0]
        #expect(drawn(line) == "【切到待审批✓】勾选赵桂英，停，改成勾选郭明，点导出。")
        line.handOver("改成勾选郭明，点导出。", final: true, turnId: "b")
        #expect(drawn(line) == "【切到待审批✓】勾选赵桂英，停，改成勾选郭明，点导出。", "新的一件事从头做起，和前面那段无关")
        line.finish(now: 7)
        #expect(drawn(line) == "【切到待审批✓勾选赵桂英，停，改成勾选郭明，点导出✓】")
        #expect(line.ticks[0] == first)
    }

    @Test("停下时那一行已经收起来了：交出去的文字就是新的一句")
    func restAfterTheLineIsGone() {
        var line = said("停，改成郭明，点导出。", final: true)
        line.clear()
        let update = line.handOver("改成郭明，点导出。", final: true, turnId: "b")
        #expect(update == .began)
        #expect(drawn(line) == "改成郭明，点导出。" && line.closed && line.handedFinal)
        line.finish(now: 0)
        #expect(drawn(line) == "【改成郭明，点导出✓】")
    }

    @Test("停了很久又接着说，换了编号：还是这一行，做到哪儿从头算")
    func renewed() {
        var line = said("点保存，撤销", handed: "点保存，", done: [4])
        let update = line.handOver("点保存，", final: false, turnId: "b")
        #expect(update == .same && line.serial == 0)
        #expect(drawn(line) == "点保存，（撤销）")
        line.apply("点保存，撤销，", final: false, turnId: "b")
        #expect(drawn(line) == "点保存，撤销，")
    }

    @Test("停了很久又接着说，带新编号的字先到：还是这一行，不当成新的一句；旧编号的不再认")
    func renewedByText() {
        var line = said("点保存，撤销", handed: "点保存，", done: [4])
        let update = line.apply("点保存，撤销，再", final: false, turnId: "b")
        #expect(update == .same && line.serial == 0 && line.turnId == "b")
        #expect(drawn(line) == "点保存，撤销，（再）", "做到哪儿从头算")
        let late = line.apply("点保存，撤销", final: false, turnId: "a")
        #expect(late == .ignored)
        // 定稿了的不是：同样的话再说一遍，是新的一句。
        line = said("点下一页", final: true, done: [4])
        let again = line.apply("点下一页，再", final: false, turnId: "b")
        #expect(again == .began && line.serial == 1)
        // 字不一样的也不是；没交出去过的也不是（见 newIdAlwaysBegins）。
        line = said("点下一页，再", handed: "点下一页，")
        let other = line.apply("往下滚", final: false, turnId: "b")
        #expect(other == .began && line.serial == 1)
    }

    @Test("你正说着别的：不拿它盖掉你的话")
    func neverCoversWhatYouAreSaying() {
        var line = said("往下滚")
        let update = line.handOver("改成郭明。", final: true, turnId: "b")
        #expect(update == .ignored)
        #expect(line.text == "往下滚" && line.turnId == "a" && !line.handedOver)
    }
}
