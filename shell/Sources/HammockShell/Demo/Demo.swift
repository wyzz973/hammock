import AppKit
import ShellCore

/// --demo 用的样例窗口：一封待转发的邮件（照着 docs/ux/v4 原型里的写信窗口画）。它只是被“操作”的对象，
/// 不是外壳的一部分：外壳从不给它派发任何输入，只在它上面画墨和标签。不激活、不抢焦点。
@MainActor final class DemoWindow {
    let window: NSWindow

    /// 窗口内的控件位置（窗口内坐标，原点在左上角，含标题栏）。
    enum Field {
        static let to = CGRect(x: 84, y: 53, width: 494, height: 28)
        static let subject = CGRect(x: 84, y: 137, width: 494, height: 28)
        static let send = CGRect(x: 517, y: 9, width: 68, height: 28)
    }

    static let size = CGSize(width: 600, height: 372)

    init(on screen: NSScreen?) {
        let visible = (screen ?? NSScreen.screens.first)?.visibleFrame ?? CGRect(x: 0, y: 0, width: 1440, height: 900)
        let frame = CGRect(x: visible.midX - Self.size.width / 2 + 120, y: visible.maxY - 150 - Self.size.height, width: Self.size.width, height: Self.size.height)
        window = NSWindow(contentRect: frame, styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
        window.titlebarAppearsTransparent = true
        window.titleVisibility = .hidden
        window.title = "转发：Q4 评审材料"
        window.isReleasedWhenClosed = false
        window.contentView = MailView(frame: CGRect(origin: .zero, size: Self.size))
    }

    func show() {
        window.orderFrontRegardless()
    }

    var mail: MailView? { window.contentView as? MailView }

    @MainActor final class MailView: NSView {
        /// 已经“填好”的收件人和抄送（演示脚本推进时更新，让画面跟着变）。
        var to: String = ""
        var cc: String = ""
        override var isFlipped: Bool { true }

        override func draw(_ dirtyRect: NSRect) {
            guard let ctx = NSGraphicsContext.current?.cgContext else { return }
            let w = bounds.width
            let ink = RGBA(hex: 0x17333C), dim = RGBA(hex: 0x8FA6AD), line = RGBA(hex: 0x17333C, alpha: 0.075)
            ctx.setFillColor(RGBA(hex: 0xFCFEFE).cgColor)
            ctx.fill(bounds)
            if let bar = GlassPaint.gradient([GradientStop(0, RGBA(hex: 0xFFFFFF)), GradientStop(1, RGBA(hex: 0xF4F9FA))]) {
                ctx.drawLinearGradient(bar, start: .zero, end: CGPoint(x: 0, y: 46), options: [])
            }
            ctx.setFillColor(line.cgColor)
            ctx.fill(CGRect(x: 0, y: 45, width: w, height: 1))
            PaintKit.draw(PaintKit.line("转发：Q4 评审材料", font: .systemFont(ofSize: 13.5, weight: .semibold), color: ink.cgColor), at: CGPoint(x: 86, y: 0), lineHeight: 46, in: ctx)
            let send = ShapePath.roundedRect(Field.send, radius: 9)
            if let blue = GlassPaint.gradient([GradientStop(0, RGBA(hex: 0x5CC6F7)), GradientStop(1, RGBA(hex: 0x40ABEF))]) {
                ctx.saveGState()
                ctx.addPath(send)
                ctx.clip()
                ctx.drawLinearGradient(blue, start: CGPoint(x: 0, y: Field.send.minY), end: CGPoint(x: 0, y: Field.send.maxY), options: [])
                ctx.restoreGState()
            }
            let label = PaintKit.line("发送", font: .systemFont(ofSize: 13, weight: .semibold), color: CGColor(gray: 1, alpha: 1))
            PaintKit.draw(label, at: CGPoint(x: Field.send.midX - label.width / 2 + 6, y: Field.send.minY), lineHeight: Field.send.height, in: ctx)
            let plane = CGMutablePath()
            let o = CGPoint(x: Field.send.midX - label.width / 2 - 10, y: Field.send.midY - 6)
            plane.move(to: CGPoint(x: o.x + 1.5, y: o.y + 6))
            plane.addLine(to: CGPoint(x: o.x + 12.5, y: o.y + 0.8))
            plane.addLine(to: CGPoint(x: o.x + 9.4, y: o.y + 11.4))
            plane.addLine(to: CGPoint(x: o.x + 6.8, y: o.y + 7))
            plane.closeSubpath()
            PaintKit.fill(plane, RGBA(1, 1, 1), in: ctx)
            for (i, (name, value)) in [("收件人", to), ("抄送", cc), ("主题", "转发：Q4 评审材料")].enumerated() {
                let y = 46 + CGFloat(i) * 42
                PaintKit.draw(PaintKit.line(name, font: .systemFont(ofSize: 14), color: dim.cgColor), at: CGPoint(x: 22, y: y), lineHeight: 42, in: ctx)
                if i < 2, !value.isEmpty {
                    let t = PaintKit.line(value, font: .systemFont(ofSize: 13, weight: .medium), color: RGBA(hex: 0x16806B).cgColor)
                    let chip = CGRect(x: 84, y: y + 9, width: t.width + 34, height: 24)
                    PaintKit.fill(ShapePath.roundedRect(chip, radius: 12), RGBA(hex: 0xE2F6F0), in: ctx)
                    PaintKit.fill(CGPath(ellipseIn: CGRect(x: chip.minX + 3, y: chip.minY + 3, width: 18, height: 18), transform: nil), RGBA(hex: 0x35CDA9), in: ctx)
                    let initial = PaintKit.line(String(value.prefix(1)), font: .systemFont(ofSize: 10, weight: .bold), color: CGColor(gray: 1, alpha: 1))
                    PaintKit.draw(initial, at: CGPoint(x: chip.minX + 12 - initial.width / 2, y: chip.minY + 3), lineHeight: 18, in: ctx)
                    PaintKit.draw(t, at: CGPoint(x: chip.minX + 25, y: chip.minY), lineHeight: 24, in: ctx)
                } else if i == 2 {
                    PaintKit.draw(PaintKit.line(value, font: .systemFont(ofSize: 14), color: ink.cgColor), at: CGPoint(x: 84, y: y), lineHeight: 42, in: ctx)
                }
                ctx.setFillColor(line.cgColor)
                ctx.fill(CGRect(x: 0, y: y + 41, width: w, height: 1))
            }
            let quote = ["———— 转发的邮件 ————", "发件人：王五　　主题：Q4 评审材料", "各位好，Q4 评审的终稿见附件。预算部分有两处调整。"]
            for (i, text) in quote.enumerated() {
                PaintKit.draw(PaintKit.line(text, font: .systemFont(ofSize: 14), color: RGBA(hex: 0x55727B).cgColor), at: CGPoint(x: 22, y: 190 + CGFloat(i) * 24), lineHeight: 24, in: ctx)
            }
            let file = CGRect(x: 22, y: 274, width: 196, height: 34)
            PaintKit.fill(ShapePath.roundedRect(file, radius: 10), RGBA(hex: 0xF3FAFB), in: ctx)
            PaintKit.fill(ShapePath.roundedRect(CGRect(x: file.minX + 9, y: file.minY + 6, width: 18, height: 22), radius: 4), RGBA(hex: 0xFFAF94), in: ctx)
            PaintKit.draw(PaintKit.line("Q4 评审终稿.pdf", font: .systemFont(ofSize: 12.5, weight: .medium), color: ink.cgColor), at: CGPoint(x: file.minX + 36, y: file.minY), lineHeight: 34, in: ctx)
        }
    }
}

/// 演示时铺在样例窗口后面的一块背景（自己的窗口，画的是原型里的壁纸）。截图里因此只有外壳和样例窗口，
/// 不会拍到用户自己的窗口。它挡住了用户的窗口，所以不做点击穿透：演示期间点在背景上的点击被它接住、什么也不做，
/// 不会落到看不见的窗口上；它是不激活的面板，接住点击也不抢焦点。
@MainActor final class DemoStage {
    let window: NSPanel

