import AppKit
import CoreText
import ShellCore

/// 对话条上你说的那一行怎么画（规格第 6 节“边说边做”、第 9 节动效）。
///
/// 真界面、快照、连环图用的是同一份代码：把每次的文字和进度喂给它，再问它某一刻是什么样子。
/// 时间由调用方给（和 Clock.now、CACurrentMediaTime 同一个基准），同样的输入画出来一定一样，离屏也能测。
///
/// - 每个字自己记着两件事：颜色从什么变到什么，位置从哪挪到哪。文字或进度一变，就从它此刻在屏幕上的样子接着变，不跳。
///   “退浅”“标点淡出”“插进一个勾、字让出位置”“放不下、整行往左走”都只是这两件事，不用各写一套。
/// - 只排版末尾的一截，只画看得见的字，图只有看得见的那么宽：话说得再长也一样快。
/// - 动画放完就不再重画（`isAnimating` 为 false）。
@MainActor final class TalkLineArt {
    /// 图比那一行四周各大这么多，笔画伸出去一点也不会被切掉。
    static let pad: CGFloat = 4
    /// 一个字是哪一种，颜色跟着它走。
    private enum Shade: Equatable {
        /// 还在听。
        case tail
        /// 听清了还没做完。
        case heard
        /// 做完了。
        case done
        /// 让位给勾的标点（和它后面的空格）：看不见。
        case covered
    }

    /// 颜色从什么变到什么。
    private struct Fade {
        var from: RGBA
        var to: RGBA
        var start = 0.0
        var duration = 0.0

        static func still(_ color: RGBA) -> Fade { Fade(from: color, to: color) }

        var end: Double { from == to ? -.infinity : start + duration }

        func value(at now: Double) -> RGBA {
            let u = progress(now, start, duration)
            if u >= 1 { return to }
            if u <= 0 { return from }
            return RGBA(from.r + (to.r - from.r) * u, from.g + (to.g - from.g) * u, from.b + (to.b - from.b) * u, from.a + (to.a - from.a) * u)
        }

        /// 这一刻怎么画：正在换颜色的字，旧颜色按剩下的程度画，新颜色按走到的程度加上去（`plus`）。
        /// 不直接用中间色画：系统按颜色的深浅分档给字加粗，颜色一点点变时，粗细会在某一帧跳一下；两份相加就是连续的。
        func paint(at now: Double) -> (base: RGBA, plus: RGBA?) {
            let u = progress(now, start, duration)
            guard u > 0, u < 1, from.a == 1, to.a == 1, from != to else { return (value(at: now), nil) }
            return (from.withAlpha(1 - u), to.withAlpha(u))
        }
    }

    /// 离停稳的位置还有多远：从 `from` 缓出到 0。
    private struct Slide {
        var from: CGFloat = 0
        var start = 0.0

        func value(at now: Double, duration: Double) -> CGFloat {
            from == 0 ? 0 : from * CGFloat(1 - Motion.easeOut(progress(now, start, duration)))
        }
    }

    private struct Glyph {
        var id: CGGlyph
        var font: Int
        /// 它是整句里的第几个 UTF-16 单位。
        var index: Int
        /// 停稳以后的位置，从这一行的左边算起。
        var x: CGFloat
        /// 离基线多高（组合字符才不是 0）。
        var y: CGFloat
        var width: CGFloat
        var shade: Shade = .tail
        var fade = Fade.still(RGBA(0, 0, 0, 0))
        var slide = Slide()
    }

    private struct Tick {
        var id: Int
        var x: CGFloat
        var startsAt: Double
        var slide = Slide()
        /// 撤掉了（换了编号从头算，或者那几个字改没了）：从这一刻起淡出。
        var leave: Double?
    }

