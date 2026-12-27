import CoreGraphics
import Testing
@testable import ShellCore

// 跟着真鼠标的光：什么时候亮、什么时候熄、按下和打字时的样子。位置由测试喂进来，不碰真的鼠标。

private struct Hand {
    var glow = GlowTrack(style: GlassStyle())
    var mouse = CGPoint(x: 100, y: 100)
    var now = 10.0
    var last: GlowFrame?
    /// 鼠标是它在动（移动带着它的标签）。
    var byAgent = false

    /// 一帧一帧往前走，`path` 给出这一刻真鼠标在哪。
    mutating func run(_ seconds: Double, _ path: ((Double) -> CGPoint)? = nil) {
        let start = now
        while now < start + seconds - 1e-9 {
            now += 1.0 / 60
            if let path { mouse = path(min(1, (now - start) / seconds)) }
            last = glow.frame(at: now, mouse: mouse, agentMoving: byAgent)
        }
    }

    mutating func say(_ x: Double, _ y: Double, _ gesture: PointerGesture = .click, seconds: Double = 0.2) {
        glow.begin(RealPointer(point: CGPoint(x: x, y: y), gesture: gesture, seconds: seconds), at: now)
    }

    static func line(_ a: CGPoint, _ b: CGPoint) -> (Double) -> CGPoint {
        { CGPoint(x: a.x + (b.x - a.x) * CGFloat($0), y: a.y + (b.y - a.y) * CGFloat($0)) }
    }
}

@Suite("跟着真鼠标的光")
struct GlowTests {
    @Test("没有 pointer 消息时不亮，用户怎么动都不亮")
    func darkByDefault() {
        var h = Hand()
        h.run(0.5, Hand.line(CGPoint(x: 0, y: 0), CGPoint(x: 900, y: 500)))
        #expect(h.last == nil && !h.glow.isLit)
    }

    @Test("位置就是真鼠标的位置，不是要去的那个点")
    func followsTheRealMouse() {
        var h = Hand()
        h.say(500, 100)
        h.run(0.1, Hand.line(CGPoint(x: 100, y: 100), CGPoint(x: 220, y: 90)))
        #expect(h.last?.center == CGPoint(x: 220, y: 90))
        #expect(h.last!.level > 0.4)
    }

    @Test("移动时身后四个光影，越远越淡；停下来就没有了")
    func trail() {
        var h = Hand()
        h.say(600, 100)
        h.run(0.2, Hand.line(CGPoint(x: 100, y: 100), CGPoint(x: 600, y: 100)))
        let trail = h.last!.trail
        #expect(trail.count == 4)
        #expect(zip(trail, trail.dropFirst()).allSatisfy { $0.point.x > $1.point.x && $0.opacity > $1.opacity })
        #expect(trail[0].opacity <= 0.3 + 1e-9 && trail[3].opacity > 0)
        h.run(0.3)
        #expect(h.last!.trail.isEmpty)
    }

    @Test("到了才按下：缩到 0.86 再弹回来，涟漪在按下的地方散开，鼠标走开也不跟着走")
    func press() {
        var h = Hand()
        h.say(300, 100, seconds: 0.3)
        h.run(0.2, Hand.line(CGPoint(x: 100, y: 100), CGPoint(x: 280, y: 100)))
        #expect(h.last!.scale == 1 && h.last!.ripples.isEmpty)
        h.run(0.1, Hand.line(CGPoint(x: 280, y: 100), CGPoint(x: 300, y: 100)))
        #expect(abs(h.last!.scale - 0.86) < 0.02)
        h.run(0.05)
        #expect(h.last!.ripples.count == 1 && h.last!.ripples[0].center == CGPoint(x: 300, y: 100))
        h.say(500, 300, .move, seconds: 0.2)
        h.run(0.2, Hand.line(CGPoint(x: 300, y: 100), CGPoint(x: 500, y: 300)))
        #expect(h.last!.scale == 1)
        #expect(h.last!.ripples.first?.center == CGPoint(x: 300, y: 100))
        h.run(0.5)
        #expect(h.last!.ripples.isEmpty)
    }

    @Test("只是移动：不按下、没有涟漪")
    func moveOnly() {
        var h = Hand()
        h.say(300, 100, .move)
        for _ in 0..<40 {
            h.run(1.0 / 60)
            #expect(h.last!.scale == 1 && h.last!.ripples.isEmpty)
        }
    }

