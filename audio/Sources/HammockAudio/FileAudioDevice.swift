import AudioCore
import Darwin
import Foundation
import Synchronization

/// 文件设备：麦克风的声音来自一个 WAV 或裸 PCM16 文件（没有就是静音），放出来的声音写进一个 WAV。
/// 完全不碰麦克风和扬声器，整个进程可以在它上面从头跑到尾。
///
/// 它的时钟线程扮演 Core Audio 的输入输出线程：每个量子（缺省 10 毫秒）先送进一段麦克风采样，再取走一段要播放的采样，
/// 调用的是和真设备回调同一套 C 函数（ar_io_push_input / ar_io_pull_output），所以环形缓冲、叫醒、补货、记账这条路都测得到。
///
/// 两种节奏：
///  - 按真实时间（缺省）：每个量子按绝对时刻排，不累积误差；输入文件读完之后接着送静音，像一个安静房间里的麦克风。
///  - 尽快跑（--fast）：只在有活儿时走（输入文件还没读完，或者播放队列有能放的声音），每一步等工作线程处理完再走下一步；
///    没活儿时停着等。配合“收到 end 才开始放”，输出文件的内容和声音到达的快慢无关。
final class FileAudioDevice: AudioDevice, @unchecked Sendable {
    var onChange: (@Sendable () -> Void)?

    private let options: Options
    private let input: [Float]
    private let inputRate: Int
    private let route: Mutex<Route>
    private let running = Atomic<Bool>(false)
    private let exited = DispatchSemaphore(value: 0)

    // 只在时钟线程里用（open 之前、close 之后才会在工作线程上碰）。
    private var cursor = 0
    private var tick: Int64 = 0
    private var writer: WAVFileWriter?
    private var exhaustedLogged = false

    init(options: Options) throws {
        self.options = options
        if let path = options.inputFile {
            let url = URL(fileURLWithPath: (path as NSString).expandingTildeInPath)
            let data = try Data(contentsOf: url)
            let audio: WAV.Audio
            if ["pcm", "raw"].contains(url.pathExtension.lowercased()) {
                audio = WAV.decodeRaw(data, sampleRate: options.inputRate)
            } else {
                audio = try WAV.decode(data)
            }
            input = audio.samples
            inputRate = audio.sampleRate
        } else {
            input = []
            inputRate = options.deviceRate
        }
        route = Mutex(options.route)
    }

    func probe() -> DeviceProbe {
        let r = route.withLock { $0 }
        return DeviceProbe(hasInput: true, route: r, fingerprint: "file:\(r.rawValue)")
    }

    func open(path: DevicePath, io: DeviceIO) throws(DeviceError) -> OpenedDevice {
        if path == .voiceProcessing && !options.simulateAEC {
            throw DeviceError(message: "文件设备没有回声消除")
        }
        let plays = path != .inputOnly   // 只收不放：输出文件连建都不建
        if plays, writer == nil, let out = options.outputFile {
            do {
                writer = try WAVFileWriter(url: URL(fileURLWithPath: (out as NSString).expandingTildeInPath), sampleRate: options.deviceRate)
            } catch {
                throw DeviceError(message: "写不了输出文件：\(error.localizedDescription)")
            }
        }
        io.setKickEnabled(options.fast)
        running.store(true, ordering: .sequentiallyConsistent)
        let thread = Thread { [self] in
            runClock(io: io, plays: plays)
            exited.signal()
        }
        thread.name = "hammock-audio.file-clock"
        thread.qualityOfService = .userInteractive
        thread.start()
        return OpenedDevice(path: path, inputRate: inputRate, outputRate: options.deviceRate,
                            aec: path == .voiceProcessing, watchdog: !options.fast,
                            detail: options.fast ? "文件设备（尽快跑）" : "文件设备")
    }

    func close() {
        guard running.exchange(false, ordering: .sequentiallyConsistent) else { return }
        exited.wait()
        writer?.finalize()
    }

    /// 进程退出前：停下并把输出文件写完整。
    func shutdown() {
        close()
        writer?.close()
        writer = nil
    }