    private let g: GlassStyle
    private let scale: CGFloat
    /// 行高；字和勾都在里面上下居中。
    let height: CGFloat
    private let font: NSFont
    /// 基线离这一行上边多远。按中文字体算好就不变：一行里只有英文时字也不会上下跳。
    private let baseline: CGFloat
    /// 勾占多宽：和行中的全角标点一样。
    private let cell: CGFloat
    /// 勾的格子上边离这一行上边多远：格子的中线对着汉字的中线。
    private let tickTop: CGFloat

    private(set) var width: CGFloat = 0
    private var reducedMotion = false
    private var shown: BarScene.Talk?
    /// 没开口、静音、正在接通时的提示：一行不动的弱字色。
    private var hint: PaintKit.TextLine?
    private var units: [UInt16] = []
    /// 排版从第几个 UTF-16 单位开始。
    private var first = 0
    private var glyphs: [Glyph] = []
    /// 转写改掉了的字：在原地淡出，和新的字交叉，不留一下空白。
    private var ghosts: [Glyph] = []
    private var ticks: [Tick] = []
    /// 左边渐隐有多宽（占 talkEdgeFade 的几成）：放得下是 0，放不下是 1。
    private var edge = (from: 0.0, to: 0.0, start: 0.0)
    private var fonts: [CTFont] = []
    private var settledAt = -Double.infinity
    private var canvas: CGContext?

    init(style: GlassStyle, scale: CGFloat, height: CGFloat = 30) {
        g = style
        self.scale = scale
        self.height = height
        font = style.askFont.nsFont
        let sample = PaintKit.line("国A", font: font, color: CGColor(gray: 0, alpha: 1))
        baseline = (((height - sample.height) / 2 + sample.ascent) * scale).rounded() / scale
        let probe = CTLineCreateWithAttributedString(NSAttributedString(string: "国，国", attributes: [.font: font]))
        cell = CTLineGetOffsetForStringIndex(probe, 2, nil) - CTLineGetOffsetForStringIndex(probe, 1, nil)
        let han = CTLineCreateWithAttributedString(NSAttributedString(string: "国", attributes: [.font: font]))
        tickTop = baseline - CTLineGetBoundsWithOptions(han, .useGlyphPathBounds).midY - style.tickSize / 2
    }

    /// 图的大小（点）。
    var size: CGSize { CGSize(width: width + 2 * Self.pad, height: height + 2 * Self.pad) }

    /// 还有没有东西在动。没有的话，上一张图就是最后的样子，不用再画。
    func isAnimating(at now: Double) -> Bool { now < settledAt }

    /// 动画都放完以后的样子（快照用）。
    static func still(_ talk: BarScene.Talk, width: CGFloat, style: GlassStyle, scale: CGFloat) -> CGImage? {
        let art = TalkLineArt(style: style, scale: scale)
        art.update(talk, width: width, now: 0, reducedMotion: false)
        return art.image(at: .infinity)
    }

    // MARK: 文字、进度变了

