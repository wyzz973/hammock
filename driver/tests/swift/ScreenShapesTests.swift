// 一点附近的图形：图标合得起来、挨着的两个分得开、边准到一点以内、字和线不算、照片上不乱报。图都是离屏画的。
import CoreGraphics
import Foundation
import Testing
@testable import HammockDriver

/// 找一圈，坐标换回点。
private func near(_ canvas: EyeCanvas, _ x: Double, _ y: Double, radius: Double = 40, texts: [CGRect] = []) -> [(kind: ScreenShape.Kind, box: CGRect, distance: Double)] {
    let s = canvas.scale, texts = texts.map { CGRect(x: $0.minX * s, y: $0.minY * s, width: $0.width * s, height: $0.height * s) }
    return ScreenShapes.near(x: x * s, y: y * s, radius: radius, scale: s, in: canvas.view, texts: texts).map { shape in
        (shape.kind, CGRect(x: Double(shape.bounds.x) / s, y: Double(shape.bounds.y) / s, width: Double(shape.bounds.width) / s, height: Double(shape.bounds.height) / s), shape.distance / s)
    }
}

private func glyphs(_ canvas: EyeCanvas, _ x: Double, _ y: Double, radius: Double = 40, texts: [CGRect] = []) -> [CGRect] { near(canvas, x, y, radius: radius, texts: texts).filter { $0.kind == .glyph }.map(\.box) }
private func boxes(_ canvas: EyeCanvas, _ x: Double, _ y: Double, texts: [CGRect] = []) -> [CGRect] { near(canvas, x, y, texts: texts).filter { $0.kind == .box }.map(\.box) }

/// 四条边都差不到一点。
private func matches(_ box: CGRect?, _ x: Double, _ y: Double, _ w: Double, _ h: Double, within: Double = 1) -> Bool {
    guard let box else { return false }
    return abs(box.minX - x) <= within && abs(box.minY - y) <= within && abs(box.maxX - x - w) <= within && abs(box.maxY - y - h) <= within
}

/// 画一个钟：一个圈，两根不挨着圈的针。
private func clock(_ canvas: EyeCanvas, _ x: Double, _ y: Double, _ size: Double, _ rgb: UInt32, line: Double = 1.5) {
    canvas.frame(x, y, size, size, rgb, line: line, corner: size / 2)
    let (cx, cy) = (x + size / 2, y + size / 2)
    canvas.line([(cx, cy - size * 0.25), (cx, cy), (cx + size * 0.18, cy + size * 0.1)], rgb, line: line)
}

private func cross(_ canvas: EyeCanvas, _ x: Double, _ y: Double, _ size: Double, _ rgb: UInt32, line: Double = 1.5) {
    let half = line / 2
    canvas.line([(x + half, y + half), (x + size - half, y + size - half)], rgb, line: line)
    canvas.line([(x + size - half, y + half), (x + half, y + size - half)], rgb, line: line)
}

@Test func anIconWithLooseStrokesIsOneGlyphOnEveryBackground() {
    for (background, ink) in [(0xFFFFFF, 0x222222), (0x1E1E1E, 0xE8E8E8), (0x2563EB, 0xFFFFFF), (0xF2F2F7, 0x8E8E93)] as [(UInt32, UInt32)] {
        for line in [1.2, 1.5, 3] {
            let canvas = EyeCanvas(300, 200, background)
            clock(canvas, 140, 90, 16, ink, line: line)
            #expect(matches(glyphs(canvas, 150, 100).first, 140, 90, 16, 16), "底 \(background) 线 \(line)")
            #expect(glyphs(canvas, 150, 100).count == 1)
        }
    }
}

@Test func aGradientIsStillOneSurface() {
    let canvas = EyeCanvas(300, 200)
    canvas.gradient(0x7C3AED, 0xDB2777)
    clock(canvas, 140, 90, 16, 0xFFFFFF)
    #expect(glyphs(canvas, 145, 95).count == 1 && matches(glyphs(canvas, 145, 95).first, 140, 90, 16, 16))
}

/// 一个字也没有的照片：围不成面，宁可什么都不报。
@Test func aPhotographYieldsNothing() {
    let canvas = EyeCanvas(300, 200)
    canvas.noise(seed: 7)
    #expect(near(canvas, 150, 100).isEmpty)
}

@Test func neighbouringIconsStayApart() {
    let canvas = EyeCanvas(300, 200)
    clock(canvas, 120, 90, 14, 0x222222)
    cross(canvas, 138, 91, 12, 0x222222)
    clock(canvas, 154, 90, 14, 0x222222)
    let found = glyphs(canvas, 144, 97)
    #expect(found.count == 3 && matches(found.first, 138, 91, 12, 12), "\(found)")
}

