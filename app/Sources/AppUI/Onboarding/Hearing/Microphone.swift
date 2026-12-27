import AppCore
import AVFoundation

/// 引导拿麦克风只做两件事：请系统问他给不给；给了以后量声音有多大，好让他看见“听得见”。
@MainActor
package protocol Microphone: AnyObject {
    /// 这个进程里看，给了没有。
    var allowed: Permissions.Microphone { get }
    /// 请系统问他。答过的系统不再问，马上回。
    func ask() async -> Bool
    /// 开始量，一秒二十几次。只看大小，声音不存、不发。
    func listen(_ heard: @escaping @MainActor (Sound) -> Void)
    func stop()
}

package struct Sound: Equatable, Sendable {
    /// 0…1。
    package var level: Double
    /// 用的是哪个麦克风，跟着系统走；一个都没接是 nil。
    package var device: String?

    package init(level: Double, device: String?) {
        self.level = level
        self.device = device
    }

    /// 和胶囊上那一圈同一个算法（audio 的 LevelMeter）：-60 分贝以下是 0，-10 以上是 1。
    static func level(decibels: Double) -> Double { decibels.isFinite ? min(1, max(0, (decibels + 60) / 50)) : 0 }
}

/// 真的那一个。
@MainActor
final class SystemMicrophone: Microphone {
    private var capture: Capture?
    private var watching: Task<Void, Never>?

    var allowed: Permissions.Microphone {
        switch AVCaptureDevice.authorizationStatus(for: .audio) {
        case .authorized: .granted
        case .notDetermined: .notAsked
        case .restricted: .restricted
        default: .denied
        }
    }

    func ask() async -> Bool { await AVCaptureDevice.requestAccess(for: .audio) }

    func listen(_ heard: @escaping @MainActor (Sound) -> Void) {
        stop()
        // 他拔了、换了麦克风，系统缺省的那个就变了：隔一秒看一眼，变了换过去
        watching = Task { [weak self] in
            var device: String?, first = true
            while let self, !Task.isCancelled {
                let now = AVCaptureDevice.default(for: .audio)
                if first || now?.uniqueID != device {
                    (device, first) = (now?.uniqueID, false)
                    capture?.stop()
                    capture = now.flatMap { Capture($0, heard) }
                    heard(Sound(level: 0, device: now?.localizedName))
                }
                try? await Task.sleep(for: .seconds(1))
            }
        }
    }

    func stop() {
        watching?.cancel()
        watching = nil
        capture?.stop()
        capture = nil
    }

    private final class Capture: NSObject, AVCaptureAudioDataOutputSampleBufferDelegate, @unchecked Sendable {
        private let session = AVCaptureSession()
        /// 开和关都会卡一下，不放在主线程上。下面几样只在它上面读写。
        private let queue = DispatchQueue(label: "hammock.app.guide.microphone")
        private let name: String
        private let heard: @MainActor (Sound) -> Void
        private var level = 0.0, told = DispatchTime(uptimeNanoseconds: 0), stopped = false

        init?(_ device: AVCaptureDevice, _ heard: @escaping @MainActor (Sound) -> Void) {
            name = device.localizedName
            self.heard = heard
            super.init()
            let output = AVCaptureAudioDataOutput()
            guard let input = try? AVCaptureDeviceInput(device: device), session.canAddInput(input), session.canAddOutput(output) else { return nil }
            session.addInput(input)
            session.addOutput(output)
            output.setSampleBufferDelegate(self, queue: queue)
            queue.async { [self] in session.startRunning() }
        }

        func stop() {
            queue.async { [self] in
                stopped = true
                session.stopRunning()
            }
        }

        func captureOutput(_ output: AVCaptureOutput, didOutput buffer: CMSampleBuffer, from connection: AVCaptureConnection) {
            let loud = connection.audioChannels.map { Sound.level(decibels: Double($0.averagePowerLevel)) }.max() ?? 0
            level = max(loud, level * 0.86) // 起得快、落得慢，看着才稳
            guard !stopped, DispatchTime.now() >= told + .milliseconds(40) else { return }
            told = .now()
            let sound = Sound(level: level, device: name)
            DispatchQueue.main.async { [heard] in MainActor.assumeIsolated { heard(sound) } }
        }
    }
}
