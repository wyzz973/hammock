import CoreGraphics
import Foundation

// 主机与外壳之间的消息，一行一个 JSON。形态以 host/core/contract.mjs 的“外壳”一段为准：
// - 窗口编号一律是十进制字符串；收的时候数字也接受。
// - 坐标都是屏幕点坐标（原点在主屏左上角，向右向下为正，和窗口服务器的窗口位置一致）。
// - 矩形写成 { x, y, w, h }；为了兼容，[x, y, w, h] 也接受。
// 对话（语音前台）的几条消息见 contract.mjs 的“语音前台”一段。它们比任务消息更宽松：
// 不认识的字段忽略；可选字段缺了、类型不对都当作没给；不认识的值（将来新增的状态、错误码）按最接近的意思处理；
// 只有缺了就没法处理的字段（voice_text、voice_intent 的 text）缺席时才丢掉这一行。

// MARK: - 共用的枚举

public enum SessionState: String, Sendable, CaseIterable, Equatable {
    case idle, listening, planning, acting, yielded, stopped
}

/// 指针动作的种类（pointer 的 kind）。双击、右键算点击，滚动算移动；不认识的种类按移动处理，不让整条消息作废。
public enum PointerGesture: String, Sendable, CaseIterable, Equatable {
    case move, click, drag, type

    public init(kind: String) {
        switch kind {
        case "click", "double_click", "right_click", "middle_click": self = .click
        case "drag": self = .drag
        case "type": self = .type
        default: self = .move
        }
    }
}

public enum IntentMode: String, Sendable, CaseIterable, Equatable {
    case act, guide

    public var toggled: IntentMode { self == .act ? .guide : .act }
}

public enum ConfirmDecision: String, Sendable, Equatable {
    case approve, deny
}

/// 我们自己的设置窗口里的一页（open 的 page，docs/dev/product-contract.md 第 6 节）。
public enum SettingsPage: String, Sendable, CaseIterable, Equatable {
    case general, model, voice, access, privacy, about
}

// MARK: - 主机 → 外壳

public struct StateMessage: Sendable, Equatable {
    public var state: SessionState
    /// state 为 yielded 时停下的真实原因（pause.message）：缺权限、模型没回应这类。
    /// 没有它的 yielded 才是用户自己在操作。
    public var pauseMessage: String?
    /// 停下是因为缺系统权限（pause.reason 为 permission）：卡片上的钮换成“打开系统设置”“取消”。
    public var pauseForPermission: Bool
    /// 停下的原因要在我们自己的设置里补（pause.open，例如没有填密钥）：卡片上的钮换成“打开设置”“取消”，打开的是这一页。
    public var pausePage: SettingsPage?
    /// 它在看哪块屏（系统的显示器编号）。
    public var display: UInt32?

    public init(state: SessionState, pauseMessage: String? = nil, pauseForPermission: Bool = false, pausePage: SettingsPage? = nil, display: UInt32? = nil) {
        self.state = state
        self.pauseMessage = pauseMessage
        self.pauseForPermission = pauseForPermission
        self.pausePage = pausePage
        self.display = display
    }
}

/// 它说的话，显示在胶囊下方的气泡里。final 为 false 时是还在往外说的半句。
public struct CaptionMessage: Sendable, Equatable {
    public var text: String
    public var final: Bool
    /// 这句话正在被念出来（对话开着时，语音模型说的话）。照常进气泡。
    public var spoken: Bool

    public init(text: String, final: Bool = true, spoken: Bool = false) {
        self.text = text
        self.final = final
        self.spoken = spoken
    }
}

// MARK: 对话

/// 对话的状态（voice 消息的 state，contract 的 VOICE_STATES）。
public enum VoiceState: String, Sendable, CaseIterable, Equatable {
    /// 没开。
    case off
    /// 正在接通（含等用户回答系统的麦克风授权，也含中途断了在重新接）。
    case connecting
    /// 开着。
    case live
    /// 刚结束（带 reason；reason 为 error 时带 error）。之后主机不再另发 off。
    case ended
}

