import Foundation
import Testing
@testable import AppUI

@Suite("左边那台小电脑")
struct StageTests {
    private func pose(_ gift: Gift, _ done: Double) -> StagePose { StagePose([gift: done], clock: 0) }

    @Test func 没给的时候什么都没醒() {
        let asleep = StagePose([:], clock: 3)
        #expect(asleep.beadLit == 0 && asleep.hearing == 0 && asleep.sweep == 0 && asleep.lids == 0 && asleep.sight == 0 && asleep.glow == 0)
        #expect(asleep.cursors.map(\.at) == [StagePose.asleep])
        #expect(asleep.cursors[0].tint == 0 && asleep.cursors[0].opacity == 0.55)
        #expect(asleep.ring == nil && asleep.burst == nil && asleep.micRipple == nil && asleep.glint == nil)
    }

    @Test func 给了以后正好是设计稿的样子() throws {
        let awake = StagePose(Dictionary(uniqueKeysWithValues: Gift.allCases.map { ($0, 1.0) }), clock: 0)
        #expect(awake.beadLit == 1 && awake.hearing == 1 && awake.lids == 1 && awake.defocus == 0 && awake.glow == 1)
        #expect(awake.beadTurn == 360 && awake.beadScale == 1 && awake.micScale == 1, "转完停正，大小也回来了")
        #expect(awake.cursors.count == 1)
        #expect(hypot(awake.cursors[0].at.x - StagePose.landed.x, awake.cursors[0].at.y - StagePose.landed.y) < 0.001)
        #expect(awake.cursors[0].tint == 1 && awake.cursors[0].opacity == 1 && abs(awake.cursors[0].tilt) < 0.001 && abs(awake.cursors[0].scale - 1) < 0.001)
        let ring = try #require(awake.ring)
        #expect(abs(ring.radius - 33) < 0.001 && abs(ring.opacity - 0.55) < 0.001)
        #expect(awake.button < 0.001 && awake.glint == nil && awake.burst == nil && awake.micRipple == nil, "只闪一下的都过去了")
    }

    /// 一格一格走，相邻两格不许跳：一秒 120 格的屏上也看不出断。
    @Test(arguments: Gift.allCases) func 从头到尾没有跳(_ gift: Gift) {
        let frames = Int(StagePose.seconds(gift) * 120)
        var last = pose(gift, 0)
        for n in 1...frames {
            let now = pose(gift, Double(n) / Double(frames))
            func near(_ what: String, _ a: Double, _ b: Double, _ most: Double) { #expect(abs(a - b) <= most, "\(what) 在第 \(n) 格跳了 \(a - b)") }
            near("光珠的亮", last.beadLit, now.beadLit, 0.05)
            near("光珠的转", last.beadTurn, now.beadTurn, 9)
            near("光珠的大小", last.beadScale, now.beadScale, 0.01)
            near("麦克风", last.hearing, now.hearing, 0.05)
            near("外圈", last.sweep, now.sweep, 0.05)
            near("麦克风的大小", last.micScale, now.micScale, 0.01)
            near("眼皮", last.lids, now.lids, 0.05)
            near("对焦", last.defocus, now.defocus, 0.05)
            near("按钮", last.button, now.button, 0.12)
            near("亮边", last.glow, now.glow, 0.05)
            near("鼠标横着", last.cursors[0].at.x, now.cursors[0].at.x, 6)
            near("鼠标竖着", last.cursors[0].at.y, now.cursors[0].at.y, 6)
            near("鼠标的大小", last.cursors[0].scale, now.cursors[0].scale, 0.03)
            near("按钮边的圈", last.ring?.opacity ?? 0, now.ring?.opacity ?? 0, 0.13)
            // 荡开的那几圈一出来就是最浓的，不看它的头一格
            if let a = last.burst, let b = now.burst { near("荡开的圈", a.radius, b.radius, 6) }
            last = now
        }
    }

    @Test func 声音多大外圈就多长() {
        func sweep(_ level: Double?) -> Double { StagePose([.hear: 1], clock: 0, level: level).sweep }
        #expect(sweep(0) < sweep(0.3) && sweep(0.3) < sweep(1))
        #expect(sweep(0) > 0, "静着也留一点，看得出它开着")
        #expect(sweep(9) == sweep(1) && sweep(1) < 1)
        #expect(sweep(nil) == 0.62, "没在量的时候画设计稿那么长")
    }

    @Test func 少动画的时候只有淡入淡出() {
        for done in [0.2, 0.5, 0.8] {
            let pose = StagePose([.think: done, .see: done, .act: done], clock: 1, calm: true)
            #expect(pose.beadTurn == 0 && pose.beadScale == 1 && pose.lids == 1 && pose.glint == nil && pose.burst == nil)
            #expect(pose.cursors.allSatisfy { $0.at == StagePose.asleep || $0.at == StagePose.landed }, "鼠标不飞")
        }
    }

    @Test func 半路改主意从当时的地方接着走() {
        var run = StageRun([.think])
        #expect(run.progress(.think, at: 0) == 1 && run.progress(.see, at: 0) == 0)
        run.aim([.think, .see], at: 10)
        let whole = StagePose.seconds(.see), half = 10 + whole / 2
        #expect(abs(run.progress(.see, at: half) - 0.5) < 0.001)
        #expect(abs(run.remaining(at: half) - whole / 2) < 0.001)
        run.aim([.think], at: half)
        #expect(abs(run.progress(.see, at: half) - 0.5) < 0.001, "收回的那一刻不跳")
        #expect(abs(run.progress(.see, at: half + whole / 4) - 0.25) < 0.001)
        #expect(run.progress(.see, at: half + whole) == 0)
        #expect(run.progress(.think, at: half) == 1, "别的不受影响")
        #expect(run.remaining(at: half + whole) == 0)
        let before = run
        run.aim([.think], at: 99)
        #expect(run == before, "没变就不重新开始")
    }
}
