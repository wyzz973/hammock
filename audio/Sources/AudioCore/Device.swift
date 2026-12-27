import Foundation

// 设备层的接口。两种实现在 HammockAudio 里：SystemAudioDevice（真设备）和 FileAudioDevice（文件）。
// 选哪条通路、失败了怎么退、看门狗、设备变了怎么办，这些决定都在 Controller 里，设备只管“按要求打开”。

/// 打开哪条通路。
public enum DevicePath: String, Sendable {
    /// 带语音处理（回声消除）的输入输出：收音和播放走同一个语音处理单元，回声消除才拿得到参考信号。
    case voiceProcessing
    /// 普通通路：没有回声消除。输入输出可以是不同的设备。
    case plain
    /// 只开麦克风（start 的 output 为 false）：没有语音处理，不碰扬声器，不取 speaker 环里的采样。
    case inputOnly
}

/// 不打开设备就能看到的情况。
public struct DeviceProbe: Equatable, Sendable {
    public var hasInput: Bool
    public var route: Route
    /// 判断“设备换了没有”用：输入、输出设备和数据源拼成的字符串。
    public var fingerprint: String
    /// 只看麦克风的那一份：只收不放时换扬声器不相干。
    public var inputFingerprint: String
    public var detail: String?

    public init(hasInput: Bool, route: Route, fingerprint: String, input: String? = nil, detail: String? = nil) {
        self.hasInput = hasInput
        self.route = route
        self.fingerprint = fingerprint
        inputFingerprint = input ?? fingerprint
        self.detail = detail
    }
}

/// 打开之后的情况。
public struct OpenedDevice: Equatable, Sendable {
    public var path: DevicePath
    /// 回调里麦克风采样的采样率、扬声器要的采样率（单声道浮点）。只开麦克风时后一个没有用处，填个正数就行。
    public var inputRate: Int
    public var outputRate: Int
    /// 回声消除是不是真的在工作。
    public var aec: Bool
    /// 时钟是不是硬件在走：是的话打开后一段时间没有麦克风数据就算失败。尽快跑的文件设备没有时钟。
    public var watchdog: Bool
    public var detail: String?

    public init(path: DevicePath, inputRate: Int, outputRate: Int, aec: Bool, watchdog: Bool, detail: String? = nil) {
        self.path = path
        self.inputRate = inputRate
        self.outputRate = outputRate
        self.aec = aec
        self.watchdog = watchdog
        self.detail = detail
    }
}

public struct DeviceError: Error, Equatable, Sendable, CustomStringConvertible {
    /// Core Audio 的错误码（OSStatus），没有时是 0。
    public var code: Int32
    public var message: String
    /// 打不开的原因如果意味着“没有麦克风”，填 unavailable。
    public var mic: MicState

    public init(code: Int32 = 0, message: String, mic: MicState = .error) {
        self.code = code
        self.message = message
        self.mic = mic
    }

    public var description: String { code == 0 ? message : "\(message)（\(code)）" }
}

public protocol AudioDevice: AnyObject {
    func probe() -> DeviceProbe
    /// 按要求打开并开始回调：麦克风采样写进 io 的 mic 环，扬声器从 speaker 环取。
    func open(path: DevicePath, io: DeviceIO) throws(DeviceError) -> OpenedDevice
    /// 停止回调并释放设备。返回之后不会再有回调碰 io。重复调用无害。
    func close()
    /// 设备变化时调用（任意线程）。由主循环设置。
    var onChange: (@Sendable () -> Void)? { get set }
}

public enum MicAuthorization: String, Sendable {
    case authorized, notDetermined, denied, restricted
}

public protocol MicAuthorizer: AnyObject {
    /// 只读，不弹窗。
    func status() -> MicAuthorization
    /// 还没问过时请求授权：系统会弹出标准的询问。completion 可能在任意线程调用。
    func request(_ completion: @escaping @Sendable (Bool) -> Void)
}

/// 什么时候用语音处理。只收不放时不看它：一律只开麦克风。
public enum VoiceProcessingPolicy: String, Sendable, CaseIterable {
    /// 声音从扬声器（或者看不出来的设备）出来时用；耳机和蓝牙不用：
    /// 戴耳机没有回声；蓝牙耳机自己会消回声，再叠一层系统的语音处理容易把声音压哑。
    case auto
    case on
    case off

    public func path(for route: Route) -> DevicePath {
        switch self {
        case .on: .voiceProcessing
        case .off: .plain
        case .auto: (route == .headphones || route == .bluetooth) ? .plain : .voiceProcessing
        }
    }
}
