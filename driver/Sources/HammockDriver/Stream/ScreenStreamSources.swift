// 屏幕流的画面源：真实的屏幕采集（ScreenCaptureKit），以及只在调试构建里有的合成测试图案。
// 两种源出的帧一样：NV12（420v）像素缓冲，尺寸等于 width × height，带采集时刻。后面的编码、转格式、补帧、暂停、事件不区分来源。
import CoreGraphics
import CoreMedia
import CoreVideo
import Foundation
import ScreenCaptureKit

/// 画面源出的一帧。
struct ScreenSourceFrame: @unchecked Sendable {
    let pixelBuffer: CVPixelBuffer
    /// 画面采到的时刻（开机后纳秒）。
    let uptime: UInt64
}

/// 画面从哪来。可以替换：真实的是 ScreenCaptureKit，调试和测试用合成源。
protocol ScreenFrameSource: AnyObject, Sendable {
    var width: Int { get }
    var height: Int { get }
    /// 写进 startScreenStream 回复的补充信息（实际采集的显示器或窗口、排除了哪些窗口）。
    var details: [String: JSONValue] { get }
    /// 开始出帧。deliver 和 ended 可能在任意线程上调用；stop 之后不再调用。
    func start(deliver: @escaping @Sendable (ScreenSourceFrame) -> Void, ended: @escaping @Sendable (String) -> Void) async throws
    func stop()
}

// ───────────────────────── 真实采集 ─────────────────────────

/// 真实的屏幕采集。这一段尽量薄，只做四件事：查权限（只查不弹）、选显示器或窗口、排除外壳的窗口、
/// 让系统按输出尺寸和帧率直接出带鼠标指针的 NV12。像素不保存、不落盘，只交给编码器。
/// 在真机上的第一次验证需要用户在场（见 LIVE.zh.md 的“屏幕流”一节）。
final class ScreenCaptureSource: NSObject, ScreenFrameSource, SCStreamOutput, SCStreamDelegate, @unchecked Sendable {
    let width: Int
    let height: Int
    let details: [String: JSONValue]
    private let filter: SCContentFilter
    private let configuration: SCStreamConfiguration
    private let queue = DispatchQueue(label: "hammock.driver.screen.capture", qos: .userInteractive)
    private let lock = NSLock()
    private var stream: SCStream?
    private var stopped = false
    private var deliver: (@Sendable (ScreenSourceFrame) -> Void)?
    private var ended: (@Sendable (String) -> Void)?

    private init(filter: SCContentFilter, configuration: SCStreamConfiguration, width: Int, height: Int, details: [String: JSONValue]) {
        self.filter = filter
        self.configuration = configuration
        self.width = width
        self.height = height
        self.details = details
    }

    static func permissionDenied() -> NativeFailure {
        NativeFailure(code: "PERMISSION_DENIED", message: "Screen Recording permission is required for the screen stream",
                      details: ["permission": .string("screenRecording")])
    }

