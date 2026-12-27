import CoreGraphics
import Foundation

// 两种坐标空间：
// - Quartz 全局：contract 里的坐标，CGWindowList 给的窗口边界。原点在主屏左上角，y 向下，单位是点。
// - AppKit 全局：NSWindow、NSScreen 的 frame。原点在主屏左下角，y 向上。
// 两边之间的翻转以“主屏高度”为基准（主屏是 frame 原点为 (0,0) 的那块）。

public struct DesktopGeometry: Sendable, Equatable {
    /// 主屏的高度（点）。
    public var primaryHeight: CGFloat

    public init(primaryHeight: CGFloat) {
        self.primaryHeight = primaryHeight
    }

    public func appKit(fromQuartz r: CGRect) -> CGRect {
        CGRect(x: r.minX, y: primaryHeight - r.maxY, width: r.width, height: r.height)
    }

    public func quartz(fromAppKit r: CGRect) -> CGRect {
        CGRect(x: r.minX, y: primaryHeight - r.maxY, width: r.width, height: r.height)
    }

    public func appKit(fromQuartz p: CGPoint) -> CGPoint {
        CGPoint(x: p.x, y: primaryHeight - p.y)
    }

    public func quartz(fromAppKit p: CGPoint) -> CGPoint {
        CGPoint(x: p.x, y: primaryHeight - p.y)
    }
}

extension CGRect {
    public var center: CGPoint { CGPoint(x: midX, y: midY) }
}
