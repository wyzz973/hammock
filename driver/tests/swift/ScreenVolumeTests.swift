// 音量：读、调、加减、静音，和调不了的设备。旋钮是假的，不动用户的音量。
import Foundation
import Testing
@testable import HammockDriver

private final class ToyKnob: @unchecked Sendable {
    var level = 0.5
    var muted: Bool? = false
    /// 设备自己的刻度；0 是想停哪儿停哪儿。
    var notches = 0.0
    /// 调了之后隔几次看才认账。
    var lag = 0
    var refuses = false
    private var pending: (level: Double, after: Int)?
    private(set) var log: [String] = []

    var knob: VolumeKnob {
        VolumeKnob(level: { [self] in
            if let waiting = pending {
                if waiting.after == 0 { level = waiting.level; pending = nil } else { pending = (waiting.level, waiting.after - 1) }
            }
            return level
        }, turn: { [self] target in
            log.append("调 \((target * 100).rounded() / 100)")
            if refuses { return false }
            let stop = notches > 0 ? (target * notches).rounded() / notches : target
            if lag > 0 { pending = (stop, lag) } else { level = stop }
            return true
        }, muted: { [self] in muted }, mute: { [self] silent in log.append(silent ? "静音" : "不静音"); muted = silent; return true })
    }
}

private func volume(_ toy: ToyKnob?, _ params: String = "{}", waited: @escaping @Sendable (Double) -> Void = { _ in }) throws -> [String: JSONValue] {
    let request = try NativeRequest(data: Data(#"{"id":"1","method":"systemVolume","params":\#(params)}"#.utf8))
    return try SystemVolume(knob: { toy?.knob }, pause: waited).perform(RequestParameters(request)).object ?? [:]
}

private func failure(_ toy: ToyKnob?, _ params: String) -> NativeFailure? {
    do { _ = try volume(toy, params); return nil } catch { return error as? NativeFailure }
}

@Test func readingTheVolumeChangesNothing() throws {
    let toy = ToyKnob()
    toy.muted = true
    #expect(try volume(toy) == ["volume": .number(0.5), "muted": .bool(true)])
    #expect(toy.log.isEmpty)
}

@Test func settingTheVolumeAlsoUnmutes() throws {
    let toy = ToyKnob()
    toy.muted = true
    #expect(try volume(toy, #"{"set":0.3}"#) == ["volume": .number(0.3), "muted": .bool(false)])
    #expect(toy.log == ["调 0.3", "不静音"])
    // 本来就没静音的不用再动它。
    #expect(try volume(toy, #"{"set":0.4}"#)["volume"] == .number(0.4))
    #expect(toy.log.count == 3)
    // 明说要静音的，听他的。
    #expect(try volume(toy, #"{"set":0.6,"muted":true}"#) == ["volume": .number(0.6), "muted": .bool(true)])
}

@Test func stepsAddUpAndStopAtTheEnds() throws {
    let toy = ToyKnob()
    #expect(try volume(toy, #"{"step":0.1}"#)["volume"] == .number(0.6))
    #expect(try volume(toy, #"{"step":-0.25}"#)["volume"] == .number(0.35))
    #expect(try volume(toy, #"{"step":1}"#)["volume"] == .number(1))
    #expect(try volume(toy, #"{"step":-1}"#)["volume"] == .number(0))
    #expect(toy.log == ["调 0.6", "调 0.35", "调 1.0", "调 0.0"])
}

@Test func mutingKeepsTheVolume() throws {
    let toy = ToyKnob()
    #expect(try volume(toy, #"{"muted":true}"#) == ["volume": .number(0.5), "muted": .bool(true)])
    #expect(try volume(toy, #"{"muted":false}"#) == ["volume": .number(0.5), "muted": .bool(false)])
    #expect(toy.log == ["静音", "不静音"])
}

/// 报设备真正停在哪儿：有的只有十六格，蓝牙的要隔一会儿才认账。
@Test func theReplyIsWhereTheDeviceReallyStopped() throws {
    let toy = ToyKnob()
    toy.notches = 16
    #expect(try volume(toy, #"{"set":0.3}"#)["volume"] == .number(0.313))
    toy.notches = 0
    toy.lag = 4
    #expect(try volume(toy, #"{"set":0.9}"#)["volume"] == .number(0.9))
    // 一直不认账的也不干等。
    toy.lag = 1000
    let waits = Tally()
    #expect(try volume(toy, #"{"set":0.1}"#, waited: { waits.add($0) })["volume"] == .number(0.9))
    #expect(waits.sum == SystemVolume.settleMs)
}

private final class Tally: @unchecked Sendable {
    private(set) var sum = 0.0
    func add(_ value: Double) { sum += value }
}

@Test func devicesWithoutAKnobSaySo() throws {
    let none = failure(nil, #"{"set":0.3}"#)
    #expect(none?.code == "UNSUPPORTED" && none?.message == "这个输出设备调不了音量")
    #expect(failure(nil, "{}")?.code == "UNSUPPORTED")
    let toy = ToyKnob()
    toy.muted = nil
    #expect(failure(toy, #"{"muted":true}"#)?.code == "UNSUPPORTED")
    // 没有静音开关的，音量照样能调，读出来就是没静音。
    #expect(try volume(toy, #"{"set":0.2}"#) == ["volume": .number(0.2), "muted": .bool(false)])
    #expect(toy.log == ["调 0.2"])
    toy.refuses = true
    #expect(failure(toy, #"{"set":0.3}"#)?.code == "UNSUPPORTED")
}

/// 这台电脑现在的音量读得出来。只读，不调；没有输出设备的机器上什么都不查。
@Test func theVolumeOfThisMacCanBeRead() {
    guard let knob = VolumeKnob.system() else { return }
    #expect(knob.level().map { (0...1).contains($0) } == true)
}

@Test func volumesOutOfRangeAreRefused() {
    let toy = ToyKnob()
    for bad in [#"{"set":1.5}"#, #"{"set":-0.1}"#, #"{"step":2}"#, #"{"set":0.5,"step":0.1}"#, #"{"muted":"yes"}"#, #"{"set":"loud"}"#] { #expect(failure(toy, bad)?.code == "INVALID_ARGUMENT", "\(bad)") }
    #expect(toy.log.isEmpty)
}
