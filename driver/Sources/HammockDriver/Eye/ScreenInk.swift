// 原始像素上的几件基本活：认字（ScreenReading.swift、ScreenLedger.swift）和找图形（ScreenShapes.swift）都从这里拿。
// 这几个文件只吃像素，不认识别的文件：tools/eye 拿它们就能单独编出来，离线对着 PNG 量。
import Foundation
import simd

/// 整数像素的一块，原点左上。
struct PixelRect: Hashable, Sendable {
    var x: Int, y: Int, width: Int, height: Int

    init(x: Int, y: Int, width: Int, height: Int) { (self.x, self.y, self.width, self.height) = (x, y, max(0, width), max(0, height)) }
    /// 四条边，右和下不含。
    init(from x: Int, _ y: Int, to maxX: Int, _ maxY: Int) { self.init(x: x, y: y, width: maxX - x, height: maxY - y) }
    /// 盖得住这一块的最小整数格。
    init(covering rect: CGRect) { self.init(from: Int(rect.minX.rounded(.down)), Int(rect.minY.rounded(.down)), to: Int(rect.maxX.rounded(.up)), Int(rect.maxY.rounded(.up))) }

    var maxX: Int { x + width }
    var maxY: Int { y + height }
    var isEmpty: Bool { width <= 0 || height <= 0 }
    var area: Int { width * height }
    var rect: CGRect { CGRect(x: x, y: y, width: width, height: height) }

    func intersection(_ other: PixelRect) -> PixelRect { PixelRect(from: max(x, other.x), max(y, other.y), to: min(maxX, other.maxX), min(maxY, other.maxY)) }
    func union(_ other: PixelRect) -> PixelRect {
        if isEmpty { return other }
        return other.isEmpty ? self : PixelRect(from: min(x, other.x), min(y, other.y), to: max(maxX, other.maxX), max(maxY, other.maxY))
    }
    func grown(_ across: Int, _ down: Int) -> PixelRect { PixelRect(from: x - across, y - down, to: maxX + across, maxY + down) }
    func contains(_ x: Int, _ y: Int) -> Bool { x >= self.x && y >= self.y && x < maxX && y < maxY }
    func contains(_ other: PixelRect) -> Bool { other.x >= x && other.y >= y && other.maxX <= maxX && other.maxY <= maxY }
}

/// 一片像素：BGRA，一行 `stride` 个字节。只是看着，不持有：给的人保证用完之前它还在。
struct PixelView: @unchecked Sendable {
    let base: UnsafePointer<UInt8>
    let width: Int
    let height: Int
    let stride: Int

    var bounds: PixelRect { PixelRect(x: 0, y: 0, width: width, height: height) }

    @inline(__always) func row(_ y: Int) -> UnsafePointer<UInt8> { base + y * stride }

    /// 抄出一块，一行紧挨一行。
    func copy(_ rect: PixelRect) -> Data {
        var data = Data(count: rect.width * rect.height * 4)
        data.withUnsafeMutableBytes { out in
            guard let target = out.baseAddress else { return }
            for line in 0..<rect.height { memcpy(target + line * rect.width * 4, row(rect.y + line) + rect.x * 4, rect.width * 4) }
        }
        return data
    }
}

enum Ink {
    /// 相邻两个像素差这么多级，算一条边。
    static let edge = 24

    /// 两个像素差多少：三种颜色里差得最多的那一种。
    @inline(__always) static func apart(_ a: UnsafePointer<UInt8>, _ b: UnsafePointer<UInt8>) -> Int {
        max(abs(Int(a[0]) - Int(b[0])), abs(Int(a[1]) - Int(b[1])), abs(Int(a[2]) - Int(b[2])))
    }