/// 对话为什么结束。limit 是满 30 分钟自动停止，不是出错。
public enum VoiceEndReason: String, Sendable, CaseIterable, Equatable {
    case user, agent, idle, limit, error
}

/// 它看不看得到你的屏幕（voice 消息的 screen）。
public enum VoiceScreen: String, Sendable, CaseIterable, Equatable {
    /// 这个语音模型看不了屏幕（或者设置里没打开）：不画屏幕钮。
    case unavailable
    /// 能看，但现在没给它看。
    case off
    /// 它在看：屏幕上必须有看得见的标记（屏幕钮薄荷色，屏幕四边一圈很淡的流光）。
    case on
    /// 能看、也打开了，但因为隐私规则暂时没在发画面（你在输密码、列出的应用在最前面）。
    case paused
}

/// 对话出错的原因（voice 消息的 error.code）。不认识的码收成 other，按“语音连接失败”处理。
public enum VoiceErrorCode: Sendable, Equatable {
    case micDenied, micUnavailable, connect, dropped, audio
    /// 接的那一家怎么了。和设置命令用的是同一套代号（docs/dev/product-contract.md 第 4 节）。
    case noKey, badKey, noMoney, region, noAccess, noModel, busy, offline, certificate, down
    /// 本机识别开不了：没装语音组件、这台电脑不支持。
    case earMissing, earUnsupported
    case other(String)

    public init(raw: String) {
        switch raw {
        case "mic_denied": self = .micDenied
        case "mic_unavailable": self = .micUnavailable
        case "connect": self = .connect
        case "dropped": self = .dropped
        case "audio": self = .audio
        case "no_key": self = .noKey
        case "bad_key": self = .badKey
        case "no_money": self = .noMoney
        case "region": self = .region
        case "no_access": self = .noAccess
        case "no_model": self = .noModel
        case "busy": self = .busy
        case "offline": self = .offline
        case "certificate": self = .certificate
        case "down": self = .down
        case "ear_missing": self = .earMissing
        case "ear_unsupported": self = .earUnsupported
        default: self = .other(raw)
        }
    }

    public var rawValue: String {
        switch self {
        case .micDenied: "mic_denied"
        case .micUnavailable: "mic_unavailable"
        case .connect: "connect"
        case .dropped: "dropped"
        case .audio: "audio"
        case .noKey: "no_key"
        case .badKey: "bad_key"
        case .noMoney: "no_money"
        case .region: "region"
        case .noAccess: "no_access"
        case .noModel: "no_model"
        case .busy: "busy"
        case .offline: "offline"
        case .certificate: "certificate"
        case .down: "down"
        case .earMissing: "ear_missing"
        case .earUnsupported: "ear_unsupported"
        case .other(let raw): raw
        }
    }

    /// 麦克风那一边的问题（用不了麦克风）。
    public var isMicrophone: Bool {
        switch self {
        case .micDenied, .micUnavailable, .audio: true
        default: false
        }
    }
}

public struct VoiceError: Sendable, Equatable {
    public var code: VoiceErrorCode
    /// 给日志看的说明，不上屏（可能带技术词）。
    public var message: String?
    /// 在我们自己的设置里能补好，去哪一页（error.open）：卡片上的“重试”换成“打开设置”。
    public var page: SettingsPage?

    public init(code: VoiceErrorCode, message: String? = nil, page: SettingsPage? = nil) {
        self.code = code
        self.message = message
        self.page = page
    }
}

/// 主机报告的对话状态。每个字段都可能缺：缺了就是这一条没说（available、muted、screen 沿用上一次的值）。
public struct VoiceMessage: Sendable, Equatable {
    /// 配置了语音档案：外壳据此决定画不画麦克风钮。
    public var available: Bool?
    public var state: VoiceState?
    public var muted: Bool?
    /// 暂时不听（没有回声消除、它正在说话）。
    public var gated: Bool?
    /// 它看不看得到你的屏幕。
    public var screen: VoiceScreen?
    /// 你让它别出声：它照样听、照样做，要说的只写在气泡里。没写就是没有。
    public var quiet: Bool?
    /// 本机听写、不出声：一直在听，要说的都写在气泡里。没有停嘴，也没有它的声音。没写就是没说。
    public var local: Bool?
    public var reason: VoiceEndReason?
    public var error: VoiceError?

