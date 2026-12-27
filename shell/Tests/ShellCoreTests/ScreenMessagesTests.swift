import CoreGraphics
import Testing
@testable import ShellCore

// 屏幕上的几种消息（docs/dev/screen.md 第 3 节）：在屏幕上画、标签、擦掉、真鼠标、看的是哪块屏、只听不说。

private func parse(_ line: String) throws -> InboundMessage {
    try InboundParser.parse(line: line).get()
}

private func failure(_ line: String) -> MessageError? {
    if case .failure(let e) = InboundParser.parse(line: line) { return e }
    return nil
}

@Suite("在屏幕上画的消息")
struct InkMessageTests {
    @Test("圈、线、荧光笔、框用 rect；字段给全和只给必要的")
    func rectShapes() throws {
        #expect(try parse(#"{"type":"ink","id":"a","shape":"circle","rect":{"x":10,"y":20,"w":30,"h":40},"text":"点这里","tone":"warm","ttlMs":3000}"#)
            == .ink(InkMessage(id: "a", shape: .circle, rect: CGRect(x: 10, y: 20, width: 30, height: 40), text: "点这里", tone: .warm, ttlMs: 3000)))
        for shape in ["circle", "underline", "mark", "box"] {
            let m = try parse(#"{"type":"ink","id":7,"shape":"\#(shape)","rect":[-300,20,30,40]}"#)
            #expect(m == .ink(InkMessage(id: "7", shape: InkShape(rawValue: shape)!, rect: CGRect(x: -300, y: 20, width: 30, height: 40))), "副屏的坐标可以是负数")
            #expect(m.typeName == "ink")
        }
    }

