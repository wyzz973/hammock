// 屏幕流的码流格式：长度前缀转 Annex B、AUD 和参数集的位置、NAL 和 SPS 的解析、输出尺寸。纯数据，不碰系统。
import Foundation
import Testing
@testable import HammockDriver

private func hex(_ text: String) -> Data {
    var data = Data()
    var index = text.startIndex
    while index < text.endIndex {
        let next = text.index(index, offsetBy: 2)
        data.append(UInt8(text[index..<next], radix: 16)!)
        index = next
    }
    return data
}

/// 一份经过真实连接验证的 960×600 码流（x264 出的）里的参数集。
private let referenceSPS = hex("6742c01fd900f0137e59a8086812000003000200000300141e306490")
private let referencePPS = hex("68cb8cb2")
private let idrSlice = Data([0x65, 0x88, 0x80, 0x12, 0x34])
private let pSlice = Data([0x41, 0x9a, 0x01, 0x02])

private func lengthPrefixed(_ units: [Data], size: Int = 4) -> Data {
    var output = Data()
    for unit in units {
        for shift in stride(from: (size - 1) * 8, through: 0, by: -8) { output.append(UInt8((unit.count >> shift) & 0xff)) }
        output.append(unit)
    }
    return output
}

@Test func lengthPrefixedSamplesSplitIntoNALUnits() throws {
    #expect(try H264.nalUnits(lengthPrefixed: lengthPrefixed([idrSlice, pSlice]), lengthSize: 4) == [idrSlice, pSlice])
    #expect(try H264.nalUnits(lengthPrefixed: lengthPrefixed([pSlice], size: 2), lengthSize: 2) == [pSlice])
    var truncated = lengthPrefixed([idrSlice])
    truncated.removeLast()
    #expect(throws: NativeFailure.self) { try H264.nalUnits(lengthPrefixed: truncated, lengthSize: 4) }
    #expect(throws: NativeFailure.self) { try H264.nalUnits(lengthPrefixed: Data([0, 0, 0]), lengthSize: 4) }
    #expect(throws: NativeFailure.self) { try H264.nalUnits(lengthPrefixed: lengthPrefixed([pSlice]), lengthSize: 3) }
}

@Test func keyframesStartWithAnAUDFollowedBySPSAndPPS() throws {
    let unit = H264.accessUnit([idrSlice], parameterSets: [referencePPS, referenceSPS], keyframe: true)
    #expect(Array(unit.prefix(6)) == [0, 0, 0, 1, 0x09, 0x10])
    let units = H264.parseAnnexB(unit)
    #expect(units.map { H264.type($0)! } == [9, 7, 8, 5])
    #expect(units[1] == referenceSPS && units[2] == referencePPS && units[3] == idrSlice)
}

@Test func otherFramesCarryOnlyTheAUDAndTheirSlices() {
    let unit = H264.accessUnit([Data([0x09, 0xf0]), pSlice], parameterSets: [referenceSPS, referencePPS], keyframe: false)
    #expect(Array(unit.prefix(6)) == [0, 0, 0, 1, 0x09, 0x30])
    // 编码器自己带的 AUD 被换掉，参数集不进非关键帧。
    #expect(H264.parseAnnexB(unit).map { H264.type($0)! } == [9, 1])
    let withSets = H264.accessUnit([referenceSPS, referencePPS, pSlice], parameterSets: [referenceSPS, referencePPS], keyframe: false)
    #expect(H264.parseAnnexB(withSets).map { H264.type($0)! } == [9, 1])
}

@Test func parameterSetsAlreadyInTheSampleAreMovedAfterTheAUDNotDuplicated() {
    let unit = H264.accessUnit([Data([0x06, 0x05, 0x80]), referenceSPS, referencePPS, idrSlice], parameterSets: [referenceSPS, referencePPS], keyframe: true)
    #expect(H264.parseAnnexB(unit).map { H264.type($0)! } == [9, 7, 8, 6, 5])
}

@Test func annexBParsingAcceptsThreeAndFourByteStartCodes() {
    let stream = Data([0, 0, 0, 1, 0x09, 0x10, 0, 0, 1, 0x65, 0x88, 0x80, 0, 0, 0, 1, 0x41, 0x9a])
    #expect(H264.parseAnnexB(stream) == [Data([0x09, 0x10]), Data([0x65, 0x88, 0x80]), Data([0x41, 0x9a])])
    #expect(H264.parseAnnexB(Data([1, 2, 3])).isEmpty)
}

@Test func emulationPreventionBytesAreRemoved() {
    #expect(H264.rbsp(Data([0x65, 0x00, 0x00, 0x03, 0x01, 0x02])) == [0x00, 0x00, 0x01, 0x02])
    #expect(H264.rbsp(Data([0x65, 0x00, 0x03, 0x01])) == [0x00, 0x03, 0x01])
    #expect(H264.rbsp(Data([0x65, 1, 2, 3, 4]), limit: 2) == [1, 2])
}