    public init(available: Bool? = nil, state: VoiceState? = nil, muted: Bool? = nil, gated: Bool? = nil, screen: VoiceScreen? = nil,
                quiet: Bool? = nil, local: Bool? = nil, reason: VoiceEndReason? = nil, error: VoiceError? = nil) {
        self.available = available
        self.state = state
        self.muted = muted
        self.gated = gated
        self.screen = screen
        self.quiet = quiet
        self.local = local
        self.reason = reason
        self.error = error
    }
}

/// 状态条上那句“正在……”。
public struct StepMessage: Sendable, Equatable {
    public var title: String

    public init(title: String) {
        self.title = title
    }
}

/// 它要动用户的真鼠标了：外壳不另画一只，让光跟着它。
public struct PointerMessage: Sendable, Equatable {
    /// 屏幕点坐标。
    public var point: CGPoint
    public var gesture: PointerGesture
    /// 目标控件，屏幕点坐标。
    public var rect: CGRect?
    /// 走到那里要多少毫秒。
    public var ms: Int?

    public init(point: CGPoint, gesture: PointerGesture, rect: CGRect? = nil, ms: Int? = nil) {
        self.point = point
        self.gesture = gesture
        self.rect = rect
        self.ms = ms
    }
}

public struct ConfirmMessage: Sendable, Equatable {
    public var id: String
    public var title: String
    /// 为什么要先问你（确认卡的第二句）。
    public var reason: String?
    public var facts: [ConfirmFact]
    /// 主按钮写动作本身（“发送”），次按钮是“取消”。
    public var primary: String?
    public var secondary: String?
    public var timeoutMs: Int

    public static let defaultTimeoutMs = 30_000

    public init(id: String, title: String, reason: String? = nil, facts: [ConfirmFact] = [], primary: String? = nil, secondary: String? = nil,
                timeoutMs: Int = ConfirmMessage.defaultTimeoutMs) {
        self.id = id
        self.title = title
        self.reason = reason
        self.facts = facts
        self.primary = primary
        self.secondary = secondary
        self.timeoutMs = timeoutMs
    }
}

public struct DoneMessage: Sendable, Equatable {
    public var summary: String
    /// 话已经用字幕说过了，或者没什么要说的：只打一个轻的勾。
    public var quiet: Bool

    public init(summary: String, quiet: Bool = false) {
        self.summary = summary
        self.quiet = quiet
    }
}

/// 做不到：说看到了什么、接下来会怎样。
public struct FailMessage: Sendable, Equatable {
    public var message: String

    public init(message: String) {
        self.message = message
    }
}

// MARK: 在屏幕上画

/// 画什么（ink 的 shape）。前四种用 rect，箭头和手绘的线用 points。
public enum InkShape: String, Sendable, CaseIterable, Equatable {
    case circle, underline, mark, box, arrow, path

    public var usesPoints: Bool { self == .arrow || self == .path }
}

/// 墨的颜色（tone）：冷色、暖色、荧光笔的柠檬黄。
public enum InkTone: String, Sendable, CaseIterable, Equatable {
    case cool, warm, lemon
}

/// 一笔。坐标是屏幕点坐标（副屏可以是负数）。
public struct InkMessage: Sendable, Equatable {
    public var id: String
    public var shape: InkShape
    public var rect: CGRect?
    public var points: [CGPoint]
    /// 跟着它的小标签。
    public var text: String?
    /// 没写时按画的东西定（InkMessage.color）。
    public var tone: InkTone?
    /// 多久之后自己化掉；没写按缺省，0 是一直留着。
    public var ttlMs: Int?

    public init(id: String, shape: InkShape, rect: CGRect? = nil, points: [CGPoint] = [], text: String? = nil, tone: InkTone? = nil, ttlMs: Int? = nil) {
        self.id = id
        self.shape = shape
        self.rect = rect
        self.points = points
        self.text = text
        self.tone = tone
        self.ttlMs = ttlMs
    }
}

