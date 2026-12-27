import CoreGraphics
import Foundation

// 外观的唯一来源。颜色、尺寸、材质、光效、动效时长都从这里取；状态逻辑和面板机制不直接写任何外观数值。
// 玻璃胶囊、光、真鼠标的光的数值在 GlassStyle.swift。

public struct RGBA: Sendable, Equatable, Hashable {
    public var r: Double
    public var g: Double
    public var b: Double
    public var a: Double

    public init(_ r: Double, _ g: Double, _ b: Double, _ a: Double = 1) {
        self.r = r
        self.g = g
        self.b = b
        self.a = a
    }

    /// 0xRRGGBB。
    public init(hex: UInt32, alpha: Double = 1) {
        self.init(Double((hex >> 16) & 0xFF) / 255, Double((hex >> 8) & 0xFF) / 255, Double(hex & 0xFF) / 255, alpha)
    }

    public func withAlpha(_ alpha: Double) -> RGBA { RGBA(r, g, b, alpha) }

    /// 叠在另一个不透明颜色上之后的颜色（不透明）。
    public func composited(over base: RGBA) -> RGBA {
        RGBA(r * a + base.r * (1 - a), g * a + base.g * (1 - a), b * a + base.b * (1 - a), 1)
    }
}

/// 状态的语气：绘制层按它取颜色和光效。逻辑层只说“现在是什么语气”，不说是什么颜色。
public enum Tone: String, Sendable, CaseIterable, Equatable {
    case normal      // 进行中
    case confirm     // 需要你确认
    case released    // 你接手了
    case stopped     // 停止
    case caution     // 做不到、没接通、提示
    case idle
}

// MARK: - 材质

public struct MaterialStyle: Sendable, Equatable {
    public enum Kind: String, Sendable, Equatable {
        case blur        // NSVisualEffectView
        case glass       // 新系统的玻璃材质，旧系统退回 blur
        case opaque
    }
    public var kind: Kind
    public var tint: RGBA
    /// 增强对比度时胶囊外面的一圈 1 点描边（规格第 12 节：墨青色）；nil 表示不描。
    public var outline: RGBA?

    public init(kind: Kind, tint: RGBA, outline: RGBA? = nil) {
        self.kind = kind
        self.tint = tint
        self.outline = outline
    }
}

public struct GradientStop: Sendable, Equatable {
    public var location: Double
    public var color: RGBA

    public init(_ location: Double, _ color: RGBA) {
        self.location = location
        self.color = color
    }
}

// MARK: - 尺寸

public struct Insets: Sendable, Equatable {
    public var top: Double
    public var leading: Double
    public var bottom: Double
    public var trailing: Double

    public init(top: Double, leading: Double, bottom: Double, trailing: Double) {
        self.top = top
        self.leading = leading
        self.bottom = bottom
        self.trailing = trailing
    }
}

/// 胶囊停在哪儿、它的窗口留多大。
public struct BarMetrics: Sendable, Equatable {
    public var idleSize: CGSize
    public var listeningWidth: Double
    public var screenMargin: Double       // 离菜单栏、屏幕边缘的距离
    /// 胶囊窗口要给阴影、光晕和变形留的边。
    public var windowMargin: Double
    /// 胶囊所在窗口的高度（不含边距）：要放得下最高的确认卡，以及下方挂的气泡。
    public var windowHeight: Double
    /// 可以拖到哪些吸附位：沿上边缘左、中、右。
    public var anchors: [BarAnchor] = [.topLeft, .top, .topRight]

    /// 不允许的吸附位换成同一侧的上边缘位置（例如设置文件里写着底部）。
    public func allowedAnchor(_ anchor: BarAnchor) -> BarAnchor {
        if anchors.contains(anchor) { return anchor }
        let top: BarAnchor
        switch anchor.horizontal {
        case .leading: top = .topLeft
        case .center: top = .top
        case .trailing: top = .topRight
        }
        return anchors.contains(top) ? top : (anchors.first ?? .top)
    }
}

/// 字体只描述角色、字号和字重；具体字体由绘制层选（系统字体会自动回退到苹方）。
public struct FontSpec: Sendable, Equatable {
    public enum Weight: String, Sendable, Equatable { case regular, medium, semibold, bold }
    public var size: Double
    public var weight: Weight
    public var monospaced: Bool

    public init(_ size: Double, _ weight: Weight = .regular, monospaced: Bool = false) {
        self.size = size
        self.weight = weight
        self.monospaced = monospaced
    }
}

// MARK: - 主题

public struct Theme: Sendable, Equatable {
    public static let standard = Theme()

    public var glass = GlassStyle()
    public var material = MaterialStyle(kind: .glass, tint: RGBA(1, 1, 1, 0))
    public var bar: BarMetrics
    /// 拖完松手，胶囊滑到吸附位要多久。
    public var snap = 0.22

    public init() {
        bar = BarMetrics(idleSize: glass.idleSize, listeningWidth: glass.askSize.width, screenMargin: glass.topGap, windowMargin: 64, windowHeight: 700)
    }

    /// 系统辅助设置对外观的调整（规格第 12 节）。
    public func adjusted(increaseContrast: Bool, reduceTransparency: Bool) -> Theme {
        var t = self
        if reduceTransparency { t.material = MaterialStyle(kind: .opaque, tint: RGBA(hex: 0xF3F9FA)) }
        // “增强对比度”时胶囊加一圈 1 的墨青色描边（玻璃照旧，系统玻璃自己也会跟着变）
        if increaseContrast { t.material.outline = glass.ink }
        return t
    }

    /// 所有动画时长乘 `k`（演示、截图用）。
    public func slowed(_ k: Double) -> Theme {
        var t = self
        t.glass = glass.slowed(k)
        t.snap *= k
        return t
    }
}
