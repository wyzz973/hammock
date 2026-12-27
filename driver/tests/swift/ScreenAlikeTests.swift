// 照样子找：大小、底色、旁边是什么都不要紧，颜色变了就不是它；紧挨着的一排一个个分得开。图都是离屏画的。
import CoreGraphics
import Foundation
import Testing
@testable import HammockDriver

private typealias Box = (x: Double, y: Double, w: Double, h: Double)

/// 学一块，在这张（或者另一张）画布上找，坐标换回点，从上到下、从左到右排。
private func alike(_ sample: Box, _ canvas: EyeCanvas, in other: EyeCanvas? = nil, near: CGPoint? = nil, radius: Double? = nil, region: CGRect? = nil, limit: Int = 200) -> [CGRect]? {
    let s = canvas.scale, target = other ?? canvas, t = target.scale
    guard let like = ScreenAlike.learn(CGRect(x: sample.x * s, y: sample.y * s, width: sample.w * s, height: sample.h * s), in: canvas.view, scale: s) else { return nil }
    let search = ScreenAlike.Search(region: region.map { CGRect(x: $0.minX * t, y: $0.minY * t, width: $0.width * t, height: $0.height * t) }, near: near.map { CGPoint(x: $0.x * t, y: $0.y * t) }, radius: radius.map { $0 * t }, limit: limit)
    let found = ScreenAlike.find(like, search, in: target.view, ShapeCatalog(target.view, search.area(in: target.view.bounds, scale: t), scale: t), scale: t)
        .map { CGRect(x: $0.match.bounds.minX / t, y: $0.match.bounds.minY / t, width: $0.match.bounds.width / t, height: $0.match.bounds.height / t) }
    return near == nil ? found.sorted { (($0.midY / 8).rounded(), $0.midX) < (($1.midY / 8).rounded(), $1.midX) } : found
}

/// 找到的正好是这些：一个对一个，正中间差不到 `within` 点。
private func hits(_ found: [CGRect]?, _ wanted: [Box], within: Double = 1) -> Bool {
    guard let found, found.count == wanted.count else { return false }
    return wanted.allSatisfy { box in found.contains { abs($0.midX - box.x - box.w / 2) <= within && abs($0.midY - box.y - box.h / 2) <= within } }
}

/// 一盏灯：亮着的有一圈白边、里面从白到橙，外面一片光。
private func lamp(_ canvas: EyeCanvas, _ box: Box, lit: Bool) {
    let context = canvas.context, rect = CGRect(x: box.x, y: box.y, width: box.w, height: box.h), corner = box.w * 0.23
    func path(_ rect: CGRect, _ corner: Double) -> CGPath { CGPath(roundedRect: rect, cornerWidth: corner, cornerHeight: corner, transform: nil) }
    guard lit else { return canvas.fill(box.x, box.y, box.w, box.h, 0xB9D3E3, corner: corner) }
    context.saveGState()
    context.setShadow(offset: .zero, blur: box.w * 1.4, color: EyeCanvas.color(0xFFB25C))
    context.setFillColor(EyeCanvas.color(0xFFFFFF))
    context.addPath(path(rect.insetBy(dx: -1, dy: -1), corner + 1)); context.fillPath()
    context.restoreGState()
    context.saveGState()
    context.addPath(path(rect, corner)); context.clip()
    let ramp = CGGradient(colorsSpace: CGColorSpace(name: CGColorSpace.sRGB)!, colors: [EyeCanvas.color(0xFFFAF0), EyeCanvas.color(0xFFDF9A), EyeCanvas.color(0xFFB45F)] as CFArray, locations: [0.08, 0.48, 1])!
    context.drawRadialGradient(ramp, startCenter: CGPoint(x: rect.midX, y: rect.minY + rect.height * 0.42), startRadius: 0, endCenter: CGPoint(x: rect.midX, y: rect.minY + rect.height * 0.42), endRadius: box.w * 0.75, options: .drawsAfterEndLocation)
    context.restoreGState()
}

private func star(_ canvas: EyeCanvas, _ x: Double, _ y: Double, _ size: Double, _ rgb: UInt32, hollow: Bool = false) {
    let context = canvas.context, path = CGMutablePath(), r = size / 2
    for index in 0..<10 {
        let turn = Double(index) * .pi / 5 - .pi / 2, far = index % 2 == 0 ? r : r * 0.42, point = CGPoint(x: x + r + cos(turn) * far, y: y + r + sin(turn) * far)
        if index == 0 { path.move(to: point) } else { path.addLine(to: point) }
    }
    path.closeSubpath()
    context.addPath(path)
    if hollow { context.setStrokeColor(EyeCanvas.color(rgb)); context.setLineWidth(1.4); context.strokePath() } else { context.setFillColor(EyeCanvas.color(rgb)); context.fillPath() }
}

