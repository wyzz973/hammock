import AppKit
import AppUI
import SwiftUI

/// 摆成设计稿出图的样子：1000×680 的底，窗口在正中，画上圆角、边和影子，好并排比。
/// 真窗口的这几样由系统画，离屏时没有。
public struct Framed<Content: View>: View {
    private let lights: Lights
    private let content: Content
    @Environment(\.colorScheme) private var scheme

    public enum Lights: Sendable { case onboarding, settings, none }

    /// lights：照设计稿画红绿灯。真窗口自己带着，用 .none。
    public init(lights: Lights, @ViewBuilder content: () -> Content) {
        self.lights = lights
        self.content = content()
    }

    public static var canvas: CGSize { CGSize(width: 1000, height: 680) }

    public var body: some View {
        let shape = RoundedRectangle(cornerRadius: 22, style: .circular)
        content
            .frame(width: 920, height: 600)
            .overlay(alignment: .topLeading) { if lights != .none { dots } }
            .clipShape(shape)
            .ring(Color(hex: 0x17333C, 0.22), 0.5, in: shape, outside: true)
            .shade(Shade(color: Color(hex: 0x174656, 0.42), y: 30, blur: 70, spread: -18), in: shape)
            .frame(width: 1000, height: 680)
            .background(Color(hex: 0xDCE8EB))
    }

    private var dots: some View {
        let quiet = scheme == .dark ? Color.white.opacity(0.16) : Color(hex: 0x17333C, 0.14)
        let colors = lights == .onboarding ? [Color(hex: 0xFF6B60), quiet, quiet] : [Color(hex: 0xFF6B60), Color(hex: 0xFDBC40), Color(hex: 0xD5DEE1)]
        return HStack(spacing: 9) { ForEach(0..<3, id: \.self) { n in Circle().fill(colors[n]).ring(.black.opacity(0.14), 0.5, in: Circle()).frame(width: 13, height: 13) } }
            .padding(19)
    }
}
