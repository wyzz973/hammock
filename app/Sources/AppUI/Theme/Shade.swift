import SwiftUI

/// 一层影子，数字就是 CSS 的 box-shadow：往下多少、模糊多少、往里收多少。
public struct Shade: Sendable {
    public var color: Color
    public var y: CGFloat
    public var blur: CGFloat
    /// 正的往外长，负的往里收。
    public var spread: CGFloat

    public init(color: Color, y: CGFloat = 0, blur: CGFloat, spread: CGFloat = 0) {
        self.color = color
        self.y = y
        self.blur = blur
        self.spread = spread
    }

    public static let go = Shade(color: Color(hex: 0x2896AA, 0.65), y: 8, blur: 18, spread: -7)
    public static let goHover = Shade(color: Color(hex: 0x2896AA, 0.75), y: 11, blur: 24, spread: -8)
    public static let tile = Shade(color: Color(hex: 0x289696, 0.5), y: 8, blur: 20, spread: -10)
    public static let card = Shade(color: Dye.ink.opacity(0.04), y: 1, blur: 2)
    public static let thumb = Shade(color: .black.opacity(0.22), y: 1, blur: 3)
    public static let tray = Shade(color: Color(hex: 0x175A6E, 0.5), y: 20, blur: 40, spread: -14)
    /// 浮在页面上的一条。
    public static let float = Shade(color: Color(hex: 0x0A2834, 0.32), y: 10, blur: 28, spread: -8)
    public static let sheet = Shade(color: Color(hex: 0x0A2834, 0.55), y: 30, blur: 70, spread: -14)
    public static let desk = Shade(color: Color(hex: 0x175064, 0.34), y: 24, blur: 50, spread: -16)
    public static let capsule = Shade(color: Color(hex: 0x175A6E, 0.4), y: 14, blur: 30, spread: -10)
    public static let bubble = Shade(color: Color(hex: 0x175A6E, 0.4), y: 10, blur: 22, spread: -10)
    public static let bead = Shade(color: Dye.aquaDeep.opacity(0.45), blur: 16)
}

extension View {
    /// 在后面垫一层影子。through：上面这一层是半透明的，影子不能从它底下透出来（CSS 本来就是这样）。
    public func shade(_ shade: Shade, in shape: some InsettableShape, through: Bool = false) -> some View {
        background {
            let cast = shape.inset(by: -shade.spread).fill(shade.color).blur(radius: shade.blur / 2).offset(y: shade.y)
            if through {
                ZStack {
                    cast
                    shape.fill(.black).blendMode(.destinationOut)
                }
                .compositingGroup()
            } else {
                cast
            }
        }
    }

    /// 贴着边画一圈。outside 时画在外面，不占里面的地方。
    public func ring(_ style: some ShapeStyle, _ width: CGFloat, in shape: some InsettableShape, outside: Bool = false) -> some View {
        overlay { shape.inset(by: outside ? -width / 2 : width / 2).stroke(style, lineWidth: width).allowsHitTesting(false) }
    }
}