    /// 先查屏幕录制权限，没有时直接报 PERMISSION_DENIED，不调用任何 ScreenCaptureKit 接口（那会弹系统授权）。
    static func prepare(_ options: ScreenStreamOptions) async throws -> ScreenCaptureSource {
        guard CGPreflightScreenCaptureAccess() else { throw permissionDenied() }
        let content: SCShareableContent
        do { content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: false) }
        catch { throw CGPreflightScreenCaptureAccess() ? NativeFailure(code: "CAPTURE_FAILED", message: error.localizedDescription) : permissionDenied() }
        let filter: SCContentFilter
        var details: [String: JSONValue] = [:]
        if let windowID = options.windowID {
            guard let window = content.windows.first(where: { $0.windowID == windowID }) else {
                throw NativeFailure(code: "WINDOW_UNAVAILABLE", message: "Window \(windowID) is not available for capture")
            }
            filter = SCContentFilter(desktopIndependentWindow: window)
            details["windowId"] = .string(String(windowID))
        } else {
            let displayID = resolveDisplay(options.display)
            guard let display = content.displays.first(where: { $0.displayID == displayID }) else {
                throw NativeFailure(code: "DISPLAY_UNAVAILABLE", message: "Display \(displayID) is not available for capture")
            }
            // 外壳的窗口连同它所在进程的其他窗口（包括之后新建的气泡、标注面板）都不进画面。
            let excluded = content.windows.filter { options.excludeWindowIDs.contains($0.windowID) }
            let processes = Set(excluded.compactMap { $0.owningApplication?.processID })
            let applications = content.applications.filter { processes.contains($0.processID) }
            filter = SCContentFilter(display: display, excludingApplications: applications, exceptingWindows: [])
            details["display"] = .number(Double(displayID))
            details["excludedWindowIds"] = .array(excluded.map { .string(String($0.windowID)) })
            details["excludedPids"] = .array(processes.sorted().map { .number(Double($0)) })
        }
        let scale = Double(filter.pointPixelScale)
        let size = ScreenStreamGeometry.outputSize(width: Double(filter.contentRect.width) * scale,
                                                   height: Double(filter.contentRect.height) * scale, maxLongSide: options.maxLongSide)
        let configuration = SCStreamConfiguration()
        configuration.width = size.width
        configuration.height = size.height
        configuration.minimumFrameInterval = CMTime(value: 1, timescale: CMTimeScale(options.fps))
        configuration.pixelFormat = kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange
        configuration.colorSpaceName = CGColorSpace.sRGB
        configuration.showsCursor = true
        configuration.queueDepth = 6
        configuration.capturesAudio = false
        configuration.scalesToFit = true
        configuration.preservesAspectRatio = true
        if options.windowID != nil { configuration.ignoreShadowsSingleWindow = true }
        return ScreenCaptureSource(filter: filter, configuration: configuration, width: size.width, height: size.height, details: details)
    }

    /// 'main' 是主显示器，'cursor' 是此刻鼠标所在的那块（只读位置，不动鼠标），数字是显示器编号。
    static func resolveDisplay(_ display: ScreenStreamOptions.Display) -> CGDirectDisplayID {
        switch display {
        case .main: return CGMainDisplayID()
        case .id(let id): return id
        case .cursor:
            guard let location = CGEvent(source: nil)?.location else { return CGMainDisplayID() }
            var id: CGDirectDisplayID = 0
            var count: UInt32 = 0
            guard CGGetDisplaysWithPoint(location, 1, &id, &count) == .success, count > 0 else { return CGMainDisplayID() }
            return id
        }
    }

    func start(deliver: @escaping @Sendable (ScreenSourceFrame) -> Void, ended: @escaping @Sendable (String) -> Void) async throws {
        let stream = SCStream(filter: filter, configuration: configuration, delegate: self)
        try stream.addStreamOutput(self, type: .screen, sampleHandlerQueue: queue)
        let cancelled = lock.withLock { () -> Bool in
            if stopped { return true }
            self.stream = stream
            self.deliver = deliver
            self.ended = ended
            return false
        }
        if cancelled { return }
        do { try await stream.startCapture() }
        catch { throw CGPreflightScreenCaptureAccess() ? NativeFailure(code: "CAPTURE_FAILED", message: error.localizedDescription) : Self.permissionDenied() }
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
        guard type == .screen, let deliver = lock.withLock({ stopped ? nil : self.deliver }) else { return }
        // 只要完整的新画面；画面没变时系统不出帧（或者出 idle 状态的空帧），补帧由屏幕流负责。
        guard let attachments = CMSampleBufferGetSampleAttachmentsArray(sampleBuffer, createIfNecessary: false) as? [[SCStreamFrameInfo: Any]],
              let info = attachments.first, let raw = info[.status] as? Int, SCFrameStatus(rawValue: raw) == .complete,
              let pixelBuffer = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
        deliver(ScreenSourceFrame(pixelBuffer: pixelBuffer, uptime: Self.captureTime(info[.displayTime] as? NSNumber)))
    }

    func stream(_ stream: SCStream, didStopWithError error: any Error) {
        guard let ended = lock.withLock({ stopped ? nil : self.ended }) else { return }
        ended(CGPreflightScreenCaptureAccess() ? "capture_failed" : "permission_revoked")
    }

    /// 帧的显示时刻（mach 时钟）换成开机后纳秒；缺失或者离现在超过一秒时用现在。
    static func captureTime(_ displayTime: NSNumber?, now: UInt64 = EventClock.uptimeNanoseconds()) -> UInt64 {
        guard let ticks = displayTime?.uint64Value, ticks > 0 else { return now }
        let timebase = EventClock.machTimebase
        let nanoseconds = UInt64(Double(ticks) * Double(timebase.numer) / Double(max(1, timebase.denom)))
        return nanoseconds <= now && now - nanoseconds < 1_000_000_000 ? nanoseconds : now
    }
}

// ───────────────────────── 合成测试图案 ─────────────────────────

