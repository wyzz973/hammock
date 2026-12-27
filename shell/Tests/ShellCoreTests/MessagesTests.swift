import CoreGraphics
import Testing
@testable import ShellCore

private func parse(_ line: String) throws -> InboundMessage {
    try InboundParser.parse(line: line).get()
}

private func failure(_ line: String) -> MessageError? {
    if case .failure(let e) = InboundParser.parse(line: line) { return e }
    return nil
}

@Suite("主机 → 外壳的消息")
struct InboundTests {
    @Test func stateMinimalAndUnknownFields() throws {
        #expect(try parse(#"{"type":"state","state":"idle"}"#) == .state(StateMessage(state: .idle)))
        #expect(try parse(#"{"type":"state","state":"planning","以后才有的":{"a":1},"pause":null}"#) == .state(StateMessage(state: .planning)), "不认识的字段不管")
    }

    @Test func yieldedCarriesWhyItPaused() throws {
        // 停下不是因为你碰了窗口时，主机把真实原因放在 pause.message 里。
        let m = try parse(#"{"type":"state","state":"yielded","pause":{"reason":"error","message":"DeepSeek 额度已用尽。请充值后继续"}}"#)
        #expect(m == .state(StateMessage(state: .yielded, pauseMessage: "DeepSeek 额度已用尽。请充值后继续")))
        // 形态不对、内容是空的：当没给，状态照常生效。别的状态带了也不认。
        #expect(try parse(#"{"type":"state","state":"yielded","pause":"oops"}"#) == .state(StateMessage(state: .yielded)))
        #expect(try parse(#"{"type":"state","state":"yielded","pause":{"reason":"error","message":"  "}}"#) == .state(StateMessage(state: .yielded)))
        #expect(try parse(#"{"type":"state","state":"yielded","pause":null}"#) == .state(StateMessage(state: .yielded)))
        #expect(try parse(#"{"type":"state","state":"acting","pause":{"reason":"error","message":"不该出现"}}"#) == .state(StateMessage(state: .acting)))
    }

    /// 缺系统权限停下的：卡片上的钮不一样（打开系统设置、取消），所以要分得出来。
    @Test func yieldedSaysWhenAPermissionIsMissing() throws {
        let message = "需要“辅助功能”权限。点按“+”选择 Hammock，再选“绕过系统保护”"
        #expect(try parse(#"{"type":"state","state":"yielded","pause":{"reason":"permission","message":"\#(message)"}}"#)
            == .state(StateMessage(state: .yielded, pauseMessage: message, pauseForPermission: true)))
        // 没有话就没有卡片，也就没有那两个钮；别的状态带了也不认。
        #expect(try parse(#"{"type":"state","state":"yielded","pause":{"reason":"permission"}}"#) == .state(StateMessage(state: .yielded)))
        #expect(try parse(#"{"type":"state","state":"acting","pause":{"reason":"permission","message":"\#(message)"}}"#) == .state(StateMessage(state: .acting)))
    }

    @Test(arguments: SessionState.allCases)
    func everySessionStateParses(_ state: SessionState) throws {
        #expect(try parse(#"{"type":"state","state":"\#(state.rawValue)"}"#) == .state(StateMessage(state: state)))
    }

    @Test func badStateFields() {
        #expect(failure(#"{"type":"state"}"#) == .missingField("state"))
        #expect(failure(#"{"type":"state","state":"paused"}"#) == .invalidField("state"), "没有这种状态")
    }

    @Test func caption() throws {
        #expect(try parse(#"{"type":"caption","text":"我先打开邮件"}"#) == .caption(CaptionMessage(text: "我先打开邮件", final: true)))
        #expect(try parse(#"{"type":"caption","text":"我先","final":false}"#) == .caption(CaptionMessage(text: "我先", final: false)))
        #expect(failure(#"{"type":"caption"}"#) == .missingField("text"))
    }

    @Test func step() throws {
        #expect(try parse(#"{"type":"step","title":"正在填写抄送人"}"#) == .step(StepMessage(title: "正在填写抄送人")))
        // 多出来的字段不认，带着也不报错。
        #expect(try parse(#"{"type":"step","index":3,"title":"正在发送"}"#) == .step(StepMessage(title: "正在发送")))
        #expect(failure(#"{"type":"step","index":1}"#) == .missingField("title"))
    }

