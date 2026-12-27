import CoreGraphics
import Foundation

/// 在屏幕上画的全部数值：墨、小标签、跟着真鼠标的光。长度单位是点，时间是秒。
public struct InkStyle: Sendable, Equatable {
    // MARK: 墨
    public var width = 5.0
    /// 颜色沿着笔画走。
    public var coolStops = [GradientStop(0, RGBA(hex: 0x14C2A3)), GradientStop(0.5, RGBA(hex: 0x21A4EE)), GradientStop(1, RGBA(hex: 0x6C86FF))]
    public var warmStops = [GradientStop(0, RGBA(hex: 0xFF8A66)), GradientStop(1, RGBA(hex: 0xFFB648))]
    public var lemonStops = [GradientStop(0, RGBA(hex: 0xFFD84A)), GradientStop(1, RGBA(hex: 0xFFD84A))]
    /// 荧光笔盖在字上，要透出字来。
    public var markerOpacity = 0.34
    /// 白底黑底都要看得清：墨外面一圈白色柔边，再加很轻的投影。
    public var edgeWidth = 1.5
    public var edgeOpacity = 0.7
    public var shadowOffset = 1.0
    public var shadowBlur = 4.0
    public var shadowOpacity = 0.18

    // MARK: 落笔
    public var penSpeed = 1050.0
    public var shortestStroke = 0.18
    public var longestStroke = 0.72
    public var barbDuration = 0.08
    /// 多行的荧光笔一行接一行地画，全部加起来不超过这么久。
    public var longestMark = 1.1

    // MARK: 形状
    public var circlePad = 10.0
    public var circleTurns = 1.06
    public var circleWobble = 0.015
    /// 长宽比（连外扩一起算）过了这个数就画成跑道形。
    public var circleLongest = 2.6
    public var underlineGap = 3.0
    public var markExtra = 4.0
    /// rect 高过这个数就当多行；多行时按这个行高数行数。
    public var markSingleLine = 40.0
    public var markLineHeight = 24.0
    public var boxPad = 6.0
    /// 框的四角比边再往外这么多。
    public var boxFlare = 1.8

    // MARK: 小标签
    public var labelHeight = 30.0
    public var labelRadius = 15.0
    public var labelPadding = 12.0
    public var labelFont = FontSpec(14, .semibold)
    public var labelLineHeight = 18.0
    public var labelMaxWidth = 320.0
    public var labelMaxLines = 2
    public var labelGap = 8.0
    /// 笔画走到这个比例时标签出来。
    public var labelMoment = 0.7
    public var labelIn = 0.18
    public var labelScale = 0.92
    public var labelBounce = 0.16
    /// 玻璃上再蒙一层白：画面多暗，深色字都看得清。
    public var labelVeil = 0.62
    /// 标签紧挨着内容，投影比胶囊的小得多，不压暗旁边的字。
    public var labelShadows = [LabelShadow(color: RGBA(23.0 / 255, 60.0 / 255, 80.0 / 255, 0.16), offset: 0.5, blur: 2),
                               LabelShadow(color: RGBA(23.0 / 255, 80.0 / 255, 110.0 / 255, 0.20), offset: 4, blur: 12)]

    public struct LabelShadow: Sendable, Equatable {
        public var color: RGBA
        public var offset: Double
        public var blur: Double
    }

    // MARK: 跟着真鼠标的光
    public var glowDiameter = 52.0
    public var glowOpacity = 0.4
    public var ringDiameter = 40.0
    public var ringWidth = 2.0
    public var glowFadeIn = 0.16
    public var glowFadeOut = 0.25
    /// 到了地方之后全亮多久；之后暗到几成歇着，等下一步（不熄掉，免得两步之间一闪一灭），多久暗下去。
    public var glowLinger = 1.2
    public var glowRest = 0.55
    public var glowCalm = 0.6
    /// 打字时环一呼一吸：一个来回多久，大小差多少。
    public var typingPeriod = 1.1
    public var typingSwell = 0.09
    /// 换屏时胶囊淡出、淡入。
    public var moveOut = 0.16
    public var moveIn = 0.22

    public init() {}

    public func stops(_ tone: InkTone) -> [GradientStop] {
        switch tone {
        case .cool: coolStops
        case .warm: warmStops
        case .lemon: lemonStops
        }
    }

    /// 笔画走到 `u`（0…1）处的颜色。
    public func color(_ tone: InkTone, at u: Double) -> RGBA {
        let stops = stops(tone)
        let x = min(1, max(0, u))
        guard let next = stops.firstIndex(where: { $0.location >= x }) else { return stops[stops.count - 1].color }
        guard next > 0 else { return stops[0].color }
        let a = stops[next - 1], b = stops[next]
        let t = (x - a.location) / max(1e-9, b.location - a.location)
        func mix(_ from: Double, _ to: Double) -> Double { from + (to - from) * t }
        return RGBA(mix(a.color.r, b.color.r), mix(a.color.g, b.color.g), mix(a.color.b, b.color.b), mix(a.color.a, b.color.a))
    }

    /// 柔光的颜色：薄荷、湖蓝、雾紫，用深一档的，白底上也看得见。
    public func glowStops(_ g: GlassStyle) -> [GradientStop] {
        [GradientStop(0, g.mintDeep), GradientStop(0.36, g.aquaDeep), GradientStop(0.7, g.irisDeep), GradientStop(1, g.mintDeep)]
    }

    func slowed(_ k: Double) -> InkStyle {
        var s = self
        s.penSpeed /= k
        s.shortestStroke *= k
        s.longestStroke *= k
        s.barbDuration *= k
        s.longestMark *= k
        s.labelIn *= k
        s.glowFadeIn *= k
        s.glowFadeOut *= k
        s.glowLinger *= k
        s.glowCalm *= k
        s.typingPeriod *= k
        s.moveOut *= k
        s.moveIn *= k
        return s
    }
}