    /// 换上新的文字和进度。`width` 是这一行最多能占多宽。返回画面变没变。
    @discardableResult
    func update(_ talk: BarScene.Talk, width: CGFloat, now: Double, reducedMotion: Bool) -> Bool {
        guard talk != shown || width != self.width || reducedMotion != self.reducedMotion else { return false }
        let fresh = shown == nil
        shown = talk
        self.width = width
        self.reducedMotion = reducedMotion
        if let text = talk.placeholder {
            hint = PaintKit.line(text, font: .systemFont(ofSize: g.askFont.size, weight: .medium), color: g.ink3.cgColor, maxWidth: width)
            units = []
            glyphs = []
            ghosts = []
            ticks = []
            edge = (0, 0, 0)
            settledAt = -.infinity
            return true
        }
        hint = nil

        // 1. 排版末尾的一截，给每个勾腾出一格。
        let next = Array(talk.text.utf16)
        let first = tailStart(next)
        let (line, natural) = typeset(next[first...])
        var slots: [(tick: TalkTick, x: CGFloat, gain: CGFloat)] = []
        var gained: CGFloat = 0
        for tick in talk.ticks where tick.range.lowerBound >= first && tick.range.upperBound <= next.count {
            let left = CTLineGetOffsetForStringIndex(line, tick.range.lowerBound - first, nil)
            let right = tick.range.isEmpty ? left : CTLineGetOffsetForStringIndex(line, tick.range.upperBound - first, nil)
            // 顶替全角标点：它原来多宽还是多宽（后面接字母、数字时系统会排窄一点），后面的字一点不动。
            // 半角的补足一格，一串标点收成一格，没有标点就整格是新加的。
            let own = right - left
            let gain = abs(own - cell) < cell / 8 ? 0 : cell - own
            slots.append((tick, left + gained + (own + gain - g.tickSize) / 2, gain))
            gained += gain
        }
        let total = natural + gained
        // 2. 放得下靠左；放不下整行靠右，左边渐隐。
        let fits = first == 0 && total <= width + 0.25
        let offset = fits ? 0 : width - total
        var set = glyphs(of: line, from: first, count: next.count - first)
        for i in set.indices {
            var x = set[i].x + offset
            for slot in slots where slot.tick.range.upperBound <= set[i].index { x += slot.gain }
            set[i].x = x
        }

        // 3. 每个字该是什么颜色，跟着哪个勾一起变。
        func shade(_ index: Int) -> Shade {
            for slot in slots where slot.tick.range.contains(index) { return .covered }
            return index < talk.doneEnd ? .done : index < talk.heardEnd ? .heard : .tail
        }
        func tickTime(_ index: Int) -> Double? { (slots.first { $0.tick.range.upperBound > index } ?? slots.last)?.tick.startsAt }

        // 4. 和上一次的字对上号：开头和结尾没变的那些还是它们自己，从此刻在屏幕上的样子接着变。
        let same = overlap(units, next)
        var slotOfOld = [Int](repeating: -1, count: max(0, units.count - self.first))
        for (j, glyph) in glyphs.enumerated() where slotOfOld[glyph.index - self.first] < 0 { slotOfOld[glyph.index - self.first] = j }
        var used = [Bool](repeating: false, count: glyphs.count)
        var matched = [Int](repeating: -1, count: set.count)
        var ordinal = 0
        for i in set.indices {
            // 一个字可能由几个字形拼成（带附加符号、表情），按第几个对。
            ordinal = i > 0 && set[i - 1].index == set[i].index ? ordinal + 1 : 0
            let index = set[i].index
            let old = index < same.head ? index : index >= next.count - same.tail ? index - next.count + units.count : -1
            guard old >= self.first, old - self.first < slotOfOld.count, slotOfOld[old - self.first] >= 0 else { continue }
            let j = slotOfOld[old - self.first] + ordinal
            guard j < glyphs.count, glyphs[j].index == old else { continue }
            matched[i] = j
            used[j] = true
        }
        // 位置：老字从原来的地方滑过去；新字跟着它前面那个字走（开头的新字跟着后面第一个老字）。
        var lead: Slide?
        for i in set.indices where matched[i] >= 0 {
            lead = slide(from: glyphs[matched[i]].x, glyphs[matched[i]].slide, to: set[i].x, now: now)
            break
        }
        for i in set.indices {
            set[i].shade = shade(set[i].index)
            let color = ink(set[i].shade)
            if matched[i] >= 0 {
                let old = glyphs[matched[i]]
                lead = slide(from: old.x, old.slide, to: set[i].x, now: now)
                set[i].fade = set[i].shade == old.shade ? old.fade
                    : turn(old.fade.value(at: now), into: set[i].shade, start: max(now, tickTime(set[i].index) ?? now))
            } else if fresh {
                // 整行刚出现（跟着换句的动效入场）：勾还没画完的，字从没做完的样子开始变；别的直接就是最后的样子。
                if let start = tickTime(set[i].index), set[i].shade == .done || set[i].shade == .covered, start + g.talkShade > now {
                    set[i].fade = turn(g.ink, into: set[i].shade, start: start)
                } else {
                    set[i].fade = .still(color)
                }
            } else {
                set[i].fade = Fade(from: color.withAlpha(0), to: color, start: now, duration: g.markFade)
            }
            set[i].slide = lead ?? Slide()
        }
        // 改掉的字在原地淡出。
        ghosts.removeAll { $0.fade.end <= now }
        for (j, glyph) in glyphs.enumerated() where !used[j] {
            let color = glyph.fade.value(at: now)
            guard color.a > 0.01 else { continue }
            var ghost = glyph
            ghost.x += glyph.slide.value(at: now, duration: g.talkShift)
            ghost.slide = Slide()
            ghost.fade = Fade(from: color, to: color.withAlpha(0), start: now, duration: g.markFade)
            ghosts.append(ghost)
        }

        // 5. 勾：老的滑到新位置，新的跟着它前面那个字，撤掉的在原地淡出。
        var marks: [Tick] = []
        for slot in slots {
            let x = slot.x + offset
            let slide: Slide
            if let old = ticks.first(where: { $0.id == slot.tick.id && $0.leave == nil }) {
                slide = self.slide(from: old.x, old.slide, to: x, now: now)
            } else {
                slide = set.last { $0.index < slot.tick.range.lowerBound }?.slide ?? Slide()
            }
            marks.append(Tick(id: slot.tick.id, x: x, startsAt: slot.tick.startsAt, slide: slide))
        }
        for old in ticks where !marks.contains(where: { $0.id == old.id }) {
            var gone = old
            if gone.leave == nil {
                gone.x += old.slide.value(at: now, duration: g.talkShift)
                gone.slide = Slide()
                gone.leave = now
            }
            if gone.startsAt < now, let leave = gone.leave, leave + g.markFade > now { marks.append(gone) }
        }

        let fade = fits ? 0.0 : 1.0
        if fresh || reducedMotion {
            edge = (fade, fade, now)
        } else if edge.to != fade {
            edge = (edgeLevel(at: now), fade, now)
        }
        units = next
        self.first = first
        glyphs = set
        ticks = marks
        settledAt = settleTime()
        return true
    }

