import AppKit
import ShellCore

/// 气泡里的字（docs/UX.md 第 6 节“气泡”）：按气泡的宽度折行，逐字出现。
///
/// 它在念的像实时字幕：最多三行，再多就往上滚，看得到的总是正在说的那几行，滚走的一行淡掉。
/// 只写不念的要让你一次读完：气泡跟着放大，最多八行，再多才滚。
/// 只听不说，或者已经动过手了，它的话全在这儿：宽 560，最多六行。
@MainActor final class CaptionText {
    private struct Row {
        var text: String
        /// 从整句的第几个字开始，有几个字（按看到的字算，不是 UTF-16）。
        var start: Int
        var count: Int
        /// 打全了的一行排好的样子。
        var line: PaintKit.TextLine
    }

    static let scrollTime = 0.26

    private let style: GlassStyle
    private var rows: [Row] = []
    private var maxRows = 1
    private var id: Int?
    /// 最上面看得到的是第几行。滚动时从 `from` 走到 `to`。
    private var scroll = (from: 0.0, to: 0.0, at: -Double.infinity)
    private var canvas: CGContext?

    init(style: GlassStyle) { self.style = style }

    /// 整个气泡多大，连四周的留白。
    private(set) var size: CGSize = .zero

    func set(_ caption: CaptionModel) {
        if caption.id != id { scroll = (0, 0, -.infinity) }
        id = caption.id
        maxRows = caption.wide ? style.bubbleWideLines : caption.spoken ? style.bubbleMaxLines : style.bubbleReadLines
        let font = style.bubbleFont.nsFont
        // 量出来的宽度还要加 2 点余量，所以能排字的地方先让出来，整个气泡才不会比说好的宽。
        let width = CGFloat(caption.wide ? style.bubbleWideWidth - 2 * style.bubblePadding.width - 2 : style.bubbleMaxWidth - 2 * style.bubblePadding.width)
        var start = 0
        rows = PaintKit.pieces(caption.text, font: font, maxWidth: width).map { piece in
            let text = piece.trimmingCharacters(in: .newlines)
            defer { start += piece.count }
            return Row(text: text, start: start, count: piece.count, line: PaintKit.line(text, font: font, color: style.ink.cgColor))
        }
        let widest = min(width, rows.map(\.line.width).max() ?? 0)
        size = CGSize(width: ceil(widest + 2 * style.bubblePadding.width + 2),
                      height: CGFloat(Double(min(maxRows, max(1, rows.count))) * style.bubbleLineHeight + 2 * style.bubblePadding.height))
    }

    /// 打出来 `visible` 个字的时候，最上面该是第几行；换了就从现在的位置滚过去。
    func follow(visible: Int, at now: Double, reducedMotion: Bool) {
        let current = rows.lastIndex { $0.start < visible } ?? 0
        let to = Double(max(0, current - maxRows + 1))
        guard to != scroll.to else { return }
        scroll = (reducedMotion ? to : top(at: now), to, now)
    }

    func top(at now: Double) -> Double {
        guard isScrolling(at: now) else { return scroll.to }
        let u = max(0, (now - scroll.at) / Self.scrollTime)
        return scroll.from + (scroll.to - scroll.from) * (1 - pow(1 - u, 3))
    }

    func isScrolling(at now: Double) -> Bool { now - scroll.at < Self.scrollTime }

    /// 以气泡的左上角为原点画。
    func draw(visible: Int, at now: Double, in ctx: CGContext) {
        let top = top(at: now)
        for (i, row) in rows.enumerated() where row.start < visible && Double(i) > top - 1 && Double(i) < top + Double(maxRows) {
            let shown = min(row.count, visible - row.start)
            let line = shown == row.count ? row.line : PaintKit.line(String(row.text.prefix(shown)), font: style.bubbleFont.nsFont, color: style.ink.cgColor)
            let gone = max(0, top - Double(i)) // 正在滚走的一行
            ctx.saveGState()
            ctx.setAlpha(pow(1 - gone, 2))
            PaintKit.draw(line, at: CGPoint(x: style.bubblePadding.width, y: style.bubblePadding.height + (Double(i) - top) * style.bubbleLineHeight),
                          lineHeight: CGFloat(style.bubbleLineHeight), in: ctx)
            ctx.restoreGState()
        }
    }

    func image(visible: Int, at now: Double, scale: CGFloat) -> CGImage? {
        let pixels = (w: Int((size.width * scale).rounded(.up)), h: Int((size.height * scale).rounded(.up)))
        if canvas?.width != pixels.w || canvas?.height != pixels.h { canvas = PaintKit.bitmap(size: size, scale: scale) }
        guard let ctx = canvas else { return nil }
        ctx.clear(CGRect(origin: .zero, size: size))
        draw(visible: visible, at: now, in: ctx)
        return ctx.makeImage()
    }
}
