// 屏幕流的出帧节奏（帧率上限、补帧、关键帧时机）和隐私暂停的状态变化。时间是假的纳秒数。
import Foundation
import Testing
@testable import HammockDriver

private let ms: UInt64 = 1_000_000

@Test func theFirstFrameIsAKeyframeAndKeyframesFollowTheInterval() {
    var pacer = ScreenFramePacer(fps: 5, keyframeIntervalMs: 2000, start: 0)
    var keyframes: [Int] = []
    for index in 0..<31 {
        let now = UInt64(index) * 200 * ms
        #expect(pacer.earliestEmit(at: now) == nil)
        if pacer.wantsKeyframe(at: now) {
            keyframes.append(index)
            pacer.producedKeyframe(at: now)
        }
        pacer.emitted(at: now)
    }
    #expect(keyframes == [0, 10, 20, 30])
}

@Test func jitteredFrameTimesStillGiveAKeyframeEveryTenFrames() {
    var pacer = ScreenFramePacer(fps: 5, keyframeIntervalMs: 2000, start: 0)
    var keyframes: [Int] = []
    var now: UInt64 = 0
    for index in 0..<31 {
        // 帧间隔在 198 和 200 毫秒之间摆动：第 10 帧比整 2 秒早到 10 毫秒，照样是关键帧。
        now += UInt64(index == 0 ? 0 : (index % 2 == 0 ? 198 : 200)) * ms
        if pacer.wantsKeyframe(at: now) {
            keyframes.append(index)
            pacer.producedKeyframe(at: now)
        }
        pacer.emitted(at: now)
    }
    #expect(keyframes == [0, 10, 20, 30])
}

@Test func framesArrivingTooEarlyWaitForTheFrameRateLimit() {
    var pacer = ScreenFramePacer(fps: 5, keyframeIntervalMs: 2000, start: 0)
    pacer.emitted(at: 1000 * ms)
    // 早到四分之一个帧间隔以内算按时。
    #expect(pacer.earliestEmit(at: 1160 * ms) == nil)
    #expect(pacer.earliestEmit(at: 1100 * ms) == 1150 * ms)
    #expect(pacer.earliestEmit(at: 1200 * ms) == nil)
}

@Test func aStillScreenIsRepeatedAtLeastOncePerSecond() {
    var pacer = ScreenFramePacer(fps: 5, keyframeIntervalMs: 2000, start: 0)
    #expect(!pacer.repeatDue(at: 999 * ms))
    #expect(pacer.repeatDue(at: 1000 * ms))
    pacer.emitted(at: 1000 * ms)
    #expect(!pacer.repeatDue(at: 1500 * ms))
    #expect(pacer.repeatDue(at: 2000 * ms))
    #expect(pacer.nextRepeat == 2000 * ms)
}

@Test func aRequestedKeyframeComesOnTheNextFrameAndOnlyOnce() {
    var pacer = ScreenFramePacer(fps: 5, keyframeIntervalMs: 10_000, start: 0)
    pacer.producedKeyframe(at: 0)
    pacer.emitted(at: 0)
    #expect(!pacer.wantsKeyframe(at: 200 * ms))
    pacer.requestKeyframe()
    #expect(pacer.wantsKeyframe(at: 200 * ms))
    pacer.producedKeyframe(at: 200 * ms)
    #expect(!pacer.wantsKeyframe(at: 400 * ms))
}

@Test func resumingAfterAPauseAsksForAKeyframeAndRestartsTheRepeatClock() {
    var pacer = ScreenFramePacer(fps: 5, keyframeIntervalMs: 10_000, start: 0)
    pacer.producedKeyframe(at: 0)
    pacer.emitted(at: 0)
    pacer.resumed(at: 5000 * ms)
    #expect(pacer.wantsKeyframe(at: 5000 * ms))
    // 暂停期间采到的画面不立刻补发：补帧从恢复的时刻重新计时。
    #expect(!pacer.repeatDue(at: 5500 * ms))
    #expect(pacer.repeatDue(at: 6000 * ms))
}

@Test func secureInputPausesTheStreamAndTakesPrecedenceOverTheAppRule() {
    var gate = ScreenPrivacyGate(pauseForBundleIDs: ["com.example.bank"])
    #expect(gate.needsFrontApplication)
    #expect(gate.update(secureInput: false, frontBundleID: "com.apple.TextEdit") == nil)
    #expect(!gate.paused)
    #expect(gate.update(secureInput: true, frontBundleID: "com.example.bank") == .paused(.secureInput))
    #expect(gate.update(secureInput: true, frontBundleID: "com.apple.TextEdit") == nil)
    // 密码输完了，但名单里的应用还在最前面：仍然暂停，原因换成 app。
    #expect(gate.update(secureInput: false, frontBundleID: "com.example.bank") == .paused(.app))
    #expect(gate.reason == .app)
    #expect(gate.update(secureInput: false, frontBundleID: nil) == .resumed)
    #expect(!gate.paused)
}

@Test func withoutAnAppListOnlySecureInputPauses() {
    var gate = ScreenPrivacyGate(pauseForBundleIDs: [])
    #expect(!gate.needsFrontApplication)
    #expect(gate.update(secureInput: false, frontBundleID: "com.example.bank") == nil)
    #expect(gate.update(secureInput: true, frontBundleID: nil) == .paused(.secureInput))
    #expect(gate.update(secureInput: false, frontBundleID: nil) == .resumed)
}
