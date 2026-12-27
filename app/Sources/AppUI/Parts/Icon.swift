import SwiftUI

/// 线条图标。同一粗细，都画在 24 见方的格子里，path 从设计稿原样搬来。
public enum Glyph: CaseIterable, Sendable {
    case think, hear, see, act
    case gear, lock, key, info
    /// 勾、往右、上下（弹出选择）。
    case ok, to, choose
    /// 没成、关掉、到别处打开、键盘、往里一级、加一样、去一样。设计稿里没有，照同样的画法补的。
    case no, close, out, type, fold, add, less
    /// 语音的三种：转成文字、连着说、关掉。
    case words, wave, mute
    /// 识别在哪儿做：这台 Mac、云端。
    case mac, cloud

    fileprivate static let paths: [Glyph: Path] = Dictionary(uniqueKeysWithValues: allCases.map { ($0, $0.draw()) })

    private func draw() -> Path {
        func circle(_ x: CGFloat, _ y: CGFloat, _ r: CGFloat) -> Path { Path(ellipseIn: CGRect(x: x - r, y: y - r, width: 2 * r, height: 2 * r)) }
        func rect(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat, _ r: CGFloat) -> Path {
            Path(roundedRect: CGRect(x: x, y: y, width: w, height: h), cornerRadius: r, style: .circular)
        }
        func join(_ shapes: Path..., line: String) -> Path { shapes.reduce(into: SVGPath.path(line)) { $0.addPath($1) } }
        return switch self {
        case .think: SVGPath.path("M12 4a6 6 0 0 0-3.4 10.9c.6.5.9 1.1.9 1.8h5c0-.7.3-1.3.9-1.8A6 6 0 0 0 12 4zM9.8 20h4.4")
        case .hear: join(rect(9, 3.5, 6, 11, 3), line: "M5.8 11.5a6.2 6.2 0 0 0 12.4 0M12 17.8V21")
        case .see: join(circle(12, 12, 2.7), line: "M2.8 12S6.2 5.8 12 5.8 21.2 12 21.2 12 17.8 18.2 12 18.2 2.8 12 2.8 12z")
        case .act: SVGPath.path("M6 4.6l12.6 5.2c.8.3.7 1.4-.1 1.6l-5 1.4-2 4.9c-.3.8-1.4.7-1.6-.1L5 5.7c-.2-.7.4-1.3 1-1.1z")
        case .gear: join(circle(12, 12, 3), line: "M12 3.5v2.4M12 18.1v2.4M3.5 12h2.4M18.1 12h2.4M6 6l1.7 1.7M16.3 16.3L18 18M18 6l-1.7 1.7M7.7 16.3L6 18")
        case .lock: join(rect(5, 10.5, 14, 9.5, 2.6), line: "M8.2 10.5V8a3.8 3.8 0 0 1 7.6 0v2.5")
        case .key: join(circle(8, 14.5, 4), line: "M11 11.6l7.6-7.6M15.6 7l2.6 2.6")
        case .info: join(circle(12, 12, 8.3), line: "M12 11v5M12 8v.1")
        case .ok: SVGPath.path("M5.5 12.6l4.2 4.2 8.8-9.4")
        case .to: SVGPath.path("M4 12h15M13.5 6.5L19 12l-5.5 5.5")
        case .choose: SVGPath.path("M8.5 10L12 6.5 15.5 10M8.5 14l3.5 3.5 3.5-3.5")
        case .no: SVGPath.path("M12 6v7M12 17.4v.1")
        case .close: SVGPath.path("M7 7l10 10M17 7L7 17")
        case .out: SVGPath.path("M7.5 16.5l9-9M9.5 7.5h7v7")
        case .fold: SVGPath.path("M9 6l6 6-6 6")
        case .add: SVGPath.path("M12 5.5v13M5.5 12h13")
        case .less: SVGPath.path("M5.5 12h13")
        case .type: join(rect(2.8, 6, 18.4, 12, 3), line: "M7 10v.1M10.3 10v.1M13.7 10v.1M17 10v.1M8.8 14h6.4")
        case .words: SVGPath.path("M7 4.5h10a3.2 3.2 0 0 1 3.2 3.2v5.600a3.2 3.2 0 0 1-3.2 3.2h-5.400l-4.100 3.300v-3.300H7a3.2 3.2 0 0 1-3.2-3.2V7.700A3.2 3.2 0 0 1 7 4.500zM8 9h8M8 12.300h4.800")
        case .wave: SVGPath.path("M4 10.200v3.600M8 7.200v9.600M12 4.200v15.600M16 7.200v9.600M20 10.200v3.600")
        case .mute: join(rect(9, 3.5, 6, 11, 3), line: "M5.8 11.5a6.2 6.2 0 0 0 12.4 0M12 17.8V21M4.300 4.300l15.400 15.400")
        case .mac: join(rect(5, 5.5, 14, 10, 2), line: "M2.800 18.700h18.400")
        case .cloud: SVGPath.path("M7.400 18.300h9.700a3.900 3.900 0 0 0 .7-7.700A5.900 5.900 0 0 0 6.500 9.900a4.200 4.200 0 0 0 .9 8.400z")
        }
    }
}

/// 画一个线条图标，颜色跟着 foregroundStyle。旁边都有字，所以读屏不念它。
public struct Icon: View {
    private let glyph: Glyph
    private let size: CGFloat
    private let weight: CGFloat
    @Environment(\.look) private var look

    /// weight 是 24 格里的线宽：图标小，线也跟着细。
    public init(_ glyph: Glyph, size: CGFloat = 17, weight: CGFloat = 1.8) {
        self.glyph = glyph
        self.size = size
        self.weight = weight
    }

    public var body: some View {
        let side = (size * look.scale).rounded()
        Drawing(glyph: glyph, weight: weight)
            .frame(width: side, height: side)
            .accessibilityHidden(true)
    }

    private struct Drawing: Shape {
        let glyph: Glyph, weight: CGFloat
        func path(in rect: CGRect) -> Path {
            let k = rect.width / 24
            return (Glyph.paths[glyph] ?? Path())
                .strokedPath(StrokeStyle(lineWidth: weight, lineCap: .round, lineJoin: .round))
                .applying(CGAffineTransform(translationX: rect.minX, y: rect.minY).scaledBy(x: k, y: k))
        }
    }
}

/// 虚拟鼠标的箭头，画在 34 见方的格子里。
struct CursorShape: Shape {
    private static let outline = SVGPath.path("M7.6 5.2l20 8.3c1.6.7 1.5 3-.2 3.5l-7.7 2.3-3.3 7.4c-.7 1.6-3 1.4-3.500-.3L5 7.8C4.500 6.100 6 4.600 7.600 5.200z")
    func path(in rect: CGRect) -> Path {
        Self.outline.applying(CGAffineTransform(translationX: rect.minX, y: rect.minY).scaledBy(x: rect.width / 34, y: rect.height / 34))
    }
}