/// 只有一张标签。
public struct LabelMessage: Sendable, Equatable {
    public var id: String
    /// 它指着的那个点：标签贴在上面。
    public var point: CGPoint
    public var text: String
    public var tone: InkTone?
    public var ttlMs: Int?
    /// 它指着的那个东西占多大。给了就保证不盖住它。
    public var rect: CGRect?

    public init(id: String, point: CGPoint, text: String, tone: InkTone? = nil, ttlMs: Int? = nil, rect: CGRect? = nil) {
        self.id = id
        self.point = point
        self.text = text
        self.tone = tone
        self.ttlMs = ttlMs
        self.rect = rect
    }
}

/// 设置窗口改了外壳管的几样（prefs）：当场换上，外壳自己存。
/// 外面那层 nil 是没提到，不动；里面那层 nil 是恢复缺省。
public struct PrefsMessage: Sendable, Equatable {
    /// 召唤键，写法和 shell.json 里的一样（"ctrl+shift+space"）。
    public var hotkey: String??
    /// 少一点动画；缺省是跟着系统的“减少动态效果”走。
    public var reduceMotion: Bool??

    public init(hotkey: String?? = nil, reduceMotion: Bool?? = nil) {
        self.hotkey = hotkey
        self.reduceMotion = reduceMotion
    }
}

public enum InboundMessage: Sendable, Equatable {
    case state(StateMessage)
    case caption(CaptionMessage)
    case step(StepMessage)
    case pointer(PointerMessage)
    case confirm(ConfirmMessage)
    case confirmClear(id: String)
    case done(DoneMessage)
    case fail(FailMessage)
    /// 对话的状态。
    case voice(VoiceMessage)
    /// 你的音量和它的音量，0 到 1。只驱动光珠和音量弧的动画，不进状态机。
    case voiceLevel(input: Double, output: Double)
    /// 你正在说的话（这一句的累计文本；final 之后下一句从头开始）。turnId 是这一句的编号，可以没有。
    case voiceText(text: String, final: Bool, turnId: String? = nil)
    /// 你说的这句话已经交给会话：当作刚提交的那句话。带 turnId 的是边听边做；final 为 false 时你还在说，
    /// 交的是已经说完的那几段（每多说完一段再来一条，文字每次给全的）。
    case voiceIntent(text: String, mode: IntentMode, turnId: String? = nil, final: Bool = true)
    /// 在屏幕上画一笔。
    case ink(InkMessage)
    /// 在屏幕上贴一张标签。
    case label(LabelMessage)
    /// 擦掉这几个；nil 是全擦掉。
    case inkClear(ids: [String]?)
    /// 设置窗口改了召唤键、动画。
    case prefs(PrefsMessage)
    /// 菜单栏里点了“隐藏胶囊”“显示胶囊”，或者又打开了一次应用。
    case capsule(hidden: Bool)

    public var typeName: String {
        switch self {
        case .state: "state"
        case .caption: "caption"
        case .step: "step"
        case .pointer: "pointer"
        case .confirm: "confirm"
        case .confirmClear: "confirm_clear"
        case .done: "done"
        case .fail: "fail"
        case .voice: "voice"
        case .voiceLevel: "voice_level"
        case .voiceText: "voice_text"
        case .voiceIntent: "voice_intent"
        case .ink: "ink"
        case .label: "label"
        case .inkClear: "ink_clear"
        case .prefs: "prefs"
        case .capsule: "capsule"
        }
    }
}

public enum MessageError: Error, Equatable, CustomStringConvertible {
    case notJSON
    case notObject
    case missingType
    case unknownType(String)
    case missingField(String)
    case invalidField(String)

    public var description: String {
        switch self {
        case .notJSON: "不是一行合法的 JSON"
        case .notObject: "消息必须是 JSON 对象"
        case .missingType: "消息缺少 type"
        case .unknownType(let t): "未知的消息类型：\(t)"
        case .missingField(let f): "缺少字段：\(f)"
        case .invalidField(let f): "字段格式不对：\(f)"
        }
    }
}

// MARK: - 解析

public enum InboundParser {
    public static func parse(line: String) -> Result<InboundMessage, MessageError> {
        guard let value = JSONValue.parse(line) else { return .failure(.notJSON) }
        return parse(value)
    }

