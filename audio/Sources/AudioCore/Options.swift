import Foundation

/// 文件设备用来模拟麦克风授权的几种情况（真设备不看这个）。
public enum SimulatedMic: String, Sendable, CaseIterable {
    case granted
    case denied
    case restricted
    case askGrant = "ask-grant"
    case askDeny = "ask-deny"
}

/// 命令行参数。
public struct Options: Equatable, Sendable {
    public enum Mode: Equatable, Sendable {
        case run
        case identityCheck
        case help
        case version
    }

    public var mode: Mode = .run
    public var verbose = false
    public var stats = false
    public var outputLeadMs: Double = 25

    // 真设备
    public var voiceProcessing: VoiceProcessingPolicy = .auto
    public var vpioRate = 44_100
    public var agc = false

    // 文件设备
    public var fileDevice = false
    public var inputFile: String?
    public var inputRate = 16_000
    public var outputFile: String?
    public var deviceRate = 48_000
    public var fast = false
    public var quantumMs = 10
    public var route: Route = .speaker
    public var simulateAEC = false
    public var simulateMic: SimulatedMic = .granted

    public init() {}

    /// 给了任何一个文件参数就用文件设备。
    public var useFileDevice: Bool { fileDevice || inputFile != nil || outputFile != nil }

    public struct Problem: Error, Equatable, CustomStringConvertible {
        public var description: String
    }

    public static func parse(_ arguments: [String]) -> Result<Options, Problem> {
        var o = Options()
        var args = arguments.dropFirst().makeIterator()
        var fileOnly: [String] = []
        func value(_ flag: String) -> Result<String, Problem> {
            guard let v = args.next() else { return .failure(Problem(description: "\(flag) 后面缺值")) }
            return .success(v)
        }
        func int(_ flag: String, _ range: ClosedRange<Int>) -> Result<Int, Problem> {
            value(flag).flatMap { v in
                guard let n = Int(v), range.contains(n) else { return .failure(Problem(description: "\(flag) 的值不对：\(v)")) }
                return .success(n)
            }
        }
        while let arg = args.next() {
            switch arg {
            case "-h", "--help": o.mode = .help
            case "--version": o.mode = .version
            case "--identity-check": o.mode = .identityCheck
            case "-v", "--verbose": o.verbose = true
            case "--stats": o.stats = true
            case "--output-lead-ms":
                switch int(arg, 5...500) { case .success(let n): o.outputLeadMs = Double(n); case .failure(let p): return .failure(p) }
            case "--voice-processing":
                switch value(arg) {
                case .success(let v):
                    guard let p = VoiceProcessingPolicy(rawValue: v) else { return .failure(Problem(description: "--voice-processing 只能是 auto、on、off")) }
                    o.voiceProcessing = p
                case .failure(let p): return .failure(p)
                }
            case "--vpio-rate":
                switch int(arg, 8000...192_000) { case .success(let n): o.vpioRate = n; case .failure(let p): return .failure(p) }
            case "--agc": o.agc = true
            case "--file-device": o.fileDevice = true
            case "--input-file":
                switch value(arg) { case .success(let v): o.inputFile = v; case .failure(let p): return .failure(p) }
            case "--input-rate":
                fileOnly.append(arg)
                switch int(arg, 8000...192_000) { case .success(let n): o.inputRate = n; case .failure(let p): return .failure(p) }
            case "--output-file":
                switch value(arg) { case .success(let v): o.outputFile = v; case .failure(let p): return .failure(p) }
            case "--device-rate":
                fileOnly.append(arg)
                switch int(arg, 8000...192_000) { case .success(let n): o.deviceRate = n; case .failure(let p): return .failure(p) }
            case "--fast": fileOnly.append(arg); o.fast = true
            case "--quantum-ms":
                fileOnly.append(arg)
                switch int(arg, 1...100) { case .success(let n): o.quantumMs = n; case .failure(let p): return .failure(p) }
            case "--route":
                fileOnly.append(arg)
                switch value(arg) {
                case .success(let v):
                    guard let r = Route(rawValue: v) else { return .failure(Problem(description: "--route 只能是 speaker、headphones、bluetooth、unknown")) }
                    o.route = r
                case .failure(let p): return .failure(p)
                }
            case "--simulate-aec": fileOnly.append(arg); o.simulateAEC = true
            case "--simulate-mic":
                fileOnly.append(arg)
                switch value(arg) {
                case .success(let v):
                    guard let m = SimulatedMic(rawValue: v) else { return .failure(Problem(description: "--simulate-mic 只能是 \(SimulatedMic.allCases.map(\.rawValue).joined(separator: "、"))")) }
                    o.simulateMic = m
                case .failure(let p): return .failure(p)
                }
            default:
                return .failure(Problem(description: "不认识的参数：\(arg)"))
            }
        }
        if !o.useFileDevice, let flag = fileOnly.first {
            return .failure(Problem(description: "\(flag) 只能和文件设备一起用（--input-file、--output-file 或 --file-device）"))
        }
        return .success(o)
    }

    public static let usage = """
    用法：hammock-audio [选项]

    由主机启动，标准输入输出一行一个 JSON（见 host/core/contract.mjs 的“音频进程”一段），标准错误是日志。

    真设备（缺省）：
      --voice-processing auto|on|off   什么时候用语音处理（回声消除）。auto：扬声器用，耳机和蓝牙不用
      --vpio-rate N                    语音处理单元的采样率，缺省 44100（macOS 上只有它可靠）
      --agc                            打开语音处理的自动增益（缺省关：免得把漏进来的回声放大）
      --output-lead-ms N               工作线程往设备前面垫多少毫秒的声音，缺省 25

    文件设备（不碰麦克风和扬声器）：
      --input-file PATH                麦克风的声音来自这个 WAV 或裸 PCM16 文件；没有就是静音
      --input-rate N                   裸 PCM 文件的采样率，缺省 16000
      --output-file PATH               放出来的声音写进这个 WAV
      --file-device                    不给文件也用文件设备
      --device-rate N                  文件设备的输出采样率（没有输入文件时也是输入采样率），缺省 48000
      --fast                           尽快跑：有活儿时时钟不等真实时间，没活儿时停着；一句话收到 end 才开始放
      --quantum-ms N                   每次回调多少毫秒，缺省 10
      --route speaker|headphones|bluetooth|unknown   报告的声音出口，缺省 speaker；收到 SIGUSR1 时在 speaker 和 headphones 之间切换
      --simulate-aec                   假装有回声消除（语音处理通路打得开，aec 报 true）
      --simulate-mic granted|denied|restricted|ask-grant|ask-deny   模拟麦克风授权

    诊断：
      --identity-check                 只读地打印进程身份和麦克风授权状态（不弹窗、不打开设备），然后退出
      --stats                          退出前在标准错误写一行处理耗时
      -v, --verbose                    多写日志
      --version、-h、--help

    环境变量：
      HAMMOCK_AUDIO_INHERIT_IDENTITY=1  不重新执行自己（麦克风授权会记在启动者名下）
    """
}
