import Foundation

// 主机和音频进程之间的协议（contract.mjs 的“音频进程”一段）：标准输入输出，一行一个 JSON；
// 音频是 base64 的 PCM16 单声道小端。标准错误是给人看的日志，不是协议的一部分。
//
// 对约定的补充（都是可选字段或只在主机端口内部消化的消息，见 README）：
//   hello 多带 identity：'own'（已经以自己的名义重新执行）或 'inherited'（沿用启动者的身份）。
//   permission { mic: 'asking' }：正在等用户答系统的麦克风授权询问，主机端口据此放宽 start 的超时。
//   clear 的回答一定有且只有一条 played（done 为 false）；没有在放的句子时 stream 是空字符串、ms 是 0。
//
// clipped：暂时不听放开时用户那句话已经说了一半，剩下的没有上送（ResumeGuard）。和开没开听写无关。
// silent：麦克风开着，收到的却一直全是 0，换一条通路听也一样（Controller）。多半是麦克风被静音，或者选错了设备。只是告诉一声，麦克风照常开着。
// 本机听写（start 带了 ear 才有）：ear 说开好了没有，heard 是听到的字。heard 里是用户说的话：只往标准输出写，不进日志。
// speaking（ear 里要了才有）：有人开口了、停顿满了。它比字早，主机据此知道“后面还有话”，不用等字出来。
//   要了它，heard 的定稿还可以是空的：先给过没定稿的字、最后什么也不是，收回。不收回的话，主机分不清是这样还是漏听了一段。
//
// 只收不放（start 带 output: false）：只开麦克风，不打开语音处理，不碰扬声器。play 丢掉，end 和 clear 照样回一条 played（0 毫秒）。

/// 协议版本，写在 hello 里。
public let audioProtocolVersion = "0.5.0"

public struct StartParams: Equatable, Sendable {
    public var inputRate: Int
    public var outputRate: Int
    public var frameMs: Int
    /// 同时开本机听写；空的就不开。
    public var ear: EarParams?
    /// 要不要放音。false：只收不放。这时 outputRate 照样要给，但是用不上。
    public var output: Bool

    public init(inputRate: Int, outputRate: Int, frameMs: Int = 20, ear: EarParams? = nil, output: Bool = true) {
        self.inputRate = inputRate
        self.outputRate = outputRate
        self.frameMs = frameMs
        self.ear = ear
        self.output = output
    }

    /// 一帧多少个采样（主机要的采样率）。
    public var frameSamples: Int { inputRate * frameMs / 1000 }

    /// 收音和播放的参数一样（听写那部分不算）。
    func sameAudio(as other: StartParams) -> Bool {
        inputRate == other.inputRate && outputRate == other.outputRate && frameMs == other.frameMs && output == other.output
    }
}

/// 主机 → 音频进程。
public enum HostCommand: Equatable, Sendable {
    case start(StartParams)
    case stop
    case play(stream: String, seq: Int?, pcm: [Int16])
    case end(stream: String)
    case clear(stream: String?)
    case mute(Bool)
    case gate(Bool)

    public var type: String {
        switch self {
        case .start: "start"
        case .stop: "stop"
        case .play: "play"
        case .end: "end"
        case .clear: "clear"
        case .mute: "mute"
        case .gate: "gate"
        }
    }
}

public enum MicState: String, Sendable, CaseIterable {
    case ok, denied, unavailable, error
}

public enum Route: String, Sendable, CaseIterable {
    case speaker, headphones, bluetooth, unknown
}

public struct AudioStatus: Equatable, Sendable {
    public var mic: MicState
    public var aec: Bool
    public var route: Route
    public var detail: String?

    public init(mic: MicState, aec: Bool, route: Route, detail: String? = nil) {
        self.mic = mic
        self.aec = aec
        self.route = route
        self.detail = detail
    }
}

public enum EarState: String, Sendable, CaseIterable {
    case ok, unavailable
}

/// 音频进程 → 主机。
public enum HelperMessage: Equatable, Sendable {
    case hello(pid: Int32, version: String, identity: String?)
    case status(AudioStatus)
    case audio(seq: Int, pcm: [Int16])
    case played(stream: String, ms: Int, done: Bool)
    case level(input: Double, output: Double)
    case error(code: String, message: String)
    case permission(mic: String)
    case clipped
    case silent
    case ear(EarState, detail: String?)
    case heard(n: Int, text: String, final: Bool, silenceMs: Int)
    case speaking(Bool)

    public var type: String {
        switch self {
        case .hello: "hello"
        case .status: "status"
        case .audio: "audio"
        case .played: "played"
        case .level: "level"
        case .error: "error"
        case .permission: "permission"
        case .clipped: "clipped"
        case .silent: "silent"
        case .ear: "ear"
        case .heard: "heard"
        case .speaking: "speaking"
        }
    }

    /// 拥堵时可以丢掉的消息（麦克风帧和音量）。其余的一律不丢。
    public var droppable: Bool {
        switch self {
        case .audio, .level: true
        default: false
        }
    }

