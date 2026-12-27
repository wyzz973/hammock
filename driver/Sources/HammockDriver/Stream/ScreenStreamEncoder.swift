// 屏幕流的 H.264 编码：VideoToolbox 实时模式，不重排帧（没有 B 帧），Constrained Baseline，限码率。
// 关键帧由调用方按时机强制（节奏见 ScreenFramePacer）；编码器自己的关键帧间隔只作两倍长的兜底。输出转成 Annex B 一整帧。
import CoreMedia
import CoreVideo
import Foundation
import VideoToolbox

struct ScreenEncoderSettings: Sendable, Equatable {
    var width: Int
    var height: Int
    var fps: Int
    var bitrateKbps: Int
    var keyframeIntervalMs: Int
}

/// 编码好的一帧。
struct EncodedScreenFrame: Sendable {
    /// Annex B：AUD 打头，关键帧带 SPS/PPS。
    let data: Data
    let keyframe: Bool
    /// 送去编码时给的时刻（开机后纳秒），也就是这一帧画面的采集时刻。
    let presentation: UInt64
    /// 从送进编码器到拿到输出的耗时。
    let encodeNanoseconds: UInt64
}

final class H264StreamEncoder: @unchecked Sendable {
    let settings: ScreenEncoderSettings
    /// 实际设置成功的编码器配置，写进诊断。
    let applied: [String: JSONValue]
    private let session: VTCompressionSession
    private let lock = NSLock()
    private var invalidated = false
    private var lastPresentation: Int64 = Int64.min

    /// 每秒字节数的硬上限相对目标码率的倍数，时间窗 1 秒。平均码率由 AverageBitRate 控制在目标上。
    static let peakFactor = 1.5

    init(_ settings: ScreenEncoderSettings) throws {
        guard settings.width >= 32, settings.height >= 32, settings.width % 2 == 0, settings.height % 2 == 0 else {
            throw NativeFailure(code: "INVALID_ARGUMENT", message: "Encoder size must be even and at least 32×32")
        }
        self.settings = settings
        var created: VTCompressionSession?
        let status = VTCompressionSessionCreate(allocator: kCFAllocatorDefault, width: Int32(settings.width), height: Int32(settings.height),
                                                codecType: kCMVideoCodecType_H264, encoderSpecification: nil, imageBufferAttributes: nil,
                                                compressedDataAllocator: nil, outputCallback: nil, refcon: nil, compressionSessionOut: &created)
        guard status == noErr, let created else {
            throw NativeFailure(code: "ENCODER_UNAVAILABLE", message: "VideoToolbox could not create an H.264 session (status \(status))")
        }
        session = created
        var applied: [String: JSONValue] = [:]
        func set(_ name: String, _ key: CFString, _ value: CFTypeRef, required: Bool = true) throws {
            let result = VTSessionSetProperty(created, key: key, value: value)
            applied[name] = .bool(result == noErr)
            if result != noErr && required {
                VTCompressionSessionInvalidate(created)
                throw NativeFailure(code: "ENCODER_UNAVAILABLE", message: "VideoToolbox rejected \(name) (status \(result))")
            }
        }
        let bitsPerSecond = settings.bitrateKbps * 1000
        let keyframeSeconds = Double(settings.keyframeIntervalMs) / 1000
        try set("realTime", kVTCompressionPropertyKey_RealTime, kCFBooleanTrue)
        try set("allowFrameReordering", kVTCompressionPropertyKey_AllowFrameReordering, kCFBooleanFalse)
        do {
            try set("profile", kVTCompressionPropertyKey_ProfileLevel, kVTProfileLevel_H264_ConstrainedBaseline_AutoLevel, required: false)
            if applied["profile"] != .bool(true) {
                try set("profile", kVTCompressionPropertyKey_ProfileLevel, kVTProfileLevel_H264_Baseline_AutoLevel)
            }
        }
        try set("averageBitRate", kVTCompressionPropertyKey_AverageBitRate, bitsPerSecond as CFNumber)
        let peakBytes = Double(bitsPerSecond) / 8 * Self.peakFactor
        try set("dataRateLimits", kVTCompressionPropertyKey_DataRateLimits, [peakBytes, 1.0] as CFArray, required: false)
        try set("expectedFrameRate", kVTCompressionPropertyKey_ExpectedFrameRate, settings.fps as CFNumber, required: false)
        let backstopFrames = max(2, Int((Double(settings.fps) * keyframeSeconds * 2).rounded(.up)))
        try set("maxKeyFrameInterval", kVTCompressionPropertyKey_MaxKeyFrameInterval, backstopFrames as CFNumber, required: false)
        try set("maxKeyFrameIntervalDuration", kVTCompressionPropertyKey_MaxKeyFrameIntervalDuration, (keyframeSeconds * 2) as CFNumber, required: false)
        // 每一帧送进去就出来，不为前瞻攒帧。
        try set("maxFrameDelayCount", kVTCompressionPropertyKey_MaxFrameDelayCount, 0 as CFNumber, required: false)
        self.applied = applied
        let prepared = VTCompressionSessionPrepareToEncodeFrames(created)
        guard prepared == noErr else {
            VTCompressionSessionInvalidate(created)
            throw NativeFailure(code: "ENCODER_UNAVAILABLE", message: "VideoToolbox could not prepare the H.264 session (status \(prepared))")
        }
    }

    deinit { invalidate() }

