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

/// contract.mjs 的“外壳消息的增补”。这几条比任务消息宽松：不认识的字段忽略，可选字段缺了、写错了都当没给。
@Suite("对话的消息：主机 → 外壳")
struct VoiceInboundTests {
    @Test func voiceWithEverything() throws {
        let m = try parse(#"{"type":"voice","available":true,"state":"ended","muted":false,"gated":true,"reason":"error","error":{"code":"mic_denied","message":"TCC denied"},"extra":1}"#)
        #expect(m == .voice(VoiceMessage(available: true, state: .ended, muted: false, gated: true, reason: .error,
                                         error: VoiceError(code: .micDenied, message: "TCC denied"))))
        #expect(m.typeName == "voice")
    }

    @Test(arguments: VoiceState.allCases)
    func everyStateParses(_ state: VoiceState) throws {
        #expect(try parse(#"{"type":"voice","available":true,"state":"\#(state.rawValue)"}"#) == .voice(VoiceMessage(available: true, state: state)))
    }

    @Test func missingAndUnknownFieldsDoNotVoidTheMessage() throws {
        // 只说了可用不可用：照样收下。
        #expect(try parse(#"{"type":"voice","available":false}"#) == .voice(VoiceMessage(available: false)))
        #expect(try parse(#"{"type":"voice"}"#) == .voice(VoiceMessage()))
        // 将来新增的状态、原因：当作没说，available 照样生效。
        #expect(try parse(#"{"type":"voice","available":true,"state":"reconnecting","reason":"bored"}"#) == .voice(VoiceMessage(available: true)))
        // 类型不对的可选字段当没给。
        #expect(try parse(#"{"type":"voice","available":"yes","state":3,"muted":"no","gated":1}"#) == .voice(VoiceMessage()))
        // error 直接写成码也收；不认识的码收成 other。
        #expect(try parse(#"{"type":"voice","state":"ended","reason":"error","error":"connect"}"#)
            == .voice(VoiceMessage(state: .ended, reason: .error, error: VoiceError(code: .connect))))
        #expect(try parse(#"{"type":"voice","state":"ended","error":{"code":"quota"}}"#)
            == .voice(VoiceMessage(state: .ended, error: VoiceError(code: .other("quota")))))
        #expect(try parse(#"{"type":"voice","state":"ended","error":{"message":"x"}}"#)
            == .voice(VoiceMessage(state: .ended, error: VoiceError(code: .other(""), message: "x"))))
    }

    @Test(arguments: VoiceScreen.allCases)
    func screenParses(_ screen: VoiceScreen) throws {
        #expect(try parse(#"{"type":"voice","available":true,"state":"live","screen":"\#(screen.rawValue)"}"#)
            == .voice(VoiceMessage(available: true, state: .live, screen: screen)))
    }

    @Test func unknownOrWrongScreenIsNotSaid() throws {
        #expect(try parse(#"{"type":"voice","state":"live","screen":"blurred"}"#) == .voice(VoiceMessage(state: .live)))
        #expect(try parse(#"{"type":"voice","state":"live","screen":true}"#) == .voice(VoiceMessage(state: .live)))
    }

    @Test("voice 的 quiet：你让它别出声；没写、写错了都是没说")
    func quietParses() throws {
        #expect(try parse(#"{"type":"voice","available":true,"state":"live","quiet":true}"#) == .voice(VoiceMessage(available: true, state: .live, quiet: true)))
        #expect(try parse(#"{"type":"voice","available":true,"state":"live","quiet":false}"#) == .voice(VoiceMessage(available: true, state: .live, quiet: false)))
        for wrong in [#""quiet":"yes""#, #""quiet":1"#, #""quiet":null"#] {
            #expect(try parse(#"{"type":"voice","state":"live",\#(wrong)}"#) == .voice(VoiceMessage(state: .live)), "\(wrong)")
        }
    }

    @Test func errorCodesRoundTrip() {
        for raw in ["mic_denied", "mic_unavailable", "no_key", "connect", "dropped", "audio", "something_new"] {
            #expect(VoiceErrorCode(raw: raw).rawValue == raw)
        }
        #expect(VoiceErrorCode(raw: "mic_denied").isMicrophone && VoiceErrorCode(raw: "mic_unavailable").isMicrophone && VoiceErrorCode(raw: "audio").isMicrophone)
        #expect(!VoiceErrorCode(raw: "connect").isMicrophone && !VoiceErrorCode(raw: "no_key").isMicrophone && !VoiceErrorCode(raw: "x").isMicrophone)
    }

    @Test func voiceLevelClampsAndDefaults() throws {
        #expect(try parse(#"{"type":"voice_level","input":0.42,"output":0.1}"#) == .voiceLevel(input: 0.42, output: 0.1))
        #expect(try parse(#"{"type":"voice_level","input":1.7,"output":-3}"#) == .voiceLevel(input: 1, output: 0))
        #expect(try parse(#"{"type":"voice_level"}"#) == .voiceLevel(input: 0, output: 0))
        #expect(try parse(#"{"type":"voice_level","input":"loud","output":null}"#) == .voiceLevel(input: 0, output: 0))
        #expect(try parse(#"{"type":"voice_level","input":0.5}"#).typeName == "voice_level")
    }

    @Test func voiceText() throws {
        #expect(try parse(#"{"type":"voice_text","text":"把这封","final":false}"#) == .voiceText(text: "把这封", final: false))
        #expect(try parse(#"{"type":"voice_text","text":"把这封邮件转发给张三","final":true}"#) == .voiceText(text: "把这封邮件转发给张三", final: true))
        // 没说定没定稿就当还在说。
        #expect(try parse(#"{"type":"voice_text","text":"抄送"}"#) == .voiceText(text: "抄送", final: false))
        #expect(try parse(#"{"type":"voice_text","text":"抄送","final":"yes"}"#) == .voiceText(text: "抄送", final: false))
        #expect(failure(#"{"type":"voice_text","final":true}"#) == .missingField("text"))
    }

    @Test func voiceIntent() throws {
        #expect(try parse(#"{"type":"voice_intent","text":"把这封邮件转发给张三","mode":"act"}"#) == .voiceIntent(text: "把这封邮件转发给张三", mode: .act))
        #expect(try parse(#"{"type":"voice_intent","text":"怎么导出 PDF","mode":"guide"}"#) == .voiceIntent(text: "怎么导出 PDF", mode: .guide))
        #expect(try parse(#"{"type":"voice_intent","text":"关掉它"}"#) == .voiceIntent(text: "关掉它", mode: .act))
        #expect(try parse(#"{"type":"voice_intent","text":"关掉它","mode":"teach"}"#) == .voiceIntent(text: "关掉它", mode: .act))
        #expect(failure(#"{"type":"voice_intent","mode":"act"}"#) == .missingField("text"))
    }

    @Test func captionSpoken() throws {
        #expect(try parse(#"{"type":"caption","text":"好，我来转发","final":false,"spoken":true}"#) == .caption(CaptionMessage(text: "好，我来转发", final: false, spoken: true)))
        #expect(try parse(#"{"type":"caption","text":"好"}"#) == .caption(CaptionMessage(text: "好", final: true, spoken: false)))
        // spoken 写错了也不丢这句话。
        #expect(try parse(#"{"type":"caption","text":"好","spoken":"yes"}"#) == .caption(CaptionMessage(text: "好")))
    }
}

