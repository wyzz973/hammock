// 认字、找图形的测试用的画布：两倍像素，坐标是点，原点左上。画的都是这里写的，不看用户的屏幕。
import AppKit
import CoreGraphics
import CoreText
import CoreVideo
import Foundation
import Testing
@testable import HammockDriver

final class EyeCanvas {
    let width: Int
    let height: Int
    let scale: Double
    private let memory: UnsafeMutablePointer<UInt8>
    let context: CGContext

    init(_ width: Double, _ height: Double, scale: Double = 2, _ background: UInt32 = 0xFFFFFF) {
        (self.width, self.height, self.scale) = (Int(width * scale), Int(height * scale), scale)
        memory = .allocate(capacity: self.width * self.height * 4)
        context = CGContext(data: memory, width: self.width, height: self.height, bitsPerComponent: 8, bytesPerRow: self.width * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!,
                            bitmapInfo: CGImageAlphaInfo.noneSkipFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)!
        context.translateBy(x: 0, y: Double(self.height))
        context.scaleBy(x: scale, y: -scale)
        fill(0, 0, width, height, background)
    }

    deinit { memory.deallocate() }

    var view: PixelView { PixelView(base: UnsafePointer(memory), width: width, height: height, stride: width * 4) }

    static func color(_ rgb: UInt32) -> CGColor { CGColor(srgbRed: Double(rgb >> 16 & 255) / 255, green: Double(rgb >> 8 & 255) / 255, blue: Double(rgb & 255) / 255, alpha: 1) }

    func fill(_ x: Double, _ y: Double, _ w: Double, _ h: Double, _ rgb: UInt32, corner: Double = 0) {
        context.setFillColor(Self.color(rgb))
        context.addPath(CGPath(roundedRect: CGRect(x: x, y: y, width: w, height: h), cornerWidth: corner, cornerHeight: corner, transform: nil))
        context.fillPath()
    }

    /// 边线画在框里面，和网页、系统控件一样。
    func frame(_ x: Double, _ y: Double, _ w: Double, _ h: Double, _ rgb: UInt32, line: Double = 1, corner: Double = 0) {
        context.setStrokeColor(Self.color(rgb))
        context.setLineWidth(line)
        let inner = CGRect(x: x, y: y, width: w, height: h).insetBy(dx: line / 2, dy: line / 2), round = max(0, corner - line / 2)
        context.addPath(CGPath(roundedRect: inner, cornerWidth: round, cornerHeight: round, transform: nil))
        context.strokePath()
    }

    func line(_ points: [(Double, Double)], _ rgb: UInt32, line: Double = 1.5) {
        context.setStrokeColor(Self.color(rgb))
        context.setLineWidth(line)
        context.setLineCap(.round)
        context.move(to: CGPoint(x: points[0].0, y: points[0].1))
        for point in points.dropFirst() { context.addLine(to: CGPoint(x: point.0, y: point.1)) }
        context.strokePath()
    }

    func gradient(_ from: UInt32, _ to: UInt32) {
        let ramp = CGGradient(colorsSpace: CGColorSpace(name: CGColorSpace.sRGB)!, colors: [Self.color(from), Self.color(to)] as CFArray, locations: [0, 1])!
        context.drawLinearGradient(ramp, start: .zero, end: CGPoint(x: Double(width) / scale, y: Double(height) / scale), options: [])
    }

    /// 像照片一样，一处一个颜色。
    func noise(seed: UInt64) {
        var state = seed &* 0x9E37_79B9_7F4A_7C15 | 1
        for index in 0..<width * height {
            state ^= state << 13; state ^= state >> 7; state ^= state << 17
            for channel in 0..<3 { memory[index * 4 + channel] = UInt8(truncatingIfNeeded: 90 + state >> UInt64(channel * 8) & 127) }
        }
    }

    /// 写一行字，返回这一行大致占的地方。
    @discardableResult
    func text(_ string: String, _ x: Double, _ y: Double, size: Double = 14, _ rgb: UInt32 = 0x222222) -> CGRect {
        let line = CTLineCreateWithAttributedString(NSAttributedString(string: string, attributes: [.font: NSFont.systemFont(ofSize: size), .foregroundColor: NSColor(cgColor: Self.color(rgb))!]))
        context.saveGState()
        context.textMatrix = CGAffineTransform(scaleX: 1, y: -1)
        context.textPosition = CGPoint(x: x, y: y + size)
        CTLineDraw(line, context)
        context.restoreGState()
        return CGRect(x: x, y: y, width: CTLineGetTypographicBounds(line, nil, nil, nil), height: size * 1.2)
    }

    /// 压成 JPEG 再解开：远程桌面、视频里看到的就是这样。
    func squeeze(_ quality: Double) throws {
        let data = NSMutableData(), image = try #require(context.makeImage()), target = try #require(CGImageDestinationCreateWithData(data, "public.jpeg" as CFString, 1, nil))
        CGImageDestinationAddImage(target, image, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
        try #require(CGImageDestinationFinalize(target))
        let back = try #require(CGImageSourceCreateWithData(data, nil).flatMap { CGImageSourceCreateImageAtIndex($0, 0, nil) })
        context.saveGState()
        context.scaleBy(x: 1 / scale, y: -1 / scale)
        context.translateBy(x: 0, y: -Double(height))
        context.draw(back, in: CGRect(x: 0, y: 0, width: width, height: height))
        context.restoreGState()
    }

    /// 送进画面流用的一帧。
    func pixels() throws -> CVPixelBuffer {
        var buffer: CVPixelBuffer?
        CVPixelBufferCreate(nil, width, height, kCVPixelFormatType_32BGRA, [kCVPixelBufferIOSurfacePropertiesKey: [String: Any]()] as CFDictionary, &buffer)
        let pixels = try #require(buffer)
        CVPixelBufferLockBaseAddress(pixels, [])
        defer { CVPixelBufferUnlockBaseAddress(pixels, []) }
        let base = try #require(CVPixelBufferGetBaseAddress(pixels)), stride = CVPixelBufferGetBytesPerRow(pixels)
        for row in 0..<height { memcpy(base + row * stride, memory + row * width * 4, width * 4) }
        return pixels
    }
}

/// 不动的画面源：开了就给第一张，之后要一张给一张。
final class StillSource: LookSource, @unchecked Sendable {
    let excluded: Set<Int32>
    private let lock = NSLock()
    private var deliver: (@Sendable (LookFrame) -> Void)?
    private var ended: (@Sendable (NativeFailure) -> Void)?
    private var paces: [Bool] = []
    private let first: LookFrame

    init(_ first: CVPixelBuffer, excluded: Set<Int32>) {
        self.first = LookFrame(pixels: first, at: EventClock.epochMilliseconds())
        self.excluded = excluded
    }

    func start(deliver: @escaping @Sendable (LookFrame) -> Void, ended: @escaping @Sendable (NativeFailure) -> Void) async throws {
        lock.withLock { (self.deliver, self.ended) = (deliver, ended) }
        deliver(first)
    }

    func stop() { lock.withLock { (deliver, ended) = (nil, nil) } }
    func push(_ pixels: CVPixelBuffer, at: Double = EventClock.epochMilliseconds()) { lock.withLock { deliver }?(LookFrame(pixels: pixels, at: at)) }
    /// 被要求看得勤些、又慢下来，各是哪一回。
    var pace: [Bool] { lock.withLock { paces } }
    func hurry(_ on: Bool) { lock.withLock { paces.append(on) } }
    func fail() { lock.withLock { ended }?(NativeFailure(code: "CAPTURE_FAILED", message: "broken")) }
}