    public static func parse(_ value: JSONValue) -> Result<InboundMessage, MessageError> {
        do {
            return .success(try decode(value))
        } catch let error as MessageError {
            return .failure(error)
        } catch {
            return .failure(.notJSON)
        }
    }

    static func decode(_ value: JSONValue) throws -> InboundMessage {
        guard let fields = value.objectValue else { throw MessageError.notObject }
        guard let type = fields["type"]?.stringValue else { throw MessageError.missingType }
        switch type {
        case "state":
            guard let raw = fields["state"]?.stringValue else { throw MessageError.missingField("state") }
            guard let state = SessionState(rawValue: raw) else { throw MessageError.invalidField("state") }
            var message = StateMessage(state: state)
            // 停下的原因只在 yielded 时有意义；形态不对就当没给（显示缺省的那句），不让整条状态作废。
            if state == .yielded, let pause = fields["pause"], !pause.isNull {
                message.pauseMessage = nonEmpty(pause["message"]?.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines))
                // 没有话就画不出卡片，也就没有那两个钮。
                message.pauseForPermission = message.pauseMessage != nil && pause["reason"]?.stringValue == "permission"
                message.pausePage = message.pauseMessage == nil ? nil : settingsPage(pause["open"])
            }
            message.display = number(fields["display"])
            return .state(message)

        case "caption":
            guard let text = fields["text"]?.stringValue else { throw MessageError.missingField("text") }
            let final = try optionalBool(fields["final"], "final") ?? true
            // spoken 是新字段：写错了也不丢这句话。
            return .caption(CaptionMessage(text: text, final: final, spoken: fields["spoken"]?.boolValue ?? false))

        case "step":
            guard let title = fields["title"]?.stringValue else { throw MessageError.missingField("title") }
            return .step(StepMessage(title: title))

        case "pointer":
            guard let x = fields["x"]?.numberValue, x.isFinite else { throw MessageError.missingField("x") }
            guard let y = fields["y"]?.numberValue, y.isFinite else { throw MessageError.missingField("y") }
            guard let kind = fields["kind"]?.stringValue else { throw MessageError.missingField("kind") }
            var message = PointerMessage(point: CGPoint(x: x, y: y), gesture: PointerGesture(kind: kind))
            message.ms = fields["ms"].flatMap(integer).flatMap { $0 >= 0 ? $0 : nil }
            if let r = fields["rect"], !r.isNull {
                guard let parsed = rect(r) else { throw MessageError.invalidField("rect") }
                message.rect = parsed
            }
            return .pointer(message)

        case "confirm":
            guard let id = idString(fields["id"]) else { throw MessageError.missingField("id") }
            guard let title = fields["title"]?.stringValue else { throw MessageError.missingField("title") }
            var message = ConfirmMessage(id: id, title: title)
            message.reason = nonEmpty(fields["reason"]?.stringValue)
            if let list = fields["facts"], !list.isNull {
                guard let items = list.arrayValue else { throw MessageError.invalidField("facts") }
                message.facts = try items.map { item in
                    guard let value = item["value"]?.stringValue else { throw MessageError.invalidField("facts") }
                    return ConfirmFact(label: nonEmpty(item["label"]?.stringValue), value: value)
                }
            }
            message.primary = nonEmpty(fields["primary"]?.stringValue)
            message.secondary = nonEmpty(fields["secondary"]?.stringValue)
            if let timeout = fields["timeoutMs"], !timeout.isNull {
                guard let ms = integer(timeout), ms > 0 else { throw MessageError.invalidField("timeoutMs") }
                message.timeoutMs = ms
            }
            return .confirm(message)

        case "confirm_clear":
            guard let id = idString(fields["id"]) else { throw MessageError.missingField("id") }
            return .confirmClear(id: id)

        case "done":
            // 没有话要说的完成可以不写 summary。
            if let summary = fields["summary"], !summary.isNull, summary.stringValue == nil { throw MessageError.invalidField("summary") }
            let summary = fields["summary"]?.stringValue ?? ""
            // quiet 写错了也不丢这条结果。
            return .done(DoneMessage(summary: summary, quiet: fields["quiet"]?.boolValue ?? false))

        case "fail":
            guard let text = fields["message"]?.stringValue, !text.trimmingCharacters(in: .whitespaces).isEmpty else {
                throw MessageError.missingField("message")
            }
            return .fail(FailMessage(message: text))

        case "voice":
            var message = VoiceMessage()
            message.available = fields["available"]?.boolValue
            // 不认识的状态和原因当作没说，不让整条消息作废（available 照样生效）。
            message.state = fields["state"]?.stringValue.flatMap(VoiceState.init(rawValue:))
            message.muted = fields["muted"]?.boolValue
            message.gated = fields["gated"]?.boolValue
            message.screen = fields["screen"]?.stringValue.flatMap(VoiceScreen.init(rawValue:))
            message.quiet = fields["quiet"]?.boolValue
            message.local = fields["local"]?.boolValue
            message.reason = fields["reason"]?.stringValue.flatMap(VoiceEndReason.init(rawValue:))
            if let error = fields["error"], error.objectValue != nil {
                message.error = VoiceError(code: VoiceErrorCode(raw: error["code"]?.stringValue ?? ""), message: nonEmpty(error["message"]?.stringValue),
                                           page: settingsPage(error["open"]))
            } else if let code = fields["error"]?.stringValue {
                // 兜底：error 直接写成了码。
                message.error = VoiceError(code: VoiceErrorCode(raw: code))
            }
            return .voice(message)

        case "voice_level":
            return .voiceLevel(input: level(fields["input"]), output: level(fields["output"]))

        case "voice_text":
            guard let text = fields["text"]?.stringValue else { throw MessageError.missingField("text") }
            // 没说定没定稿就当还在说：当成定稿的话，下一次更新会被当成新的一句。
            return .voiceText(text: text, final: fields["final"]?.boolValue ?? false, turnId: idString(fields["turnId"]))

        case "voice_intent":
            guard let text = fields["text"]?.stringValue else { throw MessageError.missingField("text") }
            return .voiceIntent(text: text, mode: fields["mode"]?.stringValue.flatMap(IntentMode.init(rawValue:)) ?? .act,
                                turnId: idString(fields["turnId"]), final: fields["final"]?.boolValue ?? true)

        case "ink":
            guard let id = idString(fields["id"]) else { throw MessageError.missingField("id") }
            guard let raw = fields["shape"]?.stringValue else { throw MessageError.missingField("shape") }
            guard let shape = InkShape(rawValue: raw) else { throw MessageError.invalidField("shape") }
            var message = InkMessage(id: id, shape: shape)
            if shape.usesPoints {
                guard let list = fields["points"], !list.isNull else { throw MessageError.missingField("points") }
                // 一个点指不出方向，也连不成线。
                guard let points = list.arrayValue?.map(point), points.count >= 2, !points.contains(nil) else { throw MessageError.invalidField("points") }
                message.points = points.compactMap { $0 }
            } else {
                guard let r = fields["rect"], !r.isNull else { throw MessageError.missingField("rect") }
                guard let parsed = rect(r) else { throw MessageError.invalidField("rect") }
                message.rect = parsed
            }
            message.text = nonEmpty(fields["text"]?.stringValue)
            message.tone = fields["tone"]?.stringValue.flatMap(InkTone.init(rawValue:))
            message.ttlMs = lifetime(fields["ttlMs"])
            return .ink(message)

        case "label":
            guard let id = idString(fields["id"]) else { throw MessageError.missingField("id") }
            guard let x = fields["x"]?.numberValue, x.isFinite else { throw MessageError.missingField("x") }
            guard let y = fields["y"]?.numberValue, y.isFinite else { throw MessageError.missingField("y") }
            guard let text = nonEmpty(fields["text"]?.stringValue) else { throw MessageError.missingField("text") }
            return .label(LabelMessage(id: id, point: CGPoint(x: x, y: y), text: text,
                                       tone: fields["tone"]?.stringValue.flatMap(InkTone.init(rawValue:)), ttlMs: lifetime(fields["ttlMs"]),
                                       rect: fields["rect"].flatMap(rect)))

        case "ink_clear":
            guard let value = fields["ids"], !value.isNull else { return .inkClear(ids: nil) }
            if let single = idString(value) { return .inkClear(ids: [single]) }
            // 写坏了不能当成“没给”：没给是全擦掉。
            guard let ids = value.arrayValue?.map(idString), !ids.contains(nil) else { throw MessageError.invalidField("ids") }
            return .inkClear(ids: ids.compactMap { $0 })

        case "prefs":
            // 没写和写了 null 是两回事：没写的不动，null 是恢复缺省。类型不对的当没写，别的照收。
            var message = PrefsMessage()
            if let hotkey = fields["hotkey"], hotkey.isNull || hotkey.stringValue != nil { message.hotkey = .some(hotkey.stringValue) }
            if let reduce = fields["reduceMotion"], reduce.isNull || reduce.boolValue != nil { message.reduceMotion = .some(reduce.boolValue) }
            return .prefs(message)

        case "capsule":
            guard let hidden = fields["hidden"]?.boolValue else { throw MessageError.missingField("hidden") }
            return .capsule(hidden: hidden)

        default:
            throw MessageError.unknownType(type)
        }
    }

    /// 音量：0 到 1；缺了、不是数、不是有限数都按 0。
    static func level(_ value: JSONValue?) -> Double {
        guard let n = value?.numberValue, n.isFinite else { return 0 }
        return min(1, max(0, n))
    }

    // MARK: 字段工具

    /// 设置窗口的哪一页；不认识的当没写，那张卡就按没有这个按钮的样子出。
    static func settingsPage(_ value: JSONValue?) -> SettingsPage? {
        value?.stringValue.flatMap(SettingsPage.init(rawValue:))
    }

    /// 系统给的编号（显示器、窗口）：只含数字的字符串，或者非负整数。
    static func number(_ value: JSONValue?) -> UInt32? {
        switch value {
        case .number(let n)?:
            guard n.isFinite, n >= 0, n == n.rounded(), n <= Double(UInt32.max) else { return nil }
            return UInt32(n)
        case .string(let s)?:
            let trimmed = s.trimmingCharacters(in: .whitespaces)
            guard !trimmed.isEmpty, trimmed.allSatisfy(\.isASCII), trimmed.allSatisfy(\.isNumber) else { return nil }
            return UInt32(trimmed)
        default:
            return nil
        }
    }

    static func optionalBool(_ value: JSONValue?, _ name: String) throws -> Bool? {
        guard let value, !value.isNull else { return nil }
        guard let b = value.boolValue else { throw MessageError.invalidField(name) }
        return b
    }

    static func integer(_ value: JSONValue) -> Int? {
        guard let n = value.numberValue, n.isFinite, n == n.rounded(), abs(n) < 1e15 else { return nil }
        return Int(n)
    }

    static func nonEmpty(_ s: String?) -> String? {
        guard let s, !s.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
        return s
    }

    /// id 一般是字符串；数字也收下，转成字符串。
    static func idString(_ value: JSONValue?) -> String? {
        switch value {
        case .string(let s)? where !s.isEmpty: return s
        case .number(let n)? where n.isFinite: return JSONValue.format(n)
        default: return nil
        }
    }

    static func numbers(_ value: JSONValue, count: Int) -> [Double]? {
        guard let items = value.arrayValue, items.count == count else { return nil }
        let numbers = items.compactMap(\.numberValue)
        guard numbers.count == count, numbers.allSatisfy(\.isFinite) else { return nil }
        return numbers
    }

    /// 一个点：{ x, y }，或者 [x, y]。
    static func point(_ value: JSONValue) -> CGPoint? {
        if value.objectValue != nil {
            guard let x = value["x"]?.numberValue, let y = value["y"]?.numberValue, x.isFinite, y.isFinite else { return nil }
            return CGPoint(x: x, y: y)
        }
        return numbers(value, count: 2).map { CGPoint(x: $0[0], y: $0[1]) }
    }

    /// 留多少毫秒：非负整数；写错了当没给。
    static func lifetime(_ value: JSONValue?) -> Int? {
        value.flatMap(integer).flatMap { $0 >= 0 ? $0 : nil }
    }

    /// 矩形：{ x, y, w, h }，或者 [x, y, w, h]。宽高不能是负数。
    static func rect(_ value: JSONValue) -> CGRect? {
        var n: [Double]?
        if value.objectValue != nil {
            let parts = ["x", "y", "w", "h"].compactMap { value[$0]?.numberValue }
            if parts.count == 4, parts.allSatisfy(\.isFinite) { n = parts }
        } else {
            n = numbers(value, count: 4)
        }
        guard let n, n[2] >= 0, n[3] >= 0 else { return nil }
        return CGRect(x: n[0], y: n[1], width: n[2], height: n[3])
    }
}

