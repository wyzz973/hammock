import Testing
@testable import ShellCore

// 断句和数字数的规则。例子和 host/core/clauses.test.mjs 里的是同一批：两边必须得到一样的结果，否则勾会打在字中间。

@Suite("边说边做：断句和字数（和主机的 clauses.mjs 一致）")
struct TalkTextTests {
    private func head(_ s: String, _ end: Int) -> String {
        String(decoding: Array(s.utf16)[..<end], as: UTF16.self)
    }

    private func end(_ s: String, ofWord n: Int) -> Int { TalkText.Words(s, final: true).end(ofWord: n) }
    private func lastStop(_ s: String, final: Bool) -> Int { TalkText.Words(s, final: final).lastStop }

    @Test("字数不算标点、空格；前 n 个字到哪儿为止，后面的标点一起算上")
    func wordsAndOffsets() {
        let s = "勾选“赵桂英”，点通过"
        #expect(TalkText.countWords(s) == 8)
        #expect(head(s, end(s, ofWord: 5)) == "勾选“赵桂英”，")
        #expect(end(s, ofWord: 0) == 0)
        #expect(end(s, ofWord: 99) == s.utf16.count)
        #expect(head("点保存，“撤销”", end("点保存，“撤销”", ofWord: 3)) == "点保存，", "左引号是下一段的")
        #expect(TalkText.countWords("Click Next, then 滚动 2 页。") == 17)
        #expect(TalkText.countWords("") == 0)
        #expect(TalkText.countWords("，。 “”") == 0)
    }

    @Test("数字中间的小数点算一个字，逗号不算")
    func decimalPointIsAWord() {
        #expect(TalkText.countWords("128.5") == 5)
        #expect(TalkText.countWords("1,280") == 4)
        #expect(TalkText.countWords("改成128.") == 5, "末尾的句点不是小数点")
    }

    @Test("下标是 UTF-16 的：表情占两个，不算字")
    func surrogatePairs() {
        let s = "点👍，再点𠮷"
        #expect(TalkText.countWords(s) == 4)
        #expect(head(s, end(s, ofWord: 1)) == "点👍，")
        #expect(end(s, ofWord: 3) == 6 && end(s, ofWord: 4) == 8)
    }

    @Test("没定稿时听清到最后一个断句的标点；顿号不算，小数点和千分位不算", arguments: [
        ("把状态筛选切到待审批，勾选赵桂英，点批", "把状态筛选切到待审批，勾选赵桂英，"),
        ("勾选赵桂英、郭明、冯", ""),
        ("把金额改成1,280", ""),
        ("把金额改成128.5", ""),
        ("把金额改成1,", ""),
        ("把金额改成128.", ""),
        ("点导出，，。", "点导出，，。"),
        ("写上“明天开会。”好了", "写上“明天开会。”"),
        ("Click Next. Then scr", "Click Next. "),
        ("Click Next, then scr", "Click Next, "),
        ("Open example.com", ""),
        ("", ""),
    ])
    func lastStopWhileTalking(_ text: String, _ heard: String) {
        #expect(head(text, lastStop(text, final: false)) == heard)
    }

    @Test("定稿以后，末尾的句点和数字后面的逗号也算")
    func lastStopWhenFinal() {
        #expect(lastStop("Click Next.", final: true) == 11)
        #expect(lastStop("Click Next.", final: false) == 0, "后面可能还有数字或者域名")
        #expect(lastStop("把金额改成1,", final: true) == 7)
    }

    @Test("换行也断句，后面还能跟空格")
    func newline() {
        let w = TalkText.Words("点保存\n 撤销", final: true)
        #expect(w.lastStop == 5)
        #expect(w.isClauseEnd(5) && !w.isClauseEnd(4) && !w.isClauseEnd(3))
    }

    @Test("接续词前面也是一段的结尾；“再改成”“最后一行”不当真的例子也不多认")
    func connectives() {
        func at(_ s: String, _ i: Int) -> Bool { TalkText.startsConnective(Array(s.utf16), at: i) }
        #expect(at("勾选赵桂英然后点通过", 5))
        #expect(at("勾选赵桂英再点通过", 5))
        #expect(at("勾选赵桂英最后点导出", 5))
        #expect(at("open the first one and then click", 19))
        #expect(at("open the first one, finally, close", 20))
        #expect(!at("点最后一行", 1) && !at("滚到最后", 2) && !at("选最后那个", 1))
        #expect(!at("跟他说再见", 3))
        #expect(at("open it then点保存", 8), "后面直接跟中文也算")
        #expect(!at("strengthen it", 7) && !at("open thenar", 5), "单词里的 then 不算")
        #expect(!at("然后点通过", 0), "开头的不算：前面没有东西")
    }

    @Test("没断句的地方就近靠到一段的结尾，前后 3 个字符以内，要在前一个勾之后")
    func snapping() {
        let w = TalkText.Words("点保存，撤销，勾选赵桂英和郭明", final: false)
        #expect(w.snap(4, after: 0) == 4, "已经在段尾")
        #expect(w.snap(3, after: 0) == 4)
        #expect(w.snap(5, after: 0) == 4, "近的优先")
        #expect(w.snap(5, after: 4) == 7, "前一个勾已经在那儿了，往后找")
        #expect(w.snap(10, after: 0) == 7)
        #expect(w.snap(12, after: 0) == 12, "附近没有就不动")
        #expect(w.snap(15, after: 0) == 15, "没定稿的末尾不算段尾，也不往回吸太远")
        #expect(TalkText.Words("点保存，勾选赵桂英", final: true).snap(8, after: 4) == 9, "定稿的末尾算")
    }
}
