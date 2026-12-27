import CoreGraphics
import Foundation

// 外观（原生玻璃胶囊、流光、真鼠标的光）的全部数值，取自 docs/ux/v4/index.html 的 CSS 和 render(t)。
// 换数值改这里，换画法改 HammockShell/Render/Glass。

public struct GlassStyle: Sendable, Equatable {
    // MARK: 颜色
    public var ink = RGBA(hex: 0x17333C)
    public var ink2 = RGBA(hex: 0x55727B)
    public var ink3 = RGBA(hex: 0x8FA6AD)
    public var mint = RGBA(hex: 0x8FE8D0)
    public var mintDeep = RGBA(hex: 0x35CDA9)
    public var aqua = RGBA(hex: 0x88D4F8)
    public var aquaDeep = RGBA(hex: 0x43AEEE)
    public var iris = RGBA(hex: 0xB9C0FF)
    public var irisDeep = RGBA(hex: 0x8E9CF6)
    /// 蜜桃只在“等你确认”时出现。
    public var peach = RGBA(hex: 0xFFCBB3)
    public var peachDeep = RGBA(hex: 0xFF9F7C)
    public var cream = RGBA(hex: 0xFFE9C8)
    public var apricot = RGBA(hex: 0xFFB69A)
    /// 按钮上的深色字（主按钮“发送”、开始钮的箭头）。
    public var buttonInk = RGBA(hex: 0x0D4A46)
    public var tintTop = RGBA(hex: 0x9AF0DB)
    public var tintBottom = RGBA(hex: 0x7FD6F6)

    // MARK: 流光：同一束渐变，薄荷→湖蓝→雾紫→白，匀速转，呼吸
    public var degreesPerSecond = 67.5
    public var breathePeriod = 3.2
    /// 屏幕边缘的冷色光（conic 渐变的色标，位置 0…1 是一圈）。
    public var edgeStops: [GradientStop] {
        [GradientStop(0, mint), GradientStop(0.14, aqua), GradientStop(0.30, iris), GradientStop(0.40, RGBA(1, 1, 1)),
         GradientStop(0.52, mint), GradientStop(0.68, aqua), GradientStop(0.84, iris), GradientStop(1, mint)]
    }
    /// 等你确认时换成的暖色光。
    public var warmStops: [GradientStop] {
        [GradientStop(0, peach), GradientStop(0.16, cream), GradientStop(0.34, apricot), GradientStop(0.44, RGBA(1, 1, 1)),
         GradientStop(0.56, peach), GradientStop(0.72, cream), GradientStop(0.88, apricot), GradientStop(1, peach)]
    }
    /// 真鼠标外面那圈流光环。
    public var rimStops: [GradientStop] {
        [GradientStop(0, RGBA(1, 1, 1)), GradientStop(0.16, mintDeep), GradientStop(0.34, aquaDeep), GradientStop(0.5, RGBA(1, 1, 1)),
         GradientStop(0.68, irisDeep), GradientStop(0.86, mint), GradientStop(1, RGBA(1, 1, 1))]
    }
    /// 胶囊背后用的柔和渐变。
    public var glowStops: [GradientStop] {
        [GradientStop(0, mint), GradientStop(0.2, aqua), GradientStop(0.4, iris), GradientStop(0.6, mint), GradientStop(0.8, aqua), GradientStop(1, mint)]
    }
    public var warmGlowStops: [GradientStop] {
        [GradientStop(0, peach), GradientStop(0.2, RGBA(hex: 0xFFE3B8)), GradientStop(0.4, peachDeep), GradientStop(0.6, peach),
         GradientStop(0.8, RGBA(hex: 0xFFE3B8)), GradientStop(1, peach)]
    }
    /// 光珠（胶囊里的标识）的渐变。
    public var beadStops: [GradientStop] {
        [GradientStop(0, mintDeep), GradientStop(0.25, aquaDeep), GradientStop(0.5, irisDeep), GradientStop(0.75, peach), GradientStop(1, mintDeep)]
    }