@Test func sliceTypesComeFromTheSliceHeader() {
    #expect(H264.sliceType(Data([0x65, 0x88, 0x80])) == 7)   // I（IDR）
    #expect(H264.sliceType(Data([0x41, 0x9a])) == 5)         // P
    #expect(H264.sliceType(Data([0x41, 0x9e])) == 6)         // B：屏幕流里不许出现
    #expect(H264.sliceType(referenceSPS) == nil)
    #expect(H264.sliceType(Data([0x41])) == nil)
}

@Test func theReferenceSPSIsConstrainedBaseline960x600() throws {
    let sps = try #require(H264.parseSPS(referenceSPS))
    #expect(sps.profileIdc == 66 && sps.isConstrainedBaseline && sps.levelIdc == 31)
    #expect(sps.width == 960 && sps.height == 600 && sps.frameMbsOnly)
    let timing = try #require(sps.timing)
    #expect(timing.timeScale / timing.numUnitsInTick == 10)   // 5 帧每秒（场率记法）
    #expect(H264.parseSPS(referencePPS) == nil)
}

/// VideoToolbox 出的 960×600 Constrained Baseline 的 SPS：没有 VUI。
private let videoToolboxSPS = hex("2742c01fab407809bf2a")

@Test func aVUIWithTimingAndNoReorderingIsAddedToTheEncoderSPS() throws {
    let before = try #require(H264.parseSPS(videoToolboxSPS))
    #expect(before.timing == nil && before.width == 960 && before.height == 600 && before.isConstrainedBaseline)
    let rewritten = H264.withVUI(videoToolboxSPS, fps: 5)
    #expect(rewritten.first == videoToolboxSPS.first)
    let after = try #require(H264.parseSPS(rewritten))
    // 原有字段不变，只多了 VUI：时间信息是 5 帧每秒（场率记法 10）。
    #expect(after.width == 960 && after.height == 600 && after.isConstrainedBaseline && after.levelIdc == 31)
    #expect(after.maxNumRefFrames == before.maxNumRefFrames && after.frameMbsOnly)
    let timing = try #require(after.timing)
    #expect(timing.numUnitsInTick == 1 && timing.timeScale == 10)
    // 00 00 00、00 00 01、00 00 02 不会出现在 NAL 里面（防竞争字节加对了）。
    let bytes = [UInt8](rewritten)
    #expect(!(0..<(bytes.count - 2)).contains { bytes[$0] == 0 && bytes[$0 + 1] == 0 && bytes[$0 + 2] <= 2 })
    // 已经有 VUI 的不动；不是 SPS 的不动。
    #expect(H264.withVUI(referenceSPS, fps: 5) == referenceSPS)
    #expect(H264.withVUI(referencePPS, fps: 5) == referencePPS)
    #expect(H264.withVUI(Data([0x67, 0x42]), fps: 5) == Data([0x67, 0x42]))
}

@Test func bitWriterAndEscapeFollowTheSpec() {
    var writer = BitWriter()
    writer.writeUE(0)        // 1
    writer.writeUE(3)        // 00100
    writer.write(0b10, bits: 2)
    writer.writeTrailingBits()
    #expect(writer.bytes == [0b1001_0010, 0b1000_0000])
    var reader = BitReader(writer.bytes)
    #expect(reader.readUE() == 0 && reader.readUE() == 3 && reader.readBits(2) == 2)
    #expect(H264.escape([0, 0, 1, 0, 0, 0, 0, 0, 3, 5]) == [0, 0, 3, 1, 0, 0, 3, 0, 0, 3, 0, 3, 5])
    #expect(H264.rbsp(Data([0x67] + H264.escape([0, 0, 1, 0, 0, 0, 0, 0, 3, 5]))) == [0, 0, 1, 0, 0, 0, 0, 0, 3, 5])
}

@Test func outputSizeShrinksProportionallyToEvenDimensions() {
    #expect(ScreenStreamGeometry.outputSize(width: 2560, height: 1600, maxLongSide: 960) == (960, 600))
    #expect(ScreenStreamGeometry.outputSize(width: 3024, height: 1964, maxLongSide: 960) == (960, 624))
    #expect(ScreenStreamGeometry.outputSize(width: 1920, height: 1080, maxLongSide: 960) == (960, 540))
    #expect(ScreenStreamGeometry.outputSize(width: 1080, height: 1920, maxLongSide: 960) == (540, 960))
    // 不放大，只取偶数。
    #expect(ScreenStreamGeometry.outputSize(width: 800, height: 600, maxLongSide: 960) == (800, 600))
    #expect(ScreenStreamGeometry.outputSize(width: 1001, height: 701, maxLongSide: 4096) == (1002, 702))
    // 长边不超过上限（奇数上限取下面的偶数），每边至少 32。
    #expect(ScreenStreamGeometry.outputSize(width: 3024, height: 1964, maxLongSide: 961).width == 960)
    #expect(ScreenStreamGeometry.outputSize(width: 4000, height: 40, maxLongSide: 960) == (960, 32))
    #expect(ScreenStreamGeometry.outputSize(width: .nan, height: 0, maxLongSide: 960) == (32, 32))
}