    private final class StagePanel: NSPanel {
        override var canBecomeKey: Bool { false }
        override var canBecomeMain: Bool { false }
    }

    init(on screen: NSScreen?) {
        let frame = (screen ?? NSScreen.screens.first)?.visibleFrame ?? CGRect(x: 0, y: 0, width: 1440, height: 900)
        window = StagePanel(contentRect: frame, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.hidesOnDeactivate = false
        window.hasShadow = false
        window.contentView = WallView(frame: CGRect(origin: .zero, size: frame.size))
    }

    func show() { window.orderFrontRegardless() }

    @MainActor final class WallView: NSView {
        override var isFlipped: Bool { true }
        override func draw(_ dirtyRect: NSRect) {
            guard let ctx = NSGraphicsContext.current?.cgContext else { return }
            let s = bounds.size
            if let base = GlassPaint.gradient([GradientStop(0, RGBA(hex: 0xD4F6EA)), GradientStop(0.52, RGBA(hex: 0xDCEEFF)), GradientStop(1, RGBA(hex: 0xE6E9FF))]) {
                ctx.drawLinearGradient(base, start: .zero, end: CGPoint(x: s.width, y: s.height), options: [])
            }
            for (cx, cy, rx, color) in [(0.09, 0.10, 0.50, RGBA(hex: 0xB3F1DE)), (0.92, 0.06, 0.48, RGBA(hex: 0xB9DCFF)), (0.92, 0.98, 0.54, RGBA(hex: 0xCFEFFF)),
                                         (0.06, 0.98, 0.48, RGBA(hex: 0xD6D3FF)), (0.54, 0.50, 0.46, RGBA(hex: 0xF6FEFF))] {
                let center = CGPoint(x: s.width * cx, y: s.height * cy)
                if let g = CGGradient(colorsSpace: CGColorSpace(name: CGColorSpace.sRGB), colors: [color.cgColor, color.withAlpha(0).cgColor] as CFArray, locations: [0, 0.72]) {
                    ctx.drawRadialGradient(g, startCenter: center, startRadius: 0, endCenter: center, endRadius: s.width * rx, options: [])
                }
            }
        }
    }
}

/// 演示时截图：用系统的 screencapture 截下演示区域（需要屏幕录制权限）。
@MainActor enum DemoCapture {
    static func capture(region: CGRect, to url: URL) {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
        process.arguments = ["-x", "-R", "\(Int(region.minX)),\(Int(region.minY)),\(Int(region.width)),\(Int(region.height))", url.path]
        do {
            try process.run()
            Log.write("截图：\(url.lastPathComponent)")
        } catch {
            Log.write("截图失败：\(error)")
        }
    }

