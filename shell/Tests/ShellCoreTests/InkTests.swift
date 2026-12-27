import CoreGraphics
import Foundation
import Testing
@testable import ShellCore

// 在屏幕上画：笔画的形状和节奏、留多久、标签贴在哪。都是纯计算，不碰屏幕。

private let style = InkStyle()

private func draw(_ shape: InkShape, _ rect: CGRect, id: String = "a", tone: InkTone? = nil) -> InkDrawing {
    InkDrawing(InkMessage(id: id, shape: shape, rect: rect, tone: tone), style: style)
}

private func draw(_ shape: InkShape, _ points: [CGPoint], id: String = "a") -> InkDrawing {
    InkDrawing(InkMessage(id: id, shape: shape, points: points), style: style)
}

private func distance(_ a: CGPoint, _ b: CGPoint) -> Double { Double(hypot(a.x - b.x, a.y - b.y)) }

private func nearest(_ p: CGPoint, _ points: some Sequence<CGPoint>) -> Double {
    points.map { distance(p, $0) }.min() ?? .infinity
}

@Suite("墨的形状")
struct InkShapeTests {
    static let rects: [CGRect] = [
        CGRect(x: 100, y: 100, width: 88, height: 32), CGRect(x: -900, y: 40, width: 300, height: 20), CGRect(x: 0, y: 0, width: 48, height: 48),
        CGRect(x: 30, y: 10, width: 26, height: 200), CGRect(x: 400, y: 300, width: 420, height: 240), CGRect(x: 10, y: 900, width: 400, height: 90),
        CGRect(x: 5, y: 5, width: 12, height: 12),
    ]

    @Test("圈：四边各大 10 点上下，不压到字", arguments: rects)
    func circleClearsTheText(_ rect: CGRect) {
        let d = draw(.circle, rect)
        #expect(d.strokes.count == 1)
        let s = d.strokes[0]
        let xs = s.points.map(\.x), ys = s.points.map(\.y)
        for (value, want) in [(rect.minX - xs.min()!, 10.0), (xs.max()! - rect.maxX, 10), (rect.minY - ys.min()!, 10), (ys.max()! - rect.maxY, 10)] {
            #expect(value > want - 3.5 && value < want + 7.5, "四边离开 \(value)")
        }
        // 太扁太长的是贴着整行字的框，四个角上都有字；别的（按钮、图、卡片）角上是留白。
        let long = max(rect.width, rect.height) + 20 >= 2.6 * (min(rect.width, rect.height) + 20)
        let keep = long ? 3 : min(18, 0.12 * min(rect.width, rect.height))
        let text = rect.insetBy(dx: keep, dy: keep)
        for (p, r) in zip(s.points, s.radii) {
            #expect(!text.insetBy(dx: -r, dy: -r).contains(p), "墨压到了 \(p)")
        }
    }

    @Test("圈：从左上角起笔，顺时针 1.06 圈，收笔和起笔错开几点")
    func circleTurnsAndOverlap() {
        for (i, rect) in Self.rects.enumerated() {
            let s = draw(.circle, rect, id: "c\(i)").strokes[0]
            let c = CGPoint(x: rect.midX, y: rect.midY)
            #expect(s.points[0].x < c.x && s.points[0].y < c.y, "左上角起笔")
            var turned = 0.0
            for (a, b) in zip(s.points, s.points.dropFirst()) {
                let cross = Double((a.x - c.x) * (b.y - c.y) - (a.y - c.y) * (b.x - c.x))
                let dot = Double((a.x - c.x) * (b.x - c.x) + (a.y - c.y) * (b.y - c.y))
                turned += atan2(cross, dot)
            }
            #expect(turned > 2 * .pi, "y 向下时顺时针是正的，而且多画了一点：\(turned)")
            #expect(turned < 2 * .pi * 1.22)
            let gap = nearest(s.points.last!, s.points.prefix(s.points.count / 6))
            #expect(gap > 2.5 && gap < 11, "收笔离起笔那一段 \(gap)")
        }
    }

    @Test("同一个 id 每次画得一样，不同的 id 不一样")
    func seeded() {
        let rect = CGRect(x: 0, y: 0, width: 120, height: 60)
        #expect(draw(.circle, rect, id: "x") == draw(.circle, rect, id: "x"))
        #expect(draw(.circle, rect, id: "x") != draw(.circle, rect, id: "y"))
    }