/// 边说边做的字段（contract.mjs 的 done.quiet、voice_text.turnId、voice_intent.turnId/final）。没有它们的也照收。
@Suite("边说边做的消息")
struct FlowInboundTests {
    @Test("voice_text 的 turnId：可以没有，写错了当没有")
    func voiceTextTurnId() throws {
        #expect(try parse(#"{"type":"voice_text","text":"把状态","final":false,"turnId":"item_3"}"#) == .voiceText(text: "把状态", final: false, turnId: "item_3"))
        #expect(try parse(#"{"type":"voice_text","text":"把状态","final":true,"turnId":12}"#) == .voiceText(text: "把状态", final: true, turnId: "12"))
        for wrong in ["null", "\"\"", "{}", "true"] {
            #expect(try parse(#"{"type":"voice_text","text":"把状态","final":true,"turnId":\#(wrong)}"#) == .voiceText(text: "把状态", final: true, turnId: nil), "\(wrong)")
        }
    }

    @Test("voice_intent 的 turnId 和 final：没有 final 就是说完了")
    func voiceIntentTurnIdAndFinal() throws {
        #expect(try parse(#"{"type":"voice_intent","text":"把状态筛选切到待审批，","mode":"act","turnId":"item_3","final":false}"#)
            == .voiceIntent(text: "把状态筛选切到待审批，", mode: .act, turnId: "item_3", final: false))
        #expect(try parse(#"{"type":"voice_intent","text":"点导出","turnId":"item_3"}"#) == .voiceIntent(text: "点导出", mode: .act, turnId: "item_3", final: true))
        #expect(try parse(#"{"type":"voice_intent","text":"点导出","final":"no"}"#) == .voiceIntent(text: "点导出", mode: .act, turnId: nil, final: true))
    }

    @Test("done.quiet：短口令，写错了也不丢这条结果")
    func doneQuiet() throws {
        #expect(try parse(#"{"type":"done","summary":"好了","quiet":true}"#) == .done(DoneMessage(summary: "好了", quiet: true)))
        #expect(try parse(#"{"type":"done","summary":"好了"}"#) == .done(DoneMessage(summary: "好了", quiet: false)))
        #expect(try parse(#"{"type":"done","summary":"好了","quiet":"yes"}"#) == .done(DoneMessage(summary: "好了")))
    }
}

@Suite("对话的消息：外壳 → 主机")
struct VoiceOutboundTests {
    @Test func voiceActions() {
        #expect(OutboundMessage.voice(.start).line == #"{"type":"voice","action":"start"}"#)
        #expect(OutboundMessage.voice(.stop).line == #"{"type":"voice","action":"stop"}"#)
        #expect(OutboundMessage.voice(.mute).line == #"{"type":"voice","action":"mute"}"#)
        #expect(OutboundMessage.voice(.unmute).line == #"{"type":"voice","action":"unmute"}"#)
        #expect(OutboundMessage.voice(.screenOn).line == #"{"type":"voice","action":"screen_on"}"#)
        #expect(OutboundMessage.voice(.screenOff).line == #"{"type":"voice","action":"screen_off"}"#)
        #expect(OutboundMessage.voice(.quietOn).line == #"{"type":"voice","action":"quiet_on"}"#)
        #expect(OutboundMessage.voice(.quietOff).line == #"{"type":"voice","action":"quiet_off"}"#)
        #expect(OutboundMessage.voice(.start).typeName == "voice")
    }
}