    /// 收到 SIGUSR1：在扬声器和耳机之间切换报告的声音出口，模拟插拔耳机。
    func toggleRoute() {
        route.withLock { $0 = ($0 == .speaker) ? .headphones : .speaker }
        onChange?()
    }

    // MARK: - 时钟线程

    private func frames(_ tick: Int64, rate: Int) -> Int {
        let q = Int64(options.quantumMs)
        let r = Int64(rate)
        return Int(((tick + 1) * r * q) / 1000 - (tick * r * q) / 1000)
    }

    private func runClock(io: DeviceIO, plays: Bool) {
        var timebase = mach_timebase_info_data_t()
        mach_timebase_info(&timebase)
        let quantumTicks = UInt64(options.quantumMs) * 1_000_000 * UInt64(timebase.denom) / UInt64(timebase.numer)
        var deadline = mach_absolute_time()
        var inBuffer: [Float] = []
        var outBuffer: [Float] = []

        while running.load(ordering: .relaxed) {
            if options.fast {
                let inputLeft = cursor < input.count
                if !inputLeft && !io.outputActive {
                    if !exhaustedLogged && !input.isEmpty {
                        exhaustedLogged = true
                        Log.write("输入文件读完了")
                    }
                    _ = io.waitKick(seconds: 0.02)
                    continue
                }
            }

            let nIn = frames(tick, rate: inputRate)
            inBuffer.removeAll(keepingCapacity: true)
            let take = max(0, min(nIn, input.count - cursor))
            if take > 0 { inBuffer.append(contentsOf: input[cursor..<(cursor + take)]) }
            if take < nIn { inBuffer.append(contentsOf: repeatElement(0, count: nIn - take)) }
            cursor += take
            if !options.fast, take < nIn, !exhaustedLogged, !input.isEmpty {
                exhaustedLogged = true
                Log.write("输入文件读完了，接着送静音")
            }
            io.pushInput(inBuffer)

            let nOut = plays ? frames(tick, rate: options.deviceRate) : 0
            if options.fast {
                // 一步一等：工作线程取走这一段麦克风、把扬声器补够了再往下走。
                let giveUp = Date().addingTimeInterval(1)
                while running.load(ordering: .relaxed), io.micReadable > 0 || io.speakerFill < nOut {
                    if !io.waitKick(seconds: 0.05), Date() > giveUp { break }
                }
            }
            if outBuffer.count != nOut { outBuffer = [Float](repeating: 0, count: nOut) }
            if plays {
                outBuffer.withUnsafeMutableBufferPointer { buf in
                    io.pullOutput(into: buf)
                    writer?.write(UnsafeBufferPointer(buf))
                }
            }
            tick += 1

            if !options.fast {
                deadline += quantumTicks
                let now = mach_absolute_time()
                if deadline > now {
                    mach_wait_until(deadline)
                } else if now - deadline > quantumTicks * 20 {
                    deadline = now   // 落后太多（例如机器卡了）：不追，从现在重新排
                }
            }
        }
    }
}

/// 文件设备的麦克风授权：按 --simulate-mic 模拟。询问在 150 毫秒后“答复”。
final class SimulatedAuthorizer: MicAuthorizer, @unchecked Sendable {
    private let mode: SimulatedMic
    private let answered = Atomic<Bool>(false)

    init(mode: SimulatedMic) { self.mode = mode }

    func status() -> MicAuthorization {
        switch mode {
        case .granted: return .authorized
        case .denied: return .denied
        case .restricted: return .restricted
        case .askGrant: return answered.load(ordering: .relaxed) ? .authorized : .notDetermined
        case .askDeny: return answered.load(ordering: .relaxed) ? .denied : .notDetermined
        }
    }

    func request(_ completion: @escaping @Sendable (Bool) -> Void) {
        let grant = mode == .askGrant || mode == .granted
        DispatchQueue.global().asyncAfter(deadline: .now() + 0.15) { [self] in
            answered.store(true, ordering: .relaxed)
            completion(grant)
        }
    }
}
