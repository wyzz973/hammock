// 整块屏的画面怎么算：缩小、裁一块编成 JPEG、两张之间哪儿变了、落点周围还是不是原来的样子。
// 只算，不采也不存：采在 ScreenLookSource.swift，记账在 ScreenLookTrack.swift。
//
// 灰度格子的做法改编自 MiniSkydive（Apache-2.0，提交 c12346c）的 app/Sources/MiniSkydiveKit/Capture/ScreenCaptureEngine.swift，有改动：
// 比的是缩小的原图、再按格子数，这样一个字、一个勾也看得见；闪动的光标单独认出来不算。
import Accelerate
import CoreGraphics
import CoreVideo
import Foundation
import ImageIO
import UniformTypeIdentifiers

/// 缩小了留在内存里的一张画面：BGRA，一行紧挨一行。`since`、`trail`、`expect` 都用它，从不落盘。
struct LookPicture: Sendable, Equatable {
    /// 长边最多这么多像素。
    static let longSide = 960
    let width: Int
    let height: Int
    let bytes: [UInt8]

    init(width: Int, height: Int, bytes: [UInt8]) {
        precondition(bytes.count == width * height * 4)
        self.width = width
        self.height = height
        self.bytes = bytes
    }

    /// 从一帧原始画面缩出来。格式不是 BGRA、读不到像素时返回 nil。
    init?(_ pixels: CVPixelBuffer, longSide: Int = LookPicture.longSide) {
        let full = LookCrop(x: 0, y: 0, width: CVPixelBufferGetWidth(pixels), height: CVPixelBufferGetHeight(pixels))
        let size = LookPixels.fit(width: full.width, height: full.height, longSide: longSide)
        guard let bytes = LookPixels.scaled(pixels, crop: full, width: size.width, height: size.height) else { return nil }
        self.init(width: size.width, height: size.height, bytes: bytes)
    }
}

/// 原始画面里的一块，像素。
struct LookCrop: Equatable, Sendable {
    var x: Int
    var y: Int
    var width: Int
    var height: Int
}

enum LookPixels {
    /// 等比缩到长边不超过 `longSide`，不放大。
    static func fit(width: Int, height: Int, longSide: Int) -> (width: Int, height: Int) {
        let long = max(width, height)
        guard long > longSide, long > 0 else { return (max(1, width), max(1, height)) }
        let ratio = Double(longSide) / Double(long)
        return (max(1, Int((Double(width) * ratio).rounded())), max(1, Int((Double(height) * ratio).rounded())))
    }

    /// 裁出一块，缩到给定大小，得到一行紧挨一行的 BGRA。大小一样时是照抄。
    static func scaled(_ pixels: CVPixelBuffer, crop: LookCrop, width: Int, height: Int) -> [UInt8]? {
        guard width > 0, height > 0 else { return nil }
        return withCrop(pixels, crop) { source in
            [UInt8](unsafeUninitializedCapacity: width * height * 4) { out, count in
                count = 0
                guard let base = out.baseAddress else { return }
                if scale(source, into: base, width: width, height: height) { count = width * height * 4 }
            }
        }.flatMap { $0.count == width * height * 4 ? $0 : nil }
    }

    /// 裁出一块，长边超过 `maxLongSide` 才缩小，编成 JPEG。直接写进要编码的那块内存，不多抄一遍。
    static func jpeg(_ pixels: CVPixelBuffer, crop: LookCrop, maxLongSide: Int, quality: Double) throws -> (data: Data, width: Int, height: Int) {
        let size = fit(width: crop.width, height: crop.height, longSide: maxLongSide)
        let count = size.width * size.height * 4
        let memory = UnsafeMutableRawPointer.allocate(byteCount: count, alignment: 64)
        let written = withCrop(pixels, crop) { scale($0, into: memory.assumingMemoryBound(to: UInt8.self), width: size.width, height: size.height) } ?? false
        let data = Data(bytesNoCopy: memory, count: count, deallocator: .custom { pointer, _ in pointer.deallocate() })
        guard written else { throw NativeFailure(code: "CAPTURE_FAILED", message: "Cannot read the captured screen picture") }
        return (try jpeg(data, width: size.width, height: size.height, quality: quality), size.width, size.height)
    }

