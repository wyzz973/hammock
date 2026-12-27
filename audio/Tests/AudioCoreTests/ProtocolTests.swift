import Foundation
import Testing
@testable import AudioCore

private func decode(_ line: String) throws -> HostCommand {
    try CommandDecoder.decode(line: line).get()
}

private func failure(_ line: String) -> CommandError? {
    if case .failure(let e) = CommandDecoder.decode(line: line) { return e }
    return nil
}

@Suite("主机 → 音频进程的消息")
struct CommandDecodingTests {
    @Test func start() throws {
        #expect(try decode(#"{"type":"start","inputRate":16000,"outputRate":24000,"frameMs":20}"#) == .start(StartParams(inputRate: 16000, outputRate: 24000, frameMs: 20)))
        #expect(try decode(#"{"type":"start","inputRate":24000,"outputRate":24000}"#) == .start(StartParams(inputRate: 24000, outputRate: 24000, frameMs: 20)), "frameMs 缺省 20")
        #expect(try decode(#"{"type":"start","inputRate":16000,"outputRate":24000,"frameMs":null}"#) == .start(StartParams(inputRate: 16000, outputRate: 24000)))
    }

    @Test func startRejectsBadRates() {
        #expect(failure(#"{"type":"start","outputRate":24000}"#) == .missingField("inputRate"))
        #expect(failure(#"{"type":"start","inputRate":"16000","outputRate":24000}"#) == .invalidField("inputRate"))
        #expect(failure(#"{"type":"start","inputRate":12345,"outputRate":24000}"#) == .invalidField("inputRate"))
        #expect(failure(#"{"type":"start","inputRate":16000,"outputRate":24000.5}"#) == .invalidField("outputRate"))
        #expect(failure(#"{"type":"start","inputRate":16000,"outputRate":true}"#) == .invalidField("outputRate"), "布尔不当数字")
        #expect(failure(#"{"type":"start","inputRate":22050,"outputRate":24000,"frameMs":3}"#) == .invalidField("frameMs"))
        #expect(failure(#"{"type":"start","inputRate":22050,"outputRate":24000,"frameMs":15}"#) == .invalidField("frameMs"), "22050 × 15 毫秒不是整数个采样")
    }

