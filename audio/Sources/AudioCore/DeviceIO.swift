import CAudioRT
import Foundation

/// 设备回调和工作线程之间的共享状态（CAudioRT 的 ar_io）：两个环形缓冲、叫醒用的信号量、几个计数。
/// 整个进程只建一个；设备每次打开之前 reset。
public final class DeviceIO: @unchecked Sendable {
    public let raw: OpaquePointer

    public init(micCapacity: Int = 1 << 17, speakerCapacity: Int = 1 << 16, maxCallbackFrames: Int = 8192) {
        guard let io = ar_io_create(UInt32(micCapacity), UInt32(speakerCapacity), UInt32(maxCallbackFrames)) else {
            fatalError("建不了音频缓冲")
        }
        raw = io
    }

    deinit { ar_io_destroy(raw) }

    /// 设备停着的时候才能调用。
    public func reset() { ar_io_reset(raw) }

    // MARK: 设备一侧（文件设备和测试用；真设备的回调在 C 里直接调用同样的函数）

    public func pushInput(_ samples: UnsafeBufferPointer<Float>) {
        guard let base = samples.baseAddress, !samples.isEmpty else { return }
        ar_io_push_input(raw, base, UInt32(samples.count))
    }

    public func pushInput(_ samples: [Float]) {
        samples.withUnsafeBufferPointer { pushInput($0) }
    }

    public func pullOutput(into out: UnsafeMutableBufferPointer<Float>) {
        guard let base = out.baseAddress, !out.isEmpty else { return }
        ar_io_pull_output(raw, base, UInt32(out.count))
    }

    public func pullOutput(count: Int) -> [Float] {
        var out = [Float](repeating: 0, count: count)
        out.withUnsafeMutableBufferPointer { pullOutput(into: $0) }
        return out
    }

    // MARK: 工作线程一侧

    /// 读走麦克风环里现有的全部采样（最多 limit 个）。
    public func drainMic(into buffer: inout [Float], limit: Int = 1 << 16) -> Int {
        let available = min(Int(ar_ring_readable(ar_io_mic(raw))), limit)
        guard available > 0 else { return 0 }
        if buffer.count < available { buffer = [Float](repeating: 0, count: available) }
        let got = buffer.withUnsafeMutableBufferPointer { ar_ring_read(ar_io_mic(raw), $0.baseAddress!, UInt32(available)) }
        return Int(got)
    }

    /// 往扬声器环里写，返回写进去的个数。
    public func writeSpeaker(_ samples: UnsafeBufferPointer<Float>) -> Int {
        guard let base = samples.baseAddress, !samples.isEmpty else { return 0 }
        return Int(ar_ring_write(ar_io_speaker(raw), base, UInt32(samples.count)))
    }

    public var speakerWritten: Int64 { Int64(ar_ring_total_written(ar_io_speaker(raw))) }
    public var speakerRead: Int64 { Int64(ar_ring_total_read(ar_io_speaker(raw))) }
    public var speakerFill: Int { Int(ar_ring_readable(ar_io_speaker(raw))) }
    public var speakerSpace: Int { Int(ar_ring_writable(ar_io_speaker(raw))) }
    public var micReadable: Int { Int(ar_ring_readable(ar_io_mic(raw))) }

    public func wait(seconds: Double) -> Bool { ar_io_wait(raw, UInt64(max(0, seconds) * 1e9)) }
    public func signal() { ar_io_signal(raw) }
    public func drainSignals() { ar_io_drain_signals(raw) }

    /// 尽快跑的文件设备打开它：工作线程每处理完一轮就 kick 一次，文件设备的时钟线程据此推进。
    public func setKickEnabled(_ enabled: Bool) { ar_io_set_kick_enabled(raw, enabled) }
    public func kick() { ar_io_kick(raw) }
    public func waitKick(seconds: Double) -> Bool { ar_io_wait_kick(raw, UInt64(max(0, seconds) * 1e9)) }
    public var outputActive: Bool {
        get { ar_io_output_active(raw) }
        set { ar_io_set_output_active(raw, newValue) }
    }

    // MARK: 计数

    public var inputCallbacks: UInt64 { ar_io_input_callbacks(raw) }
    public var outputCallbacks: UInt64 { ar_io_output_callbacks(raw) }
    public var inputFrames: UInt64 { ar_io_input_frames(raw) }
    public var underrunFrames: UInt64 { ar_io_underrun_frames(raw) }
    public var overflowFrames: UInt64 { ar_io_overflow_frames(raw) }
    public var maxOutputCallbackFrames: Int { Int(ar_io_max_output_callback_frames(raw)) }
    public var lastRenderError: Int32 { ar_io_last_render_error(raw) }
}
