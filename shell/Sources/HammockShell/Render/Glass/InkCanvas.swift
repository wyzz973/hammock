import AppKit
import QuartzCore
import ShellCore

/// 一块屏幕上的墨和小标签。给它全部的条目（坐标是全局点），它只画落在自己这块屏幕上的那部分，
/// 所以一笔跨两块屏时两边各画各的，接得上。
///
/// 省电：一笔切成小段，一段一张图；落笔时每一帧只重画笔尖所在的那一段，画完的不再碰。
/// 没有东西在画、在冒出来、在化掉的时候，逐帧的钟是停的，什么都不重绘。
@MainActor final class InkCanvas: NSView {
    private final class Piece {
        let stroke: Int
        let index: Int
        let pass: InkPainter.Pass
        let layer = CALayer()
        var travelled = -1.0
        var mask: CAGradientLayer?

        init(stroke: Int, index: Int, pass: InkPainter.Pass) {
            self.stroke = stroke
            self.index = index
            self.pass = pass
        }
    }

    private final class Item {
        var entry: InkEntry
        let drawing: InkDrawing?
        let layer = CALayer()
        var pieces: [Piece] = []
        var label: InkLabelView?
        /// 给它要点的地方让路时，标签淡到几成。
        var veil = 1.0

        init(entry: InkEntry, drawing: InkDrawing?) {
            self.entry = entry
            self.drawing = drawing
        }
    }

    var theme: Theme {
        didSet {
            guard theme != oldValue else { return }
            clear()
        }
    }
    /// 胶囊、字幕占着的地方（全局点，y 向下）：新出来的标签让开它们。
    var occupied: [CGRect] = []
    /// 它正要点的地方（全局点，y 向下）：压在上面的标签淡一会儿，新出来的让开。
    var clearing: [CGRect] = []
    /// 现在几点。测试换成自己的钟。
    var time: () -> Double = { CACurrentMediaTime() }
    /// 画了几张小图。测试看它：没有东西在动时不能再涨。
    private(set) var painted = 0

    /// 这块屏幕的范围（全局点，y 向下）。
    private(set) var area: CGRect = .zero
    private var screen: CGRect { area }
    private var scale: CGFloat = 2
    private var items: [Item] = []
    private let inkLayer = CALayer()
    private lazy var clock = FrameClock(host: self)

    private var style: InkStyle { theme.glass.screenInk }

