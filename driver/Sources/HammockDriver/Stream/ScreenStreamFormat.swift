// 屏幕流的码流格式：VideoToolbox 输出的长度前缀格式转成 Annex B，以及核对码流用的 NAL 解析。纯数据处理，不碰系统。
import Foundation

/// H.264 码流的拼装和解析。拼装用于屏幕流的每一帧；解析用于测试和诊断（每帧以 AUD 开头、关键帧带 SPS/PPS、没有 B 帧）。
enum H264 {
    static let startCode: [UInt8] = [0, 0, 0, 1]

    enum NALType {
        static let slice: UInt8 = 1
        static let idr: UInt8 = 5
        static let sei: UInt8 = 6
        static let sps: UInt8 = 7
        static let pps: UInt8 = 8
        static let aud: UInt8 = 9
    }

    static func type(_ nal: Data) -> UInt8? { nal.first.map { $0 & 0x1f } }

    /// 长度前缀格式（AVCC，VideoToolbox 的输出）拆成 NAL 单元。`lengthSize` 是长度字段的字节数，取自格式描述（通常是 4）。
    static func nalUnits(lengthPrefixed data: Data, lengthSize: Int) throws -> [Data] {
        guard [1, 2, 4].contains(lengthSize) else {
            throw NativeFailure(code: "ENCODER_FORMAT", message: "Unsupported NAL length size \(lengthSize)")
        }
        var units: [Data] = []
        var offset = data.startIndex
        while offset < data.endIndex {
            guard data.endIndex - offset >= lengthSize else {
                throw NativeFailure(code: "ENCODER_FORMAT", message: "Truncated NAL length field")
            }
            var length = 0
            for index in 0..<lengthSize { length = (length << 8) | Int(data[offset + index]) }
            offset += lengthSize
            guard length > 0, data.endIndex - offset >= length else {
                throw NativeFailure(code: "ENCODER_FORMAT", message: "NAL length \(length) exceeds the sample")
            }
            units.append(Data(data[offset..<(offset + length)]))
            offset += length
        }
        return units
    }

    /// AUD 的载荷字节：primary_pic_type（关键帧 0：只有 I 片；其余 1：I、P 片）加 rbsp 结束位。与 x264 的写法相同。
    static func audPayload(keyframe: Bool) -> UInt8 { keyframe ? 0x10 : 0x30 }

    /// 拼一帧 Annex B：AUD 打头；关键帧在 AUD 之后带 SPS、PPS；其后是这一帧的 NAL 单元。
    /// 编码器自己带的 AUD 去掉；参数集只在关键帧里出现一次（编码器已经在数据里带了就不重复加）。起始码一律四字节。
    static func accessUnit(_ units: [Data], parameterSets: [Data], keyframe: Bool) -> Data {
        let carriesParameters = units.contains { type($0) == NALType.sps } && units.contains { type($0) == NALType.pps }
        let body = units.filter { unit in
            guard let kind = type(unit), kind != NALType.aud else { return false }
            // 非关键帧不带参数集，保证“关键帧带 SPS/PPS、别的帧不带”这条规则简单可查。
            if !keyframe && (kind == NALType.sps || kind == NALType.pps) { return false }
            return true
        }
        var output = Data(capacity: body.reduce(16) { $0 + $1.count + 4 } + parameterSets.reduce(0) { $0 + $1.count + 4 })
        output.append(contentsOf: startCode)
        output.append(NALType.aud)
        output.append(audPayload(keyframe: keyframe))
        if keyframe && !carriesParameters {
            // SPS 在前、PPS 在后。
            for set in parameterSets.sorted(by: { (type($0) ?? 0) < (type($1) ?? 0) }) {
                output.append(contentsOf: startCode)
                output.append(set)
            }
        }
        if keyframe && carriesParameters {
            // 编码器带了参数集时把它们挪到 AUD 之后、其余单元之前。
            for unit in body where type(unit) == NALType.sps || type(unit) == NALType.pps {
                output.append(contentsOf: startCode)
                output.append(unit)
            }
        }
        for unit in body where !(keyframe && carriesParameters && (type(unit) == NALType.sps || type(unit) == NALType.pps)) {
            output.append(contentsOf: startCode)
            output.append(unit)
        }
        return output
    }

    /// Annex B 拆成 NAL 单元，三字节和四字节起始码都认。返回的每一项不含起始码。
    static func parseAnnexB(_ data: Data) -> [Data] {
        let bytes = [UInt8](data)
        var starts: [(code: Int, payload: Int)] = []
        var index = 0
        while index + 2 < bytes.count {
            if bytes[index] == 0, bytes[index + 1] == 0 {
                if bytes[index + 2] == 1 { starts.append((index, index + 3)); index += 3; continue }
                if index + 3 < bytes.count, bytes[index + 2] == 0, bytes[index + 3] == 1 { starts.append((index, index + 4)); index += 4; continue }
            }
            index += 1
        }
        return starts.enumerated().map { position, start in
            let end = position + 1 < starts.count ? starts[position + 1].code : bytes.count
            return Data(bytes[start.payload..<max(start.payload, end)])
        }
    }