    /// 两帧之间变了的几处，隔得近的算一处。屏幕上没动的地方一个字节都不会差。
    static func changes(_ view: PixelView, _ before: PixelView, _ area: PixelRect) -> [PixelRect] {
        let cell = 32, columns = (area.width + cell - 1) / cell, rows = (area.height + cell - 1) / cell
        var isChanged = [Bool](repeating: false, count: columns * rows)
        for y in area.y..<area.maxY {
            let new = view.row(y) + area.x * 4, old = before.row(y) + area.x * 4
            if memcmp(new, old, area.width * 4) == 0 { continue }
            let line = (y - area.y) / cell * columns
            for column in 0..<columns where !isChanged[line + column] {
                let from = column * cell
                isChanged[line + column] = memcmp(new + from * 4, old + from * 4, min(cell, area.width - from) * 4) != 0
            }
        }
        var found: [PixelRect] = [], todo: [Int] = []
        for start in isChanged.indices where isChanged[start] {
            var box = PixelRect(x: 0, y: 0, width: 0, height: 0)
            isChanged[start] = false
            todo.append(start)
            while let index = todo.popLast() {
                let column = index % columns, row = index / columns
                box = box.union(PixelRect(x: area.x + column * cell, y: area.y + row * cell, width: cell, height: cell))
                for y in max(0, row - 2)...min(rows - 1, row + 2) { for x in max(0, column - 2)...min(columns - 1, column + 2) where isChanged[y * columns + x] {
                    isChanged[y * columns + x] = false
                    todo.append(y * columns + x)
                } }
            }
            found.append(box.intersection(area))
        }
        return found
    }

    /// 这一行像素上有几条竖着的边：切在字中间就有很多，切在行与行之间几乎没有。
    static func across(_ view: PixelView, row: Int, from: Int, to: Int) -> Int {
        let line = view.row(row)
        var count = 0
        for x in Swift.stride(from: from, to: to - 1, by: 1) where apart(line + x * 4, line + x * 4 + 4) > edge { count += 1 }
        return count
    }

    /// 有多少行字横跨这一列：左右各看半个多字宽，两边都有笔画才算跨过去。
    static func crossing(_ view: PixelView, column: Int, from: Int, to: Int, scale: Double) -> Int {
        let reach = Int(9 * scale)
        func inked(_ y: Int, _ xs: Range<Int>) -> Bool {
            let line = view.row(y)
            for x in xs where apart(line + x * 4, line + x * 4 + 4) > edge { return true }
            return false
        }
        var count = 0
        for y in Swift.stride(from: from, to: to, by: 3) where inked(y, max(0, column - reach)..<column) && inked(y, column..<min(view.width - 1, column + reach)) { count += 1 }
        return count
    }
}

/// 画面按 16×16 像素分格。每格一个指纹，说得出变没变；另外记着里面有没有东西：平的、慢慢变的底色不算。
/// 两倍像素的一整块大屏不到两毫秒，每一帧都扫得起。
struct InkCells: Sendable {
    static let side = 16
    /// 一格里最亮最暗差得比这个多，才算有东西。渐变的底色一格里只差几级。
    static let contrast: UInt8 = 18

    let columns: Int
    let rows: Int
    private(set) var prints: [UInt64]
    private(set) var busy: [Bool]

    init(_ view: PixelView) {
        columns = (view.width + Self.side - 1) / Self.side
        rows = (view.height + Self.side - 1) / Self.side
        prints = [UInt64](repeating: 0, count: columns * rows)
        busy = [Bool](repeating: false, count: columns * rows)
        let whole = view.width / Self.side, rest = (view.width - whole * Self.side) * 4
        withUnsafeTemporaryAllocation(byteCount: Self.side * Self.side * 4, alignment: 16) { spare in
            for row in 0..<rows {
                let top = row * Self.side, lines = min(Self.side, view.height - top)
                for column in 0..<whole { (prints[row * columns + column], busy[row * columns + column]) = Self.look(view.row(top) + column * Self.side * 4, view.stride, lines) }
                guard rest > 0 else { continue }
                // 右边不够一格的：缺的用这一行头一个像素补上，不算反差。
                for line in 0..<lines {
                    let source = UnsafeRawPointer(view.row(top + line) + whole * Self.side * 4), target = spare.baseAddress! + line * Self.side * 4
                    for x in 0..<Self.side { target.storeBytes(of: source.loadUnaligned(as: UInt32.self), toByteOffset: x * 4, as: UInt32.self) }
                    target.copyMemory(from: source, byteCount: rest)
                }
                (prints[row * columns + whole], busy[row * columns + whole]) = Self.look(UnsafePointer(spare.baseAddress!.assumingMemoryBound(to: UInt8.self)), Self.side * 4, lines)
            }
        }
    }

