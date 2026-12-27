import AudioCore
import Darwin
import Foundation
import Synchronization

/// 别的线程交给工作线程的事。放进来就叫醒工作线程。
final class EventQueue: @unchecked Sendable {
    private let items = Mutex<[ControllerEvent]>([])
    private let stopping = Atomic<Bool>(false)
    private let io: DeviceIO

    init(io: DeviceIO) { self.io = io }

    func post(_ event: ControllerEvent) {
        items.withLock { $0.append(event) }
        io.signal()
    }

    func take() -> [ControllerEvent] {
        items.withLock { list in
            defer { list.removeAll(keepingCapacity: true) }
            return list
        }
    }

    func requestShutdown() {
        stopping.store(true, ordering: .sequentiallyConsistent)
        io.signal()
    }

    var shutdownRequested: Bool { stopping.load(ordering: .sequentiallyConsistent) }
}

/// 标准输出：一个线程一行一行地写。主机来不及读时排队，队列太长就丢最旧的麦克风帧和音量（别的消息不丢）。
/// 工作线程只往队列里放，永远不会因为写标准输出而被卡住。
final class LineWriter: @unchecked Sendable {
    private struct State {
        var queue: [HelperMessage] = []
        var dropped = 0
        var finished = false
        var idle = true
    }

    private let state = Mutex(State())
    private let ready = DispatchSemaphore(value: 0)
    private let done = DispatchSemaphore(value: 0)
    private let maxQueued: Int

    init(maxQueued: Int = 3000) { self.maxQueued = maxQueued }

    func start() {
        let thread = Thread { [self] in run() }
        thread.name = "hammock-audio.stdout"
        thread.qualityOfService = .userInteractive
        thread.start()
    }

    func send(_ messages: [HelperMessage]) {
        guard !messages.isEmpty else { return }
        let droppedNow: Int = state.withLock { s in
            s.queue.append(contentsOf: messages)
            var dropped = 0
            if s.queue.count > maxQueued {
                var excess = s.queue.count - maxQueued
                s.queue.removeAll { m in
                    guard excess > 0, m.droppable else { return false }
                    excess -= 1
                    dropped += 1
                    return true
                }
                s.dropped += dropped
            }
            return dropped
        }
        if droppedNow > 0 { Log.write("主机来不及读，丢掉了 \(droppedNow) 条最旧的麦克风帧或音量") }
        ready.signal()
    }

    /// 写完队列里剩下的再返回（最多等 timeout 秒）。
    func finish(timeout: Double) {
        state.withLock { $0.finished = true }
        ready.signal()
        _ = done.wait(timeout: .now() + timeout)
    }

    private func run() {
        while true {
            ready.wait()
            while true {
                let (batch, finished) = state.withLock { s -> ([HelperMessage], Bool) in
                    defer { s.queue.removeAll(keepingCapacity: true) }
                    return (s.queue, s.finished)
                }
                if batch.isEmpty {
                    if finished { done.signal(); return }
                    break
                }
                var text = ""
                for m in batch { text += m.line; text += "\n" }
                Self.writeAll(Data(text.utf8))
            }
        }
    }

    /// 写到文件描述符 1。主机先走、管道断了也不崩（SIGPIPE 已忽略）。
    private static func writeAll(_ data: Data) {
        data.withUnsafeBytes { (raw: UnsafeRawBufferPointer) in
            guard let base = raw.baseAddress else { return }
            var offset = 0
            while offset < raw.count {
                let n = Darwin.write(1, base + offset, raw.count - offset)
                if n < 0 {
                    if errno == EINTR { continue }
                    return
                }
                offset += n
            }
        }
    }
}

/// 标准输入：一个线程一行一行地读、解码，交给工作线程。读到结尾说明主机走了：收尾退出。
enum StdinReader {
    static func start(queue: EventQueue) {
        let thread = Thread {
            while let line = readLine(strippingNewline: true) {
                guard line.contains(where: { !$0.isWhitespace }) else { continue }
                switch CommandDecoder.decode(line: line) {
                case .success(let command):
                    queue.post(.command(command))
                case .failure(let problem):
                    // 不写原文：play 那一行就是声音。
                    Log.write("忽略一行（\(problem.description)，\(line.utf8.count) 字节）")
                    queue.post(.badLine(problem.description))
                }
            }
            queue.requestShutdown()
        }
        thread.name = "hammock-audio.stdin"
        thread.qualityOfService = .userInteractive
        thread.start()
    }
}

/// 进程的主体：线程怎么搭、工作线程怎么转、怎么收尾。
enum Runtime {
    /// 收尾时要多做一步的设备（文件设备写完文件头；真设备撤掉属性监听）。
    protocol Finishing: AnyObject { func shutdown() }