    /// 去掉 NAL 头之后的防竞争字节（00 00 03 → 00 00），最多取 `limit` 个字节。
    static func rbsp(_ nal: Data, limit: Int = Int.max) -> [UInt8] {
        var output: [UInt8] = []
        var zeros = 0
        for byte in nal.dropFirst() {
            if output.count >= limit { break }
            if zeros >= 2 && byte == 3 { zeros = 0; continue }
            output.append(byte)
            zeros = byte == 0 ? zeros + 1 : 0
        }
        return output
    }

    /// 片头里的 slice_type（0–9；对 5 取余后 0 是 P、1 是 B、2 是 I）。不是片或者解析失败时为 nil。
    static func sliceType(_ nal: Data) -> Int? {
        guard let kind = type(nal), kind == NALType.slice || kind == NALType.idr else { return nil }
        var reader = BitReader(rbsp(nal, limit: 16))
        guard reader.readUE() != nil, let slice = reader.readUE(), slice <= 9 else { return nil }
        return slice
    }

    /// SPS 里核对码流要用的字段。
    struct SequenceParameters: Equatable {
        var profileIdc: Int
        var constraintFlags: Int
        var levelIdc: Int
        var width: Int
        var height: Int
        var maxNumRefFrames: Int
        var frameMbsOnly: Bool
        /// VUI 里的时间信息（num_units_in_tick、time_scale），没有时为 nil。
        var timing: (numUnitsInTick: Int, timeScale: Int)?

        /// Constrained Baseline：profile_idc 66 且 constraint_set1_flag 为 1。
        var isConstrainedBaseline: Bool { profileIdc == 66 && constraintFlags & 0x40 != 0 }

        static func == (lhs: SequenceParameters, rhs: SequenceParameters) -> Bool {
            lhs.profileIdc == rhs.profileIdc && lhs.constraintFlags == rhs.constraintFlags && lhs.levelIdc == rhs.levelIdc
                && lhs.width == rhs.width && lhs.height == rhs.height && lhs.maxNumRefFrames == rhs.maxNumRefFrames
                && lhs.frameMbsOnly == rhs.frameMbsOnly && lhs.timing?.numUnitsInTick == rhs.timing?.numUnitsInTick
                && lhs.timing?.timeScale == rhs.timing?.timeScale
        }
    }

    /// 解析 SPS（含 High 系列的色度字段和 VUI 的时间信息）。不是 SPS 或解析失败时为 nil。
    static func parseSPS(_ nal: Data) -> SequenceParameters? {
        guard type(nal) == NALType.sps else { return nil }
        return parseSequence(rbsp(nal))?.parameters
    }

    /// 给没有 VUI 的 SPS 加上 VUI（VideoToolbox 出的 SPS 不带）：时间信息（`fps` 帧每秒，场率记法 time_scale = 2 × fps）、
    /// BT.709 的颜色描述（视频范围）、bitstream_restriction（max_num_reorder_frames 为 0）。后一项让解码器确知没有重排，
    /// 不按级别去猜一个缓冲深度、白白攒几帧再出图——经过验证的那份 x264 码流也带这些。已经有 VUI 或者解析失败时原样返回。
    static func withVUI(_ nal: Data, fps: Int) -> Data {
        guard type(nal) == NALType.sps, let header = nal.first, fps > 0 else { return nal }
        let payload = rbsp(nal)
        guard let (parameters, vuiFlag) = parseSequence(payload) else { return nal }
        var reader = BitReader(payload)
        var writer = BitWriter()
        for _ in 0..<vuiFlag {
            guard let bit = reader.readBit() else { return nal }
            writer.writeBit(bit)
        }
        guard reader.readBit() == 0 else { return nal }
        writer.writeBit(1)                       // vui_parameters_present_flag
        writer.writeBit(0)                       // aspect_ratio_info_present_flag
        writer.writeBit(0)                       // overscan_info_present_flag
        writer.writeBit(1)                       // video_signal_type_present_flag
        writer.write(5, bits: 3)                 //   video_format：未指定
        writer.writeBit(0)                       //   video_full_range_flag：视频范围（420v）
        writer.writeBit(1)                       //   colour_description_present_flag
        writer.write(1, bits: 8)                 //   colour_primaries：BT.709
        writer.write(1, bits: 8)                 //   transfer_characteristics：BT.709
        writer.write(1, bits: 8)                 //   matrix_coefficients：BT.709
        writer.writeBit(0)                       // chroma_loc_info_present_flag
        writer.writeBit(1)                       // timing_info_present_flag
        writer.write(1, bits: 32)                //   num_units_in_tick
        writer.write(2 * fps, bits: 32)          //   time_scale
        writer.writeBit(0)                       //   fixed_frame_rate_flag：画面不变时帧间隔会变长
        writer.writeBit(0)                       // nal_hrd_parameters_present_flag
        writer.writeBit(0)                       // vcl_hrd_parameters_present_flag
        writer.writeBit(0)                       // pic_struct_present_flag
        writer.writeBit(1)                       // bitstream_restriction_flag
        writer.writeBit(1)                       //   motion_vectors_over_pic_boundaries_flag
        writer.writeUE(0)                        //   max_bytes_per_pic_denom
        writer.writeUE(0)                        //   max_bits_per_mb_denom
        writer.writeUE(15)                       //   log2_max_mv_length_horizontal
        writer.writeUE(15)                       //   log2_max_mv_length_vertical
        writer.writeUE(0)                        //   max_num_reorder_frames
        writer.writeUE(max(1, parameters.maxNumRefFrames))   //   max_dec_frame_buffering
        writer.writeTrailingBits()
        return Data([header] + escape(writer.bytes))
    }