    init(theme: Theme) {
        self.theme = theme
        super.init(frame: .zero)
        wantsLayer = true
        inkLayer.zPosition = -1
        inkLayer.actions = Self.quiet
        layer?.addSublayer(inkLayer)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    private static let quiet: [String: any CAAction] = ["position": NSNull(), "bounds": NSNull(), "opacity": NSNull(), "contents": NSNull(), "frame": NSNull(),
                                                         "sublayers": NSNull(), "transform": NSNull(), "mask": NSNull(), "colors": NSNull()]

    /// 这块屏幕在哪、多少倍。变了就重新铺一遍。
    func place(screen: CGRect, scale: CGFloat) {
        guard screen != area || scale != self.scale else { return }
        area = screen
        self.scale = scale
        frame = CGRect(origin: .zero, size: screen.size)
        clear()
    }

    private func clear() {
        items.forEach(remove)
        items = []
        inkLayer.frame = CGRect(origin: .zero, size: screen.size)
    }

    private func remove(_ item: Item) {
        item.layer.removeFromSuperlayer()
        item.label?.removeFromSuperview()
    }

    var isEmpty: Bool { items.isEmpty }
    /// 每张标签现在在哪（全局点，y 向下）。
    var labelFrames: [String: CGRect] { Dictionary(items.compactMap { item in item.label.map { (item.entry.id, $0.place) } }, uniquingKeysWith: { _, b in b }) }

    func label(_ id: String) -> InkLabelView? { items.last { $0.entry.id == id }?.label }

    /// 屏幕上该有的全部东西。已经画好的不动，只处理变了的。
    func show(_ entries: [InkEntry]) {
        let gone = items.filter { item in !entries.contains { $0.serial == item.entry.serial } }
        gone.forEach(remove)
        items.removeAll { item in gone.contains { $0 === item } }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        for entry in entries {
            if let item = items.first(where: { $0.entry.serial == entry.serial }) {
                let text = item.entry.content.text
                item.entry = entry
                if entry.content.text != text { relabel(item) }
            } else if let item = make(entry) {
                items.append(item)
                inkLayer.addSublayer(item.layer)
                relabel(item)
            }
        }
        CATransaction.commit()
        if step(time()), window != nil {
            clock.run("ink") { [weak self] now in self?.step(now) ?? false }
        }
    }

    // MARK: 摆

    private func make(_ entry: InkEntry) -> Item? {
        switch entry.content {
        case .label(let label):
            return isHome(label.point) ? Item(entry: entry, drawing: nil) : nil
        case .stroke(let message):
            let drawing = InkDrawing(message, style: style)
            guard screen.intersects(drawing.bounds.insetBy(dx: -InkPainter.spill, dy: -InkPainter.spill)) else { return nil }
            let item = Item(entry: entry, drawing: drawing)
            for pass in InkPainter.passes(drawing) {
                for (s, stroke) in drawing.strokes.enumerated() {
                    for index in stroke.pieces.indices {
                        let box = InkPainter.frame(stroke, piece: index)
                        guard box.intersects(screen) else { continue }
                        let piece = Piece(stroke: s, index: index, pass: pass)
                        piece.layer.frame = up(box)
                        piece.layer.contentsScale = scale
                        piece.layer.actions = Self.quiet
                        item.layer.addSublayer(piece.layer)
                        item.pieces.append(piece)
                    }
                }
            }
            item.layer.frame = inkLayer.bounds
            item.layer.actions = Self.quiet
            return item
        }
    }

    /// 标签只出在一块屏幕上：墨的中点（箭头是尾巴）在哪块，就在哪块。
    private func relabel(_ item: Item) {
        item.label?.removeFromSuperview()
        item.label = nil
        guard let text = item.entry.content.text else { return }
        let words = InkLabelText(text, style: style, ink: theme.glass.ink)
        let taken = occupied + clearing + items.compactMap { $0 === item ? nil : $0.label?.place }
        let room = screen.insetBy(dx: 8, dy: 8)
        let place: CGRect
        if let drawing = item.drawing {
            guard isHome(drawing.tail?.point ?? drawing.bounds.center) else { return }
            place = InkPlacement.label(size: words.size, for: drawing, in: room, avoiding: taken, gap: style.labelGap)
        } else if case .label(let label) = item.entry.content {
            place = InkPlacement.standalone(size: words.size, at: label.point, target: label.rect, in: room, avoiding: taken, gap: style.labelGap)
        } else {
            return
        }
        let view = InkLabelView(words, place: place, theme: theme, scale: scale)
        view.frame = up(place.insetBy(dx: -InkLabelView.margin, dy: -InkLabelView.margin))
        addSubview(view)
        item.label = view
    }

    /// 这个点归不归这块屏幕：离得最近的那块；正好在两块的交界上，归左边、上边的那块。
    private func isHome(_ p: CGPoint) -> Bool {
        func far(_ r: CGRect) -> CGFloat { hypot(max(r.minX - p.x, 0, p.x - r.maxX), max(r.minY - p.y, 0, p.y - r.maxY)) }
        let mine = far(screen)
        return others.allSatisfy { mine < far($0) || mine == far($0) && (screen.minX, screen.minY) < ($0.minX, $0.minY) }
    }
    /// 别的屏幕（全局点，y 向下）。
    var others: [CGRect] = []

    /// 全局点（y 向下）到这块屏幕的图层坐标（y 向上）。
    private func up(_ r: CGRect) -> CGRect { CGRect(x: r.minX - screen.minX, y: screen.maxY - r.maxY, width: r.width, height: r.height) }

    // MARK: 逐帧

    /// 画到这一刻；返回还要不要接着画。
    @discardableResult func step(_ now: Double) -> Bool {
        var busy = false
        let dt = last.map { min(0.05, max(0, now - $0)) } ?? 0
        defer { last = busy ? now : nil }
        let reduced = MotionPreference.reduced()
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        for item in items where step(item, now, dt, reduced) { busy = true }
        CATransaction.commit()
        return busy
    }

    private var last: Double?

    private func step(_ item: Item, _ now: Double, _ dt: Double, _ reduced: Bool) -> Bool {
        let elapsed = now - item.entry.bornAt
        var busy = false
        let fading = item.entry.fade.map { min(1, max(0, (now - $0.start) / max(0.001, $0.duration))) }
        // 已经在化的，落笔停在那儿：没画完的不再往下画。
        let pen = item.entry.fade.map { $0.start - item.entry.bornAt } ?? elapsed
        if let drawing = item.drawing {
            for piece in item.pieces {
                let stroke = drawing.strokes[piece.stroke]
                guard let travelled = reduced ? stroke.length : stroke.travelled(at: pen) else {
                    busy = busy || item.entry.fade == nil
                    continue
                }
                let range = stroke.pieces[piece.index]
                // 笔尖过了切口还要再画几帧：切口这边的白边和投影要看得到后面那一截，两段才接得平。
                let reached = min(travelled, min(stroke.length, stroke.lengths[range.upperBound] + InkPainter.beyond))
                if reached > stroke.lengths[range.lowerBound], reached != piece.travelled {
                    piece.layer.contents = InkPainter.image(drawing, stroke: piece.stroke, piece: piece.index, pass: piece.pass, travelled: travelled, style: style, scale: scale)
                    piece.travelled = reached
                    painted += 1
                }
                if travelled < stroke.length { busy = true }
            }
            if let fading, !reduced { dissolve(item, drawing, fading) }
        }
        var opacity = 1.0
        if reduced { opacity = min(1, elapsed / max(0.001, style.labelIn)) * (1 - (fading ?? 0)) }
        item.layer.opacity = Float(opacity)
        if reduced, elapsed < style.labelIn { busy = true }
        if let label = item.label {
            let since = item.drawing == nil || reduced ? elapsed : elapsed - (item.drawing?.labelAt ?? 0)
            let goal = clearing.contains { $0.insetBy(dx: -4, dy: -4).intersects(label.place) } ? BarStage.faint : 1
            let pace = dt * (1 - BarStage.faint) / (goal < item.veil ? BarStage.fadeOut : BarStage.fadeIn)
            item.veil = item.veil < goal ? min(goal, item.veil + pace) : max(goal, item.veil - pace)
            if item.veil != goal { busy = true }
            label.show(InkLabelMotion.appear(since, style: style, reducedMotion: reduced), fade: (1 - (fading ?? 0)) * item.veil)
            if since < style.labelIn { busy = true }
        }
        if let fading, fading < 1 { busy = true }
        return busy
    }

    /// 从起笔处往收笔处慢慢淡没：每一段蒙一层渐变，值照整幅里的位置算，段与段接得上。
    private func dissolve(_ item: Item, _ drawing: InkDrawing, _ progress: Double) {
        for piece in item.pieces where piece.layer.contents != nil {
            let stroke = drawing.strokes[piece.stroke], range = stroke.pieces[piece.index]
            let mask = piece.mask ?? veil(piece, from: stroke.points[range.lowerBound], to: stroke.points[range.upperBound])
            let u = InkPainter.span(drawing, stroke: piece.stroke, piece: piece.index)
            mask.colors = [u.from, (u.from + u.to) / 2, u.to].map { CGColor(gray: 0, alpha: InkPainter.remaining(at: $0, progress: progress)) }
        }
    }

    /// 一段墨的遮罩：渐变顺着这一段的走向。做成方的，Core Animation 在长条的图层里会把渐变拉歪。
    private func veil(_ piece: Piece, from a: CGPoint, to b: CGPoint) -> CAGradientLayer {
        let m = CAGradientLayer()
        m.actions = Self.quiet
        let box = piece.layer.bounds, side = 2 * max(box.width, box.height)
        m.frame = CGRect(x: box.midX - side / 2, y: box.midY - side / 2, width: side, height: side)
        func unit(_ p: CGPoint) -> CGPoint {
            CGPoint(x: (p.x - screen.minX - piece.layer.frame.minX - m.frame.minX) / side, y: (screen.maxY - p.y - piece.layer.frame.minY - m.frame.minY) / side)
        }
        m.startPoint = unit(a)
        m.endPoint = unit(b)
        piece.layer.mask = m
        piece.mask = m
        return m
    }

    /// 离屏用：把这块屏幕上的墨画进位图（全局点，y 向下）。标签的玻璃由系统画，离屏画不出来，不在里面。
    func render(in ctx: CGContext) {
        ctx.saveGState()
        ctx.translateBy(x: screen.minX, y: screen.maxY)
        ctx.scaleBy(x: 1, y: -1)
        inkLayer.render(in: ctx)
        ctx.restoreGState()
    }
}

/// 屏幕上的一张小标签：原生玻璃，上面一层白，再是字。
@MainActor final class InkLabelView: NSView {
    /// 四周留给投影的地方。
    static let margin: CGFloat = 24