    @Test func pointer() throws {
        #expect(try parse(#"{"type":"pointer","real":true,"x":1280.5,"y":344,"kind":"click","ms":120,"target":"button","rect":{"x":1250,"y":330,"w":68,"h":28}}"#)
            == .pointer(PointerMessage(point: CGPoint(x: 1280.5, y: 344), gesture: .click, rect: CGRect(x: 1250, y: 330, width: 68, height: 28), ms: 120)))
        #expect(try parse(#"{"type":"pointer","x":10,"y":20,"kind":"type"}"#) == .pointer(PointerMessage(point: CGPoint(x: 10, y: 20), gesture: .type)))
        // 双击、右键算点击，滚动和不认识的种类按移动；矩形也收数组。
        #expect(try parse(#"{"type":"pointer","x":1,"y":2,"kind":"double_click","rect":[1,2,3,4]}"#)
            == .pointer(PointerMessage(point: CGPoint(x: 1, y: 2), gesture: .click, rect: CGRect(x: 1, y: 2, width: 3, height: 4))))
        #expect(try parse(#"{"type":"pointer","x":1,"y":2,"kind":"scroll"}"#) == .pointer(PointerMessage(point: CGPoint(x: 1, y: 2), gesture: .move)))
        #expect(failure(#"{"type":"pointer","y":2,"kind":"click"}"#) == .missingField("x"))
        #expect(failure(#"{"type":"pointer","x":1,"y":2}"#) == .missingField("kind"))
        #expect(failure(#"{"type":"pointer","x":1,"y":2,"kind":"click","rect":{"x":0,"y":0,"w":-1,"h":4}}"#) == .invalidField("rect"))
    }

    @Test func confirm() throws {
        let m = try parse(#"{"type":"confirm","id":"c_1","title":"要发送这封邮件吗？","reason":"发送后无法撤回。","facts":[{"label":"收件人","value":"张三"},{"label":"主题","value":"转发：Q4 评审材料"}],"primary":"发送","secondary":"取消","timeoutMs":30000}"#)
        #expect(m == .confirm(ConfirmMessage(id: "c_1", title: "要发送这封邮件吗？", reason: "发送后无法撤回。",
                                             facts: [ConfirmFact(label: "收件人", value: "张三"), ConfirmFact(label: "主题", value: "转发：Q4 评审材料")],
                                             primary: "发送", secondary: "取消", timeoutMs: 30000)))
        #expect(try parse(#"{"type":"confirm_clear","id":"c_1"}"#) == .confirmClear(id: "c_1"))
    }

    @Test func confirmDefaults() throws {
        // 没有 timeoutMs 时默认 30 秒。
        #expect(try parse(#"{"type":"confirm","id":"c","title":"要删除吗"}"#) == .confirm(ConfirmMessage(id: "c", title: "要删除吗", timeoutMs: 30000)))
        #expect(failure(#"{"type":"confirm","id":"c","title":"t","timeoutMs":0}"#) == .invalidField("timeoutMs"))
        #expect(failure(#"{"type":"confirm","id":"c","title":"t","facts":[{"label":"x"}]}"#) == .invalidField("facts"))
        #expect(failure(#"{"type":"confirm","title":"t"}"#) == .missingField("id"))
    }

    @Test func done() throws {
        #expect(try parse(#"{"type":"done","summary":"做完了"}"#) == .done(DoneMessage(summary: "做完了")))
    }

    @Test func fail() throws {
        #expect(try parse(#"{"type":"fail","message":"找不到这个窗口。"}"#) == .fail(FailMessage(message: "找不到这个窗口。")))
        #expect(failure(#"{"type":"fail","message":" "}"#) == .missingField("message"))
    }

    @Test func garbage() {
        #expect(failure("not json") == .notJSON)
        #expect(failure("[1,2]") == .notObject)
        #expect(failure(#"{"state":"idle"}"#) == .missingType)
        #expect(failure(#"{"type":"teleport"}"#) == .unknownType("teleport"))
    }

    @Test func systemNumbers() {
        #expect(InboundParser.number(.string(" 123 ")) == 123)
        #expect(InboundParser.number(.number(4_294_967_295)) == UInt32.max)
        #expect(InboundParser.number(.number(4_294_967_296)) == nil)
        #expect(InboundParser.number(.string("１２")) == nil)
        #expect(InboundParser.number(.string("")) == nil)
        #expect(InboundParser.number(.bool(true)) == nil)
    }
}

@Suite("外壳 → 主机的消息")
struct OutboundTests {
    @Test func exactLines() {
        // 窗口编号一律是字符串，按数值排序，去重。
        #expect(OutboundMessage.hello(pid: 812, windowIds: [33, 7, 33]).line == #"{"type":"hello","pid":812,"windowIds":["7","33"]}"#)
        #expect(OutboundMessage.summon.line == #"{"type":"summon"}"#)
        #expect(OutboundMessage.intent(text: "把这封邮件转发给张三", final: true, mode: .act).line
            == #"{"type":"intent","final":true,"mode":"act","source":"text","text":"把这封邮件转发给张三"}"#)
        #expect(OutboundMessage.confirmResult(id: "c_1", decision: .deny).line == #"{"type":"confirm_result","decision":"deny","id":"c_1"}"#)
        #expect(OutboundMessage.resume.line == #"{"type":"resume"}"#)
        #expect(OutboundMessage.stop.line == #"{"type":"stop","source":"button"}"#)
        #expect(OutboundMessage.cancel.line == #"{"type":"cancel"}"#)
        #expect(OutboundMessage.dismiss.line == #"{"type":"dismiss"}"#)
        #expect(OutboundMessage.openSettings.line == #"{"type":"open_settings"}"#)
    }

    @Test func escapingRoundTrips() {
        let tricky = "引号\"反斜杠\\换行\n制表\t控制\u{01}"
        let line = OutboundMessage.intent(text: tricky, final: false, mode: .guide).line
        #expect(!line.contains("\n"))
        #expect(JSONValue.parse(line)?["text"]?.stringValue == tricky)
    }

    @Test func numbersFormat() {
        #expect(JSONValue.format(3) == "3")
        #expect(JSONValue.format(-0.5) == "-0.5")
        #expect(JSONValue.format(.infinity) == "null")
        #expect(JSONValue.format(1e20) == "1e+20")
    }
}