    private func ink(_ shade: Shade) -> RGBA {
        switch shade {
        case .tail: g.ink3
        case .heard: g.ink
        case .done: g.ink2
        case .covered: g.ink.withAlpha(0)
        }
    }

    /// 从此刻的颜色变成另一种：退浅和它的勾同时开始；让位给勾的标点很快淡出。
    private func turn(_ color: RGBA, into shade: Shade, start: Double) -> Fade {
        shade == .covered ? Fade(from: color, to: color.withAlpha(0), start: start, duration: g.markFade)
            : Fade(from: color, to: ink(shade), start: start, duration: g.talkShade)
    }

    /// 从原来的地方滑到新位置。终点没变的接着走完，不重新开始。减少动态效果时直接到位。
    private func slide(from x: CGFloat, _ old: Slide, to target: CGFloat, now: Double) -> Slide {
        if reducedMotion { return Slide() }
        if abs(x - target) < 0.01 { return old }
        let distance = x + old.value(at: now, duration: g.talkShift) - target
        return abs(distance) < 0.01 ? Slide() : Slide(from: distance, start: now)
    }

    private func edgeLevel(at now: Double) -> Double {
        edge.from + (edge.to - edge.from) * Motion.easeOut(progress(now, edge.start, g.talkShift))
    }

    private func settleTime() -> Double {
        var end = edge.from == edge.to ? -Double.infinity : edge.start + g.talkShift
        for list in [glyphs, ghosts] {
            for glyph in list {
                end = max(end, glyph.fade.end)
                if glyph.slide.from != 0 { end = max(end, glyph.slide.start + g.talkShift) }
            }
        }
        for tick in ticks {
            end = max(end, tick.startsAt + (reducedMotion ? g.talkShade : g.tickDraw))
            if tick.slide.from != 0 { end = max(end, tick.slide.start + g.talkShift) }
            if let leave = tick.leave { end = max(end, leave + g.markFade) }
        }
        return end
    }