// MARK: - 外壳 → 主机

/// 外壳对对话的操作（voice 消息的 action）。
public enum VoiceAction: String, Sendable, CaseIterable, Equatable {
    case start, stop, mute, unmute
    /// 给它看屏幕、不给它看。
    case screenOn = "screen_on"
    case screenOff = "screen_off"
    /// 让它安静、让它说话（点光珠）。
    case quietOn = "quiet_on"
    case quietOff = "quiet_off"
}

public enum OutboundMessage: Sendable, Equatable {
    case hello(pid: Int32, windowIds: [UInt32])
    case summon
    case intent(text: String, final: Bool, mode: IntentMode)
    case confirmResult(id: String, decision: ConfirmDecision)
    /// 让出后点“继续”。
    case resume
    /// 点了停止（或让出时的“结束”）。
    case stop
    /// 聆听时按 esc 或关掉输入条，而且没有事在做。
    case cancel
    /// 做不到卡片上的“关闭”。
    case dismiss
    /// 缺系统权限的卡片上点了“打开系统设置”：主机打开缺的那一项，并指给你看怎么开。
    case openSettings
    /// 打开我们自己的设置窗口：卡片上的“打开设置”、菜单里的“更换模型…”停在写明的那一页；菜单里的“设置…”不写，停在上次那一页。
    case open(SettingsPage?)
    /// 开始、结束对话，静音、取消静音。
    case voice(VoiceAction)
    /// 胶囊藏起来了、又出来了。藏着的时候主机不能开着麦克风，出来时照藏之前的样子接着听。
    case capsule(hidden: Bool)
    /// 菜单里点了“退出”。手上有事的，前面已经先发了 stop。
    case quit