    // MARK: 屏幕边缘
    // 注意：原型里 CSS 的 filter: blur(r) 的 r 是高斯的 σ；box-shadow 的模糊半径是 2σ。下面带 Blur 的数值都按 σ 记。
    public var edgeSoftWidth = 18.0
    public var edgeSoftBlur = 26.0
    public var edgeBrightWidth = 4.0
    public var edgeBrightBlur = 7.0
    public var edgeOpacity = 0.5
    public var edgeBreathe = 0.16
    public var edgeFlashDuration = 1.1
    public var edgeFlashBoost = 0.35
    public var edgeFadeIn = 0.6
    public var edgeFadeOut = 1.3

    // MARK: 胶囊背后的光
    public var haloOffsetY = 9.0
    public var haloScaleX = 0.94
    public var haloScaleY = 0.9
    public var haloBlur = 18.0
    public var haloOpacity = 0.3
    public var haloBreathe = 0.12
    public var haloWarmOpacity = 0.42
    public var haloWarmBreathe = 0.14
    public var haloBloom = 0.3

    // MARK: 胶囊
    public var topGap = 18.0
    public var radiusCap = 30.0
    /// 待命：左边箭头，右边“⋯”。
    public var idleSize = CGSize(width: 92, height: 44)
    public var idleCursor = 25.0
    /// 只听不说时的小胶囊：左边光珠，右边小麦克风和“⋯”，两个钮之间隔 `earGap`。
    public var earSize = CGSize(width: 138, height: 44)
    public var earGap = 8.0
    /// 静音时光珠多久停稳。
    public var earStop = 0.35
    /// 缩回小胶囊（只听不说的、待命的）时回弹多少，刚才那行字多久没掉。照平时的回弹会先挤得很窄，里面的东西撞在一起。
    public var smallBounce = 0.05
    public var earWordsOut = 0.06
    public var idleBobAmplitude = 0.014
    public var idleBobPeriod = 3.6
    public var askSize = CGSize(width: 600, height: 60)
    public var askLeading = 18.0
    public var askTrailing = 10.0
    public var askGap = 13.0
    public var askFont = FontSpec(20, .semibold)
    public var askButton = 40.0
    public var bead = 24.0
    public var statusHeight = 46.0
    public var statusLeading = 11.0
    public var statusGap = 10.0
    public var statusTextGap = 16.0
    public var statusButton = 34.0
    public var statusTrailing = 6.0
    public var statusFont = FontSpec(15, .semibold)
    public var doneTrailing = 20.0
    public var cardWidth = 432.0
    public var cardPadding = Insets(top: 19, leading: 20, bottom: 15, trailing: 20)
    public var cardTitleFont = FontSpec(18, .semibold)
    public var cardSubFont = FontSpec(13)
    public var factsFont = FontSpec(14)
    public var factsLineHeight = 1.85
    public var factsPadding = CGSize(width: 15, height: 10)
    public var factsRadius = 15.0
    public var factsLabelWidth = 56.0
    public var factsMargin = Insets(top: 13, leading: 0, bottom: 14, trailing: 0)
    public var buttonHeight = 40.0
    public var buttonFont = FontSpec(15.5, .semibold)
    public var buttonPadding = 19.0
    public var buttonGap = 10.0
    public var hintFont = FontSpec(12)
    public var drainHeight = 3.0

    // MARK: 变形
    public var springDuration = 0.7
    public var springBounce = 0.13
    public var contentOut = 0.18
    public var contentInDelay = 0.1
    public var contentIn = 0.34
    public var contentDrift = 7.0
    public var contentBlur = 5.0
    public var statusTextDrift = 9.0
    public var statusTextBlur = 3.0
    public var statusTextOut = 0.2
    public var statusTextInDelay = 0.1
    public var statusTextIn = 0.32
    public var statusWidthSpring = 0.55
    public var statusWidthBounce = 0.12
    public var sheenStart = 0.06
    public var sheenEnd = 0.86
    public var sheenWidth = 90.0
    public var sheenOpacity = 0.55

