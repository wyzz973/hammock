import AppKit
import ShellCore
import Testing

@testable import HammockShell

/// 一个真的胶囊，放在所有屏幕之外（用户看不到），面板全程不是 key window（不碰用户的键盘）。用完要 `orderOut`。
@MainActor func makeHiddenBar(_ scene: BarScene) throws -> BarController {
    _ = NSApplication.shared
    let screen = try #require(NSScreen.main, "需要一块屏幕来算胶囊的尺寸")
    let bar = BarController(theme: .standard, anchor: .top)
    bar.place(on: screen)  // 只算好窗口的尺寸；这时还没有场景，面板不上屏
    bar.panel.setFrameOrigin(NSPoint(x: -30000, y: -30000))
    bar.show(scene, transition: .none)  // 上屏，位置在所有屏幕之外
    return bar
}

/// 一串消息走完以后的场景。
@MainActor func flowScene(_ events: [ShellEvent], at t: Double) -> BarScene {
    var model = ShellModel()
    let reducer = ShellReducer()
    for event in events { _ = reducer.reduce(&model, event) }
    return BarSceneBuilder.build(model, now: t)
}

/// 一张图的像素，按点来问。坐标从左上角算起。
struct Pixels {
    let width: Int
    let height: Int
    let scale: CGFloat
    private var bytes: [UInt8]

    init(_ image: CGImage, scale: CGFloat = 2) throws {
        width = image.width
        height = image.height
        self.scale = scale
        bytes = [UInt8](repeating: 0, count: width * height * 4)
        let space = try #require(CGColorSpace(name: CGColorSpace.sRGB))
        try bytes.withUnsafeMutableBytes { raw in
            let ctx = try #require(CGContext(data: raw.baseAddress, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
                                             space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
            ctx.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
        }
    }

    /// 一个像素：不透明度和还原后的颜色（0 到 1）。
    struct Dot: Equatable {
        var r: Double, g: Double, b: Double, a: Double
        /// 是不是勾的颜色（薄荷到湖蓝）。字的三种深浅都偏灰，红和绿蓝差得不多。
        var isTick: Bool { a > 0.05 && max(g, b) - r > 0.33 }
    }

    func dot(_ x: Int, _ y: Int) -> Dot {
        let i = (y * width + x) * 4
        let a = Double(bytes[i + 3]) / 255
        guard a > 0 else { return Dot(r: 0, g: 0, b: 0, a: 0) }
        return Dot(r: Double(bytes[i]) / 255 / a, g: Double(bytes[i + 1]) / 255 / a, b: Double(bytes[i + 2]) / 255 / a, a: a)
    }

    /// 一块地方（点）里的所有像素。
    func dots(_ rect: CGRect) -> [(x: Int, y: Int, dot: Dot)] {
        let xs = max(0, Int((rect.minX * scale).rounded()))..<min(width, max(0, Int((rect.maxX * scale).rounded())))
        let ys = max(0, Int((rect.minY * scale).rounded()))..<min(height, max(0, Int((rect.maxY * scale).rounded())))
        return ys.flatMap { y in xs.map { x in (x, y, dot(x, y)) } }
    }

    /// 勾占的左右两边（点）；没有勾是 nil。
    func tickSpan(in rect: CGRect? = nil) -> ClosedRange<CGFloat>? {
        let xs = dots(rect ?? bounds).filter(\.dot.isTick).map(\.x)
        guard let low = xs.min(), let high = xs.max() else { return nil }
        return CGFloat(low) / scale...CGFloat(high + 1) / scale
    }

    /// 字（不算勾）占的左右两边（点）。
    func textSpan(in rect: CGRect? = nil) -> ClosedRange<CGFloat>? {
        let xs = dots(rect ?? bounds).filter { $0.dot.a > 0.3 && !$0.dot.isTick }.map(\.x)
        guard let low = xs.min(), let high = xs.max() else { return nil }
        return CGFloat(low) / scale...CGFloat(high + 1) / scale
    }

    /// 字的颜色：最实的那些像素的平均。
    func textColor(in rect: CGRect) -> Dot? {
        let solid = dots(rect).map(\.dot).filter { $0.a > 0.95 && !$0.isTick }
        guard !solid.isEmpty else { return nil }
        let n = Double(solid.count)
        return Dot(r: solid.map(\.r).reduce(0, +) / n, g: solid.map(\.g).reduce(0, +) / n, b: solid.map(\.b).reduce(0, +) / n, a: 1)
    }

    /// 这块地方一共有多少墨（不透明度加起来）。
    func ink(in rect: CGRect) -> Double { dots(rect).map(\.dot.a).reduce(0, +) }

    /// 两张图在这块地方是不是一模一样。
    func same(as other: Pixels, in rect: CGRect) -> Bool {
        zip(dots(rect), other.dots(rect)).allSatisfy { $0.dot == $1.dot }
    }

    var bounds: CGRect { CGRect(x: 0, y: 0, width: CGFloat(width) / scale, height: CGFloat(height) / scale) }
}

extension Pixels.Dot {
    func isClose(to c: RGBA, within d: Double = 0.03) -> Bool { abs(r - c.r) < d && abs(g - c.g) < d && abs(b - c.b) < d }
}