    /// 在屏幕上的哪儿（全局点，y 向下），不含四周的留白。
    let place: CGRect
    private let glass: MaterialBackdropView
    private let radius: CGFloat
    private let shade = CALayer()
    private let cutout = CAShapeLayer()
    private let face = LayerHostView(frame: .zero)
    private let veil = CAShapeLayer()
    private let words = CALayer()
    private var shown: (scale: CGFloat, opacity: Double)?

    override var isFlipped: Bool { true }

    init(_ text: InkLabelText, place: CGRect, theme: Theme, scale: CGFloat) {
        self.place = place
        let style = theme.glass.screenInk
        radius = CGFloat(style.labelRadius)
        glass = MaterialBackdropView(style: theme.material)
        super.init(frame: CGRect(x: 0, y: 0, width: place.width + 2 * Self.margin, height: place.height + 2 * Self.margin))
        wantsLayer = true
        let under = LayerHostView(frame: bounds)
        addSubview(under)
        addSubview(glass)
        addSubview(face)
        glass.frame = bounds
        face.frame = bounds
        let quiet: [String: any CAAction] = ["position": NSNull(), "bounds": NSNull(), "opacity": NSNull(), "contents": NSNull(), "path": NSNull(),
                                              "transform": NSNull(), "shadowPath": NSNull()]
        for s in style.labelShadows {
            let l = CAShapeLayer()
            l.frame = bounds
            l.shadowPath = ShapePath.roundedRect(card(1), radius: radius)
            l.shadowColor = s.color.withAlpha(1).cgColor
            l.shadowOpacity = Float(s.color.a)
            l.shadowRadius = s.blur / 2
            l.shadowOffset = CGSize(width: 0, height: -s.offset)
            l.actions = quiet
            shade.addSublayer(l)
        }
        // 投影只留在标签外面，不压暗玻璃。
        let outside = CGMutablePath()
        outside.addRect(bounds)
        outside.addPath(ShapePath.roundedRect(card(1), radius: radius))
        cutout.path = outside
        cutout.fillRule = .evenOdd
        cutout.frame = bounds
        shade.frame = bounds
        shade.mask = cutout
        under.layer?.addSublayer(shade)
        veil.fillColor = CGColor(gray: 1, alpha: theme.material.kind == .opaque ? 0 : style.labelVeil)
        if let outline = theme.material.outline {
            veil.strokeColor = outline.cgColor
            veil.lineWidth = 1
        }
        words.contentsScale = scale
        words.contents = text.image(scale: scale)
        for l in [shade, veil, words] as [CALayer] { l.actions = quiet }
        veil.frame = bounds
        veil.path = ShapePath.roundedRect(card(1), radius: radius)
        words.frame = card(1)
        face.layer?.addSublayer(veil)
        face.layer?.addSublayer(words)
        alphaValue = 0
        glass.setShape(card(1), radius: radius)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    /// 标签在这个视图里的位置，绕中心缩放。上下对称，坐标朝上朝下都一样。
    private func card(_ k: CGFloat) -> CGRect {
        CGRect(x: bounds.midX - place.width * k / 2, y: bounds.midY - place.height * k / 2, width: place.width * k, height: place.height * k)
    }

    func show(_ look: (scale: CGFloat, opacity: Double), fade: Double) {
        let opacity = look.opacity * fade
        guard shown == nil || shown! != (look.scale, opacity) else { return }
        let resized = shown?.scale != look.scale
        shown = (look.scale, opacity)
        alphaValue = CGFloat(opacity)
        guard resized else { return }
        glass.setShape(card(look.scale), radius: radius * look.scale)
        let grow = CATransform3DMakeScale(look.scale, look.scale, 1)
        for l in [shade, veil, words] as [CALayer] { l.transform = grow }
    }
}