    /// 让出和停止时的光珠（规格第 7 节：灰蓝）。
    public var greyBlue: RGBA { RGBA(hex: 0x9FB2B8) }

    // MARK: 对话（规格第 4 节、第 9 节）
    /// 对话条、输入条上的麦克风钮、“⋯”、结束对话：34 的圆。
    public var talkButton = 34.0
    /// 状态条、卡片上的小麦克风，小胶囊上的麦克风和“⋯”：26，和停止钮之间 6。
    public var miniMic = 26.0
    public var miniMicGap = 6.0
    /// 同一种形态里新多出来的小按钮（小麦克风、不出声的小喇叭）自己淡入，不要了就在原地淡出。
    public var miniIn = 0.2
    public var miniOut = 0.15
    /// 卡片上的小麦克风在右上角，距两边各 12。
    public var cardMicInset = 12.0
    /// 光珠随你的声音鼓起：缩放 1 到 1.14，中心的高光跟着变亮；起 60 毫秒，落 220 毫秒。
    public var beadSwell = 0.14
    public var levelAttack = 0.06
    public var levelRelease = 0.22
    /// 多久没收到音量就当作没声音了（音频进程约每 33 毫秒报一次）。
    public var levelStale = 0.25
    /// 它说话时从光珠放出的细环：每圈 0.9 秒，半径从 12 扩到 23，线宽 1.5，由实到虚；同时最多 3 圈。
    public var ringPeriod = 0.9
    public var ringFrom = 12.0
    public var ringTo = 23.0
    public var ringWidth = 1.5
    public var ringMax = 3
    /// 不出声的标记：光珠右下角一个 16 的圆片，里面一个 9 宽、带斜线的喇叭；圆片外面留一圈 1.5 的缝，光珠在那儿被咬掉。
    public var quietBadge = 16.0
    public var quietGlyph = 9.0
    public var quietGap = 1.5
    /// 圆片的中心在光珠中心往右、往下各多少。
    public var quietOffset = 9.5
    /// 对话开着时光珠是一个钮：点击区域往外多出一圈，把小喇叭也包进来。
    public var beadReach = 6.0
    /// 麦克风的音量弧：沿钮的外缘，0 到 270 度，线宽 2，离钮的边 2.5。
    public var micArcSweep = 270.0
    public var micArcWidth = 2.0
    public var micArcGap = 2.5
    /// 正在连接时麦克风钮外缘转圈的那一小段弧：每圈 1 秒，占 100 度。
    public var micSpinPeriod = 1.0
    public var micSpinArc = 100.0
    /// 接通：约 0.5 秒，光珠的流光转快一圈；麦克风钮由灰变薄荷色。
    public var connectDuration = 0.5
    /// 正在接通（那一圈转完之后）和它在想的时候，光珠的流光比平时快几倍。
    public var talkSpinFactor = 2.0
    /// 你的话换成下一句：0.16 秒退场，0.24 秒入场，旧的一句上浮 6 淡出，新的一句从下方 6 处落下。
    public var talkSwapOut = 0.16
    public var talkSwapIn = 0.24
    public var talkSwapDrift = 6.0
    // 边说边做：说完的一段做完了，它后面的逗号变成勾（规格第 6 节、第 9 节）。
    /// 勾画在 20×20 的格子里。它占多宽按字体里全角标点的实际宽度算（系统字体 20 磅时是 19.8），顶替标点时后面的字才一点不挪。
    public var tickSize = 20.0
    /// 勾的三个点（在格子里，y 向下）、线宽，和左下到右上的渐变（薄荷到湖蓝）。
    public var tickPoints = [CGPoint(x: 4.2, y: 10.6), CGPoint(x: 7.9, y: 14.3), CGPoint(x: 15.1, y: 6.2)]
    public var tickLineWidth = 2.4
    public var tickFrom = RGBA(hex: 0x27C49F)
    public var tickTo = RGBA(hex: 0x35B3E6)
    /// 标点淡出多久；勾从左往右画出来多久（后一个和 Behavior 里的是同一个数）。
    public var markFade = 0.12
    public var tickDraw = 0.3
    /// 一段做完，它的字退浅一档，和它的勾同时开始。
    public var talkShade = 0.25
    /// 勾插进来时后面的字让出位置、放不下时整行往左走：都是 0.2 秒，缓出。
    public var talkShift = 0.2
    /// 放不下时左边这么宽渐隐，不用省略号。
    public var talkEdgeFade = 28.0
    /// 停止和“⋯”的图标在同一个圆里交叉淡变，圆不动。
    public var iconSwap = 0.2
    /// 麦克风钮在听时的薄荷色（一层更亮的小玻璃染成薄荷色），暂时不听时是它的半透明。
    public var micLiveTop = RGBA(hex: 0xA6F3DE)
    public var micLiveBottom = RGBA(hex: 0x6FDDBF)
    public var micGatedOpacity = 0.45
    /// 麦克风字形：在听时深色，静音和没开时是灰的。
    public var micGlyphLive: RGBA { buttonInk }
    /// 音量弧、转圈和细环的颜色。
    public var micArc: RGBA { mintDeep }
    public var ringColor: RGBA { mintDeep }
    /// 它在看屏幕时屏幕四边那圈很淡的静止流光（和动手时的屏幕边缘流光是同一个东西的两档亮度）：
    /// 不透明度 0.18，不呼吸、不转；开始看时约 0.6 秒从 0 淡入、沿边走一圈之后静止，停止看时 0.3 秒淡出（规格第 9 节）。
    public var edgeWatchOpacity = 0.18
    public var edgeWatchFadeIn = 0.6
    public var edgeWatchFadeOut = 0.3