    @Test("线：在字下面 3 点，微微起伏")
    func underline() {
        let rect = CGRect(x: 50, y: 60, width: 240, height: 22)
        let s = draw(.underline, rect).strokes[0]
        #expect(s.points.allSatisfy { abs($0.y - (rect.maxY + 3)) < 2.4 })
        #expect(s.points[0].x <= rect.minX && s.points.last!.x >= rect.maxX)
        #expect(Set(s.points.map { ($0.y * 10).rounded() }).count > 3, "不是一条直线")
    }

    @Test("荧光笔：一行一笔，宽度是字高加 4；rect 高过 40 点当多行，每行一笔")
    func mark() {
        let one = draw(.mark, CGRect(x: 10, y: 10, width: 300, height: 22))
        #expect(one.strokes.count == 1)
        #expect(one.strokes[0].radii.allSatisfy { abs($0 * 2 - 26) < 0.8 })
        #expect(one.opacity == 0.34)
        #expect(draw(.mark, CGRect(x: 0, y: 0, width: 300, height: 40)).strokes.count == 1)
        let rect = CGRect(x: 10, y: 10, width: 300, height: 75)
        let many = draw(.mark, rect)
        #expect(many.strokes.count == 3)
        for (i, s) in many.strokes.enumerated() {
            #expect(abs(s.points[0].y - (rect.minY + 25 * (CGFloat(i) + 0.5))) < 2)
            if i > 0 { #expect(s.start >= many.strokes[i - 1].start + many.strokes[i - 1].duration - 1e-9, "一支笔，一行一行地画") }
        }
        #expect(many.duration <= 1.1 + 1e-9, "行再多也不拖")
    }

    @Test("框：四边都在字外面，四角出头，起笔和收笔在左上角交叉")
    func box() {
        let rect = CGRect(x: 100, y: 100, width: 200, height: 90)
        let s = draw(.box, rect).strokes[0]
        for p in s.points { #expect(!rect.insetBy(dx: -2.5, dy: -2.5).contains(p)) }
        // 四角：边中间离 rect 多远，角上就比它再往外一点。
        let top = s.points.filter { abs($0.x - rect.midX) < 20 && $0.y < rect.midY }.map { rect.minY - $0.y }.max()!
        for corner in [CGPoint(x: rect.maxX, y: rect.minY), CGPoint(x: rect.maxX, y: rect.maxY), CGPoint(x: rect.minX, y: rect.maxY)] {
            let near = s.points.filter { distance($0, corner) < 24 }
            let out = near.map { max(abs($0.x - rect.midX) - rect.width / 2, abs($0.y - rect.midY) - rect.height / 2) }.max()!
            #expect(out > top + 0.4, "角上 \(out)，边上 \(top)")
        }
    }

    @Test("箭头：先画身子再两笔画头，尖端正好在指的地方")
    func arrow() {
        let from = CGPoint(x: 40, y: 200), to = CGPoint(x: 300, y: 60)
        let d = draw(.arrow, [from, to])
        #expect(d.strokes.count == 3)
        #expect(distance(d.strokes[0].points[0], from) < 0.5)
        #expect(distance(d.strokes[0].points.last!, to) < 0.5)
        for head in d.strokes.dropFirst() {
            #expect(abs(head.duration - 0.08) < 1e-9)
            #expect(distance(head.points[0], to) < 0.5, "从尖端往后画")
            let back = head.points.last!
            #expect(distance(back, to) > 10 && distance(back, to) < 30)
            #expect(distance(back, from) < distance(to, from), "朝后")
        }
        #expect(d.strokes[1].start >= d.strokes[0].duration - 1e-9 && d.strokes[2].start >= d.strokes[1].start + 0.08 - 1e-9)
        // 三笔在尖端会合：略收一点，但是连得上。
        for head in d.strokes.dropFirst() { #expect(abs(head.radii[0] - d.strokes[0].radii.last!) < 0.4 && head.radii[0] > 1.2) }
        #expect(d.joined && !draw(.circle, CGRect(x: 0, y: 0, width: 80, height: 40)).joined && !draw(.mark, CGRect(x: 0, y: 0, width: 80, height: 90)).joined)
        // 两笔分在身子的两边。
        let axis = CGPoint(x: to.x - from.x, y: to.y - from.y)
        func side(_ p: CGPoint) -> CGFloat { axis.x * (p.y - to.y) - axis.y * (p.x - to.x) }
        #expect(side(d.strokes[1].points.last!) * side(d.strokes[2].points.last!) < 0)
    }

    @Test("手绘的线：平滑地走过给的每个点；点挨得太近、重复也画得出来")
    func path() {
        let points = [CGPoint(x: 0, y: 0), CGPoint(x: 60, y: 40), CGPoint(x: 120, y: -10), CGPoint(x: 180, y: 90)]
        let s = draw(.path, points).strokes[0]
        for p in points { #expect(nearest(p, s.points) < 1.2) }
        let same = draw(.path, [CGPoint(x: 5, y: 5), CGPoint(x: 5, y: 5)])
        #expect(!same.strokes.isEmpty && same.strokes[0].points.allSatisfy { $0.x.isFinite && $0.y.isFinite }, "两个点叠在一起：点一下")
        let many = (0..<4000).map { CGPoint(x: Double($0) * 0.3, y: 50 * sin(Double($0) / 90)) }
        #expect(draw(.path, many).strokes[0].points.count < 2500, "点再多，采样只看长度")
    }

    @Test("什么样的 rect 都不出 NaN", arguments: InkShape.allCases.filter { !$0.usesPoints })
    func degenerate(_ shape: InkShape) {
        for rect in [CGRect(x: 0, y: 0, width: 0, height: 0), CGRect(x: 9, y: 9, width: 500, height: 0), CGRect(x: -1e5, y: 1e5, width: 1, height: 3000)] {
            let d = draw(shape, rect)
            #expect(!d.strokes.isEmpty && d.bounds.width.isFinite && d.bounds.height.isFinite)
            for s in d.strokes {
                #expect(s.points.count >= 2 && s.points.count == s.radii.count && s.points.count == s.lengths.count)
                #expect(s.points.allSatisfy { $0.x.isFinite && $0.y.isFinite } && s.radii.allSatisfy { $0.isFinite && $0 > 0 })
            }
        }
    }
}

@Suite("墨的轻重和节奏")
struct InkPaceTests {
    @Test("起笔收笔细，中间粗，不超过笔宽")
    func pressure() {
        let s = draw(.underline, CGRect(x: 0, y: 0, width: 400, height: 20)).strokes[0]
        let mid = s.radii[s.radii.count / 2]
        #expect(s.radii[0] < 1.1 && s.radii.last! < 0.5, "落笔是圆头，提笔是尖的")
        #expect(mid > 2.2 && mid < 2.75)
        #expect(s.radii.allSatisfy { $0 < 2.8 })
        // 变细的那一段是平滑的：相邻两个采样点差不了多少，没有折角。
        for (a, b, c) in zip(zip(s.radii, s.radii.dropFirst()), s.radii.dropFirst(2)).map({ ($0.0, $0.1, $1) }) { #expect(abs(a - 2 * b + c) < 0.12) }
    }

    @Test("快的地方细一点")
    func fasterIsThinner() {
        #expect(InkStroke.pressure(speed: 2000) < InkStroke.pressure(speed: 300))
    }

    @Test("时长：弧长除以 1050，最短 0.18 最长 0.72 秒")
    func durations() {
        func seconds(_ width: CGFloat) -> (Double, Double) {
            let s = draw(.underline, CGRect(x: 0, y: 0, width: width, height: 20)).strokes[0]
            return (s.duration, s.length)
        }
        #expect(abs(seconds(20).0 - 0.18) < 1e-9)
        #expect(abs(seconds(2000).0 - 0.72) < 1e-9)
        let (t, l) = seconds(420)
        #expect(abs(t - l / 1050) < 1e-9)
    }

    @Test("两头慢中间快；从头到尾只往前走")
    func pace() {
        let s = draw(.underline, CGRect(x: 0, y: 0, width: 500, height: 20)).strokes[0]
        #expect(s.travelled(at: -1) == nil && s.travelled(at: 0) == 0)
        #expect(abs(s.travelled(at: s.duration)! - s.length) < 1e-6 && abs(s.travelled(at: 9)! - s.length) < 1e-6)
        func step(_ p: Double) -> Double { s.travelled(at: s.duration * (p + 0.02))! - s.travelled(at: s.duration * p)! }
        #expect(step(0.0) < step(0.49) * 0.45 && step(0.98) < step(0.49) * 0.45)
        var last = 0.0
        for i in 0...50 {
            let now = s.travelled(at: s.duration * Double(i) / 50)!
            #expect(now >= last)
            last = now
        }
    }

    @Test("切成小段：首尾相接、一段不超过 160 点、一段里拐弯不超过 75 度")
    func pieces() {
        for d in [draw(.circle, CGRect(x: 0, y: 0, width: 500, height: 300)), draw(.circle, CGRect(x: 0, y: 0, width: 10, height: 10)),
                  draw(.path, [CGPoint(x: 0, y: 0), CGPoint(x: 100, y: 0), CGPoint(x: 0, y: 10), CGPoint(x: 100, y: 20)])] {
            let s = d.strokes[0]
            #expect(s.pieces.first?.lowerBound == 0 && s.pieces.last?.upperBound == s.points.count - 1)
            for (a, b) in zip(s.pieces, s.pieces.dropFirst()) { #expect(a.upperBound == b.lowerBound) }
            for piece in s.pieces {
                #expect(s.lengths[piece.upperBound] - s.lengths[piece.lowerBound] <= 160 + 4)
                let first = s.direction(piece.lowerBound), last = s.direction(piece.upperBound)
                #expect(piece.count <= 3 || Double(first.x * last.x + first.y * last.y) > cos(75 * Double.pi / 180), "拐弯太大，切口会切到自己：\(piece)")
            }
        }
    }

    @Test("标签在笔画走到七成时出来")
    func labelMoment() {
        let d = draw(.arrow, [CGPoint(x: 0, y: 0), CGPoint(x: 700, y: 0)])
        #expect(abs(d.labelAt - 0.7 * d.duration) < 1e-9)
    }

    @Test("荧光笔缺省是柠檬黄，别的缺省是冷色")
    func defaultTone() {
        #expect(draw(.mark, CGRect(x: 0, y: 0, width: 9, height: 9)).tone == .lemon)
        #expect(draw(.circle, CGRect(x: 0, y: 0, width: 9, height: 9)).tone == .cool)
        #expect(draw(.mark, CGRect(x: 0, y: 0, width: 9, height: 9), tone: .warm).tone == .warm)
    }
}

@Suite("墨留多久")
struct InkBoardTests {
    private let behavior = Behavior.standard

    private func ink(_ id: String, ttl: Int? = nil, x: CGFloat = 0, text: String? = nil) -> InkMessage {
        InkMessage(id: id, shape: .circle, rect: CGRect(x: x, y: 0, width: 40, height: 20), text: text, ttlMs: ttl)
    }

    @Test("缺省 12 秒，到点用 0.5 秒化掉，化完就没有了")
    func lifetime() {
        var board = InkBoard()
        board.add(.stroke(ink("a")), at: 10, behavior)
        #expect(board.nextDeadline == 22)
        board.tick(21.9, behavior)
        #expect(board.entries[0].fade == nil)
        board.tick(22, behavior)
        #expect(board.entries[0].fade == InkFade(start: 22, duration: 0.5))
        #expect(board.nextDeadline == 22.5)
        board.tick(22.5, behavior)
        #expect(board.entries.isEmpty && board.nextDeadline == nil)
    }

    @Test("ttl 0 一直留着；给了多少就是多少；短得还没画完也让它画完")
    func explicitLifetime() {
        var board = InkBoard()
        board.add(.stroke(ink("keep", ttl: 0)), at: 1, behavior)
        #expect(board.nextDeadline == nil)
        board.tick(1e6, behavior)
        #expect(board.entries.count == 1)
        board.add(.stroke(ink("b", ttl: 3000)), at: 5, behavior)
        #expect(board.nextDeadline == 8)
        var quick = InkBoard()
        quick.add(.stroke(ink("c", ttl: 50)), at: 0, behavior)
        #expect(quick.nextDeadline! >= 1)
    }

    @Test("擦掉：0.25 秒化掉；给了 ids 只擦那几个；正在化的不重来")
    func clear() {
        var board = InkBoard()
        for id in ["a", "b", "c"] { board.add(.stroke(ink(id)), at: 0, behavior) }
        board.clear(ids: ["b", "nobody"], at: 3, behavior)
        #expect(board.entries.map(\.fade) == [nil, InkFade(start: 3, duration: 0.25), nil])
        board.clear(ids: [], at: 3.1, behavior)
        #expect(board.entries.filter { $0.fade != nil }.count == 1)
        board.clear(ids: nil, at: 3.1, behavior)
        #expect(board.entries.map { $0.fade?.start } == [3.1, 3, 3.1])
        board.tick(3.25, behavior)
        #expect(board.entries.map(\.id) == ["a", "c"])
        board.tick(3.35, behavior)
        #expect(board.entries.isEmpty)
    }

    @Test("最多 24 笔，多了最早的先化掉")
    func cap() {
        var board = InkBoard()
        for i in 0..<24 { board.add(.stroke(ink("\(i)", ttl: 0)), at: Double(i), behavior) }
        #expect(board.entries.allSatisfy { $0.fade == nil })
        board.add(.stroke(ink("24", ttl: 0)), at: 30, behavior)
        #expect(board.entries.filter { $0.fade != nil }.map(\.id) == ["0"])
        board.add(.label(LabelMessage(id: "25", point: .zero, text: "x", ttlMs: 0)), at: 30.1, behavior)
        #expect(board.entries.filter { $0.fade != nil }.map(\.id) == ["0", "1"])
        #expect(board.entries.filter { $0.fade == nil }.count == 24)
    }

    @Test("同一个 id 再来：画的不一样就换掉旧的；一样就只是多留一会儿，不重画")
    func sameId() {
        var board = InkBoard()
        board.add(.stroke(ink("a", text: "旧")), at: 0, behavior)
        let serial = board.entries[0].serial
        board.add(.stroke(ink("a", text: "新")), at: 5, behavior)
        #expect(board.entries.count == 1 && board.entries[0].serial == serial && board.entries[0].content.text == "新")
        #expect(board.nextDeadline == 17)
        board.add(.stroke(ink("a", x: 300)), at: 6, behavior)
        #expect(board.entries.count == 2)
        #expect(board.entries[0].fade == InkFade(start: 6, duration: 0.25) && board.entries[1].fade == nil)
        #expect(board.entries[1].serial != serial)
    }
}

@Suite("小标签贴在哪")
struct InkPlacementTests {
    private let screen = CGRect(x: 0, y: 0, width: 1440, height: 900)
    private let size = CGSize(width: 120, height: 30)

    private func place(_ d: InkDrawing, screen: CGRect? = nil, avoiding: [CGRect] = []) -> CGRect {
        InkPlacement.label(size: size, for: d, in: screen ?? self.screen, avoiding: avoiding, gap: 8)
    }

    /// 标签的边离墨最近多少（墨有粗细）。
    private func gap(_ label: CGRect, _ d: InkDrawing) -> Double {
        d.strokes.flatMap { s in
            zip(s.points, s.radii).map { p, r in
                Double(hypot(max(label.minX - p.x, 0, p.x - label.maxX), max(label.minY - p.y, 0, p.y - label.maxY))) - r
            }
        }.min()!
    }

    @Test("先放右上，离墨 8 点")
    func topRightFirst() {
        let rect = CGRect(x: 600, y: 400, width: 120, height: 40)
        for shape in [InkShape.circle, .box, .underline] {
            let d = draw(shape, rect), label = place(d)
            #expect(label.midX > rect.midX && label.midY < rect.midY + 30, "\(shape)")
            #expect(label.minX > rect.midX)
            // 线在字下面，标签还要离开那行字，离线就远一点。
            #expect(gap(label, d) > 7 && gap(label, d) < (shape == .underline ? 16 : 9.4), "\(shape) 离墨 \(gap(label, d))")
            #expect(!label.intersects(rect))
        }
    }

    @Test("右边放不下就按顺序换：右下、左上、左下、正上、正下")
    func fallsBackInOrder() {
        let corner = CGRect(x: 1300, y: 300, width: 120, height: 40)
        let left = place(draw(.circle, corner))
        #expect(left.maxX < corner.midX && left.midY < corner.midY, "右边出屏：左上")
        let top = CGRect(x: 600, y: 14, width: 120, height: 40)
        let below = place(draw(.circle, top))
        #expect(below.midX > top.midX && below.midY > top.midY, "上边出屏：右下")
        let wide = CGRect(x: 20, y: 400, width: 1400, height: 40)
        let d = draw(.box, wide), label = place(d)
        #expect(screen.contains(label) && !label.intersects(wide), "两边都没地方：正上")
        #expect(label.maxY < wide.minY)
    }

    @Test("不压别的标签，不盖住胶囊")
    func avoidsOthers() {
        let rect = CGRect(x: 600, y: 400, width: 120, height: 40)
        let d = draw(.circle, rect)
        let first = place(d)
        let second = place(d, avoiding: [first])
        #expect(!second.intersects(first) && !second.intersects(rect))
        #expect(second != first)
    }

    @Test("箭头的标签贴在尾巴那头，不挡着它指的东西")
    func arrowTail() {
        let d = draw(.arrow, [CGPoint(x: 300, y: 500), CGPoint(x: 700, y: 300)])
        let label = place(d)
        #expect(label.midX < 330 && label.midY > 470, "在尾巴后面：\(label)")
        #expect(gap(label, d) > 6)
        // 尾巴那头出屏了，照普通的顺序放。
        let edge = draw(.arrow, [CGPoint(x: 30, y: 500), CGPoint(x: 400, y: 500)])
        #expect(screen.contains(place(edge)))
    }

    @Test("哪儿都放不下：夹在屏幕里")
    func neverOffScreen() {
        let small = CGRect(x: 0, y: 0, width: 200, height: 60)
        let label = place(draw(.box, CGRect(x: 10, y: 10, width: 180, height: 40)), screen: small)
        #expect(small.contains(label))
    }

    @Test("荧光笔的头是平的：标签离它的边 8 点，不是离一个半圆头 8 点")
    func besideAMark() {
        for rect in [CGRect(x: 500, y: 400, width: 380, height: 30), CGRect(x: 500, y: 400, width: 380, height: 110)] {
            let d = InkDrawing(InkMessage(id: "m", shape: .mark, rect: rect), style: InkStyle())
            let label = place(d)
            // 只看和标签一样高的那几行：每一行的头不一样齐。
            let ends = d.strokes.filter { abs($0.points.last!.y - label.midY) < label.height / 2 + CGFloat($0.radii.last!) }.map { $0.points.last!.x }
            let gap = label.minX - ends.max()!
            #expect(gap >= 8 && gap <= 13, "\(gap)")
        }
    }

    @Test("单独的标签：贴在它指着的那个点上面，居中，离 8 点；靠边就横着挪回来，上面没地方、被占了就换到旁边")
    func standalone() {
        func put(_ x: CGFloat, _ y: CGFloat, target: CGRect? = nil, avoiding: [CGRect] = []) -> CGRect {
            InkPlacement.standalone(size: size, at: CGPoint(x: x, y: y), target: target, in: screen, avoiding: avoiding, gap: 8)
        }
        #expect(put(300, 200) == CGRect(x: 240, y: 162, width: 120, height: 30))
        #expect(put(1430, 895) == CGRect(x: 1320, y: 857, width: 120, height: 30), "还在上面，只是横着挪回来")
        let taken = CGRect(x: 290, y: 150, width: 100, height: 40)
        let moved = put(300, 200, avoiding: [taken])
        #expect(!moved.intersects(taken) && screen.contains(moved))
        // 挨着屏幕顶上的按钮：上面放不下，也不能盖住它。
        let button = CGRect(x: 600, y: 10, width: 80, height: 28)
        let beside = put(640, 10, target: button)
        #expect(screen.contains(beside) && !beside.intersects(button))
        #expect(screen.contains(put(640, 10)))
        // 四面都占着：找最近的空处。
        let crowd = [CGRect(x: 100, y: 100, width: 500, height: 200)]
        let far = put(300, 200, avoiding: crowd)
        #expect(screen.contains(far) && !far.intersects(crowd[0]))
    }
}
