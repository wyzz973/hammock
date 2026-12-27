// 落点周围“还是不是原来的样子”：用离屏画出来的真字、真控件的样子来定门槛，不开窗口，不碰屏幕。
import AppKit
import CoreVideo
import Foundation
import Testing
@testable import HammockDriver

/// 一块 1728×1080 点的屏，按两倍像素画，再缩成留在内存里的那种小图。
private struct Desk {
    static let size = CGSize(width: 1728, height: 1080)
    var rows = ["季度报销汇总表.xlsx", "Design review notes", "会议纪要 12 月 18 日", "Invoice-2026-1187.pdf", "产品路线图（草稿）", "Screenshots",
                "合同扫描件.pdf", "Budget plan v3", "旅行照片", "release-checklist.md", "客户名单", "Untitled 7", "发票抬头.txt", "Roadmap Q1", "周报模板",
                "Archive.zip", "体检报告", "To-do", "面试安排", "Meeting recording.m4a"]
    var top = 100.0
    var rowHeight = 24.0
    var background = NSColor.white
    var rowTint: (row: Int, color: NSColor)?
    var selected: Int?
    var over: ((CGContext) -> Void)?

    /// 第几行字的中间，点（左上角为原点）。
    func center(_ row: Int, x: Double = 330) -> CGPoint { CGPoint(x: x, y: top + (Double(row) + 0.5) * rowHeight) }

    func picture() throws -> LookPicture {
        let width = Int(Self.size.width) * 2, height = Int(Self.size.height) * 2
        var buffer: CVPixelBuffer?
        CVPixelBufferCreate(nil, width, height, kCVPixelFormatType_32BGRA, [kCVPixelBufferIOSurfacePropertiesKey: [String: Any]()] as CFDictionary, &buffer)
        let pixels = try #require(buffer)
        CVPixelBufferLockBaseAddress(pixels, [])
        let space = try #require(CGColorSpace(name: CGColorSpace.sRGB))
        let context = try #require(CGContext(data: CVPixelBufferGetBaseAddress(pixels), width: width, height: height, bitsPerComponent: 8,
                                             bytesPerRow: CVPixelBufferGetBytesPerRow(pixels), space: space,
                                             bitmapInfo: CGImageAlphaInfo.noneSkipFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue))
        context.translateBy(x: 0, y: Double(height))
        context.scaleBy(x: 2, y: -2)
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(cgContext: context, flipped: true)
        background.setFill()
        CGRect(origin: .zero, size: Self.size).fill()
        for (index, name) in rows.enumerated() {
            let frame = CGRect(x: 280, y: top + Double(index) * rowHeight, width: 700, height: rowHeight)
            if let rowTint, rowTint.row == index { rowTint.color.setFill(); frame.fill() }
            if selected == index { NSColor(red: 0.04, green: 0.35, blue: 0.85, alpha: 1).setFill(); frame.fill() }
            NSColor(red: 0.3, green: 0.6, blue: 0.95, alpha: 1).setFill()
            CGRect(x: 288, y: frame.minY + 4, width: 16, height: 16).fill()
            (name as NSString).draw(at: CGPoint(x: 312, y: frame.minY + 4),
                                    withAttributes: [.font: NSFont.systemFont(ofSize: 13), .foregroundColor: selected == index ? NSColor.white : NSColor.black])
        }
        over?(context)
        NSGraphicsContext.restoreGraphicsState()
        CVPixelBufferUnlockBaseAddress(pixels, [])
        return try #require(LookPicture(pixels))
    }
}

private func difference(_ old: LookPicture, _ new: LookPicture, at point: CGPoint, radius: Double = 28) throws -> Double {
    let scale = Double(old.width) / Desk.size.width
    return try #require(LookCompare.difference(old, new, x: point.x * scale, y: point.y * scale, radius: radius * scale))
}

private let tolerance = 0.25

@MainActor @Test func aListThatScrolledOneRowIsCaughtOnTheNameAndOnTheIcon() throws {
    let base = Desk(), before = try base.picture()
    var scrolled = base
    scrolled.top -= scrolled.rowHeight
    let after = try scrolled.picture()
    for row in [2, 7, 12, 16] {
        #expect(try difference(before, after, at: base.center(row)) > tolerance)
        #expect(try difference(before, after, at: base.center(row, x: 296)) > tolerance)
    }
}

@MainActor @Test func aDialogASelectedRowOrOtherNamesAreCaught() throws {
    let base = Desk(), before = try base.picture()
    var dialog = base
    dialog.over = { $0.setFillColor(CGColor(gray: 0.96, alpha: 1)); $0.fill(CGRect(x: 200, y: 80, width: 500, height: 900)) }
    var selected = base
    selected.selected = 6
    var renamed = base
    renamed.rows = base.rows.reversed()
    for changed in [dialog, selected, renamed] {
        #expect(try difference(before, changed.picture(), at: base.center(6)) > tolerance)
    }
}

@MainActor @Test func hoverTintsSmallShiftsAndTheCaretAreNotCaught() throws {
    let base = Desk(), before = try base.picture()
    var light = base, darker = base, shifted = base, dimmed = base, caret = base
    light.rowTint = (6, NSColor(white: 0.95, alpha: 1))
    darker.rowTint = (6, NSColor(white: 0.90, alpha: 1))
    shifted.top += 1
    dimmed.background = NSColor(white: 0.94, alpha: 1)
    caret.over = { $0.setFillColor(CGColor(gray: 0, alpha: 1)); $0.fill(CGRect(x: 330, y: 254, width: 1.5, height: 16)) }
    for same in [light, darker, shifted, dimmed, caret] {
        #expect(try difference(before, same.picture(), at: base.center(6)) < tolerance)
    }
    // 鼠标停在一行的空白处，底色浅浅变了一点。
    #expect(try difference(before, light.picture(), at: base.center(6, x: 800)) < tolerance)
}