    /// 一行 JSON（不含换行）。字段顺序固定，便于测试和看日志。
    public var line: String {
        var o = JSONObject(type: type)
        switch self {
        case .hello(let pid, let version, let identity):
            o.int("pid", Int(pid))
            o.string("version", version)
            if let identity { o.string("identity", identity) }
        case .status(let st):
            o.string("mic", st.mic.rawValue)
            o.bool("aec", st.aec)
            o.string("route", st.route.rawValue)
            if let detail = st.detail { o.string("detail", detail) }
        case .audio(let seq, let pcm):
            o.int("seq", seq)
            o.string("pcm", PCM.base64(pcm))
        case .played(let stream, let ms, let done):
            o.string("stream", stream)
            o.int("ms", ms)
            o.bool("done", done)
        case .level(let input, let output):
            o.number("input", input)
            o.number("output", output)
        case .error(let code, let message):
            o.string("code", code)
            o.string("message", message)
        case .permission(let mic):
            o.string("mic", mic)
        case .clipped, .silent:
            break
        case .ear(let state, let detail):
            o.string("state", state.rawValue)
            if let detail { o.string("detail", detail) }
        case .heard(let n, let text, let final, let silenceMs):
            o.int("n", n)
            o.string("text", text)
            o.bool("final", final)
            o.int("silenceMs", silenceMs)
        case .speaking(let on):
            o.bool("speaking", on)
        }
        return o.text
    }
}

/// 按顺序拼一个 JSON 对象。
struct JSONObject {
    private var parts: [String] = []

    init(type: String) { string("type", type) }

    mutating func string(_ key: String, _ value: String) { parts.append("\"\(key)\":\"\(JSONText.quote(value))\"") }
    mutating func int(_ key: String, _ value: Int) { parts.append("\"\(key)\":\(value)") }
    mutating func bool(_ key: String, _ value: Bool) { parts.append("\"\(key)\":\(value ? "true" : "false")") }
    mutating func number(_ key: String, _ value: Double) { parts.append("\"\(key)\":\(JSONText.number(value))") }

    var text: String { "{" + parts.joined(separator: ",") + "}" }
}

/// 一行解析不了时的原因。说明里不带原文：play 那一行的内容就是声音，不能进日志。
public enum CommandError: Error, Equatable, Sendable, CustomStringConvertible {
    case notJSON
    case notObject
    case missingType
    case unknownType(String)
    case missingField(String)
    case invalidField(String)
    case badAudio(String)

    public var code: String { "bad_message" }

    public var description: String {
        switch self {
        case .notJSON: "不是 JSON"
        case .notObject: "不是 JSON 对象"
        case .missingType: "缺少 type"
        case .unknownType(let t):
            // 只回显像名字的 type；别的（可能是一大段数据）一个字也不写进日志。
            t.count <= 24 && t.allSatisfy({ $0.isASCII && ($0.isLetter || $0 == "_") }) ? "不认识的 type：\(t)" : "不认识的 type"
        case .missingField(let f): "缺少字段 \(f)"
        case .invalidField(let f): "字段 \(f) 的值不对"
        case .badAudio(let why): "声音数据不对：\(why)"
        }
    }
}

public enum CommandDecoder {
    /// 允许的采样率。约定里只有 16000 和 24000；这里放宽到常见的几种，别的拒绝。
    public static let acceptedRates: Set<Int> = [8000, 16000, 22050, 24000, 32000, 44100, 48000]
    /// 停顿多久算一段结束。比 100 毫秒还短，字和字之间就切开了。
    public static let acceptedEndMs = 100...3000

