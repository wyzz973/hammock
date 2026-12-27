import AppKit
import AppUI
import Metal
import QuartzCore
import SwiftUI

/// 把界面画成图：窗口从不摆到屏幕上，不抢焦点，也不经过录屏（所以 sharingType 是 .none 也画得出来）。
///
/// 用 CARenderer 直接画真的图层树。cacheDisplay 会丢模糊和玻璃，ImageRenderer 画不出输入框，只有这样每一样都在。
@MainActor
public enum Offscreen {
    /// 要有显卡才画得出来。自动检查用的虚拟机上不一定有。
    public nonisolated static let available = MTLCreateSystemDefaultDevice() != nil

    /// 画之前先叫一次：不进程序坞、不激活。
    public static func prepare() {
        Lettering.thin()
        NSApplication.shared.setActivationPolicy(.prohibited)
        NSApp.finishLaunching()
    }

    /// 画一块界面。settle：画之前让它自己跑多久（出现时的动画、异步填进来的东西）。
    public static func image(_ view: some View, size: CGSize, dark: Bool = false, scale: CGFloat = 2, settle: TimeInterval = 0.15) -> CGImage {
        let host = NSHostingView(rootView: view)
        host.frame = CGRect(origin: .zero, size: size)
        let window = NSWindow(contentRect: host.frame, styleMask: [.borderless], backing: .buffered, defer: true)
        window.isReleasedWhenClosed = false
        window.isOpaque = false
        window.backgroundColor = .clear
        window.contentView = host
        return image(of: window, dark: dark, scale: scale, settle: settle)
    }

    /// 画一整扇窗，连标题栏一起。
    public static func image(of window: NSWindow, dark: Bool, scale: CGFloat = 2, settle: TimeInterval = 0.15) -> CGImage {
        // 不设的话跟着这台电脑现在的外观走
        window.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
        let frame = window.contentView?.superview ?? window.contentView!
        frame.wantsLayer = true
        frame.layoutSubtreeIfNeeded()
        spin(settle)
        frame.layoutSubtreeIfNeeded()
        frame.displayIfNeeded()
        return draw(frame.layer!, size: frame.bounds.size, scale: scale)
    }

    /// 这个进程有几扇窗在屏幕上。应该一直是 0。
    public static var onScreen: Int {
        let all = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] ?? []
        return all.count { $0[kCGWindowOwnerPID as String] as? Int32 == getpid() }
    }

    /// 让主线程上排着的事（SwiftUI 更新、动画、异步回来的结果）跑一会儿。
    public static func spin(_ seconds: TimeInterval) { RunLoop.main.run(until: Date().addingTimeInterval(seconds)) }

    /// 过一会儿。叫它的人自己就占着主线程，要一边转运行循环、一边让出来，SwiftUI 和别的任务才都轮得到。
    public static func pass(_ seconds: TimeInterval) async {
        let end = Date().addingTimeInterval(seconds)
        repeat {
            spin(0.004)
            try? await Task.sleep(for: .milliseconds(4))
        } while Date() < end
    }

    /// 等到这样为止，最多这么久。回等到了没有。
    @discardableResult public static func wait(_ seconds: TimeInterval = 3, _ done: () -> Bool) async -> Bool {
        let end = Date().addingTimeInterval(seconds)
        while !done() {
            if Date() >= end { return false }
            await pass(0.01)
        }
        return true
    }

    private static let device = MTLCreateSystemDefaultDevice()!
    private static let queue = device.makeCommandQueue()!

    private static func draw(_ layer: CALayer, size: CGSize, scale: CGFloat) -> CGImage {
        let width = Int((size.width * scale).rounded()), height = Int((size.height * scale).rounded())
        let about = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .bgra8Unorm, width: width, height: height, mipmapped: false)
        about.usage = [.renderTarget, .shaderRead]
        about.storageMode = .shared
        let texture = device.makeTexture(descriptor: about)!, space = CGColorSpace(name: CGColorSpace.sRGB)!
        // 和下面等的是同一个队列：不然没画完就去读，读到的是一张黑图
        let renderer = CARenderer(mtlTexture: texture, options: [kCARendererColorSpace: space, kCARendererMetalCommandQueue: queue])

        let root = CALayer(), home = layer.superlayer, before = (layer.anchorPoint, layer.position, layer.affineTransform())
        root.anchorPoint = .zero
        root.bounds = CGRect(x: 0, y: 0, width: width, height: height)
        layer.anchorPoint = .zero
        layer.position = .zero
        layer.setAffineTransform(CGAffineTransform(scaleX: scale, y: scale))
        root.addSublayer(layer)
        renderer.layer = root
        renderer.bounds = root.bounds
        CATransaction.flush()
        for n in 0..<2 {
            renderer.beginFrame(atTime: CACurrentMediaTime(), timeStamp: nil)
            if n == 0, renderer.updateBounds().isEmpty { fatalError("画不了：这扇窗的图层已经归了窗口设备，画出来会是一张黑图。用 Pretend.front 当过最前面的窗都会这样，出图另建一扇。") }
            renderer.addUpdate(renderer.bounds)
            renderer.render()
            renderer.endFrame()
        }
        let wait = queue.makeCommandBuffer()!
        wait.commit()
        wait.waitUntilCompleted()
        renderer.layer = nil
        layer.removeFromSuperlayer()
        (layer.anchorPoint, layer.position) = (before.0, before.1)
        layer.setAffineTransform(before.2)
        home?.addSublayer(layer)

        // 纹理的第一行是最底下那一行
        let line = width * 4
        var upside = [UInt8](repeating: 0, count: line * height), bytes = upside
        texture.getBytes(&upside, bytesPerRow: line, from: MTLRegionMake2D(0, 0, width, height), mipmapLevel: 0)
        for y in 0..<height { bytes.replaceSubrange(y * line..<(y + 1) * line, with: upside[(height - 1 - y) * line..<(height - y) * line]) }
        let context = CGContext(data: &bytes, width: width, height: height, bitsPerComponent: 8, bytesPerRow: line, space: space,
                                bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)!
        return context.makeImage()!
    }

    public static func write(_ image: CGImage, to file: URL) throws {
        try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:])!.write(to: file)
    }
}