    static func run(options: Options, identity: String) -> Never {
        let io = DeviceIO()
        let queue = EventQueue(io: io)
        let writer = LineWriter()
        writer.start()
        writer.send([.hello(pid: getpid(), version: audioProtocolVersion, identity: identity)])

        let device: AudioDevice & Finishing
        let authorizer: MicAuthorizer
        if options.useFileDevice {
            do {
                let file = try FileAudioDevice(options: options)
                device = file
                SignalHandlers.onUSR1 = { file.toggleRoute() }
            } catch {
                Log.write("读不了输入文件：\(error)")
                writer.send([.error(code: "input_file", message: "读不了输入文件")])
                writer.finish(timeout: 1)
                exit(66)
            }
            authorizer = SimulatedAuthorizer(mode: options.simulateMic)
        } else {
            device = SystemAudioDevice(options: options)
            authorizer = SystemAuthorizer()
        }
        device.onChange = { queue.post(.deviceChanged) }

        var controllerOptions = ControllerOptions()
        controllerOptions.policy = options.voiceProcessing
        controllerOptions.outputLeadMs = options.outputLeadMs
        // 拿文件当麦克风时，文件里垫的静音就是 0，不算没声音。
        if options.inputFile != nil { controllerOptions.silenceSeconds = nil }
        if options.useFileDevice && options.fast { controllerOptions.tuning.startOnlyWhenEnded = true }
        let finalOptions = controllerOptions

        let box = UncheckedBox((device, authorizer))
        let worker = Thread {
            let (device, authorizer) = box.value
            let origin = DispatchTime.now().uptimeNanoseconds
            let seconds: @Sendable () -> Double = { Double(DispatchTime.now().uptimeNanoseconds - origin) / 1e9 }
            let ear = Ear(clock: { seconds() * 1000 }, open: Self.openRecognizer, send: { writer.send($0) }, log: { Log.write($0) })
            let controller = Controller(
                device: device, authorizer: authorizer, io: io, options: finalOptions,
                now: seconds,
                post: { queue.post($0) },
                log: { Log.write($0) },
                ear: ear)
            var lastFrameMs = 20
            var lastInputRate = 16_000   // 统计按设备的麦克风采样率算时长
            while true {
                _ = io.wait(seconds: 0.25)
                io.drainSignals()
                for event in queue.take() {
                    if case .command(.start(let p)) = event { lastFrameMs = p.frameMs }
                    controller.handle(event)
                }
                controller.pump()
                if let engine = controller.engine { lastInputRate = engine.deviceInputRate }
                writer.send(controller.takeOutbox())
                if queue.shutdownRequested { break }
            }
            controller.stop()
            writer.send(controller.takeOutbox())
            device.shutdown()
            if options.stats {
                Log.write("处理耗时：" + controller.stats.summary(inputRate: lastInputRate, frameMs: lastFrameMs))
                Log.write("听写：" + ear.stats.summary)
            }
            writer.finish(timeout: 2)
            exit(0)
        }
        worker.name = "hammock-audio.worker"
        worker.qualityOfService = .userInteractive
        worker.start()

        StdinReader.start(queue: queue)
        SignalHandlers.install(onTerminate: { queue.requestShutdown() })
        dispatchMain()
    }

    private static let openRecognizer: OpenRecognizer = { locale, report in
        guard #available(macOS 26, *) else { throw EarUnavailable("本机听写要 macOS 26 或更新的系统") }
        return try await SpeechRecognizer.open(locale: locale, report: report)
    }
}

extension FileAudioDevice: Runtime.Finishing {}
extension SystemAudioDevice: Runtime.Finishing {}

/// 把不是 Sendable 的东西交给另一个线程（只交一次，之后只在那个线程里用）。
final class UncheckedBox<T>: @unchecked Sendable {
    let value: T
    init(_ value: T) { self.value = value }
}

/// SIGTERM、SIGINT：和标准输入结束一样收尾。SIGUSR1：文件设备切换报告的声音出口。
enum SignalHandlers {
    nonisolated(unsafe) static var onUSR1: (@Sendable () -> Void)?
    nonisolated(unsafe) private static var sources: [DispatchSourceSignal] = []

    static func install(onTerminate: @escaping @Sendable () -> Void) {
        let queue = DispatchQueue(label: "hammock-audio.signals")
        for sig in [SIGTERM, SIGINT] {
            signal(sig, SIG_IGN)
            let source = DispatchSource.makeSignalSource(signal: sig, queue: queue)
            source.setEventHandler { onTerminate() }
            source.resume()
            sources.append(source)
        }
        if let usr1 = onUSR1 {
            signal(SIGUSR1, SIG_IGN)
            let source = DispatchSource.makeSignalSource(signal: SIGUSR1, queue: queue)
            source.setEventHandler { usr1() }
            source.resume()
            sources.append(source)
        }
    }
}