    @inline(__always) private static func look(_ from: UnsafePointer<UInt8>, _ stride: Int, _ lines: Int) -> (UInt64, Bool) {
        typealias Bytes = SIMD16<UInt8>
        typealias Pixels = SIMD4<UInt32>
        let seed = Pixels(repeating: 0x811C_9DC5)
        var mix = (seed, seed, seed, seed), low = Bytes(repeating: 255), high = Bytes(repeating: 0)
        @inline(__always) func stir(_ mix: inout Pixels, _ bytes: Bytes) {
            mix = (mix ^ unsafeBitCast(bytes, to: Pixels.self)) &* 0x0100_0193
            mix ^= mix &>> 15
        }
        for line in 0..<lines {
            let source = UnsafeRawPointer(from + line * stride)
            let a = source.loadUnaligned(as: Bytes.self), b = source.loadUnaligned(fromByteOffset: 16, as: Bytes.self)
            let c = source.loadUnaligned(fromByteOffset: 32, as: Bytes.self), d = source.loadUnaligned(fromByteOffset: 48, as: Bytes.self)
            stir(&mix.0, a); stir(&mix.1, b); stir(&mix.2, c); stir(&mix.3, d)
            low = simd_min(low, simd_min(simd_min(a, b), simd_min(c, d)))
            high = simd_max(high, simd_max(simd_max(a, b), simd_max(c, d)))
        }
        var print = start
        @inline(__always) func pour(_ part: Pixels) { for lane in 0..<4 { print = blend(print, UInt64(part[lane])) } }
        pour(mix.0); pour(mix.1); pour(mix.2); pour(mix.3)
        // 十六个字节是四个像素：四个像素里再取一遍，剩下三种颜色各自的高低。
        let least = simd_min(simd_min(low.lowHalf.lowHalf, low.lowHalf.highHalf), simd_min(low.highHalf.lowHalf, low.highHalf.highHalf))
        let most = simd_max(simd_max(high.lowHalf.lowHalf, high.lowHalf.highHalf), simd_max(high.highHalf.lowHalf, high.highHalf.highHalf))
        let span = most &- least
        return (print, max(span[0], span[1], span[2]) > contrast)
    }

    private static let start: UInt64 = 0xCBF2_9CE4_8422_2325
    @inline(__always) private static func blend(_ print: UInt64, _ more: UInt64) -> UInt64 {
        let next = (print ^ more) &* 0x9E37_79B9_7F4A_7C15
        return next ^ (next >> 29)
    }

    var bounds: PixelRect { PixelRect(x: 0, y: 0, width: columns, height: rows) }

    /// 像素块盖住哪些格子。
    func covering(_ rect: PixelRect) -> PixelRect {
        PixelRect(from: max(0, rect.x) / Self.side, max(0, rect.y) / Self.side, to: (rect.maxX + Self.side - 1) / Self.side, (rect.maxY + Self.side - 1) / Self.side).intersection(bounds)
    }

    /// 几格合起来的一个指纹。
    func print(of cells: PixelRect) -> UInt64 {
        var print = Self.start
        for row in cells.y..<cells.maxY { for column in cells.x..<cells.maxX { print = Self.blend(print, prints[row * columns + column]) } }
        return print
    }
}