    // MARK: 气泡（规格第 4 节、第 6 节）
    /// 胶囊和它下方气泡之间的距离。
    public var hangGap = 8.0
    /// 气泡：最宽 432，圆角 20，字号 15。它在念的最多三行，多出来往上滚；只写不念的最多八行，好让你一次读完。
    public var bubbleMaxWidth = 432.0
    public var bubbleRadius = 20.0
    public var bubbleFont = FontSpec(15, .regular)
    public var bubbleLineHeight = 21.0
    public var bubblePadding = CGSize(width: 16, height: 11)
    public var bubbleMaxLines = 3
    public var bubbleReadLines = 8
    /// 只听不说，或者已经动过手了，它的话都在气泡里：宽一些，最多六行。
    public var bubbleWideWidth = 560.0
    public var bubbleWideLines = 6
    // 做完时光珠上那个轻的勾：圆片盖上来多久，多久以后开始描勾，收掉多久。
    public var beadCheckIn = 0.16
    public var beadCheckDraw = 0.14
    public var beadCheckOut = 0.3

    // MARK: 箭头和真鼠标的光
    /// 待命胶囊里的箭头，热点在尖端。
    public var cursorSize = 34.0
    public var cursorHotspot = CGPoint(x: 6, y: 5)
    public var cursorStops: [GradientStop] {
        [GradientStop(0, RGBA(hex: 0x3FE0BA)), GradientStop(0.55, RGBA(hex: 0x48C2EE)), GradientStop(1, RGBA(hex: 0x7AA6FF))]
    }
    public var cursorOutline = 5.4
    public var cursorInnerStroke = 1.6
    public var cursorShadow = RGBA(20.0 / 255, 96.0 / 255, 120.0 / 255, 0.34)
    public var cursorShadowOffsetY = 5.0
    public var cursorShadowBlur = 6.0
    public var cursorGlow = RGBA(120.0 / 255, 225.0 / 255, 215.0 / 255, 0.85)
    public var cursorGlowBlur = 9.0
    /// 按下时光缩到多小；提前多久开始缩，松开后多久回来。
    public var pressScale = 0.86
    public var tapLead = 0.07
    public var tapTail = 0.2
    public var rippleFrom = 5.0
    public var rippleTo = 32.0
    public var rippleDuration = 0.6
    public var ghostCount = 4
    public var ghostInterval = 0.02
    public var ghostOpacity = 0.3
    public var ghostStep = 0.06
    public var ghostBlur = 2.0