    /// 把留在内存里的缩小画面编成 JPEG，长边超过 `maxLongSide` 才再缩。
    static func jpeg(_ picture: LookPicture, maxLongSide: Int, quality: Double) throws -> (data: Data, width: Int, height: Int) {
        let size = fit(width: picture.width, height: picture.height, longSide: maxLongSide)
        var bytes = Data(count: size.width * size.height * 4)
        let written = picture.bytes.withUnsafeBytes { source in
            bytes.withUnsafeMutableBytes { target in
                let view = vImage_Buffer(data: UnsafeMutableRawPointer(mutating: source.baseAddress!), height: vImagePixelCount(picture.height),
                                         width: vImagePixelCount(picture.width), rowBytes: picture.width * 4)
                return scale(view, into: target.baseAddress!.assumingMemoryBound(to: UInt8.self), width: size.width, height: size.height)
            }
        }
        guard written else { throw NativeFailure(code: "CAPTURE_FAILED", message: "Cannot scale the kept screen picture") }
        return (try jpeg(bytes, width: size.width, height: size.height, quality: quality), size.width, size.height)
    }

    private static func jpeg(_ bytes: Data, width: Int, height: Int, quality: Double) throws -> Data {
        guard let provider = CGDataProvider(data: bytes as CFData), let space = CGColorSpace(name: CGColorSpace.sRGB),
              let image = CGImage(width: width, height: height, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: width * 4, space: space,
                                  bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue),
                                  provider: provider, decode: nil, shouldInterpolate: false, intent: .defaultIntent) else {
            throw NativeFailure(code: "CAPTURE_FAILED", message: "Cannot build the screen picture")
        }
        let data = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(data as CFMutableData, UTType.jpeg.identifier as CFString, 1, nil) else {
            throw NativeFailure(code: "NATIVE_ERROR", message: "Cannot create JPEG encoder")
        }
        CGImageDestinationAddImage(destination, image, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
        guard CGImageDestinationFinalize(destination) else { throw NativeFailure(code: "NATIVE_ERROR", message: "JPEG encoding failed") }
        return Data(referencing: data)
    }

    private static func withCrop<T>(_ pixels: CVPixelBuffer, _ crop: LookCrop, _ body: (vImage_Buffer) -> T) -> T? {
        guard CVPixelBufferGetPixelFormatType(pixels) == kCVPixelFormatType_32BGRA, crop.width > 0, crop.height > 0, crop.x >= 0, crop.y >= 0,
              crop.x + crop.width <= CVPixelBufferGetWidth(pixels), crop.y + crop.height <= CVPixelBufferGetHeight(pixels),
              CVPixelBufferLockBaseAddress(pixels, .readOnly) == kCVReturnSuccess else { return nil }
        defer { CVPixelBufferUnlockBaseAddress(pixels, .readOnly) }
        guard let base = CVPixelBufferGetBaseAddress(pixels) else { return nil }
        let stride = CVPixelBufferGetBytesPerRow(pixels)
        return body(vImage_Buffer(data: base + crop.y * stride + crop.x * 4, height: vImagePixelCount(crop.height),
                                  width: vImagePixelCount(crop.width), rowBytes: stride))
    }

    private static func scale(_ source: vImage_Buffer, into target: UnsafeMutablePointer<UInt8>, width: Int, height: Int) -> Bool {
        if source.width == vImagePixelCount(width), source.height == vImagePixelCount(height) {
            for row in 0..<height { memcpy(target + row * width * 4, source.data + row * source.rowBytes, width * 4) }
            return true
        }
        var source = source
        var output = vImage_Buffer(data: target, height: vImagePixelCount(height), width: vImagePixelCount(width), rowBytes: width * 4)
        return vImageScale_ARGB8888(&source, &output, nil, vImage_Flags(kvImageNoFlags)) == kvImageNoError
    }
}

/// 两张画面之间变了多少。
struct LookChange: Sendable, Equatable {
    /// 变了的格子占多少，0 到 1。
    var share: Double
    /// 变了的那一块，缩小画面上的像素；没变时是 nil。
    var box: CGRect?
    /// 分成几处：大的在前，最多 `LookCompare.partLimit` 处。亮了一盏小灯，整张图里不起眼，单说这一处模型才知道往哪儿看。
    var parts: [CGRect] = []

    static let none = LookChange(share: 0, box: nil)
    var isNone: Bool { share == 0 }
}

/// 比较两张缩小的画面。
enum LookCompare {
    /// 长边分多少格。
    static let cellsAlongLongSide = 96
    /// 一个像素的某个颜色差得比这个多才算变了。
    static let pixelThreshold = 8
    /// 光标的样子：细细一竖。缩小的画面上最宽、最矮、最高这么多像素。
    static let caret = (maxWidth: 3, minHeight: 4, maxHeight: 40)
    /// 变了的地方最多说这么多处。
    static let partLimit = 6

