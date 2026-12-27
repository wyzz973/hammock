import AppKit
import ShellCore
import Testing

@testable import HammockShell

/// 屏幕四边的光：整台电脑模式里它动手期间一直亮着，边上要是有台阶，就像屏幕里套着一个框。
@Suite("屏幕四边的光")
struct EdgeGlowTests {
    @Test("最外面最亮，往里平滑地没了：没有台阶，也没有框线")
    func smooth() throws {
        let g = Theme.standard.glass, size = CGSize(width: 640, height: 400)
        for (width, sigma) in [(g.edgeSoftWidth, g.edgeSoftBlur), (g.edgeBrightWidth, g.edgeBrightBlur)] {
            let mask = try Pixels(try #require(GlassMasks.edgeFrame(size: size, width: width, sigma: sigma, scale: 1)), scale: 1)
            let steepest = 0.5 / sigma + 0.012
            for run in [mask.dots(CGRect(x: 0, y: 200, width: 320, height: 1)), mask.dots(CGRect(x: 320, y: 0, width: 1, height: 200))] {
                let alpha = run.map(\.dot.a)
                #expect(alpha[0] > 0.93, "贴着屏幕边最亮：\(alpha[0])")
                #expect(alpha.last! < 0.01, "中间什么都没有")
                let steps = zip(alpha, alpha.dropFirst()).map { $0 - $1 }
                #expect(steps.allSatisfy { $0 >= -0.005 }, "只会越来越淡")
                #expect(steps.max()! <= steepest, "没有台阶：\(steps.max()!)")
            }
        }
    }

    /// 一直亮着的那一档走稳以后有多亮，熄掉以后还要不要逐帧画。
    @MainActor private func steady(_ mode: AmbientMode, strength: Double) -> (level: Double, busyAfterOff: Bool) {
        let edge = GlassAmbientVisuals(theme: .standard), t = CACurrentMediaTime()
        edge.update(bounds: CGRect(x: 0, y: 0, width: 320, height: 200), scale: 1)
        edge.setStrength(strength)
        edge.setMode(mode)
        for k in 0..<60 { edge.step(t + Double(k) / 30) }
        let level = edge.layer.sublayers?.map { Double($0.opacity) }.max() ?? 0
        edge.setMode(.off)
        for k in 60..<120 { edge.step(t + Double(k) / 30) }
        return (level, edge.step(t + 4.1))
    }

    @MainActor @Test("整台电脑模式里动手期间淡一半；熄掉以后一帧都不画")
    func half() {
        let full = steady(.cool, strength: 1), half = steady(.cool, strength: 0.5)
        #expect(full.level > 0.4 && abs(half.level - full.level / 2) < 0.02, "\(half.level) / \(full.level)")
        #expect(!full.busyAfterOff && !half.busyAfterOff)
        // 等你确认的暖色不淡：那是在叫你。
        #expect(steady(.warm, strength: 0.5).level > 0.4)
    }
}