#if HAMMOCK_SCREEN_TEST_PATTERN
/// 合成的测试图案，只在调试构建里有（startScreenStream 带 source: 'test-pattern'）。不碰屏幕。
/// 画面：竖彩条做底，左上角一行数字是帧号（核对帧序用），一个白色方块每帧向右移动；按 fps 出帧。
/// 假装来自一块 2560×1600 的显示器，按 maxLongSide 等比缩小（960 时是 960×600）。
final class TestPatternSource: ScreenFrameSource, @unchecked Sendable {
    static let virtualDisplay = (width: 2560.0, height: 1600.0)
    let width: Int
    let height: Int
    let details: [String: JSONValue]
    private let interval: UInt64
    private let queue = DispatchQueue(label: "hammock.driver.screen.test-pattern", qos: .userInitiated)
    private let lock = NSLock()
    private var timer: DispatchSourceTimer?
    private var stopped = false
    // 只在 queue 上访问。
    private var index: UInt64 = 0

    init(maxLongSide: Int, fps: Int) {
        let size = ScreenStreamGeometry.outputSize(width: Self.virtualDisplay.width, height: Self.virtualDisplay.height, maxLongSide: maxLongSide)
        width = size.width
        height = size.height
        interval = 1_000_000_000 / UInt64(max(1, fps))
        details = ["testPattern": .bool(true)]
    }

    func start(deliver: @escaping @Sendable (ScreenSourceFrame) -> Void, ended: @escaping @Sendable (String) -> Void) async throws {
        let pool = try Self.makePool(width: width, height: height)
        let timer = DispatchSource.makeTimerSource(queue: queue)
        timer.schedule(deadline: .now(), repeating: .nanoseconds(Int(interval)), leeway: .milliseconds(1))
        timer.setEventHandler { [weak self] in
            guard let self, !self.lock.withLock({ self.stopped }) else { return }
            var buffer: CVPixelBuffer?
            guard CVPixelBufferPoolCreatePixelBuffer(kCFAllocatorDefault, pool, &buffer) == kCVReturnSuccess, let buffer else { return }
            Self.render(index: self.index, into: buffer)
            self.index += 1
            deliver(ScreenSourceFrame(pixelBuffer: buffer, uptime: EventClock.uptimeNanoseconds()))
        }
        let cancelled = lock.withLock { () -> Bool in
            if stopped { return true }
            self.timer = timer
            return false
        }
        if cancelled { return }
        timer.resume()
    }

    func stop() {
        let timer: DispatchSourceTimer? = lock.withLock {
            stopped = true
            defer { self.timer = nil }
            return self.timer
        }
        timer?.cancel()
    }

    static func makePool(width: Int, height: Int) throws -> CVPixelBufferPool {
        let attributes: [String: Any] = [
            kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange,
            kCVPixelBufferWidthKey as String: width, kCVPixelBufferHeightKey as String: height,
            kCVPixelBufferIOSurfacePropertiesKey as String: [String: Any](),
        ]
        var pool: CVPixelBufferPool?
        let status = CVPixelBufferPoolCreate(kCFAllocatorDefault, [kCVPixelBufferPoolMinimumBufferCountKey as String: 4] as CFDictionary,
                                             attributes as CFDictionary, &pool)
        guard status == kCVReturnSuccess, let pool else {
            throw NativeFailure(code: "NATIVE_ERROR", message: "Cannot create the test pattern buffer pool (status \(status))")
        }
        return pool
    }

    /// 单独造一个缓冲（测试用）。
    static func makeBuffer(width: Int, height: Int) throws -> CVPixelBuffer {
        var buffer: CVPixelBuffer?
        let pool = try makePool(width: width, height: height)
        guard CVPixelBufferPoolCreatePixelBuffer(kCFAllocatorDefault, pool, &buffer) == kCVReturnSuccess, let buffer else {
            throw NativeFailure(code: "NATIVE_ERROR", message: "Cannot create a test pattern buffer")
        }
        return buffer
    }

    /// 视频范围的 BT.709 颜色（Y, Cb, Cr）：白、黄、青、绿、品红、红、蓝、深灰。
    private static let bars: [(UInt8, UInt8, UInt8)] = [(235, 128, 128), (219, 16, 138), (188, 154, 16), (173, 42, 26),
                                                        (78, 214, 230), (63, 102, 240), (32, 240, 118), (40, 128, 128)]