    /// 哪儿变了。`ignoring` 是正在一闪一闪的地方，整块都在里面的变化不算。大小不一样的两张没法比，返回 nil。
    static func changes(_ old: LookPicture, _ new: LookPicture, ignoring: [CGRect] = []) -> LookChange? {
        guard old.width == new.width, old.height == new.height else { return nil }
        let width = new.width, height = new.height
        let cell = max(1, (max(width, height) + cellsAlongLongSide - 1) / cellsAlongLongSide)
        let columns = (width + cell - 1) / cell, rows = (height + cell - 1) / cell
        /// 每一格里变了的像素的外框；maxX 为 -1 表示没变。
        var boxes = [Box](repeating: Box(), count: columns * rows)
        var any = false
        old.bytes.withUnsafeBytes { oldBytes in
            new.bytes.withUnsafeBytes { newBytes in
                boxes.withUnsafeMutableBufferPointer { boxes in
                    let before = oldBytes.baseAddress!.assumingMemoryBound(to: UInt8.self), after = newBytes.baseAddress!.assumingMemoryBound(to: UInt8.self)
                    let stride = width * 4
                    for y in 0..<height {
                        let a = before + y * stride, b = after + y * stride
                        // 绝大多数行一个字节都没变。
                        if memcmp(a, b, stride) == 0 { continue }
                        let line = (y / cell) * columns
                        var x = 0
                        while x < width {
                            let i = x * 4
                            if abs(Int32(a[i]) - Int32(b[i])) > Int32(pixelThreshold) || abs(Int32(a[i + 1]) - Int32(b[i + 1])) > Int32(pixelThreshold)
                                || abs(Int32(a[i + 2]) - Int32(b[i + 2])) > Int32(pixelThreshold) {
                                boxes[line + x / cell].add(Int32(x), Int32(y))
                                any = true
                            }
                            x += 1
                        }
                    }
                }
            }
        }
        guard any else { return LookChange.none }
        var changed = 0
        var union: Box?
        let all = boxes
        var kept = [Box](repeating: Box(), count: boxes.count)
        for group in groups(&boxes, columns: columns, rows: rows, reach: 1) {
            if isCaret(group.box) || ignoring.contains(where: { $0.contains(group.box.rect) }) { continue }
            changed += group.cells.count
            union = union.map { $0.union(group.box) } ?? group.box
            for cell in group.cells { kept[cell] = all[cell] }
        }
        guard let union else { return LookChange.none }
        // 隔着一格以内的算同一处：一行字中间的空白不该把它拆成好几处。
        let parts = groups(&kept, columns: columns, rows: rows, reach: 2).map(\.box.rect).sorted { $0.width * $0.height > $1.width * $1.height }
        return LookChange(share: Double(changed) / Double(columns * rows), box: union.rect, parts: Array(parts.prefix(partLimit)))
    }

    static func isCaret(_ rect: CGRect) -> Bool {
        Int(rect.width) <= caret.maxWidth && Int(rect.height) >= caret.minHeight && Int(rect.height) <= caret.maxHeight && rect.height >= rect.width * 2
    }

    private static func isCaret(_ box: Box) -> Bool { isCaret(box.rect) }

    struct Box {
        var minX = Int32.max, minY = Int32.max, maxX: Int32 = -1, maxY: Int32 = -1
        var isEmpty: Bool { maxX < 0 }
        mutating func add(_ x: Int32, _ y: Int32) {
            minX = min(minX, x); minY = min(minY, y); maxX = max(maxX, x); maxY = max(maxY, y)
        }
        func union(_ other: Box) -> Box {
            Box(minX: min(minX, other.minX), minY: min(minY, other.minY), maxX: max(maxX, other.maxX), maxY: max(maxY, other.maxY))
        }
        var rect: CGRect { CGRect(x: Double(minX), y: Double(minY), width: Double(maxX - minX + 1), height: Double(maxY - minY + 1)) }
    }

    /// 挨在一起的变了的格子归成一组：光标在闪的同时别处也在变，要能分开看。`reach`：横竖斜几格以内算挨着。
    private static func groups(_ boxes: inout [Box], columns: Int, rows: Int, reach: Int) -> [(cells: [Int], box: Box)] {
        var result: [(cells: [Int], box: Box)] = []
        var pending: [Int] = []
        for start in boxes.indices where !boxes[start].isEmpty {
            var box = Box(), cells: [Int] = []
            pending.append(start)
            box = boxes[start]
            boxes[start] = Box()
            while let index = pending.popLast() {
                cells.append(index)
                let column = index % columns, row = index / columns
                for y in max(0, row - reach)...min(rows - 1, row + reach) {
                    for x in max(0, column - reach)...min(columns - 1, column + reach) {
                        let next = y * columns + x
                        guard !boxes[next].isEmpty else { continue }
                        box = box.union(boxes[next])
                        boxes[next] = Box()
                        pending.append(next)
                    }
                }
            }
            result.append((cells, box))
        }
        return result
    }