    @Test("箭头和手绘的线用 points，点写成 { x, y } 或者 [x, y]")
    func pointShapes() throws {
        #expect(try parse(#"{"type":"ink","id":"a","shape":"arrow","points":[{"x":1,"y":2},{"x":30,"y":-40}]}"#)
            == .ink(InkMessage(id: "a", shape: .arrow, points: [CGPoint(x: 1, y: 2), CGPoint(x: 30, y: -40)])))
        #expect(try parse(#"{"type":"ink","id":"p","shape":"path","points":[[1,2],[3,4],[5,6]]}"#)
            == .ink(InkMessage(id: "p", shape: .path, points: [CGPoint(x: 1, y: 2), CGPoint(x: 3, y: 4), CGPoint(x: 5, y: 6)])))
    }

    @Test("缺了画不出来的字段：只丢这一行，说得出缺什么")
    func missingFields() {
        #expect(failure(#"{"type":"ink","shape":"circle","rect":[0,0,1,1]}"#) == .missingField("id"))
        #expect(failure(#"{"type":"ink","id":"a","rect":[0,0,1,1]}"#) == .missingField("shape"))
        #expect(failure(#"{"type":"ink","id":"a","shape":"star","rect":[0,0,1,1]}"#) == .invalidField("shape"))
        #expect(failure(#"{"type":"ink","id":"a","shape":"circle"}"#) == .missingField("rect"))
        #expect(failure(#"{"type":"ink","id":"a","shape":"circle","rect":[0,0,-1,1]}"#) == .invalidField("rect"))
        #expect(failure(#"{"type":"ink","id":"a","shape":"arrow"}"#) == .missingField("points"))
        #expect(failure(#"{"type":"ink","id":"a","shape":"arrow","points":[[0,0]]}"#) == .invalidField("points"), "一个点指不出方向")
        #expect(failure(#"{"type":"ink","id":"a","shape":"path","points":[[0,0],"x"]}"#) == .invalidField("points"))
        #expect(failure(#"{"type":"ink","id":"a","shape":"path","points":[{"x":0},{"x":1,"y":1}]}"#) == .invalidField("points"))
    }

    @Test("可选字段写错了当没给，照样画")
    func wrongOptionalFields() throws {
        #expect(try parse(#"{"type":"ink","id":"a","shape":"box","rect":[0,0,9,9],"tone":"neon","ttlMs":"long","text":"  "}"#)
            == .ink(InkMessage(id: "a", shape: .box, rect: CGRect(x: 0, y: 0, width: 9, height: 9))))
        #expect(try parse(#"{"type":"ink","id":"a","shape":"box","rect":[0,0,9,9],"ttlMs":-5}"#)
            == .ink(InkMessage(id: "a", shape: .box, rect: CGRect(x: 0, y: 0, width: 9, height: 9))))
        #expect(try parse(#"{"type":"ink","id":"a","shape":"box","rect":[0,0,9,9],"ttlMs":0}"#)
            == .ink(InkMessage(id: "a", shape: .box, rect: CGRect(x: 0, y: 0, width: 9, height: 9), ttlMs: 0)), "0 是一直留着，不是没给")
    }

    @Test func label() throws {
        let m = try parse(#"{"type":"label","id":"l","x":-20,"y":30.5,"text":"第一步","tone":"lemon","ttlMs":0}"#)
        #expect(m == .label(LabelMessage(id: "l", point: CGPoint(x: -20, y: 30.5), text: "第一步", tone: .lemon, ttlMs: 0)))
        #expect(m.typeName == "label")
        // 它指着的那个东西占多大。给了就保证不盖住它；写坏了当没给。
        let known = try parse(#"{"type":"label","id":"l","x":10,"y":20,"text":"a","rect":{"x":0,"y":20,"w":40,"h":28}}"#)
        #expect(known == .label(LabelMessage(id: "l", point: CGPoint(x: 10, y: 20), text: "a", rect: CGRect(x: 0, y: 20, width: 40, height: 28))))
        #expect(try parse(#"{"type":"label","id":"l","x":10,"y":20,"text":"a","rect":"?"}"#) == .label(LabelMessage(id: "l", point: CGPoint(x: 10, y: 20), text: "a")))
        #expect(failure(#"{"type":"label","id":"l","x":1,"y":2}"#) == .missingField("text"))
        #expect(failure(#"{"type":"label","id":"l","x":1,"y":2,"text":" "}"#) == .missingField("text"))
        #expect(failure(#"{"type":"label","id":"l","y":2,"text":"a"}"#) == .missingField("x"))
        #expect(failure(#"{"type":"label","x":1,"y":2,"text":"a"}"#) == .missingField("id"))
    }

    @Test("擦掉：不给 ids 全擦；ids 写坏了丢掉这一行，不能当成全擦")
    func clear() throws {
        #expect(try parse(#"{"type":"ink_clear"}"#) == .inkClear(ids: nil))
        #expect(try parse(#"{"type":"ink_clear","ids":null}"#) == .inkClear(ids: nil))
        #expect(try parse(#"{"type":"ink_clear","ids":["a",7]}"#) == .inkClear(ids: ["a", "7"]))
        #expect(try parse(#"{"type":"ink_clear","ids":[]}"#) == .inkClear(ids: []))
        #expect(try parse(#"{"type":"ink_clear","ids":"a"}"#) == .inkClear(ids: ["a"]))
        #expect(try parse(#"{"type":"ink_clear"}"#).typeName == "ink_clear")
        #expect(failure(#"{"type":"ink_clear","ids":{"a":1}}"#) == .invalidField("ids"))
        #expect(failure(#"{"type":"ink_clear","ids":["a",null]}"#) == .invalidField("ids"))
    }
}

@Suite("真鼠标、哪块屏、只听不说的消息")
struct ScreenMessageTests {
    @Test("pointer 的 ms：走多少毫秒；副屏的坐标可以是负数")
    func pointerDuration() throws {
        #expect(try parse(#"{"type":"pointer","real":true,"x":-12,"y":40,"kind":"click","ms":180}"#)
            == .pointer(PointerMessage(point: CGPoint(x: -12, y: 40), gesture: .click, ms: 180)))
        #expect(try parse(#"{"type":"pointer","x":1,"y":2,"kind":"move","ms":-4}"#)
            == .pointer(PointerMessage(point: CGPoint(x: 1, y: 2), gesture: .move)), "写错的可选字段当没给")
    }

    @Test("state 的 display：看的是哪块屏；没写、写错了就是没说")
    func display() throws {
        #expect(try parse(#"{"type":"state","state":"acting","scope":"screen","display":3}"#) == .state(StateMessage(state: .acting, display: 3)))
        #expect(try parse(#"{"type":"state","state":"acting","display":"69734208"}"#) == .state(StateMessage(state: .acting, display: 69_734_208)))
        #expect(try parse(#"{"type":"state","state":"acting","display":"left"}"#) == .state(StateMessage(state: .acting)))
    }

    @Test("voice 的 local：本机听写、不出声；没写就是没说")
    func localVoice() throws {
        #expect(try parse(#"{"type":"voice","available":true,"state":"live","local":true}"#) == .voice(VoiceMessage(available: true, state: .live, local: true)))
        #expect(try parse(#"{"type":"voice","state":"live","local":"yes"}"#) == .voice(VoiceMessage(state: .live)))
    }
}