    /// RBSP 加回防竞争字节（00 00 后面跟 00–03 时插一个 03）。
    static func escape(_ payload: [UInt8]) -> [UInt8] {
        var output: [UInt8] = []
        output.reserveCapacity(payload.count + 4)
        var zeros = 0
        for byte in payload {
            if zeros >= 2 && byte <= 3 {
                output.append(3)
                zeros = 0
            }
            output.append(byte)
            zeros = byte == 0 ? zeros + 1 : 0
        }
        return output
    }

    /// SPS 的 RBSP 解析，另外给出 vui_parameters_present_flag 所在的位（从 RBSP 开头数）。
    private static func parseSequence(_ payload: [UInt8]) -> (parameters: SequenceParameters, vuiFlag: Int)? {
        var reader = BitReader(payload)
        guard let profile = reader.readBits(8), let constraints = reader.readBits(8), let level = reader.readBits(8),
              reader.readUE() != nil else { return nil }
        var chromaFormat = 1
        if [100, 110, 122, 244, 44, 83, 86, 118, 128, 138, 139, 134, 135].contains(profile) {
            guard let format = reader.readUE() else { return nil }
            chromaFormat = format
            if format == 3 { guard reader.readBit() != nil else { return nil } }
            guard reader.readUE() != nil, reader.readUE() != nil, reader.readBit() != nil, let scaling = reader.readBit() else { return nil }
            if scaling == 1 {
                for list in 0..<(format == 3 ? 12 : 8) {
                    guard let present = reader.readBit() else { return nil }
                    if present == 1 { guard skipScalingList(&reader, size: list < 6 ? 16 : 64) else { return nil } }
                }
            }
        }
        guard reader.readUE() != nil, let pocType = reader.readUE() else { return nil }
        if pocType == 0 {
            guard reader.readUE() != nil else { return nil }
        } else if pocType == 1 {
            guard reader.readBit() != nil, reader.readSE() != nil, reader.readSE() != nil, let cycle = reader.readUE() else { return nil }
            for _ in 0..<cycle { guard reader.readSE() != nil else { return nil } }
        }
        guard let refs = reader.readUE(), reader.readBit() != nil, let widthMbs = reader.readUE(), let heightUnits = reader.readUE(),
              let frameMbsOnly = reader.readBit() else { return nil }
        if frameMbsOnly == 0 { guard reader.readBit() != nil else { return nil } }
        guard reader.readBit() != nil, let cropping = reader.readBit() else { return nil }
        var crop = (left: 0, right: 0, top: 0, bottom: 0)
        if cropping == 1 {
            guard let left = reader.readUE(), let right = reader.readUE(), let top = reader.readUE(), let bottom = reader.readUE() else { return nil }
            crop = (left, right, top, bottom)
        }
        let subWidth = chromaFormat == 1 || chromaFormat == 2 ? 2 : 1
        let subHeight = chromaFormat == 1 ? 2 : 1
        let cropUnitX = chromaFormat == 0 ? 1 : subWidth
        let cropUnitY = (chromaFormat == 0 ? 1 : subHeight) * (2 - frameMbsOnly)
        let width = (widthMbs + 1) * 16 - cropUnitX * (crop.left + crop.right)
        let height = (2 - frameMbsOnly) * (heightUnits + 1) * 16 - cropUnitY * (crop.top + crop.bottom)
        let vuiFlag = reader.position
        var timing: (Int, Int)?
        guard let vui = reader.readBit() else { return nil }
        if vui == 1 { timing = readTiming(&reader) }
        return (SequenceParameters(profileIdc: profile, constraintFlags: constraints, levelIdc: level, width: width, height: height,
                                   maxNumRefFrames: refs, frameMbsOnly: frameMbsOnly == 1, timing: timing), vuiFlag)
    }