    // ───── 落点周围 ─────

    /// 落点周围那一块差了多少，0 是一样，1 是完全不一样。`x`、`y`、`radius` 是缩小画面上的像素。
    ///
    /// 看的是花纹：每个颜色先各自减掉平均值再比，所以整体亮一点暗一点不算；整块换了颜色另外算。
    /// 上下左右各错开 2 像素取最像的一次：画面重画时常常挪半个点。
    /// 除了正方的一块，还横着多看一倍（`rowSpan`）：列表滚了一行，图标还是那个图标，只有旁边的字认得出换了行。
    /// 几个数是用离屏画出来的列表量的（ScreenTargetTests.swift）：滚一行在字上 0.31 以上、在图标上 0.25 以上，
    /// 悬停变色、挪一点、光标都在 0.22 以下，正好分在缺省的 0.25 两边。
    static func difference(_ old: LookPicture, _ new: LookPicture, x: Double, y: Double, radius: Double) -> Double? {
        guard old.width == new.width, old.height == new.height, let square = nearest(old, new, x: x, y: y, across: radius, down: radius),
              let row = nearest(old, new, x: x, y: y, across: radius * rowSpan, down: radius) else { return nil }
        return min(1, max(square, row * rowWeight))
    }

    private static let rowSpan = 2.0
    private static let rowWeight = 1.4

    private static func nearest(_ old: LookPicture, _ new: LookPicture, x: Double, y: Double, across: Double, down: Double) -> Double? {
        let left = max(0, Int((x - across).rounded())), right = min(old.width - 1, Int((x + across).rounded()))
        let top = max(0, Int((y - down).rounded())), bottom = min(old.height - 1, Int((y + down).rounded()))
        guard left <= right, top <= bottom else { return nil }
        var best = 1.0
        for shift in shifts {
            // 错开之后还要整块在画面里；贴着边的那几种错法就不试了。
            guard left + shift.x >= 0, right + shift.x < new.width, top + shift.y >= 0, bottom + shift.y < new.height else { continue }
            best = min(best, difference(old, new, left...right, top...bottom, shift))
            if best == 0 { break }
        }
        return best
    }

    private static let shifts: [(x: Int, y: Int)] = (-2...2).flatMap { y in (-2...2).map { (x: $0, y: y) } }.sorted { abs($0.x) + abs($0.y) < abs($1.x) + abs($1.y) }
    /// 花纹很淡的地方，几级的差别不能算成“全变了”：分母至少按每个像素这么多级算。
    private static let faintness = 40.0
    /// 整块的平均颜色差这么多级以内不算；再多出 `colorSpan` 级就算完全不一样。
    private static let colorAllowance = 16.0
    private static let colorSpan = 64.0

    private static func difference(_ old: LookPicture, _ new: LookPicture, _ xs: ClosedRange<Int>, _ ys: ClosedRange<Int>, _ shift: (x: Int, y: Int)) -> Double {
        let count = Double(xs.count * ys.count)
        return old.bytes.withUnsafeBufferPointer { a in
            new.bytes.withUnsafeBufferPointer { b in
                var pattern = 0.0, contrast = 0.0, color = 0.0
                for channel in 0..<3 {
                    var sumA = 0, sumB = 0
                    for y in ys {
                        let rowA = y * old.width * 4 + channel, rowB = (y + shift.y) * new.width * 4 + shift.x * 4 + channel
                        for x in xs { sumA += Int(a[rowA + x * 4]); sumB += Int(b[rowB + x * 4]) }
                    }
                    let meanA = Double(sumA) / count, meanB = Double(sumB) / count
                    for y in ys {
                        let rowA = y * old.width * 4 + channel, rowB = (y + shift.y) * new.width * 4 + shift.x * 4 + channel
                        for x in xs {
                            let left = Double(a[rowA + x * 4]) - meanA, right = Double(b[rowB + x * 4]) - meanB
                            pattern += abs(left - right)
                            contrast += abs(left) + abs(right)
                        }
                    }
                    color = max(color, abs(meanA - meanB))
                }
                let structure = pattern / max(contrast, faintness * count * 3)
                return min(1, max(structure, max(0, color - colorAllowance) / colorSpan))
            }
        }
    }
}
