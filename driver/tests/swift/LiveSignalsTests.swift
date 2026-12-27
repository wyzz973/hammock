// 两次 Esc 急停的纯逻辑、helper 自己发的事件上的标签、事件时间的换算。不往桌面上发东西。
import CoreGraphics
import Darwin
import Foundation
import Testing
@testable import HammockDriver

private let ms: UInt64 = 1_000_000

extension Trait where Self == ConditionTrait {
    /// 写明来源的键鼠事件要向窗口服务器要。没有它的机器上（没人登录进桌面）一要就卡住，不报错也不回来。
    static var needsDesktop: Self { .enabled(if: CGSessionCopyCurrentDictionary() != nil, "没有桌面，要不到键鼠事件的来源") }
}

@Test func twoEscapesWithinOneSecondStopOnceAndThenStartOver() {
    var chord = EscapeChord()
    do { let result = chord.press(at: 0); #expect(!result) }
    do { let result = chord.press(at: 900 * ms); #expect(result) }
    do { let result = chord.press(at: 950 * ms); #expect(!result) }
    do { let result = chord.press(at: 2_000 * ms); #expect(!result) }
    do { let result = chord.press(at: 3_000 * ms); #expect(result) }
    chord.reset()
    do { let result = chord.press(at: 3_100 * ms); #expect(!result) }
}

@Test func onlyAnEscapePressedByAPersonCounts() {
    let own: Int32 = 500
    func escape(_ sample: InputSample) -> Bool { sample.isEscape(ownPID: own) }
    // helper 的标签，或事件源就是本进程：一律不算人。
    #expect(!escape(InputSample(type: .keyDown, keyCode: 53, userData: AgentInputTag.value, sourcePID: 9, stateID: 1)))
    #expect(!escape(InputSample(type: .keyDown, keyCode: 53, sourcePID: Int64(own), stateID: 1)))
    // 物理 Esc（HID 状态）算一次按下；合成的、自动重复的不算，别的键也不算。
    #expect(escape(InputSample(type: .keyDown, keyCode: 53, sourcePID: 9, stateID: 1)))
    #expect(!escape(InputSample(type: .keyDown, keyCode: 53, sourcePID: 9, stateID: 0)))
    #expect(!escape(InputSample(type: .keyDown, keyCode: 53, autorepeat: true, sourcePID: 9, stateID: 1)))
    #expect(!escape(InputSample(type: .keyUp, keyCode: 53, sourcePID: 9, stateID: 1)))
    #expect(!escape(InputSample(type: .keyDown, keyCode: 36, sourcePID: 9, stateID: 1)))
    // 没有事件源进程的事件也是系统输入；别的进程合成、状态号为私有（-1）的不是。
    #expect(escape(InputSample(type: .keyDown, keyCode: 53, sourcePID: 0, stateID: 0)))
    #expect(!escape(InputSample(type: .keyDown, keyCode: 53, sourcePID: 9, stateID: -1)))
}

@Test(.needsDesktop) func inputSampleReadsTheKeyAndWhereItCameFrom() throws {
    let key = try #require(CGEvent(keyboardEventSource: CGEventSource(stateID: .hidSystemState), virtualKey: 53, keyDown: true))
    let sample = InputSample(key, type: .keyDown)
    #expect(sample.keyCode == 53 && !sample.autorepeat && sample.stateID == 1)
}

@Test(.needsDesktop) func everyAgentEventCarriesTheTag() throws {
    let source = try CGEventSource.agentInput()
    let key = try #require(CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: true))
    #expect(key.getIntegerValueField(.eventSourceUserData) == AgentInputTag.value)
    #expect(AgentInputTag.isAgent(key))
    // 系统输入通道在发出前补打标签，包括不是用 helper 事件源创建的事件。
    var delivered: [Int64] = []
    let events = SystemInputEvents(deliver: { delivered.append($0.getIntegerValueField(.eventSourceUserData)) })
    let plain = try #require(CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: true))
    events.post(plain)
    #expect(delivered == [AgentInputTag.value])
    let human = try #require(CGEvent(keyboardEventSource: CGEventSource(stateID: .hidSystemState), virtualKey: 0, keyDown: true))
    #expect(!AgentInputTag.isAgent(userData: human.getIntegerValueField(.eventSourceUserData), sourcePID: 1))
}

@Test func eventTimestampsAreReadAsNanosecondsOrMachUnitsWhicheverIsCurrent() {
    let now: UInt64 = 1_000_000_000_000
    #expect(EventClock.uptimeNanoseconds(fromEventTimestamp: now - 5 * ms, now: now, timebase: (125, 3)) == now - 5 * ms)
    let mach = (now - 7 * ms) * 3 / 125
    let converted = EventClock.uptimeNanoseconds(fromEventTimestamp: mach, now: now, timebase: (125, 3))
    #expect(converted.map { $0 > now - 8 * ms && $0 <= now - 7 * ms } == true)
    #expect(EventClock.uptimeNanoseconds(fromEventTimestamp: 0, now: now) == nil)
    #expect(EventClock.uptimeNanoseconds(fromEventTimestamp: 5, now: now, timebase: (1, 1)) == nil)
}