    /// 在屏幕上画，跟着真鼠标的光（docs/dev/screen.md 第 3 节）。
    public var screenInk = InkStyle()

    public init() {}

    /// 圆角 = min(高/2, 上限)。
    public func radius(forHeight h: Double) -> Double { min(h / 2, radiusCap) }

    /// 所有时长乘 `k`（演示时放慢，便于截到动画中间）。
    public func slowed(_ k: Double) -> GlassStyle {
        var s = self
        s.degreesPerSecond /= k
        s.breathePeriod *= k
        s.edgeFlashDuration *= k
        s.edgeFadeIn *= k
        s.edgeFadeOut *= k
        s.idleBobPeriod *= k
        s.springDuration *= k
        s.contentOut *= k
        s.contentInDelay *= k
        s.contentIn *= k
        s.statusTextOut *= k
        s.statusTextInDelay *= k
        s.statusTextIn *= k
        s.statusWidthSpring *= k
        s.sheenStart *= k
        s.sheenEnd *= k
        s.tapLead *= k
        s.tapTail *= k
        s.rippleDuration *= k
        s.ghostInterval *= k
        s.earStop *= k
        s.earWordsOut *= k
        s.beadCheckIn *= k
        s.beadCheckDraw *= k
        s.beadCheckOut *= k
        s.levelAttack *= k
        s.levelRelease *= k
        s.ringPeriod *= k
        s.micSpinPeriod *= k
        s.connectDuration *= k
        s.miniIn *= k
        s.miniOut *= k
        s.talkSwapOut *= k
        s.talkSwapIn *= k
        s.markFade *= k
        s.tickDraw *= k
        s.talkShade *= k
        s.talkShift *= k
        s.iconSwap *= k
        s.edgeWatchFadeIn *= k
        s.edgeWatchFadeOut *= k
        s.screenInk = screenInk.slowed(k)
        return s
    }
}

/// 弹簧（和原型里的 spring(u, bounce) 一样）：u 是 0…1 的时间进度，bounce 越大回弹越多。
public enum GlassMotion {
    public static func spring(_ u: Double, bounce: Double) -> Double {
        if u <= 0 { return 0 }
        if u >= 1 { return 1 }
        let z = 1 - bounce * 2.2
        let w = 10.0
        return 1 - exp(-z * w * u) * cos(w * sqrt(max(0, 1 - z * z)) * u)
    }

    /// 画勾的节奏：起笔快，收笔慢，和人随手打勾一样。
    public static func tick(_ u: Double) -> Double {
        let left = 1 - min(1, max(0, u))
        return 1 - left * left
    }

    /// 点击涟漪：半径从 from 到 to（缓出），不透明度 (1-u)^1.4。
    public static func ripple(_ u: Double, from: Double, to: Double) -> (radius: Double, opacity: Double) {
        let p = min(1, max(0, u))
        return (from + Motion.easeOut(p) * (to - from), p > 0 && p < 1 ? pow(1 - p, 1.4) : 0)
    }

    /// 呼吸：0…1，周期 `period` 秒（原型：0.5 + 0.5·sin(2πt/period)）。
    public static func breathe(_ t: Double, period: Double) -> Double {
        0.5 + 0.5 * sin(t / period * 2 * .pi)
    }
}