    /// 两份文字开头、结尾各有多少个单位没变。
    private func overlap(_ a: [UInt16], _ b: [UInt16]) -> (head: Int, tail: Int) {
        let limit = min(a.count, b.count)
        var head = 0
        while head < limit, a[head] == b[head] { head += 1 }
        var tail = 0
        while tail < limit - head, a[a.count - 1 - tail] == b[b.count - 1 - tail] { tail += 1 }
        return (head, tail)
    }

    // MARK: 排版

    /// 从第几个单位开始排：末尾凑够两行宽就行，一行看得见，一行留给往左走的字。
    /// 汉字一个 19 点多，字母按偏窄的算（全是最窄的字母也盖得住一行）。话说得再长，要排的也就这么多。
    private func tailStart(_ units: [UInt16]) -> Int {
        var room = 2 * width
        var i = units.count
        while i > 0, room > 0 {
            i -= 1
            room -= units[i] >= 0x3400 && units[i] < 0xA000 ? 19 : units[i] >= 0x2E80 ? 10 : 6
        }
        // 不从一对代理项的中间切开。
        return i > 0 && UTF16.isTrailSurrogate(units[i]) ? i - 1 : i
    }

    /// 排好的一行，和它有多宽。
    private func typeset(_ units: ArraySlice<UInt16>) -> (line: CTLine, width: CGFloat) {
        // 换行、制表符照空格排：个数不变，位置才对得上。
        var plain = units.map { $0 < 0x20 || $0 == 0x85 || $0 == 0x2028 || $0 == 0x2029 ? 0x20 : $0 }
        // 系统把行尾的全角标点压成半宽，后面一来字又变回整宽。末尾垫一个不画的字再排，它从一开始就是整宽：
        // 来了新字、变成勾，前面的字都不用跟着挪。
        let padded = (plain.last { $0 != 0x20 } ?? 0) >= 0x2E80
        if padded { plain.append(0x56FD) }
        let line = CTLineCreateWithAttributedString(NSAttributedString(string: String(decoding: plain, as: UTF16.self), attributes: [.font: font]))
        return (line, padded ? CTLineGetOffsetForStringIndex(line, units.count, nil) : CGFloat(CTLineGetTypographicBounds(line, nil, nil, nil)))
    }

    private func glyphs(of line: CTLine, from first: Int, count: Int) -> [Glyph] {
        var result: [Glyph] = []
        result.reserveCapacity(count)
        for run in CTLineGetGlyphRuns(line) as! [CTRun] {
            let n = CTRunGetGlyphCount(run)
            guard n > 0 else { continue }
            var ids = [CGGlyph](repeating: 0, count: n)
            var spots = [CGPoint](repeating: .zero, count: n)
            var advances = [CGSize](repeating: .zero, count: n)
            var indices = [CFIndex](repeating: 0, count: n)
            let all = CFRange(location: 0, length: 0)
            CTRunGetGlyphs(run, all, &ids)
            CTRunGetPositions(run, all, &spots)
            CTRunGetAdvances(run, all, &advances)
            CTRunGetStringIndices(run, all, &indices)
            let font = fontIndex(run)
            for k in 0..<n where indices[k] < count {
                result.append(Glyph(id: ids[k], font: font, index: indices[k] + first, x: spots[k].x, y: spots[k].y, width: advances[k].width))
            }
        }
        return result
    }

    /// 这一段用的字体（中文、表情会换成别的字体）在表里的位置。
    private func fontIndex(_ run: CTRun) -> Int {
        let attributes = CTRunGetAttributes(run) as NSDictionary
        let used = attributes[kCTFontAttributeName as String].map { $0 as! CTFont } ?? font as CTFont
        if let i = fonts.firstIndex(where: { $0 === used || CFEqual($0, used) }) { return i }
        fonts.append(used)
        return fonts.count - 1
    }