    /// 截图区域。名字带 edge 的截主屏左上角一块，看屏幕边缘的流光；其余截样例窗口和胶囊所在的那一片。
    /// 坐标原点在主屏左上角，避开菜单栏。
    static func region(named name: String, demo: NSWindow, screen: NSScreen) -> CGRect {
        if name.contains("edge") {
            let top = screen.frame.maxY - screen.visibleFrame.maxY
            return CGRect(x: 0, y: top + 2, width: 640, height: 420)
        }
        var r = region(demo: demo, screen: screen)
        if name.contains("wide") { r.size.width += 300 }
        if name.contains("tall") { r.size.height += 200 }
        return r
    }

    static func region(demo: NSWindow, screen: NSScreen) -> CGRect {
        let geometry = DesktopGeometry(primaryHeight: NSScreen.primaryHeight)
        let win = geometry.quartz(fromAppKit: demo.frame)
        let top = screen.frame.maxY - screen.visibleFrame.maxY
        let minX = min(win.minX - 60, geometry.quartz(fromAppKit: screen.frame).midX - 360)
        let maxX = max(win.maxX + 60, geometry.quartz(fromAppKit: screen.frame).midX + 360)
        return CGRect(x: minX, y: top + 2, width: maxX - minX, height: win.maxY + 50 - top)
    }
}

/// 内置的演示脚本：依次走过全部状态，节奏照着 docs/ux/v4 原型（要看原型的节奏用 --slow 1.5）。
/// 和 --replay 用同一套脚本格式和执行器。坐标都是屏幕点坐标，由样例窗口的位置算出来。
/// 外壳从不移动你的鼠标，所以这里只看得到跟着它的那团光，看不到它走过去。
enum DemoScript {
    static func text(windowOrigin o: CGPoint) -> String {
        func screen(_ r: CGRect) -> String { "{\"x\":\(Int(o.x + r.minX)),\"y\":\(Int(o.y + r.minY)),\"w\":\(Int(r.width)),\"h\":\(Int(r.height))}" }
        /// 落点：输入框里靠左，按钮靠右下。
        func at(_ r: CGRect, _ fx: CGFloat, _ fy: CGFloat) -> String { "\"x\":\(Int(o.x + r.minX + r.width * fx)),\"y\":\(Int(o.y + r.minY + r.height * fy))" }
        let to = DemoWindow.Field.to, subject = DemoWindow.Field.subject, send = DemoWindow.Field.send
        return """
        {"$":"note","text":"待命"}
        {"$":"wait","ms":1300}
        {"$":"capture","name":"01-待命"}
        {"$":"wait","ms":300}
        {"$":"note","text":"输入"}
        {"$":"summon"}
        {"$":"wait","ms":500}
        {"$":"type","text":"把这封邮件转发给张三，抄送李四"}
        {"$":"wait","ms":300}
        {"$":"capture","name":"02-输入"}
        {"$":"wait","ms":600}
        {"$":"key","key":"return"}
        {"type":"state","state":"acting","$delay":100}
        {"type":"step","title":"正在转发邮件"}
        {"type":"caption","text":"我先打开转发，再填收件人和抄送。"}
        {"$":"wait","ms":900}
        {"$":"capture","name":"03-状态"}
        {"$":"capture","name":"03b-edge-屏幕边缘流光"}
        {"$":"wait","ms":500}
        {"$":"capture","name":"03c-tall-气泡"}
        {"type":"step","title":"正在填写收件人"}
        {"type":"pointer",\(at(to, 0.08, 0.58)),"kind":"click","rect":\(screen(to)),"ms":120}
        {"$":"wait","ms":200}
        {"$":"capture","name":"04-真鼠标的光"}
        {"$":"wait","ms":900}
        {"type":"pointer",\(at(to, 0.08, 0.58)),"kind":"type","rect":\(screen(to))}
        {"$":"wait","ms":1200}
        {"$":"note","text":"等你确认"}
        {"type":"confirm","id":"c_demo","title":"要发送这封邮件吗？","reason":"发送后无法撤回。","facts":[{"label":"收件人","value":"张三"},{"label":"抄送","value":"李四"},{"label":"主题","value":"转发：Q4 评审材料"}],"primary":"发送","secondary":"不发送","timeoutMs":30000}
        {"$":"wait","ms":1500}
        {"$":"capture","name":"05-确认"}
        {"$":"capture","name":"05b-edge-暖色边缘"}
        {"$":"wait","ms":1400}
        {"$":"click","action":"approve"}
        {"type":"confirm_clear","id":"c_demo","$delay":250}
        {"type":"state","state":"acting"}
        {"type":"step","title":"正在发送"}
        {"type":"pointer",\(at(send, 0.8, 0.78)),"kind":"click","rect":\(screen(send)),"ms":120}
        {"$":"wait","ms":1200}
        {"$":"note","text":"完成"}
        {"type":"done","summary":"已发送给张三，抄送李四"}
        {"type":"state","state":"idle","$delay":120}
        {"$":"wait","ms":600}
        {"$":"capture","name":"06-tall-完成"}
        {"$":"wait","ms":3200}
        {"$":"note","text":"暂停：检测到你在操作"}
        {"type":"state","state":"acting"}
        {"type":"step","title":"正在核对主题"}
        {"$":"wait","ms":1200}
        {"type":"state","state":"yielded"}
        {"$":"wait","ms":1000}
        {"$":"capture","name":"07-暂停"}
        {"$":"wait","ms":600}
        {"$":"click","action":"resume"}
        {"type":"state","state":"acting","$delay":400}
        {"$":"wait","ms":900}
        {"$":"note","text":"无法完成"}
        {"type":"fail","message":"未找到目标，已停止。请换个说法重试"}
        {"type":"state","state":"idle","$delay":100}
        {"$":"wait","ms":900}
        {"$":"capture","name":"08-无法完成"}
        {"$":"wait","ms":800}
        {"$":"click","action":"dismiss"}
        {"$":"wait","ms":500}
        {"type":"state","state":"acting"}
        {"type":"step","title":"正在找联系人"}
        {"$":"wait","ms":800}
        {"$":"click","action":"stop"}
        {"type":"state","state":"stopped","$delay":100}
        {"$":"wait","ms":500}
        {"$":"capture","name":"09-已停止"}
        {"$":"wait","ms":1400}
        {"type":"state","state":"idle"}
        {"$":"note","text":"指引"}
        {"$":"summon"}
        {"$":"wait","ms":300}
        {"$":"key","key":"tab"}
        {"$":"type","text":"主题在哪里改"}
        {"$":"wait","ms":400}
        {"$":"key","key":"return"}
        {"type":"state","state":"acting","$delay":400}
        {"type":"step","title":"点主题这一行"}
        {"type":"ink","id":"g1","shape":"circle","rect":\(screen(subject)),"text":"点主题这一行，就可以直接改"}
        {"$":"wait","ms":1600}
        {"$":"capture","name":"10-wide-指引"}
        {"$":"wait","ms":1200}
        {"type":"ink_clear","ids":["g1"]}
        {"type":"state","state":"idle","$delay":300}
        {"$":"wait","ms":800}
        {"$":"note","text":"演示结束"}
        """
    }
}
