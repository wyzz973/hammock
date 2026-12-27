// 安装映像那个窗口要用、又只有系统接口做得了的两件事。用 swift 直接跑，不出任何界面。
//
//   swift dmg-window.swift draw <最下面那一行> <目录>                        画背景：background.png 和 background@2x.png；空着就不写那一行
//   swift dmg-window.swift bookmark <别名文件> <应该指到哪儿> <写到哪儿>     别名转成书签，确认系统真的顺着它找得到

import AppKit

// 窗口和图标的位置和 ds-store.mjs 里的 LAYOUT 是同一套（点，左上角是原点）
let size = CGSize(width: 660, height: 420)
let icons = (y: 176.0, app: 165.0, applications: 495.0)

func color(_ hex: UInt32, _ alpha: Double = 1) -> NSColor {
    NSColor(srgbRed: Double(hex >> 16 & 255) / 255, green: Double(hex >> 8 & 255) / 255, blue: Double(hex & 255) / 255, alpha: alpha)
}

func gradient(_ stops: [(NSColor, CGFloat)]) -> CGGradient {
    CGGradient(colorsSpace: CGColorSpace(name: CGColorSpace.sRGB), colors: stops.map(\.0.cgColor) as CFArray, locations: stops.map(\.1))!
}

/// 很浅的底，角上透一点品牌色。只能是浅的：有背景图时，访达把图标这一块固定成浅色外观，
/// 系统开着深色模式，图标的名字也照样是深色字。
func drawPaper(_ g: CGContext) {
    g.setFillColor(color(0xFBFDFD).cgColor)
    g.fill(CGRect(origin: .zero, size: size))
    for (hex, x, y, rx, ry) in [(0xB4F2DF, 0.02, 0.0, 0.62, 0.72), (0xB5DAFB, 1.0, 0.08, 0.62, 0.78), (0xD3D4FF, 0.22, 1.1, 0.7, 0.55)] as [(UInt32, Double, Double, Double, Double)] {
        g.saveGState()
        g.translateBy(x: x * size.width, y: y * size.height)
        g.scaleBy(x: rx * size.width, y: ry * size.height)
        g.drawRadialGradient(gradient([(color(hex, 0.42), 0), (color(hex, 0), 1)]), startCenter: .zero, startRadius: 0, endCenter: .zero, endRadius: 1, options: [])
        g.restoreGState()
    }
}

/// 从应用指到“应用程序”。
func drawArrow(_ g: CGContext) {
    let middle = (icons.app + icons.applications) / 2, from = CGPoint(x: middle - 46, y: icons.y), to = CGPoint(x: middle + 46, y: icons.y), head = 15.0
    let path = CGMutablePath()
    path.move(to: from)
    path.addLine(to: to)
    path.move(to: CGPoint(x: to.x - head, y: to.y - head))
    path.addLine(to: to)
    path.addLine(to: CGPoint(x: to.x - head, y: to.y + head))
    g.saveGState()
    g.addPath(path.copy(strokingWithWidth: 5, lineCap: .round, lineJoin: .round, miterLimit: 1))
    g.clip()
    g.drawLinearGradient(gradient([(color(0x35CDA9), 0), (color(0x43AEEE), 1)]), start: from, end: to, options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
    g.restoreGState()
}

/// 最下面居中的一行小字。
func drawNote(_ text: String, centerY: CGFloat) {
    let line = NSAttributedString(string: text, attributes: [.font: NSFont.systemFont(ofSize: 12), .foregroundColor: color(0x5A747E)]), box = line.size()
    guard box.width <= size.width - 40 else { fail("最下面那一行写不下：要 \(Int(box.width)) 点宽，窗口只有 \(Int(size.width))") }
    line.draw(at: CGPoint(x: (size.width - box.width) / 2, y: centerY - box.height / 2))
}

func draw(note: String, scale: Int, to file: URL) throws {
    let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(size.width) * scale, pixelsHigh: Int(size.height) * scale, bitsPerSample: 8, samplesPerPixel: 4,
                                  hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!.retagging(with: .sRGB)!
    bitmap.size = size
    let context = NSGraphicsContext(bitmapImageRep: bitmap)!
    let g = context.cgContext
    g.translateBy(x: 0, y: size.height)
    g.scaleBy(x: 1, y: -1)
    NSGraphicsContext.current = NSGraphicsContext(cgContext: g, flipped: true)
    drawPaper(g)
    drawArrow(g)
    if !note.isEmpty { drawNote(note, centerY: 384) }
    NSGraphicsContext.current?.flushGraphics()
    try bitmap.representation(using: .png, properties: [:])!.write(to: file)
}

func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data("\(message)\n".utf8))
    exit(1)
}

let args = CommandLine.arguments
switch (args.dropFirst().first, args.count) {
case ("draw", 4):
    let dir = URL(fileURLWithPath: args[3])
    try draw(note: args[2], scale: 1, to: dir.appendingPathComponent("background.png"))
    try draw(note: args[2], scale: 2, to: dir.appendingPathComponent("background@2x.png"))
case ("bookmark", 5):
    // 系统接口只剩“别名转书签”这一个还能用；直接问系统要书签的话，里面会有映像文件在这台电脑上的完整路径
    guard let bookmark = CFURLCreateBookmarkDataFromAliasRecord(nil, try Data(contentsOf: URL(fileURLWithPath: args[2])) as CFData)?.takeRetainedValue() as Data? else { fail("别名转不成书签") }
    var stale = false
    let found = try URL(resolvingBookmarkData: bookmark, options: [.withoutUI, .withoutMounting], relativeTo: nil, bookmarkDataIsStale: &stale)
    guard found.resolvingSymlinksInPath().path == URL(fileURLWithPath: args[3]).resolvingSymlinksInPath().path else { fail("别名指到了 \(found.path)，应该是 \(args[3])") }
    try bookmark.write(to: URL(fileURLWithPath: args[4]))
default:
    fail("用法见文件开头")
}