    /// 编码一帧。`uptime` 是这一帧画面的时刻；必须单调递增，相同或倒退时顺延一微秒。完成时在 VideoToolbox 的线程上调用 completion。
    func encode(_ pixelBuffer: CVPixelBuffer, at uptime: UInt64, forceKeyframe: Bool,
                completion: @escaping @Sendable (Result<EncodedScreenFrame, NativeFailure>) -> Void) {
        let presentation: Int64? = lock.withLock {
            guard !invalidated else { return nil }
            let value = max(Int64(clamping: uptime / 1000), lastPresentation == Int64.min ? Int64.min : lastPresentation + 1)
            lastPresentation = value
            return value
        }
        guard let presentation else {
            completion(.failure(NativeFailure(code: "ENCODER_CLOSED", message: "The encoder was invalidated")))
            return
        }
        let properties: CFDictionary? = forceKeyframe ? [kVTEncodeFrameOptionKey_ForceKeyFrame: kCFBooleanTrue] as CFDictionary : nil
        let fps = settings.fps
        let started = EventClock.uptimeNanoseconds()
        let status = VTCompressionSessionEncodeFrame(session, imageBuffer: pixelBuffer,
                                                     presentationTimeStamp: CMTime(value: presentation, timescale: 1_000_000),
                                                     duration: .invalid, frameProperties: properties, infoFlagsOut: nil) { status, flags, sample in
            let elapsed = EventClock.uptimeNanoseconds() &- started
            guard status == noErr else {
                completion(.failure(NativeFailure(code: "ENCODER_FAILED", message: "VideoToolbox failed to encode a frame (status \(status))")))
                return
            }
            guard !flags.contains(.frameDropped), let sample else {
                completion(.failure(NativeFailure(code: "ENCODER_DROPPED", message: "VideoToolbox dropped a frame")))
                return
            }
            do {
                let (data, keyframe) = try Self.accessUnit(from: sample, fps: fps)
                completion(.success(EncodedScreenFrame(data: data, keyframe: keyframe, presentation: uptime, encodeNanoseconds: elapsed)))
            } catch let failure as NativeFailure {
                completion(.failure(failure))
            } catch {
                completion(.failure(NativeFailure(code: "ENCODER_FORMAT", message: error.localizedDescription)))
            }
        }
        if status != noErr {
            completion(.failure(NativeFailure(code: "ENCODER_FAILED", message: "VideoToolbox refused a frame (status \(status))")))
        }
    }

    func invalidate() {
        let first: Bool = lock.withLock {
            defer { invalidated = true }
            return !invalidated
        }
        guard first else { return }
        VTCompressionSessionCompleteFrames(session, untilPresentationTimeStamp: .invalid)
        VTCompressionSessionInvalidate(session)
    }

    /// 编码器的一个输出样本转成 Annex B 一整帧，并判断是不是关键帧。SPS 补上 VUI（时间信息按 `fps`，见 H264.withVUI）。
    static func accessUnit(from sample: CMSampleBuffer, fps: Int) throws -> (Data, Bool) {
        guard let format = CMSampleBufferGetFormatDescription(sample), let block = CMSampleBufferGetDataBuffer(sample) else {
            throw NativeFailure(code: "ENCODER_FORMAT", message: "Encoded sample has no format or data")
        }
        var count = 0
        var headerLength: Int32 = 0
        var status = CMVideoFormatDescriptionGetH264ParameterSetAtIndex(format, parameterSetIndex: 0, parameterSetPointerOut: nil,
                                                                        parameterSetSizeOut: nil, parameterSetCountOut: &count,
                                                                        nalUnitHeaderLengthOut: &headerLength)
        guard status == noErr, count > 0 else { throw NativeFailure(code: "ENCODER_FORMAT", message: "Encoded sample has no parameter sets") }
        var parameterSets: [Data] = []
        for index in 0..<count {
            var pointer: UnsafePointer<UInt8>?
            var size = 0
            status = CMVideoFormatDescriptionGetH264ParameterSetAtIndex(format, parameterSetIndex: index, parameterSetPointerOut: &pointer,
                                                                        parameterSetSizeOut: &size, parameterSetCountOut: nil, nalUnitHeaderLengthOut: nil)
            guard status == noErr, let pointer, size > 0 else { throw NativeFailure(code: "ENCODER_FORMAT", message: "Unreadable parameter set") }
            parameterSets.append(Data(bytes: pointer, count: size))
        }
        let length = CMBlockBufferGetDataLength(block)
        var data = Data(count: length)
        status = data.withUnsafeMutableBytes { bytes in
            CMBlockBufferCopyDataBytes(block, atOffset: 0, dataLength: length, destination: bytes.baseAddress!)
        }
        guard status == noErr else { throw NativeFailure(code: "ENCODER_FORMAT", message: "Unreadable encoded sample") }
        let withVUI = { (unit: Data) in H264.type(unit) == H264.NALType.sps ? H264.withVUI(unit, fps: fps) : unit }
        let units = try H264.nalUnits(lengthPrefixed: data, lengthSize: Int(headerLength)).map(withVUI)
        // 解码器只能从 IDR 开始，所以“关键帧”按码流里有没有 IDR 片判断，不看样本附件。
        let keyframe = units.contains { H264.type($0) == H264.NALType.idr }
        return (H264.accessUnit(units, parameterSets: parameterSets.map(withVUI), keyframe: keyframe), keyframe)
    }
}
