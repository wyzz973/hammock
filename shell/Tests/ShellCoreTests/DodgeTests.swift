import CoreGraphics
import Testing
@testable import ShellCore

// 胶囊给它自己要点的地方让路：它动的是真鼠标，点到胶囊下面的按钮时不能点在胶囊上。

private let screen = CGRect(x: 0, y: 0, width: 1440, height: 900)
/// 屏幕上边正中的小胶囊。
private let capsule = CGRect(x: 668, y: 40, width: 104, height: 44)

private func dodge(_ areas: [CGRect], parts: [CGRect] = [capsule], on screen: CGRect = screen) -> CapsuleDodge.Plan {
    var d = CapsuleDodge()
    for a in areas { d.aim(a, at: 10) }
    return d.update(parts: parts, screen: screen, at: 10)
}

private func gap(_ a: CGRect, _ b: CGRect) -> CGFloat {
    hypot(max(a.minX - b.maxX, 0, b.minX - a.maxX), max(a.minY - b.maxY, 0, b.minY - a.maxY))
}

@Suite("胶囊让路")
struct DodgeTests {
    @Test("离得够远就不动；不到 16 点就让")
    func threshold() {
        #expect(dodge([CGRect(x: 720, y: 101, width: 0, height: 0)]) == CapsuleDodge.Plan())
        #expect(dodge([CGRect(x: 720, y: 99, width: 0, height: 0)]).shift != 0)
        #expect(dodge([CGRect(x: 300, y: 60, width: 80, height: 24)]) == CapsuleDodge.Plan())
    }

    @Test("哪边近去哪边：目标在偏右就往左，偏左就往右；让开以后离它 24 点，不贴着")
    func nearerSide() {
        let right = CGRect(x: 740, y: 50, width: 60, height: 24), left = CGRect(x: 640, y: 50, width: 60, height: 24)
        let a = dodge([right]), b = dodge([left])
        #expect(a.shift < 0 && b.shift > 0 && !a.faded && !b.faded)
        #expect(gap(capsule.offsetBy(dx: a.shift, dy: 0), right) == 24)
        #expect(gap(capsule.offsetBy(dx: b.shift, dy: 0), left) == 24)
    }

    @Test("字幕跟着走：字幕挡住了，胶囊也一起让；两块都不能压着它")
    func captionToo() {
        let bubble = CGRect(x: 440, y: 92, width: 560, height: 78)
        let target = CGRect(x: 900, y: 120, width: 60, height: 20)
        let plan = dodge([target], parts: [capsule, bubble])
        #expect(plan.shift < 0 && !plan.faded)
        #expect([capsule, bubble].allSatisfy { gap($0.offsetBy(dx: plan.shift, dy: 0), target) >= 16 })
    }

    @Test("屏幕边上没地方就去另一边；两边都没地方就留在原处变淡")
    func noRoom() {
        let corner = CGRect(x: 60, y: 40, width: 104, height: 44)
        let near = CGRect(x: 60, y: 50, width: 40, height: 20)
        #expect(dodge([near], parts: [corner]).shift > 0)
        let bar = CGRect(x: 90, y: 60, width: 1260, height: 30)
        #expect(dodge([bar]) == CapsuleDodge.Plan(shift: 0, faded: true))
    }

    @Test("挪开以后不出这块屏幕，副屏也一样")
    func staysOnScreen() {
        let second = CGRect(x: 1440, y: -200, width: 1000, height: 700)
        let here = CGRect(x: 1890, y: -160, width: 104, height: 44)
        for x in stride(from: 1440.0, to: 2440, by: 35) {
            let plan = dodge([CGRect(x: x, y: -150, width: 300, height: 24)], parts: [here], on: second)
            let moved = here.offsetBy(dx: plan.shift, dy: 0)
            #expect(plan.faded || moved.minX >= second.minX + 8 && moved.maxX <= second.maxX - 8)
        }
    }

    @Test("1.2 秒没有新的落在那一带就回来；中间又来一次就重新算")
    func comesBack() {
        var d = CapsuleDodge()
        let target = CGRect(x: 720, y: 60, width: 0, height: 0)
        d.aim(target, at: 10)
        #expect(d.update(parts: [capsule], screen: screen, at: 10).shift != 0)
        #expect(d.nextCheck == 11.2)
        d.aim(target, at: 11)
        #expect(d.update(parts: [capsule], screen: screen, at: 11.5).shift != 0)
        d.aim(CGRect(x: 200, y: 700, width: 0, height: 0), at: 12)
        #expect(d.update(parts: [capsule], screen: screen, at: 12.1).shift != 0, "落在别处的不算，但也不提前回来")
        #expect(d.update(parts: [capsule], screen: screen, at: 12.3) == CapsuleDodge.Plan())
    }

