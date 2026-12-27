// 整块屏的画面从哪来：一条常驻的 ScreenCaptureKit 流，画面变了系统才给新帧。
// 改编自 MiniSkydive（Apache-2.0，提交 c12346c）的 app/Sources/MiniSkydiveKit/Capture/ScreenCaptureEngine.swift，有改动：
// 按原始像素采（凑近看要用），鼠标指针不进画面，按进程排除外壳和不该看的应用，画面源可以换成合成的。
import CoreGraphics
import CoreMedia
import CoreVideo
import Foundation
import ScreenCaptureKit

/// 采来的一帧：原始大小的 BGRA 像素，和它出现在屏幕上的时刻（墙上时钟毫秒）。
struct LookFrame: @unchecked Sendable {
    let pixels: CVPixelBuffer
    let at: Double
}

/// 画面源。真的是 `ScreenLookSource`，测试和合成演示换别的。
protocol LookSource: AnyObject, Sendable {
    /// 真的没进画面的进程。
    var excluded: Set<Int32> { get }
    /// 开始出帧。两个回调在任意线程上；`stop` 之后不再调用。
    func start(deliver: @escaping @Sendable (LookFrame) -> Void, ended: @escaping @Sendable (NativeFailure) -> Void) async throws
    func stop()
    /// 盯着看的时候出帧勤些，过后再慢下来。还没开始的，开始时就照这个来。
    func hurry(_ on: Bool)
}

extension LookSource {
    func hurry(_ on: Bool) {}
}

final class ScreenLookSource: NSObject, LookSource, SCStreamOutput, SCStreamDelegate, @unchecked Sendable {
    static let framesPerSecond: Int32 = 15
    static let hurriedFramesPerSecond: Int32 = 60
    let excluded: Set<Int32>
    private let filter: SCContentFilter
    private let configuration: SCStreamConfiguration
    private let queue = DispatchQueue(label: "hammock.screen.look", qos: .userInteractive)
    private let lock = NSLock()
    private var stream: SCStream?
    private var stopped = false
    private var deliver: (@Sendable (LookFrame) -> Void)?
    private var ended: (@Sendable (NativeFailure) -> Void)?

    private init(filter: SCContentFilter, configuration: SCStreamConfiguration, excluded: Set<Int32>) {
        self.filter = filter
        self.configuration = configuration
        self.excluded = excluded
    }

    static func permissionDenied() -> NativeFailure {
        NativeFailure(code: "PERMISSION_DENIED", message: "Screen Recording permission is required to look at the screen",
                      details: ["permission": .string("screenRecording")])
    }

    static func failure(_ error: any Error) -> NativeFailure {
        if let error = error as? NativeFailure { return error }
        return CGPreflightScreenCaptureAccess() ? NativeFailure(code: "CAPTURE_FAILED", message: error.localizedDescription) : permissionDenied()
    }

    /// 先查权限，没有就直接报错，不碰 ScreenCaptureKit 的任何接口：那会弹系统的询问。
    static func open(_ display: LookDisplay, excluding wanted: Set<Int32>) async throws -> any LookSource {
        guard CGPreflightScreenCaptureAccess() else { throw permissionDenied() }
        let content: SCShareableContent
        do { content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: false) } catch { throw failure(error) }
        guard let target = content.displays.first(where: { $0.displayID == display.id }) else {
            throw NativeFailure(code: "DISPLAY_UNAVAILABLE", message: "Display \(display.id) is not available for capture")
        }
        let applications = content.applications.filter { wanted.contains($0.processID) }
        let filter = SCContentFilter(display: target, excludingApplications: applications, exceptingWindows: [])
        if #available(macOS 14.2, *) { filter.includeMenuBar = true }
        let configuration = SCStreamConfiguration()
        configuration.width = max(2, Int((display.frame.width * display.scale).rounded()))
        configuration.height = max(2, Int((display.frame.height * display.scale).rounded()))
        configuration.minimumFrameInterval = CMTime(value: 1, timescale: framesPerSecond)
        configuration.pixelFormat = kCVPixelFormatType_32BGRA
        configuration.colorSpaceName = CGColorSpace.sRGB
        // 指针不进画面：它一动，画面就“变了”。位置另外给。
        configuration.showsCursor = false
        configuration.capturesAudio = false
        // 手头一直攥着一张，交出去过的还留着两三张，正在编码、认字的可能又攥着一张；再少，系统会因为没有空的可画而丢掉最后那次变化。八张是上限。
        configuration.queueDepth = 8
        return ScreenLookSource(filter: filter, configuration: configuration, excluded: Set(applications.map(\.processID)))
    }

    func start(deliver: @escaping @Sendable (LookFrame) -> Void, ended: @escaping @Sendable (NativeFailure) -> Void) async throws {
        let stream = lock.withLock { SCStream(filter: filter, configuration: configuration, delegate: self) }
        do { try stream.addStreamOutput(self, type: .screen, sampleHandlerQueue: queue) } catch { throw Self.failure(error) }
        let cancelled = lock.withLock { () -> Bool in
            if stopped { return true }
            self.stream = stream
            self.deliver = deliver
            self.ended = ended
            return false
        }
        if cancelled { return }
        do { try await stream.startCapture() } catch { throw Self.failure(error) }
        // 开着的那一小会儿里被叫停：那时的 stopCapture 可能落空，补一次。
        if lock.withLock({ stopped }) { try? await stream.stopCapture() }
    }

    func hurry(_ on: Bool) {
        let stream = lock.withLock { () -> SCStream? in
            configuration.minimumFrameInterval = CMTime(value: 1, timescale: on ? Self.hurriedFramesPerSecond : Self.framesPerSecond)
            return self.stream
        }
        stream?.updateConfiguration(configuration) { _ in }
    }

    func stop() {
        let stream: SCStream? = lock.withLock {
            stopped = true
            deliver = nil
            ended = nil
            defer { self.stream = nil }
            return self.stream
        }
        stream?.stopCapture { _ in }
    }

    func stream(_ stream: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer, of type: SCStreamOutputType) {
        guard type == .screen, let deliver = lock.withLock({ stopped ? nil : self.deliver }),
              let attachments = CMSampleBufferGetSampleAttachmentsArray(sampleBuffer, createIfNecessary: false) as? [[SCStreamFrameInfo: Any]],
              let info = attachments.first, let raw = info[.status] as? Int, SCFrameStatus(rawValue: raw) == .complete,
              let pixels = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
        deliver(LookFrame(pixels: pixels, at: EventClock.epochMilliseconds(uptime: ScreenCaptureSource.captureTime(info[.displayTime] as? NSNumber))))
    }

    func stream(_ stream: SCStream, didStopWithError error: any Error) {
        guard let ended = lock.withLock({ stopped ? nil : self.ended }) else { return }
        ended(Self.failure(error))
    }
}