    public static func decode(line: String) -> Result<HostCommand, CommandError> {
        guard let data = line.data(using: .utf8),
              let any = try? JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed]) else {
            return .failure(.notJSON)
        }
        guard let obj = any as? [String: Any] else { return .failure(.notObject) }
        guard let type = JSONValue.string(obj["type"]) else { return .failure(.missingType) }
        switch type {
        case "start":
            guard let input = JSONValue.int(obj["inputRate"]) else { return .failure(obj["inputRate"] == nil ? .missingField("inputRate") : .invalidField("inputRate")) }
            guard let output = JSONValue.int(obj["outputRate"]) else { return .failure(obj["outputRate"] == nil ? .missingField("outputRate") : .invalidField("outputRate")) }
            guard acceptedRates.contains(input) else { return .failure(.invalidField("inputRate")) }
            guard acceptedRates.contains(output) else { return .failure(.invalidField("outputRate")) }
            var frameMs = 20
            if let raw = obj["frameMs"], !(raw is NSNull) {
                guard let f = JSONValue.int(raw), (5...100).contains(f), (input * f) % 1000 == 0 else { return .failure(.invalidField("frameMs")) }
                frameMs = f
            }
            var ear: EarParams? = nil
            if let raw = obj["ear"], !(raw is NSNull) {
                guard let e = raw as? [String: Any] else { return .failure(.invalidField("ear")) }
                guard let locale = JSONValue.string(e["locale"]), !locale.isEmpty else { return .failure(e["locale"] == nil ? .missingField("ear.locale") : .invalidField("ear.locale")) }
                guard let endMs = JSONValue.int(e["endMs"]) else { return .failure(e["endMs"] == nil ? .missingField("ear.endMs") : .invalidField("ear.endMs")) }
                guard acceptedEndMs.contains(endMs) else { return .failure(.invalidField("ear.endMs")) }
                guard let speaking = flag(e["speaking"], default: false) else { return .failure(.invalidField("ear.speaking")) }
                ear = EarParams(locale: locale, endMs: endMs, speaking: speaking)
            }
            guard let plays = flag(obj["output"], default: true) else { return .failure(.invalidField("output")) }
            return .success(.start(StartParams(inputRate: input, outputRate: output, frameMs: frameMs, ear: ear, output: plays)))
        case "stop":
            return .success(.stop)
        case "play":
            guard let stream = JSONValue.string(obj["stream"]), !stream.isEmpty else { return .failure(obj["stream"] == nil ? .missingField("stream") : .invalidField("stream")) }
            var seq: Int? = nil
            if let raw = obj["seq"], !(raw is NSNull) {
                guard let s = JSONValue.int(raw), s >= 0 else { return .failure(.invalidField("seq")) }
                seq = s
            }
            guard let b64 = JSONValue.string(obj["pcm"]) else { return .failure(obj["pcm"] == nil ? .missingField("pcm") : .invalidField("pcm")) }
            guard let bytes = Data(base64Encoded: b64, options: [.ignoreUnknownCharacters]) else { return .failure(.badAudio("base64 解不开")) }
            // 单数个字节：最后那一个不成采样，丢掉。
            return .success(.play(stream: stream, seq: seq, pcm: PCM.int16(littleEndian: bytes)))
        case "end":
            guard let stream = JSONValue.string(obj["stream"]), !stream.isEmpty else { return .failure(obj["stream"] == nil ? .missingField("stream") : .invalidField("stream")) }
            return .success(.end(stream: stream))
        case "clear":
            let raw = obj["stream"]
            if raw == nil || raw is NSNull { return .success(.clear(stream: nil)) }
            guard let stream = JSONValue.string(raw) else { return .failure(.invalidField("stream")) }
            return .success(.clear(stream: stream.isEmpty ? nil : stream))
        case "mute":
            guard let muted = JSONValue.bool(obj["muted"]) else { return .failure(obj["muted"] == nil ? .missingField("muted") : .invalidField("muted")) }
            return .success(.mute(muted))
        case "gate":
            guard let gated = JSONValue.bool(obj["gated"]) else { return .failure(obj["gated"] == nil ? .missingField("gated") : .invalidField("gated")) }
            return .success(.gate(gated))
        default:
            return .failure(.unknownType(type))
        }
    }

    /// 可以不给的开关：没有、null 时是缺省值，不是布尔时返回 nil。
    private static func flag(_ v: Any?, default missing: Bool) -> Bool? {
        guard let v, !(v is NSNull) else { return missing }
        return JSONValue.bool(v)
    }
}

/// JSONSerialization 给出的值的严格取法：布尔不当数字，数字不当布尔，小数不当整数。
enum JSONValue {
    static func isBool(_ v: Any) -> Bool {
        guard let n = v as? NSNumber else { return false }
        return CFGetTypeID(n) == CFBooleanGetTypeID()
    }

    static func string(_ v: Any?) -> String? { v as? String }

    static func bool(_ v: Any?) -> Bool? {
        guard let v, isBool(v), let n = v as? NSNumber else { return nil }
        return n.boolValue
    }

    static func int(_ v: Any?) -> Int? {
        guard let v, !isBool(v), let n = v as? NSNumber else { return nil }
        let d = n.doubleValue
        guard d.isFinite, d == d.rounded(), abs(d) < 1e15 else { return nil }
        return Int(d)
    }
}

public enum JSONText {
    /// JSON 字符串内容（不含两边的引号）。
    public static func quote(_ s: String) -> String {
        var out = ""
        out.reserveCapacity(s.utf8.count + 2)
        for scalar in s.unicodeScalars {
            switch scalar {
            case "\"": out += "\\\""
            case "\\": out += "\\\\"
            case "\n": out += "\\n"
            case "\r": out += "\\r"
            case "\t": out += "\\t"
            default:
                if scalar.value < 0x20 || scalar.value == 0x2028 || scalar.value == 0x2029 {
                    out += String(format: "\\u%04x", scalar.value)
                } else {
                    out.unicodeScalars.append(scalar)
                }
            }
        }
        return out
    }

    /// 0 到 1 的数，保留三位小数，不出现科学计数法。
    public static func number(_ v: Double) -> String {
        guard v.isFinite else { return "0" }
        let r = (v * 1000).rounded() / 1000
        if r == r.rounded() { return String(Int(r)) }
        return String(format: "%.3f", r).replacingOccurrences(of: #"0+$"#, with: "", options: .regularExpression)
    }
}