    @Test("打字时环一呼一吸，中间那团不动")
    func typing() {
        var h = Hand()
        h.say(100, 100, .type, seconds: 0)
        h.run(0.3)
        var sizes: [Double] = []
        for _ in 0..<66 { h.run(1.0 / 60); sizes.append(h.last!.ring); #expect(h.last!.scale == 1) }
        #expect(sizes.max()! > 1.07 && sizes.min()! < 0.93)
        // 换成移动，环回到原样。
        h.say(100, 100, .move, seconds: 0)
        h.run(0.4)
        #expect(abs(h.last!.ring - 1) < 0.01)
    }

    @Test("停手：0.25 秒内熄掉，之后不用再画")
    func goesOut() {
        var h = Hand()
        h.say(100, 100)
        h.run(0.6)
        #expect(h.last!.level > 0.99)
        h.glow.end(at: h.now)
        h.run(0.1)
        #expect(h.last!.level < 0.7 && h.last!.level > 0.3)
        h.run(0.17)
        #expect(h.last == nil && !h.glow.isLit)
    }

    @Test("到了以后用户自己动鼠标：马上让开")
    func yieldsToTheUser() {
        var h = Hand()
        h.say(300, 100)
        h.run(0.2, Hand.line(CGPoint(x: 100, y: 100), CGPoint(x: 300, y: 100)))
        h.run(0.3)
        h.run(0.1, Hand.line(CGPoint(x: 300, y: 100), CGPoint(x: 303, y: 101)))
        #expect(h.glow.isLit, "手碰了一下桌子不算")
        h.run(0.1, Hand.line(CGPoint(x: 303, y: 101), CGPoint(x: 330, y: 120)))
        #expect(!h.glow.isLit)
        h.run(0.3, Hand.line(CGPoint(x: 330, y: 120), CGPoint(x: 700, y: 120)))
        #expect(h.last == nil)
        h.say(400, 400)
        h.run(0.1)
        #expect(h.glow.isLit && h.last != nil, "它又动手就再亮")
    }

    @Test("鼠标走得比说好的慢：到之前的移动不当成用户的")
    func slowArrival() {
        var h = Hand()
        h.say(500, 100, seconds: 0.1)
        h.run(0.5, Hand.line(CGPoint(x: 100, y: 100), CGPoint(x: 500, y: 100)))
        #expect(h.glow.isLit)
    }

    @Test("拖动：按住一直缩着，到头松开；拖的这一段不当成用户在动")
    func drag() {
        var h = Hand()
        h.say(200, 100, .drag, seconds: 0.2)
        h.run(0.2, Hand.line(CGPoint(x: 100, y: 100), CGPoint(x: 200, y: 100)))
        h.run(0.1)
        h.run(0.5, Hand.line(CGPoint(x: 200, y: 100), CGPoint(x: 600, y: 300)))
        #expect(h.glow.isLit && abs(h.last!.scale - 0.86) < 0.02)
        h.run(0.5)
        #expect(h.last!.scale > 0.99)
    }

    @Test("歇着的时候暗一点，不闪灭；又动手就亮回来")
    func resting() {
        var h = Hand()
        h.say(100, 100)
        h.run(1)
        #expect(h.last!.level > 0.99)
        h.run(2)
        let rest = h.last!.level
        #expect(rest > 0.35 && rest < 0.75)
        h.say(120, 100)
        h.run(0.3)
        #expect(h.last!.level > 0.99)
    }

    @Test("歇着的时候环慢慢停住，之后一帧都不用再画；又动手接着转")
    func restsWithoutDrawing() {
        var h = Hand()
        h.say(100, 100)
        h.run(0.5)
        #expect(h.glow.needsFrames)
        let a = h.last!.degrees
        h.run(0.1)
        #expect(abs(h.last!.degrees - a - 6.75) < 0.3, "和胶囊、窗口的流光一样快")
        h.run(3)
        #expect(!h.glow.needsFrames && h.glow.isLit)
        let still = h.last!
        h.run(0.5)
        #expect(h.last! == still, "停住以后怎么问都是同一张")
        h.say(400, 100)
        #expect(h.glow.needsFrames)
        h.run(0.2, Hand.line(CGPoint(x: 100, y: 100), CGPoint(x: 400, y: 100)))
        #expect(h.last!.degrees != still.degrees)
    }

    @Test("打字的时候一直一呼一吸，不停")
    func keepsBreathing() {
        var h = Hand()
        h.say(100, 100, .type, seconds: 0)
        h.run(6)
        #expect(h.glow.needsFrames && h.last!.level > 0.99)
    }

    @Test("停稳以后它自己又挪（没有先说）：不当成用户在动")
    func movesAgainByItself() {
        var h = Hand()
        h.say(100, 100)
        h.run(1)
        h.byAgent = true
        h.run(0.2, Hand.line(CGPoint(x: 100, y: 100), CGPoint(x: 300, y: 100)))
        #expect(h.glow.isLit)
        h.run(0.5)
        h.byAgent = false
        h.run(0.1, Hand.line(CGPoint(x: 300, y: 100), CGPoint(x: 340, y: 100)))
        #expect(!h.glow.isLit)
    }

    @Test("减少动态效果：不缩、不散涟漪、没有光影，只有亮和灭")
    func reducedMotion() {
        var h = Hand()
        h.glow.reducedMotion = true
        h.say(600, 100, seconds: 0.2)
        h.run(0.2, Hand.line(CGPoint(x: 100, y: 100), CGPoint(x: 600, y: 100)))
        #expect(h.last!.trail.isEmpty && h.last!.scale == 1)
        h.run(0.1)
        #expect(h.last!.ripples.isEmpty && h.last!.level > 0.99)
    }
}
