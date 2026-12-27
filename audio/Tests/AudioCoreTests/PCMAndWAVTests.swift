import Foundation
import Testing
@testable import AudioCore

@Suite("PCM16 和浮点、WAV")
struct PCMAndWAVTests {
    @Test func int16RoundTripIsExact() {
        let all = (Int(Int16.min)...Int(Int16.max)).map { Int16($0) }
        #expect(PCM.int16s(PCM.floats(all)) == all)
    }

    @Test func clippingAndRounding() {
        #expect(PCM.int16(1.5) == 32767)
        #expect(PCM.int16(-1.5) == -32768)
        #expect(PCM.int16(1.0) == 32767)
        #expect(PCM.int16(-1.0) == -32768)
        #expect(PCM.int16(0.5 / 32768) == 1, "四舍五入")
        #expect(PCM.int16(.nan) == 0)
    }

    @Test func base64RoundTrip() {
        let samples: [Int16] = [0, 1, 255, 256, -1, -256, 32767, -32768]
        #expect(PCM.fromBase64(PCM.base64(samples)) == samples)
        #expect(PCM.littleEndianBytes([0x0102]) == Data([0x02, 0x01]))
        #expect(PCM.fromBase64("***") == nil)
    }

    @Test func wavRoundTrip() throws {
        let samples: [Int16] = (0..<1000).map { Int16(truncatingIfNeeded: $0 * 37 - 18000) }
        let data = WAV.encode(samples, sampleRate: 22050)
        #expect(data.count == 44 + 2000)
        let audio = try WAV.decode(data)
        #expect(audio.sampleRate == 22050)
        #expect(PCM.int16s(audio.samples) == samples)
    }

    /// 手写一个带扩展格式、双声道、Float32、还夹着别的块的 WAV。
    @Test func wavFloatStereoExtensibleWithExtraChunks() throws {
        var d = Data()
        func u32(_ v: UInt32) { withUnsafeBytes(of: v.littleEndian) { d.append(contentsOf: $0) } }
        func u16(_ v: UInt16) { withUnsafeBytes(of: v.littleEndian) { d.append(contentsOf: $0) } }
        let frames: [(Float, Float)] = [(0.5, -0.5), (1, 0), (-0.25, -0.75)]
        d.append(contentsOf: Array("RIFF".utf8)); u32(0); d.append(contentsOf: Array("WAVE".utf8))
        d.append(contentsOf: Array("LIST".utf8)); u32(3); d.append(contentsOf: [1, 2, 3, 0])   // 单数长度的块要补一个字节
        d.append(contentsOf: Array("fmt ".utf8)); u32(40)
        u16(0xFFFE); u16(2); u32(48000); u32(48000 * 8); u16(8); u16(32)
        u16(22); u16(32); u32(3)
        u16(3); d.append(contentsOf: [0x00, 0x00, 0x00, 0x00, 0x10, 0x00, 0x80, 0x00, 0x00, 0xAA, 0x00, 0x38, 0x9B, 0x71])   // 子格式：浮点
        d.append(contentsOf: Array("data".utf8)); u32(UInt32(frames.count * 8))
        for (l, r) in frames { u32(l.bitPattern); u32(r.bitPattern) }
        let audio = try WAV.decode(d)
        #expect(audio.sampleRate == 48000)
        #expect(audio.samples == [0, 0.5, -0.5], "两个声道取平均")
    }

    @Test func wav24Bit() throws {
        var d = WAV.header(sampleRate: 8000, dataBytes: 6)
        d[34] = 24; d[32] = 3; d[28] = 0x80; d[29] = 0x5D   // 改成 24 位、块对齐 3（字节率随便）
        d.append(contentsOf: [0x00, 0x00, 0x40, 0x00, 0x00, 0xC0])   // +0.5、-0.5
        let audio = try WAV.decode(d)
        #expect(audio.samples == [0.5, -0.5])
    }

    @Test func badWAVs() {
        #expect(throws: WAV.DecodeError.notWAV) { try WAV.decode(Data("hello".utf8)) }
        var noData = WAV.header(sampleRate: 16000, dataBytes: 0)
        noData.removeLast(8)
        #expect(throws: WAV.DecodeError.missingChunk("data")) { try WAV.decode(noData) }
        var eightBit = WAV.encode([1, 2], sampleRate: 16000)
        eightBit[34] = 8
        #expect(throws: WAV.DecodeError.self) { try WAV.decode(eightBit) }
    }

    @Test func truncatedDataUsesWhatIsThere() throws {
        var d = WAV.encode([100, 200, 300], sampleRate: 16000)
        d.removeLast(1)   // 最后一个采样只剩半个
        let audio = try WAV.decode(d)
        #expect(PCM.int16s(audio.samples) == [100, 200])
    }

    @Test func rawPCM() {
        let audio = WAV.decodeRaw(PCM.littleEndianBytes([5, -5, 7]), sampleRate: 24000)
        #expect(audio.sampleRate == 24000)
        #expect(PCM.int16s(audio.samples) == [5, -5, 7])
    }

    @Test func streamingWriterFinalizesHeader() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("hammock-audio-wav-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        let url = dir.appendingPathComponent("out.wav")
        let writer = try WAVFileWriter(url: url, sampleRate: 16000)
        let a: [Float] = [0.25, -0.25]
        a.withUnsafeBufferPointer { writer.write($0) }
        writer.finalize()
        #expect(try WAV.decode(Data(contentsOf: url)).samples == a)
        let b: [Float] = [0.5]
        b.withUnsafeBufferPointer { writer.write($0) }
        writer.close()
        #expect(try WAV.decode(Data(contentsOf: url)).samples == a + b)
        #expect(writer.samplesWritten == 3)
    }
}
