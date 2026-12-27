import CoreGraphics
import Foundation

// 胶囊的位置（规格第 4 节“位置”）：默认在鼠标所在屏幕的顶部居中，离菜单栏一段距离；
// 有刘海的屏幕放在刘海下方。可以拖走，松手吸附到最近的位置并记住。
// 四边四角八个位置都会算，外观用哪几个由 Theme 的 bar.anchors 定（现在是上边缘的左、中、右）。
// 这里全部用 AppKit 全局坐标（原点在主屏左下角，y 向上）。

public enum BarAnchor: String, Sendable, CaseIterable, Equatable, Codable {
    case topLeft, top, topRight, left, right, bottomLeft, bottom, bottomRight

    public enum Horizontal: Sendable, Equatable { case leading, center, trailing }
    public enum Vertical: Sendable, Equatable { case top, center, bottom }

    public var horizontal: Horizontal {
        switch self {
        case .topLeft, .left, .bottomLeft: .leading
        case .top, .bottom: .center
        case .topRight, .right, .bottomRight: .trailing
        }
    }

    public var vertical: Vertical {
        switch self {
        case .topLeft, .top, .topRight: .top
        case .left, .right: .center
        case .bottomLeft, .bottom, .bottomRight: .bottom
        }
    }
}

public struct ScreenInfo: Sendable, Equatable {
    public var frame: CGRect
    public var visibleFrame: CGRect
    /// 刘海的高度（NSScreen.safeAreaInsets.top），没有刘海为 0。
    public var safeTopInset: CGFloat

    public init(frame: CGRect, visibleFrame: CGRect, safeTopInset: CGFloat = 0) {
        self.frame = frame
        self.visibleFrame = visibleFrame
        self.safeTopInset = safeTopInset
    }

    /// 顶部要避开的高度：菜单栏和刘海取大的。全屏应用里菜单栏隐藏，但刘海还在。
    public var topInset: CGFloat {
        max(frame.maxY - visibleFrame.maxY, safeTopInset, 0)
    }
}

public enum Placement {
    /// 胶囊在屏幕上的 frame。
    public static func capsuleFrame(size: CGSize, anchor: BarAnchor, screen: ScreenInfo, margin: CGFloat) -> CGRect {
        let visible = screen.visibleFrame
        let x: CGFloat
        switch anchor.horizontal {
        case .leading: x = visible.minX + margin
        case .center: x = screen.frame.midX - size.width / 2
        case .trailing: x = visible.maxX - margin - size.width
        }
        let y: CGFloat
        switch anchor.vertical {
        case .top: y = screen.frame.maxY - screen.topInset - margin - size.height
        case .center: y = visible.midY - size.height / 2
        case .bottom: y = visible.minY + margin
        }
        return CGRect(x: x.rounded(), y: y.rounded(), width: size.width, height: size.height)
    }

    /// 拖动松手时，离胶囊中心最近的吸附位置。
    public static func nearestAnchor(toCenter center: CGPoint, size: CGSize, screen: ScreenInfo, margin: CGFloat,
                                     among anchors: [BarAnchor] = BarAnchor.allCases) -> BarAnchor {
        var best = anchors.first ?? BarAnchor.top
        var bestDistance = CGFloat.infinity
        for anchor in anchors {
            let candidate = capsuleFrame(size: size, anchor: anchor, screen: screen, margin: margin).center
            let d = hypot(candidate.x - center.x, candidate.y - center.y)
            if d < bestDistance {
                bestDistance = d
                best = anchor
            }
        }
        return best
    }
}

/// 胶囊和它那扇窗口的关系。窗口大小固定，比任何状态的胶囊都大，留出阴影和光晕；
/// 胶囊在窗口里按吸附位置对齐，这样变形时贴着屏幕的那一边不动。
public struct BarWindowLayout: Sendable, Equatable {
    public var windowSize: CGSize
    public var margin: CGFloat

    public init(windowSize: CGSize, margin: CGFloat) {
        self.windowSize = windowSize
        self.margin = margin
    }

    /// 胶囊在窗口里的 frame（窗口内容视图是翻转坐标，原点在左上角）。
    public func capsuleRect(size: CGSize, anchor: BarAnchor) -> CGRect {
        let x: CGFloat
        switch anchor.horizontal {
        case .leading: x = margin
        case .center: x = (windowSize.width - size.width) / 2
        case .trailing: x = windowSize.width - margin - size.width
        }
        let y: CGFloat
        switch anchor.vertical {
        case .top: y = margin
        case .center: y = (windowSize.height - size.height) / 2
        case .bottom: y = windowSize.height - margin - size.height
        }
        return CGRect(x: x, y: y, width: size.width, height: size.height)
    }

    /// 让胶囊落在 `capsuleScreenFrame`（AppKit 全局）时，窗口应在的 frame。
    public func windowFrame(capsuleScreenFrame c: CGRect, anchor: BarAnchor) -> CGRect {
        let local = capsuleRect(size: c.size, anchor: anchor)
        // 翻转：窗口内 y 向下，AppKit 全局 y 向上。
        let originX = c.minX - local.minX
        let originY = c.maxY + local.minY - windowSize.height
        return CGRect(x: originX, y: originY, width: windowSize.width, height: windowSize.height)
    }

    /// 窗口内的点（翻转坐标）→ AppKit 全局。
    public func screenPoint(_ p: CGPoint, windowFrame: CGRect) -> CGPoint {
        CGPoint(x: windowFrame.minX + p.x, y: windowFrame.maxY - p.y)
    }
}