    private static func skipScalingList(_ reader: inout BitReader, size: Int) -> Bool {
        var last = 8, next = 8
        for _ in 0..<size where next != 0 {
            guard let delta = reader.readSE() else { return false }
            next = (last + delta + 256) % 256
            last = next == 0 ? last : next
        }
        return true
    }

    /// VUI 开头到 timing_info 为止的字段。读不到时为 nil。
    private static func readTiming(_ reader: inout BitReader) -> (Int, Int)? {
        guard let aspect = reader.readBit() else { return nil }
        if aspect == 1 {
            guard let idc = reader.readBits(8) else { return nil }
            if idc == 255 { guard reader.readBits(16) != nil, reader.readBits(16) != nil else { return nil } }
        }
        guard let overscan = reader.readBit() else { return nil }
        if overscan == 1 { guard reader.readBit() != nil else { return nil } }
        guard let signal = reader.readBit() else { return nil }
        if signal == 1 {
            guard reader.readBits(3) != nil, reader.readBit() != nil, let colour = reader.readBit() else { return nil }
            if colour == 1 { guard reader.readBits(24) != nil else { return nil } }
        }
        guard let chroma = reader.readBit() else { return nil }
        if chroma == 1 { guard reader.readUE() != nil, reader.readUE() != nil else { return nil } }
        guard let present = reader.readBit(), present == 1, let units = reader.readBits(32), let scale = reader.readBits(32) else { return nil }
        return (units, scale)
    }
}

/// 按位写 RBSP（给 SPS 补 VUI 用）。
struct BitWriter {
    private(set) var bytes: [UInt8] = []
    private var count = 0

    mutating func writeBit(_ bit: Int) {
        if count % 8 == 0 { bytes.append(0) }
        if bit != 0 { bytes[bytes.count - 1] |= UInt8(0x80) >> UInt8(count % 8) }
        count += 1
    }

    mutating func write(_ value: Int, bits: Int) {
        for shift in stride(from: bits - 1, through: 0, by: -1) { writeBit((value >> shift) & 1) }
    }

    mutating func writeUE(_ value: Int) {
        let code = value + 1
        let length = Int.bitWidth - code.leadingZeroBitCount
        write(0, bits: length - 1)
        write(code, bits: length)
    }

    /// rbsp_trailing_bits：一个 1，再补 0 到字节边界。
    mutating func writeTrailingBits() {
        writeBit(1)
        while count % 8 != 0 { writeBit(0) }
    }
}

/// 按位读取 RBSP，含无符号和有符号的指数哥伦布码。
struct BitReader {
    private let bytes: [UInt8]
    private(set) var position = 0

    init(_ bytes: [UInt8]) { self.bytes = bytes }

    mutating func readBit() -> Int? {
        guard position < bytes.count * 8 else { return nil }
        let bit = Int(bytes[position / 8] >> (7 - UInt8(position % 8))) & 1
        position += 1
        return bit
    }

    mutating func readBits(_ count: Int) -> Int? {
        var value = 0
        for _ in 0..<count {
            guard let bit = readBit() else { return nil }
            value = (value << 1) | bit
        }
        return value
    }

    mutating func readUE() -> Int? {
        var zeros = 0
        while true {
            guard let bit = readBit() else { return nil }
            if bit == 1 { break }
            zeros += 1
            if zeros > 31 { return nil }
        }
        guard let rest = readBits(zeros) else { return nil }
        return (1 << zeros) - 1 + rest
    }

    mutating func readSE() -> Int? {
        guard let code = readUE() else { return nil }
        return code % 2 == 1 ? (code + 1) / 2 : -(code / 2)
    }
}

/// 屏幕流的输出尺寸。
enum ScreenStreamGeometry {
    /// 按长边上限等比缩小（不放大），宽高取最接近的偶数（4:2:0 要求），长边不超过上限，每边至少 32。
    static func outputSize(width: Double, height: Double, maxLongSide: Int) -> (width: Int, height: Int) {
        let width = width.isFinite && width >= 1 ? width : 1, height = height.isFinite && height >= 1 ? height : 1
        let factor = min(1, Double(maxLongSide) / max(width, height))
        let cap = max(32, (maxLongSide / 2) * 2)
        func even(_ value: Double) -> Int { min(cap, max(32, Int((value / 2).rounded()) * 2)) }
        return (even(width * factor), even(height * factor))
    }
}