    // MARK: 画

    /// 某一刻的样子，四周带 `pad` 的留白。
    func image(at now: Double) -> CGImage? {
        guard width > 0 else { return nil }
        let pixels = (w: Int((size.width * scale).rounded(.up)), h: Int((size.height * scale).rounded(.up)))
        if canvas?.width != pixels.w || canvas?.height != pixels.h {
            canvas = PaintKit.bitmap(size: size, scale: scale)
            // 滑动时字要能停在像素之间，不然会一格一格地跳。系统把位置取到几分之一像素，画过的字形能重复用，比每次重新描快二十倍。
            canvas?.setAllowsFontSubpixelPositioning(true)
            canvas?.setShouldSubpixelPositionFonts(true)
        }
        guard let ctx = canvas else { return nil }
        ctx.clear(CGRect(origin: .zero, size: size))
        if let hint {
            PaintKit.draw(hint, at: CGPoint(x: Self.pad, y: Self.pad), lineHeight: height, in: ctx)
        } else {
            drawGlyphs(ctx, at: now)
            drawTicks(ctx, at: now)
            drawEdge(ctx, at: now)
        }
        return ctx.makeImage()
    }

    private func drawGlyphs(_ ctx: CGContext, at now: Double) {
        ctx.saveGState()
        ctx.translateBy(x: Self.pad, y: Self.pad + baseline)
        ctx.scaleBy(x: 1, y: -1)
        ctx.textMatrix = .identity
        var ids: [CGGlyph] = []
        var spots: [CGPoint] = []
        var current: (font: Int, color: RGBA)?
        func flush() {
            guard let current, !ids.isEmpty else { return }
            ctx.setFillColor(current.color.cgColor)
            CTFontDrawGlyphs(fonts[current.font], ids, spots, ids.count, ctx)
            ids.removeAll(keepingCapacity: true)
            spots.removeAll(keepingCapacity: true)
        }
        func add(_ glyph: Glyph, x: CGFloat, color: RGBA) {
            guard color.a > 0.004 else { return }
            // 同一种字体、同一个颜色的连着画。
            if current?.font != glyph.font || current?.color != color {
                flush()
                current = (glyph.font, color)
            }
            ids.append(glyph.id)
            spots.append(CGPoint(x: x, y: glyph.y))
        }
        var changing: [(glyph: Glyph, x: CGFloat, color: RGBA)] = []
        for list in [ghosts, glyphs] {
            for glyph in list {
                let x = glyph.x + glyph.slide.value(at: now, duration: g.talkShift)
                guard x < width + Self.pad, x + glyph.width > -Self.pad else { continue }
                let paint = glyph.fade.paint(at: now)
                add(glyph, x: x, color: paint.base)
                if let plus = paint.plus { changing.append((glyph, x, plus)) }
            }
        }
        flush()
        if !changing.isEmpty {
            // 相加，不是盖上去：盖上去的话，笔画边缘的半透明像素叠两遍会变粗。
            ctx.setBlendMode(.plusLighter)
            current = nil
            for item in changing { add(item.glyph, x: item.x, color: item.color) }
            flush()
        }
        ctx.restoreGState()
    }

    private func drawTicks(_ ctx: CGContext, at now: Double) {
        for tick in ticks {
            let age = now - tick.startsAt
            let x = tick.x + tick.slide.value(at: now, duration: g.talkShift)
            guard age > 0, x < width + Self.pad, x + g.tickSize > -Self.pad else { continue }
            // 减少动态效果：不描画，整个勾淡入。
            var alpha = reducedMotion ? progress(age, 0, g.talkShade) : progress(age, 0, g.tickDraw / 6)
            if let leave = tick.leave { alpha *= 1 - progress(now, leave, g.markFade) }
            GlassPaint.drawTalkTick(ctx, at: CGPoint(x: Self.pad + x, y: Self.pad + tickTop),
                                    drawn: reducedMotion ? 1 : GlassMotion.tick(progress(age, 0, g.tickDraw)), alpha: alpha, style: g)
        }
    }