    @Test func startWithEar() throws {
        let start = { (ear: String) in #"{"type":"start","inputRate":16000,"outputRate":24000,"frameMs":20,"ear":\#(ear)}"# }
        #expect(try decode(start(#"{"locale":"zh-CN","endMs":200}"#)) == .start(StartParams(inputRate: 16000, outputRate: 24000, ear: EarParams(locale: "zh-CN", endMs: 200))))
        #expect(try decode(start("null")) == .start(StartParams(inputRate: 16000, outputRate: 24000)), "没有就不开")
        #expect(failure(start("true")) == .invalidField("ear"))
        #expect(failure(start(#"{"endMs":200}"#)) == .missingField("ear.locale"))
        #expect(failure(start(#"{"locale":"","endMs":200}"#)) == .invalidField("ear.locale"))
        #expect(failure(start(#"{"locale":"zh-CN"}"#)) == .missingField("ear.endMs"))
        for bad in ["\"200\"", "99", "3001", "200.5", "true"] {
            #expect(failure(start(#"{"locale":"zh-CN","endMs":\#(bad)}"#)) == .invalidField("ear.endMs"), "\(bad)")
        }
    }

    /// 只收不放；不给就是要放音。
    @Test func startWithoutOutput() throws {
        let start = { (output: String) in #"{"type":"start","inputRate":16000,"outputRate":24000,"output":\#(output)}"# }
        #expect(try decode(start("false")) == .start(StartParams(inputRate: 16000, outputRate: 24000, output: false)))
        for yes in ["true", "null"] { #expect(try decode(start(yes)) == .start(StartParams(inputRate: 16000, outputRate: 24000))) }
        #expect(StartParams(inputRate: 16000, outputRate: 24000).output)
        for bad in ["0", "\"no\"", "[]"] { #expect(failure(start(bad)) == .invalidField("output"), "\(bad)") }
    }

    /// 开口、停顿要另外要才报。
    @Test func earCanReportSpeaking() throws {
        let start = { (speaking: String) in #"{"type":"start","inputRate":16000,"outputRate":24000,"ear":{"locale":"zh-CN","endMs":200,"speaking":\#(speaking)}}"# }
        let wants = { (on: Bool) in HostCommand.start(StartParams(inputRate: 16000, outputRate: 24000, ear: EarParams(locale: "zh-CN", endMs: 200, speaking: on))) }
        #expect(try decode(start("true")) == wants(true))
        for no in ["false", "null"] { #expect(try decode(start(no)) == wants(false)) }
        #expect(failure(start("1")) == .invalidField("ear.speaking"))
    }

    @Test func playDecodesLittleEndianPCM() throws {
        let samples: [Int16] = [0, 1, -1, 32767, -32768, 1234]
        let b64 = PCM.base64(samples)
        #expect(try decode(#"{"type":"play","stream":"r1","seq":0,"pcm":"\#(b64)"}"#) == .play(stream: "r1", seq: 0, pcm: samples))
        // 单数个字节：最后那个不成采样，丢掉
        let odd = Data([0x01, 0x00, 0xFF]).base64EncodedString()
        #expect(try decode(#"{"type":"play","stream":"r1","seq":3,"pcm":"\#(odd)"}"#) == .play(stream: "r1", seq: 3, pcm: [1]))
        #expect(try decode(#"{"type":"play","stream":"r1","pcm":""}"#) == .play(stream: "r1", seq: nil, pcm: []))
    }

    @Test func playErrors() {
        #expect(failure(#"{"type":"play","seq":0,"pcm":"AAA="}"#) == .missingField("stream"))
        #expect(failure(#"{"type":"play","stream":"","pcm":"AAA="}"#) == .invalidField("stream"))
        #expect(failure(#"{"type":"play","stream":"r","seq":-1,"pcm":"AAA="}"#) == .invalidField("seq"))
        #expect(failure(#"{"type":"play","stream":"r"}"#) == .missingField("pcm"))
        #expect(failure(#"{"type":"play","stream":"r","pcm":123}"#) == .invalidField("pcm"))
        #expect(failure(#"{"type":"play","stream":"r","pcm":"@@@"}"#) == .badAudio("base64 解不开"))
    }

    @Test func otherCommands() throws {
        #expect(try decode(#"{"type":"stop"}"#) == .stop)
        #expect(try decode(#"{"type":"end","stream":"r1"}"#) == .end(stream: "r1"))
        #expect(try decode(#"{"type":"clear"}"#) == .clear(stream: nil))
        #expect(try decode(#"{"type":"clear","stream":null}"#) == .clear(stream: nil))
        #expect(try decode(#"{"type":"clear","stream":"r2"}"#) == .clear(stream: "r2"))
        #expect(try decode(#"{"type":"mute","muted":true}"#) == .mute(true))
        #expect(try decode(#"{"type":"gate","gated":false}"#) == .gate(false))
        #expect(try decode(#"{"type":"stop","extra":{"ignored":[1,2]}}"#) == .stop, "不认识的字段忽略")
    }

    @Test func malformedLines() {
        #expect(failure("not json") == .notJSON)
        #expect(failure("") == .notJSON)
        #expect(failure("[1,2]") == .notObject)
        #expect(failure("42") == .notObject)
        #expect(failure(#"{"kind":"start"}"#) == .missingType)
        #expect(failure(#"{"type":"launch"}"#) == .unknownType("launch"))
        #expect(failure(#"{"type":"mute","muted":1}"#) == .invalidField("muted"), "数字不当布尔")
        #expect(failure(#"{"type":"gate"}"#) == .missingField("gated"))
        #expect(failure(#"{"type":"end"}"#) == .missingField("stream"))
    }

    @Test func errorDescriptionsNeverContainTheLine() {
        let secret = PCM.base64([Int16](repeating: 4321, count: 64))
        let problems = [
            failure(#"{"type":"play","stream":"","pcm":"\#(secret)"}"#),
            failure(#"{"type":"play","stream":"r","seq":-5,"pcm":"\#(secret)"}"#),
            failure("garbage \(secret)"),
            failure(#"{"type":"\#(secret)"}"#),
            failure(#"{"type":"\#(secret.prefix(20))"}"#),
        ]
        for p in problems {
            #expect(p != nil)
            #expect(!(p?.description.contains(secret.prefix(8)) ?? true))
        }
        #expect(failure(#"{"type":"launch_now"}"#)?.description == "不认识的 type：launch_now", "像名字的 type 照常回显")
    }
}

@Suite("音频进程 → 主机的消息")
struct MessageEncodingTests {
    @Test func linesAreStable() {
        #expect(HelperMessage.hello(pid: 42, version: "0.1.0", identity: "own").line == #"{"type":"hello","pid":42,"version":"0.1.0","identity":"own"}"#)
        #expect(HelperMessage.hello(pid: 42, version: "0.1.0", identity: nil).line == #"{"type":"hello","pid":42,"version":"0.1.0"}"#)
        #expect(HelperMessage.status(AudioStatus(mic: .ok, aec: true, route: .speaker)).line == #"{"type":"status","mic":"ok","aec":true,"route":"speaker"}"#)
        #expect(HelperMessage.status(AudioStatus(mic: .denied, aec: false, route: .bluetooth, detail: "没有允许")).line
                == #"{"type":"status","mic":"denied","aec":false,"route":"bluetooth","detail":"没有允许"}"#)
        #expect(HelperMessage.played(stream: "r1", ms: 1234, done: true).line == #"{"type":"played","stream":"r1","ms":1234,"done":true}"#)
        #expect(HelperMessage.played(stream: "", ms: 0, done: false).line == #"{"type":"played","stream":"","ms":0,"done":false}"#)
        #expect(HelperMessage.level(input: 0.12345, output: 1).line == #"{"type":"level","input":0.123,"output":1}"#)
        #expect(HelperMessage.level(input: 0, output: 0.5).line == #"{"type":"level","input":0,"output":0.5}"#)
        #expect(HelperMessage.error(code: "bad_message", message: "缺少 type").line == #"{"type":"error","code":"bad_message","message":"缺少 type"}"#)
        #expect(HelperMessage.permission(mic: "asking").line == #"{"type":"permission","mic":"asking"}"#)
        #expect(HelperMessage.clipped.line == #"{"type":"clipped"}"#)
        #expect(HelperMessage.silent.line == #"{"type":"silent"}"#)
        #expect(HelperMessage.ear(.ok, detail: nil).line == #"{"type":"ear","state":"ok"}"#)
        #expect(HelperMessage.ear(.unavailable, detail: "没装").line == #"{"type":"ear","state":"unavailable","detail":"没装"}"#)
        #expect(HelperMessage.heard(n: 3, text: "把“备注”改成 99", final: true, silenceMs: 227).line
            == #"{"type":"heard","n":3,"text":"把“备注”改成 99","final":true,"silenceMs":227}"#)
        #expect(HelperMessage.audio(seq: 7, pcm: [1, -1]).line == #"{"type":"audio","seq":7,"pcm":"AQD//w=="}"#)
        #expect(HelperMessage.speaking(true).line == #"{"type":"speaking","speaking":true}"#)
        #expect(HelperMessage.speaking(false).line == #"{"type":"speaking","speaking":false}"#)
    }

    @Test func escaping() throws {
        let tricky = "引号\"反斜杠\\换行\n制表\t控制\u{01}"
        let line = HelperMessage.error(code: "x", message: tricky).line
        let obj = try #require(try JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any])
        #expect(obj["message"] as? String == tricky)
        #expect(!line.contains("\n"))
    }

    @Test func everyMessageIsOneValidJSONLine() throws {
        let all: [HelperMessage] = [
            .hello(pid: 1, version: "v", identity: "inherited"),
            .status(AudioStatus(mic: .unavailable, aec: false, route: .unknown, detail: "先运行 scripts/build-audio.sh")),
            .audio(seq: 0, pcm: Array(repeating: 300, count: 320)),
            .played(stream: "a\"b", ms: 5, done: false),
            .level(input: 0.3333, output: 0.6666),
            .error(code: "c", message: "m"),
            .permission(mic: "asking"),
            .silent,
            .ear(.unavailable, detail: "带\"引号\"和\n换行"),
            .heard(n: 0, text: "\"引号\"\\", final: false, silenceMs: 0),
            .speaking(true),
        ]
        for m in all {
            let obj = try #require(try JSONSerialization.jsonObject(with: Data(m.line.utf8)) as? [String: Any])
            #expect(obj["type"] as? String == m.type)
        }
    }

    @Test func onlyFramesAndLevelsAreDroppable() {
        #expect(HelperMessage.audio(seq: 0, pcm: []).droppable)
        #expect(HelperMessage.level(input: 0, output: 0).droppable)
        #expect(!HelperMessage.played(stream: "a", ms: 1, done: true).droppable)
        #expect(!HelperMessage.heard(n: 0, text: "停", final: true, silenceMs: 200).droppable)
        #expect(!HelperMessage.clipped.droppable)
        #expect(!HelperMessage.silent.droppable)
        #expect(!HelperMessage.speaking(true).droppable)
        #expect(!HelperMessage.status(AudioStatus(mic: .ok, aec: true, route: .speaker)).droppable)
    }

    @Test func numbers() {
        #expect(JSONText.number(0) == "0")
        #expect(JSONText.number(1) == "1")
        #expect(JSONText.number(0.1) == "0.1")
        #expect(JSONText.number(0.0004) == "0")
        #expect(JSONText.number(0.9996) == "1")
        #expect(JSONText.number(.nan) == "0")
    }
}

@Suite("可执行文件里嵌的 Info.plist")
struct InfoPlistTests {
    /// 主机看 hello 里的版本决定用不用这一份，人看文件的版本：两处不一样，换没换成新的就说不清了。
    @Test func sameVersionAsHello() throws {
        let package = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let data = try Data(contentsOf: package.appendingPathComponent("Support/Info.plist"))
        let plist = try #require(PropertyListSerialization.propertyList(from: data, format: nil) as? [String: Any])
        #expect(plist["CFBundleShortVersionString"] as? String == audioProtocolVersion)
    }
}