@Test func piecesThatBelongTogetherAreJoined() {
    // “更多”：三个小点隔得比自己还远。
    let dots = EyeCanvas(300, 200)
    for index in 0..<3 { dots.fill(140 + Double(index) * 6, 98, 2, 2, 0x222222, corner: 1) }
    #expect(matches(glyphs(dots, 150, 100).first, 140, 98, 14, 2) && glyphs(dots, 150, 100).count == 1)
    // 列表：三条线，每条前面一个点。
    let list = EyeCanvas(300, 200)
    for row in 0..<3 { list.fill(140, 90 + Double(row) * 5.5, 2, 2, 0x222222); list.fill(145, 90 + Double(row) * 5.5, 10, 2, 0x222222) }
    #expect(matches(glyphs(list, 150, 100).first, 140, 90, 15, 13) && glyphs(list, 150, 100).count == 1)
    // 全屏：四个角。
    let corners = EyeCanvas(300, 200)
    for (x, y, dx, dy) in [(140.0, 90.0, 5.0, 5.0), (160, 90, -5, 5), (140, 110, 5, -5), (160, 110, -5, -5)] { corners.line([(x, y + dy), (x, y), (x + dx, y)], 0x222222) }
    #expect(matches(glyphs(corners, 150, 100).first, 139.25, 89.25, 21.5, 21.5) && glyphs(corners, 150, 100).count == 1, "\(glyphs(corners, 150, 100))")
    // 放大镜旁边断开的一撇、感叹号的点。
    let mark = EyeCanvas(300, 200)
    mark.fill(149, 90, 2, 9, 0x222222)
    mark.fill(149, 101, 2, 2, 0x222222)
    #expect(matches(glyphs(mark, 150, 95).first, 149, 90, 2, 13))
}

@Test func aButtonIsABoxAndItsIconAGlyph() throws {
    for (fill, ink) in [(0xE5E7EB, 0x222222), (0x2563EB, 0xFFFFFF)] as [(UInt32, UInt32)] {
        let canvas = EyeCanvas(400, 300)
        canvas.fill(150, 120, 32, 32, fill, corner: 6)
        clock(canvas, 159, 129, 14, ink)
        #expect(glyphs(canvas, 160, 130).count == 1 && matches(glyphs(canvas, 160, 130).first, 159, 129, 14, 14))
        #expect(matches(boxes(canvas, 160, 130).first, 150, 120, 32, 32))
    }
    // 只有边框的按钮，边框比图标淡。
    let outlined = EyeCanvas(400, 300)
    outlined.frame(150, 120, 120, 30, 0xC4C4C4, corner: 15)
    outlined.text("查看详情", 186, 127)
    clock(outlined, 162, 128, 14, 0x222222)
    let shapes = near(outlined, 169, 135, texts: [CGRect(x: 185, y: 126, width: 58, height: 19)])
    let button = try #require(shapes.first { $0.kind == .box }), icon = try #require(shapes.first { $0.kind == .glyph })
    #expect(matches(button.box, 150, 120, 120, 30) && button.distance == 0 && matches(icon.box, 162, 128, 14, 14))
    #expect(shapes.filter { $0.kind == .glyph }.count == 1)
}

/// 勾选框、单选、开关整个算一个，里面的勾、点、圆钮不单独报；空的、勾上的边一样准。
@Test func checksRadiosAndSwitchesAreWhole() {
    let canvas = EyeCanvas(500, 200)
    canvas.frame(100, 90, 14, 14, 0x8E8E93, corner: 3)
    canvas.fill(150, 90, 14, 14, 0x2563EB, corner: 3)
    canvas.line([(153, 97), (156, 100), (161, 94)], 0xFFFFFF)
    canvas.frame(200, 90, 14, 14, 0x2563EB, line: 1.5, corner: 7)
    canvas.fill(204, 94, 6, 6, 0x2563EB, corner: 3)
    canvas.fill(250, 88, 32, 18, 0x34C759, corner: 9)
    canvas.fill(266, 90, 14, 14, 0xFFFFFF, corner: 7)
    canvas.fill(320, 88, 32, 18, 0xD1D1D6, corner: 9)
    canvas.fill(322, 90, 14, 14, 0xFFFFFF, corner: 7)
    for (x, y, w, h) in [(100.0, 90.0, 14.0, 14.0), (150, 90, 14, 14), (200, 90, 14, 14), (250, 88, 32, 18), (320, 88, 32, 18)] {
        let found = glyphs(canvas, x + w / 2 + 3, y + h / 2 - 2, radius: 12)
        #expect(found.count == 1 && matches(found.first, x, y, w, h, within: 0.6), "\(x)：\(found)")
        #expect(near(canvas, x + w / 2, y + h / 2, radius: 12).first?.distance == 0)
    }
}