    /// 5×7 点阵数字，每行 5 位。
    private static let digits: [[UInt8]] = [
        [0b01110, 0b10001, 0b10011, 0b10101, 0b11001, 0b10001, 0b01110],
        [0b00100, 0b01100, 0b00100, 0b00100, 0b00100, 0b00100, 0b01110],
        [0b01110, 0b10001, 0b00001, 0b00010, 0b00100, 0b01000, 0b11111],
        [0b11111, 0b00010, 0b00100, 0b00010, 0b00001, 0b10001, 0b01110],
        [0b00010, 0b00110, 0b01010, 0b10010, 0b11111, 0b00010, 0b00010],
        [0b11111, 0b10000, 0b11110, 0b00001, 0b00001, 0b10001, 0b01110],
        [0b00110, 0b01000, 0b10000, 0b11110, 0b10001, 0b10001, 0b01110],
        [0b11111, 0b00001, 0b00010, 0b00100, 0b01000, 0b01000, 0b01000],
        [0b01110, 0b10001, 0b10001, 0b01110, 0b10001, 0b10001, 0b01110],
        [0b01110, 0b10001, 0b10001, 0b01111, 0b00001, 0b00010, 0b01100],
    ]

    /// 画第 `index` 帧。`busy` 为 true 时下半部分是每帧都变的噪声块（测码率控制用）。
    static func render(index: UInt64, into buffer: CVPixelBuffer, busy: Bool = false) {
        CVPixelBufferLockBaseAddress(buffer, [])
        defer { CVPixelBufferUnlockBaseAddress(buffer, []) }
        guard CVPixelBufferGetPlaneCount(buffer) == 2, let lumaBase = CVPixelBufferGetBaseAddressOfPlane(buffer, 0),
              let chromaBase = CVPixelBufferGetBaseAddressOfPlane(buffer, 1) else { return }
        let width = CVPixelBufferGetWidthOfPlane(buffer, 0), height = CVPixelBufferGetHeightOfPlane(buffer, 0)
        let lumaStride = CVPixelBufferGetBytesPerRowOfPlane(buffer, 0), chromaStride = CVPixelBufferGetBytesPerRowOfPlane(buffer, 1)
        let luma = lumaBase.assumingMemoryBound(to: UInt8.self), chroma = chromaBase.assumingMemoryBound(to: UInt8.self)
        let barWidth = max(2, (width / bars.count) & ~1)

        func fill(x: Int, y: Int, w: Int, h: Int, _ color: (UInt8, UInt8, UInt8)) {
            let x0 = max(0, x & ~1), y0 = max(0, y & ~1)
            let x1 = min(width, (x + w + 1) & ~1), y1 = min(height, (y + h + 1) & ~1)
            guard x1 > x0, y1 > y0 else { return }
            for row in y0..<y1 { memset(luma + row * lumaStride + x0, Int32(color.0), x1 - x0) }
            for row in (y0 / 2)..<(y1 / 2) {
                let line = chroma + row * chromaStride
                for column in (x0 / 2)..<(x1 / 2) { line[column * 2] = color.1; line[column * 2 + 1] = color.2 }
            }
        }

        for (bar, color) in bars.enumerated() {
            let x = bar * barWidth
            fill(x: x, y: 0, w: bar == bars.count - 1 ? width - x : barWidth, h: height, color)
        }
        // 帧号：六位数字，黑底白字。
        let scale = max(2, height / 100)
        let text = String(format: "%06llu", index % 1_000_000)
        let digitWidth = 6 * scale, plateWidth = digitWidth * text.count + 2 * scale, plateHeight = 9 * scale
        fill(x: scale * 2, y: scale * 2, w: plateWidth, h: plateHeight, (16, 128, 128))
        for (position, character) in text.enumerated() {
            guard let value = character.wholeNumberValue else { continue }
            for (row, bits) in digits[value].enumerated() {
                for column in 0..<5 where bits & (1 << (4 - column)) != 0 {
                    fill(x: scale * 3 + position * digitWidth + column * scale, y: scale * 3 + row * scale, w: scale, h: scale, (235, 128, 128))
                }
            }
        }
        // 移动的方块。
        let box = max(16, height / 8)
        let travel = max(1, width - box)
        fill(x: Int((index * UInt64(max(2, width / 40))) % UInt64(travel)), y: height / 2 - box / 2, w: box, h: box, (235, 128, 128))
        if busy {
            var seed = index &* 0x9E37_79B9_7F4A_7C15 | 1
            let top = height * 2 / 3
            for blockY in stride(from: top, to: height - 8, by: 8) {
                for blockX in stride(from: 0, to: width - 8, by: 8) {
                    seed ^= seed << 13; seed ^= seed >> 7; seed ^= seed << 17
                    fill(x: blockX, y: blockY, w: 8, h: 8, (UInt8(16 + seed % 220), UInt8(16 + (seed >> 8) % 224), UInt8(16 + (seed >> 16) % 224)))
                }
            }
        }
    }
}
#endif