private func check(_ canvas: EyeCanvas, _ x: Double, _ y: Double, on: Bool, size: Double = 14) {
    guard on else { return canvas.frame(x, y, size, size, 0x8A8B90, line: 1.5, corner: 3) }
    canvas.fill(x, y, size, size, 0x2563EB, corner: 3)
    canvas.line([(x + size * 0.25, y + size * 0.52), (x + size * 0.43, y + size * 0.7), (x + size * 0.76, y + size * 0.32)], 0xFFFFFF, line: 1.6)
}

@Test func theSameThingIsFoundInEverySizeButNotInItsOtherState() {
    let canvas = EyeCanvas(640, 260, 0xDCE6FB)
    let lit: [Box] = [(40, 40, 52, 52), (220, 50, 28, 28), (360, 60, 15, 15)], dark: [Box] = [(40, 160, 52, 52), (130, 160, 52, 52), (220, 170, 28, 28), (300, 170, 28, 28), (360, 180, 15, 15), (420, 180, 15, 15), (480, 40, 52, 52)]
    for box in dark { lamp(canvas, box, lit: false) }
    for box in lit { lamp(canvas, box, lit: true) }
    for box in lit { #expect(hits(alike(box, canvas), lit), "从 \(box.w) 点那盏学") }
    #expect(hits(alike(dark[0], canvas), dark))
}

@Test func checkedAndUncheckedNeverMix() {
    let canvas = EyeCanvas(300, 420), on = Set([1, 4, 5, 9])
    var rows: [(Box, Bool)] = []
    for index in 0..<12 {
        let y = 12 + Double(index) * 32
        // 隔几行换一种底色，旁边还有字。
        if index % 3 == 1 { canvas.fill(0, y - 9, 300, 32, 0xE4EEFB) }
        check(canvas, 20, y, on: on.contains(index))
        canvas.text("第 \(index) 项", 46, y - 2)
        rows.append(((20, y, 14, 14), on.contains(index)))
    }
    #expect(hits(alike(rows[0].0, canvas), rows.filter { !$0.1 }.map(\.0)))
    #expect(hits(alike(rows[1].0, canvas), rows.filter(\.1).map(\.0)))
}

@Test func aRedDotIsNotAGrayDot() {
    for background in [0xFFFFFF, 0x1E1E20] as [UInt32] {
        let canvas = EyeCanvas(260, 300, background), red: [Box] = [0, 2, 3, 7].map { (200, 20 + Double($0) * 34, 9, 9) }, gray: [Box] = [1, 4, 5].map { (200, 20 + Double($0) * 34, 9, 9) }
        for dot in red { canvas.fill(dot.x, dot.y, 9, 9, 0xFF3B30, corner: 4.5) }
        for dot in gray { canvas.fill(dot.x, dot.y, 9, 9, background == 0xFFFFFF ? 0xC7C7CC : 0x5A5B60, corner: 4.5) }
        #expect(hits(alike(red[1], canvas), red) && hits(alike(gray[0], canvas), gray))
    }
}

@Test func aRowOfStarsComesOneByOne() {
    // 五颗星，几乎挨着；亮的和没亮的也分得开。
    for gap in [0, 1.0, 4] {
        let canvas = EyeCanvas(260, 120)
        var on: [Box] = [], off: [Box] = []
        for (row, count) in [3, 5, 1].enumerated() {
            for index in 0..<5 {
                let box: Box = (20 + Double(index) * (18 + gap), 12 + Double(row) * 32, 18, 18)
                star(canvas, box.x, box.y, 18, index < count ? 0xF5A623 : 0x9A9BA0, hollow: index >= count)
                if index < count { on.append(box) } else { off.append(box) }
            }
        }
        #expect(hits(alike(on[1], canvas), on), "隔 \(gap)")
        #expect(hits(alike(off[0], canvas), off), "隔 \(gap)")
    }
}

@Test func calendarCellsThatShareTheirLinesComeOneByOne() {
    let canvas = EyeCanvas(320, 240), free: Set<Int> = [3, 4, 11, 12, 13, 20]
    var open: [Box] = [], busy: [Box] = []
    canvas.fill(20, 20, 281, 201, 0xD8D9DE)
    for index in 0..<35 {
        let box: Box = (21 + Double(index % 7) * 40, 21 + Double(index / 7) * 40, 39, 39)
        canvas.fill(box.x, box.y, 39, 39, free.contains(index) ? 0xC9EFD6 : 0xFFFFFF)
        if free.contains(index) { open.append(box) } else { busy.append(box) }
    }
    #expect(hits(alike(open[0], canvas), open) && hits(alike(busy[0], canvas), busy))
}

@Test func strokesThatDoNotTouchAreFoundAsOneThing() {
    let canvas = EyeCanvas(300, 260)
    var dots: [Box] = [], pauses: [Box] = []
    for row in 0..<4 {
        let y = 20 + Double(row) * 56
        if row % 2 == 1 { canvas.fill(0, y - 20, 300, 56, 0xEEF2F9) }
        for index in 0..<3 { canvas.fill(40 + Double(index) * 6, y + 6, 3, 3, 0x333333, corner: 1.5) }
        dots.append((40, y + 6, 15, 3))
        for index in 0..<2 { canvas.fill(120 + Double(index) * 7, y, 3, 14, 0x333333) }
        pauses.append((120, y, 10, 14))
        canvas.text("第 \(row) 首", 180, y)
    }
    #expect(hits(alike(dots[0], canvas), dots))
    // 框得松一点、歪一点，收到东西的边上。
    #expect(hits(alike((114, 15, 21, 23), canvas), pauses))
}

@Test func anotherIconInTheSameInkIsNotTheOne() {
    let canvas = EyeCanvas(300, 120)
    var plus: [Box] = [], minus: [Box] = []
    for index in 0..<6 {
        let x = 20 + Double(index) * 44
        canvas.frame(x, 30, 18, 18, 0x333333, line: 1.6, corner: 9)
        canvas.line([(x + 5, 39), (x + 13, 39)], 0x333333, line: 1.6)
        if index % 2 == 0 { canvas.line([(x + 9, 35), (x + 9, 43)], 0x333333, line: 1.6); plus.append((x, 30, 18, 18)) } else { minus.append((x, 30, 18, 18)) }
    }
    #expect(hits(alike(plus[0], canvas), plus) && hits(alike(minus[0], canvas), minus))
}

@Test func compressionDoesNotHideIt() throws {
    let clean = EyeCanvas(420, 200, 0xF4F6FA), boxes: [Box] = (0..<6).map { (24 + Double($0) * 64, 40, 16, 16) }
    for (index, box) in boxes.enumerated() { check(clean, box.x, box.y, on: index % 2 == 0, size: 16) }
    let noisy = EyeCanvas(420, 200, 0xF4F6FA)
    for (index, box) in boxes.enumerated() { check(noisy, box.x, box.y, on: index % 2 == 0, size: 16) }
    try noisy.squeeze(0.7)
    let on = boxes.enumerated().filter { $0.offset % 2 == 0 }.map(\.element), off = boxes.enumerated().filter { $0.offset % 2 == 1 }.map(\.element)
    #expect(hits(alike(on[0], clean, in: noisy), on) && hits(alike(off[0], clean, in: noisy), off))
}

@Test func nothingIsLearnedFromAnEmptyPlace() {
    let canvas = EyeCanvas(300, 200)
    canvas.fill(20, 20, 12, 12, 0xFF3B30)
    #expect(alike((180, 100, 30, 30), canvas) == nil)
}

@Test func whereToLookAndHowManyAreKept() {
    let canvas = EyeCanvas(500, 300)
    var dots: [Box] = []
    for row in [40.0, 200] { for column in 0..<6 { dots.append((20 + Double(column) * 80, row, 10, 10)) } }
    for dot in dots { canvas.fill(dot.x, dot.y, 10, 10, 0x16A34A, corner: 5) }
    #expect(hits(alike(dots[0], canvas), dots))
    // 正中间落在里面的才算，压着边的看得见整个。
    #expect(hits(alike(dots[0], canvas, region: CGRect(x: 0, y: 0, width: 186, height: 100)), Array(dots[0...2])))
    #expect(hits(alike(dots[0], canvas, region: CGRect(x: 0, y: 0, width: 184, height: 100)), Array(dots[0...1])))
    let close = alike(dots[0], canvas, near: CGPoint(x: 270, y: 45), radius: 90)
    #expect(hits(close, Array(dots[2...4])) && abs((close?.first?.midX ?? 0) - 265) < 1)
    #expect(alike(dots[0], canvas, near: CGPoint(x: 270, y: 45), limit: 2)?.count == 2)
}

@Test func aWholeScreenIsSearchedInAFewDozenMilliseconds() {
    let canvas = EyeCanvas(2304, 1296, 0xF3F4F8)
    var wanted: [Box] = []
    for row in 0..<36 { for column in 0..<44 {
        let box: Box = (16 + Double(column) * 52, 12 + Double(row) * 35, 15, 15), isOn = (row * 7 + column) % 11 == 0
        check(canvas, box.x, box.y, on: isOn, size: 15)
        if isOn { wanted.append(box) }
    } }
    var took: [Double] = []
    for _ in 0..<3 {
        let start = DispatchTime.now().uptimeNanoseconds
        #expect(hits(alike(wanted[0], canvas), wanted))
        took.append(Double(DispatchTime.now().uptimeNanoseconds - start) / 1_000_000)
    }
    #if !DEBUG
    #expect(took.min()! < 60)
    #endif
}