    @Test("让开之后它又点到新的位置：再让一次；没碍着就待在原地，不来回跳")
    func again() {
        var d = CapsuleDodge()
        d.aim(CGRect(x: 740, y: 50, width: 60, height: 24), at: 10)
        let first = d.update(parts: [capsule], screen: screen, at: 10)
        d.aim(CGRect(x: 760, y: 50, width: 20, height: 24), at: 10.4)
        #expect(d.update(parts: [capsule], screen: screen, at: 10.4) == first)
        d.aim(CGRect(x: 600, y: 50, width: 40, height: 24), at: 10.8)
        let second = d.update(parts: [capsule], screen: screen, at: 10.8)
        #expect(second != first && !second.faded)
        let moved = capsule.offsetBy(dx: second.shift, dy: 0)
        #expect(gap(moved, CGRect(x: 600, y: 50, width: 40, height: 24)) >= 16 && gap(moved, CGRect(x: 740, y: 50, width: 60, height: 24)) >= 16)
    }

    @Test("它停手了就不再变淡，让你点得到；出了要你回答的卡片，立刻回原处")
    func handsOff() {
        var d = CapsuleDodge()
        d.aim(CGRect(x: 90, y: 60, width: 1260, height: 30), at: 10)
        #expect(d.update(parts: [capsule], screen: screen, at: 10).faded)
        d.handsOff()
        #expect(!d.update(parts: [capsule], screen: screen, at: 10.1).faded)
        d.aim(CGRect(x: 740, y: 50, width: 60, height: 24), at: 10.2)
        #expect(d.update(parts: [capsule], screen: screen, at: 10.2) != CapsuleDodge.Plan())
        d.clear()
        #expect(d.update(parts: [capsule], screen: screen, at: 10.2) == CapsuleDodge.Plan() && d.nextCheck == nil)
    }

    @Test("要点的是一整块控件就看整块；点在一大片里（网页、文档）只看点下去的那儿")
    func area() {
        let button = RealPointer(point: CGPoint(x: 50, y: 60), gesture: .click, seconds: 0.1, rect: CGRect(x: 10, y: 50, width: 80, height: 20))
        #expect(button.area == CGRect(x: 10, y: 50, width: 80, height: 20))
        let page = RealPointer(point: CGPoint(x: 500, y: 500), gesture: .click, seconds: 0.1, rect: CGRect(x: 0, y: 80, width: 1400, height: 800))
        #expect(page.area == CGRect(x: 500, y: 500, width: 0, height: 0))
        #expect(RealPointer(point: CGPoint(x: 5, y: 6), gesture: .click, seconds: 0).area == CGRect(x: 5, y: 6, width: 0, height: 0))
    }
}

@Suite("鼠标归谁动")
struct MouseOwnerTests {
    @Test("它动的 0.3 秒里都算它在动；人一动就是人的")
    func takeover() {
        var o = MouseOwner()
        #expect(!o.agentIsMoving(at: 5))
        o.moved(byAgent: true, at: 5)
        #expect(o.agentIsMoving(at: 5.29) && !o.agentIsMoving(at: 5.31))
        o.moved(byAgent: false, at: 5.35)
        #expect(!o.agentIsMoving(at: 5.35))
        o.moved(byAgent: true, at: 6)
        o.moved(byAgent: false, at: 6.05)
        #expect(!o.agentIsMoving(at: 6.06))
    }

    @Test("带标签的才是它；别的进程合成的移动照旧算人的")
    func tag() {
        #expect(InputOriginRule.isAgent(userData: InputOriginRule.agentInputTag))
        #expect(!InputOriginRule.isAgent(userData: 0) && !InputOriginRule.isAgent(userData: 7))
    }
}

@Suite("滑过去")
struct GlideSpringTests {
    @Test("不冲过头，0.35 秒内到；步子大小不影响走到哪")
    func settles() {
        var fine = GlideSpring(response: 0.28), coarse = fine
        fine.target = 200
        coarse.target = 200
        var peak = 0.0
        for _ in 0..<70 { fine.step(0.35 / 70); peak = max(peak, fine.value) }
        for _ in 0..<7 { coarse.step(0.05) }
        #expect(peak <= 200.001 && fine.value > 197)
        #expect(abs(fine.value - coarse.value) < 0.01)
    }

    @Test("半路改去处：速度接得上，不顿")
    func retarget() {
        var s = GlideSpring(response: 0.28)
        s.target = 200
        for _ in 0..<5 { s.step(0.01) }
        let v = s.velocity
        s.target = -50
        s.step(0.001)
        #expect(v > 0 && s.velocity > 0 && abs(s.velocity - v) < v * 0.2)
        for _ in 0..<100 { s.step(0.01) }
        #expect(s.isSettled && s.value == -50)
    }
}