    static func window(_ id: UInt32) -> JSONValue { .string(String(id)) }

    public var json: JSONValue {
        switch self {
        case .hello(let pid, let ids):
            return .object([
                "type": .string("hello"),
                "pid": .number(Double(pid)),
                "windowIds": .array(Array(Set(ids)).sorted().map(Self.window)),
            ])
        case .summon:
            return .object(["type": .string("summon")])
        case .intent(let text, let final, let mode):
            return .object([
                "type": .string("intent"),
                "text": .string(text),
                "final": .bool(final),
                "source": .string("text"),
                "mode": .string(mode.rawValue),
            ])
        case .confirmResult(let id, let decision):
            return .object([
                "type": .string("confirm_result"),
                "id": .string(id),
                "decision": .string(decision.rawValue),
            ])
        case .resume:
            return .object(["type": .string("resume")])
        case .stop:
            return .object(["type": .string("stop"), "source": .string("button")])
        case .cancel:
            return .object(["type": .string("cancel")])
        case .dismiss:
            return .object(["type": .string("dismiss")])
        case .openSettings:
            return .object(["type": .string("open_settings")])
        case .open(let page):
            var fields: [String: JSONValue] = ["type": .string("open")]
            if let page { fields["page"] = .string(page.rawValue) }
            return .object(fields)
        case .voice(let action):
            return .object(["type": .string("voice"), "action": .string(action.rawValue)])
        case .capsule(let hidden):
            return .object(["type": .string("capsule"), "hidden": .bool(hidden)])
        case .quit:
            return .object(["type": .string("quit")])
        }
    }

    /// 一行 JSON，不带换行符。
    public var line: String { json.serialized() }

    public var typeName: String { json["type"]?.stringValue ?? "?" }
}