    /// 放不下时左边一截渐隐。正在往左走时渐隐从窄变宽，新来的字在右边也是淡着进来的：哪一刻都没有被一刀切开的字。
    private func drawEdge(_ ctx: CGContext, at now: Double) {
        let left = CGFloat(edgeLevel(at: now)) * g.talkEdgeFade
        let incoming = glyphs.last?.slide.value(at: now, duration: g.talkShift) ?? 0
        let right = edge.to > 0 ? min(incoming, g.talkEdgeFade / 2) : 0
        guard left > 0.5 || right > 0.5, let mask = GlassPaint.gradient([GradientStop(0, RGBA(0, 0, 0, 0)), GradientStop(1, RGBA(0, 0, 0, 1))]) else { return }
        let end = Self.pad + width
        // 只动要渐隐的那一条，整张图都过一遍要慢十几倍。
        for (from, to, strip) in [(Self.pad, Self.pad + left, CGRect(x: 0, y: 0, width: Self.pad + left, height: size.height)),
                                  (end, end - right, CGRect(x: end - right, y: 0, width: right + Self.pad, height: size.height))] where abs(to - from) > 0.5 {
            ctx.saveGState()
            ctx.clip(to: strip)
            ctx.setBlendMode(.destinationIn)
            ctx.drawLinearGradient(mask, start: CGPoint(x: from, y: 0), end: CGPoint(x: to, y: 0), options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
            ctx.restoreGState()
        }
    }
}

/// 从 `start` 开始、长 `duration` 的一段走到了哪儿（0 到 1）。
private func progress(_ now: Double, _ start: Double, _ duration: Double) -> Double {
    duration > 0 ? min(1, max(0, (now - start) / duration)) : 1
}

extension GlassPaint {
    /// 你说的那一行里的小勾：20×20 的格子里两笔，左下薄荷到右上湖蓝。`drawn` 是画出来了多少（按笔画的长度，从左往右）。
    static func drawTalkTick(_ ctx: CGContext, at origin: CGPoint, drawn: Double, alpha: Double, style g: GlassStyle) {
        guard drawn > 0, alpha > 0, let first = g.tickPoints.first,
              let paint = gradient([GradientStop(0, g.tickFrom), GradientStop(1, g.tickTo)]) else { return }
        let lengths = zip(g.tickPoints, g.tickPoints.dropFirst()).map { hypot($1.x - $0.x, $1.y - $0.y) }
        var left = lengths.reduce(0, +) * CGFloat(min(1, drawn))
        let path = CGMutablePath()
        path.move(to: first)
        for (i, length) in lengths.enumerated() where left > 0 {
            let (a, b) = (g.tickPoints[i], g.tickPoints[i + 1])
            let u = min(1, left / max(length, 0.001))
            path.addLine(to: CGPoint(x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u))
            left -= length
        }
        let xs = g.tickPoints.map(\.x), ys = g.tickPoints.map(\.y)
        ctx.saveGState()
        ctx.translateBy(x: origin.x, y: origin.y)
        ctx.setAlpha(CGFloat(alpha))
        ctx.addPath(path)
        ctx.setLineWidth(g.tickLineWidth)
        ctx.setLineCap(.round)
        ctx.setLineJoin(.round)
        ctx.replacePathWithStrokedPath()
        ctx.clip()
        // 渐变固定在格子里，不跟着画出来的长短变：画的过程中颜色不动。
        ctx.drawLinearGradient(paint, start: CGPoint(x: xs.min()!, y: ys.max()!), end: CGPoint(x: xs.max()!, y: ys.min()!),
                               options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
        ctx.restoreGState()
    }
}