@Test func rulesAndCaretsAreNotGlyphs() {
    let canvas = EyeCanvas(400, 300)
    canvas.fill(0, 120, 400, 1, 0xD1D1D6)
    canvas.fill(100, 140, 60, 1, 0xD1D1D6)
    canvas.fill(180, 128, 1, 18, 0x222222)
    cross(canvas, 200, 132, 10, 0x222222)
    let found = glyphs(canvas, 185, 137, radius: 100)
    #expect(found.count == 1 && matches(found.first, 200, 132, 10, 10), "\(found)")
}

/// 格子线围出来的每一格是一个框；格子里的图标照样找得到。
@Test func aGridGivesItsCells() {
    let canvas = EyeCanvas(500, 400)
    for column in 0...4 { canvas.fill(50 + Double(column) * 80, 50, 1, 241, 0xD1D1D6) }
    for row in 0...4 { canvas.fill(50, 50 + Double(row) * 60, 321, 1, 0xD1D1D6) }
    clock(canvas, 160, 130, 14, 0x222222)
    #expect(matches(boxes(canvas, 170, 140).first, 131, 111, 79, 59))
    #expect(matches(glyphs(canvas, 170, 140).first, 160, 130, 14, 14))
}

/// 认出来的字里面的笔画不是图标；按钮正中间也是字，可按钮还是按钮。
@Test func strokesInsideKnownTextAreLeftOut() {
    let canvas = EyeCanvas(400, 300)
    canvas.fill(150, 120, 120, 40, 0x2563EB, corner: 8)
    let label = canvas.text("保存到桌面", 172, 131, size: 15, 0xFFFFFF)
    let word = canvas.text("归档 ", 100, 200)
    cross(canvas, 136, 203, 10, 0x222222)
    #expect(glyphs(canvas, 210, 140, radius: 20).count > 1)
    #expect(glyphs(canvas, 210, 140, radius: 20, texts: [label]).isEmpty)
    #expect(matches(boxes(canvas, 210, 140, texts: [label]).first, 150, 120, 120, 40))
    let beside = glyphs(canvas, 130, 207, texts: [word])
    #expect(beside.count == 1 && matches(beside.first, 136, 203, 10, 10), "\(beside)")
}

@Test func largeIconsAreWholeButIconButtonsAreNot() {
    // 大图标：圈和里面的东西是一笔画的。
    let icon = EyeCanvas(300, 200)
    clock(icon, 130, 80, 26, 0x222222, line: 2)
    #expect(matches(glyphs(icon, 143, 93).first, 130, 80, 26, 26))
    // 一整块颜色，上面什么也没有：小的是色块，大的是框。
    let blocks = EyeCanvas(500, 300)
    blocks.fill(100, 100, 24, 24, 0x34C759)
    blocks.fill(200, 100, 80, 80, 0xFF9500)
    #expect(matches(glyphs(blocks, 112, 112, radius: 20).first, 100, 100, 24, 24, within: 0.5))
    #expect(glyphs(blocks, 240, 140, radius: 20).isEmpty && matches(boxes(blocks, 240, 140).first, 200, 100, 80, 80, within: 0.5))
}

@Test func theNearestComesFirstAndTheListIsShort() {
    let canvas = EyeCanvas(600, 300)
    for column in 0..<10 { for row in 0..<4 { canvas.fill(60 + Double(column) * 30, 60 + Double(row) * 30, 10, 10, 0x2563EB) } }
    let found = near(canvas, 200, 112, radius: 200)
    #expect(found.count == ScreenShapes.limit)
    #expect(found.map(\.distance) == found.map(\.distance).sorted() && matches(found.first?.box, 210, 120, 10, 10, within: 0.5) == false)
    #expect(near(canvas, 5, 5, radius: 30).isEmpty)
    // 一倍像素的屏也一样。
    let plain = EyeCanvas(300, 200, scale: 1)
    plain.frame(140, 90, 16, 16, 0x222222, line: 1, corner: 2)
    #expect(matches(glyphs(plain, 150, 100).first, 140, 90, 16, 16))
}
