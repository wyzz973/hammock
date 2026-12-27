// 整块屏那一组方法的通道：互不排队，键鼠按先后，停止、取消、断线马上打断。干活的都是假的，不碰屏幕和键鼠。
import CoreGraphics
import Foundation
import Testing
@testable import HammockDriver

private final class Outbox: ScreenEventSink, @unchecked Sendable {
    private let condition = NSCondition()
    private var frames: [JSONValue] = []
    /// 超过这么多字节的写不出去，和真的一样。
    var limit = Int.max

    func send(_ event: JSONValue, done: @escaping @Sendable (Bool) -> Void) {
        let size = (try? JSONEncoder().encode(event).count) ?? 0
        guard size <= limit else { return done(false) }
        condition.lock()
        frames.append(event)
        condition.broadcast()
        condition.unlock()
        done(true)
    }

    func reply(_ id: String, within seconds: Double = 5) -> JSONValue? {
        let deadline = Date(timeIntervalSinceNow: seconds)
        condition.lock()
        defer { condition.unlock() }
        while true {
            if let frame = frames.first(where: { $0["id"] == .string(id) }) { return frame }
            if !condition.wait(until: deadline) { return nil }
        }
    }

    var ids: [String] {
        condition.lock()
        defer { condition.unlock() }
        return frames.compactMap { $0["id"].string }
    }
}

private final class Journal: @unchecked Sendable {
    private let lock = NSLock()
    private var values: [String] = []
    func note(_ value: String) { lock.withLock { values.append(value) } }
    var all: [String] { lock.withLock { values } }
}

private final class Rig: @unchecked Sendable {
    let outbox = Outbox()
    let held = HeldInputs()
    let latch = CancellationLatch()
    let sequencer = FrameSequencer()
    let connection = UUID()
    let journal = Journal()
    let stopper: ConnectionStopper
    private(set) var lane: ScreenLane!
    private let hands = DispatchQueue(label: "test.hands")
    private let reads = DispatchQueue(label: "test.reads", attributes: .concurrent)

    init() {
        stopper = ConnectionStopper(connectionID: connection, latch: latch, sequencer: sequencer, active: ActiveRequestBox(), held: held) { _, _ in }
        let journal = self.journal, held = self.held
        lane = ScreenLane(connectionID: connection, stopper: stopper, sink: outbox, routes: [
            // 等画面：一直睡到被叫醒，或者睡够了。
            "lookScreen": .init(queue: reads) { params, ticket in
                try ticket.sleep(until: EventClock.uptimeNanoseconds() + UInt64((try? params.number("timeoutMs")) ?? 0) * 1_000_000)
                return .object(["seq": .number(1), "data": .string(String(repeating: "x", count: Int((try? params.number("after")) ?? 0)))])
            },
            // 键鼠：记下先后；收尾要一点时间。
            "screenInput": .init(queue: hands, operates: true) { params, ticket in
                held.beginFlight(ticket.connectionID)
                defer { held.endFlight(ticket.connectionID) }
                let name = try params.string("do")
                journal.note("begin \(name)")
                do { try ticket.sleep(until: EventClock.uptimeNanoseconds() + UInt64((try? params.number("durationMs")) ?? 0) * 1_000_000) } catch {
                    Thread.sleep(forTimeInterval: 0.03)
                    journal.note("released \(name)")
                    throw error
                }
                journal.note("end \(name)")
                return .object(["ok": .bool(true)])
            },
        ], started: { journal.note("operation") }, finished: { journal.note("over") })
    }

    @discardableResult
    func send(_ frame: String) -> Bool { lane.accept(Data(frame.utf8), sequence: sequencer.next()) }
    @discardableResult
    func call(_ id: String, _ method: String, _ params: String = "{}") -> Bool { send(#"{"id":"\#(id)","method":"\#(method)","params":\#(params)}"#) }

    /// 等到真的在做了再往下走。
    func wait(for entry: String) {
        let deadline = Date(timeIntervalSinceNow: 5)
        while !journal.all.contains(entry), Date() < deadline { Thread.sleep(forTimeInterval: 0.002) }
    }
}

private func milliseconds(since start: UInt64) -> Double { Double(EventClock.uptimeNanoseconds() - start) / 1_000_000 }

@Test func aSlowLookDoesNotHoldBackInputOrOtherLooks() {
    let rig = Rig()
    #expect(rig.call("slow", "lookScreen", #"{"timeoutMs":60000}"#))
    #expect(rig.call("input", "screenInput", #"{"do":"click"}"#))
    #expect(rig.call("quick", "lookScreen"))
    #expect(rig.outbox.reply("input")?["result"]["ok"] == .bool(true))
    #expect(rig.outbox.reply("quick")?["result"]["seq"].number == 1)
    #expect(!rig.outbox.ids.contains("slow") && rig.lane.inFlight == 1)
    rig.lane.disconnect()
}

@Test func inputsRunInTheOrderTheyArrived() {
    let rig = Rig()
    for (index, name) in ["move", "click", "drag", "type"].enumerated() { rig.call("\(index)", "screenInput", #"{"do":"\#(name)","durationMs":\#(20 - index * 5)}"#) }
    #expect(rig.outbox.reply("3") != nil)
    #expect(rig.journal.all.filter { $0.hasPrefix("begin") || $0.hasPrefix("end") } == ["move", "click", "drag", "type"].flatMap { ["begin \($0)", "end \($0)"] })
    #expect(rig.journal.all.filter { $0 == "operation" }.count == 4 && rig.journal.all.filter { $0 == "over" }.count == 4)
}

@Test func otherMethodsAreLeftToTheOldPath() {
    let rig = Rig()
    #expect(!rig.call("1", "permissionStatus", "{}"))
    #expect(!rig.call("2", "requestPermission", #"{"instruction":"\"lookScreen\""}"#))
    #expect(!rig.send(#"{"type":"cancel","id":"unknown"}"#))
    #expect(!rig.send(#"{"type":"dispatch","id":"x"}"#))
    #expect(!rig.send("not json"))
    #expect(rig.outbox.ids.isEmpty && rig.lane.inFlight == 0)
}

@Test func anOutOfBandStopInterruptsEverythingAndListsIt() {
    let rig = Rig()
    rig.call("look", "lookScreen", #"{"timeoutMs":60000}"#)
    rig.call("drag", "screenInput", #"{"do":"drag","durationMs":10000}"#)
    rig.call("queued", "screenInput", #"{"do":"click"}"#)
    rig.wait(for: "begin drag")
    let start = EventClock.uptimeNanoseconds()
    let report = rig.stopper.stop(through: rig.sequencer.next())
    // 停止等到拖动收完尾才算完。
    #expect(rig.journal.all.contains("released drag") && report.inputQuiet)
    #expect(report.cancelled == ["look", "drag", "queued"])
    for id in ["look", "drag", "queued"] { #expect(rig.outbox.reply(id)?["error"]["code"] == .string("NATIVE_STOPPED"), "\(id)") }
    #expect(milliseconds(since: start) < 2000)
    // 排着队的那个从来没做过；停过之后的照常做。
    #expect(!rig.journal.all.contains("begin click"))
    rig.call("next", "screenInput", #"{"do":"move"}"#)
    #expect(rig.outbox.reply("next")?["result"]["ok"] == .bool(true))
    // 一个请求只回一次：队伍后来轮到它，也不再回。
    #expect(rig.outbox.ids.filter { $0 == "queued" }.count == 1)
}

@Test func aFrameReadBeforeTheStopIsNotStartedAfterIt() {
    let rig = Rig()
    let early = rig.sequencer.next()
    _ = rig.stopper.stop(through: rig.sequencer.next())
    #expect(rig.lane.accept(Data(#"{"id":"late","method":"screenInput","params":{"do":"click"}}"#.utf8), sequence: early))
    #expect(rig.outbox.reply("late")?["error"]["code"] == .string("NATIVE_STOPPED"))
    #expect(!rig.journal.all.contains("begin click"))
    // 停止之后才到的照常做：那次停止处理得再晚，也碰不到它。
    let stop = rig.sequencer.next()
    rig.call("next", "screenInput", #"{"do":"move","durationMs":10000}"#)
    rig.wait(for: "begin move")
    #expect(rig.stopper.stop(through: stop).cancelled.isEmpty && !rig.outbox.ids.contains("next"))
    rig.lane.disconnect()
}

@Test func cancellingOneRequestLeavesTheOthersAlone() {
    let rig = Rig()
    rig.call("a", "screenInput", #"{"do":"move","durationMs":10000}"#)
    rig.call("b", "screenInput", #"{"do":"click"}"#)
    rig.call("c", "screenInput", #"{"do":"type"}"#)
    rig.wait(for: "begin move")
    // 还排着队的，马上回，不用等前面那个走完。
    #expect(rig.send(#"{"type":"cancel","id":"b"}"#))
    #expect(rig.outbox.reply("b")?["error"]["code"] == .string("NATIVE_CANCELLED"))
    #expect(!rig.outbox.ids.contains("a"))
    // 正在做的，松开了才回。
    #expect(rig.send(#"{"type":"cancel","id":"a"}"#))
    #expect(rig.outbox.reply("a")?["error"]["code"] == .string("NATIVE_CANCELLED"))
    #expect(rig.journal.all.contains("released move") && !rig.journal.all.contains("begin click"))
    #expect(rig.outbox.reply("c")?["result"]["ok"] == .bool(true))
    // 回过的再取消，不归这边管了。
    #expect(!rig.send(#"{"type":"cancel","id":"a"}"#))
}

@Test func disconnectingInterruptsWhatIsInFlight() {
    let rig = Rig()
    rig.call("drag", "screenInput", #"{"do":"drag","durationMs":10000}"#)
    rig.wait(for: "begin drag")
    rig.lane.disconnect()
    #expect(rig.held.waitForFlights(rig.connection, timeout: 2))
    #expect(rig.journal.all.contains("released drag"))
    #expect(rig.outbox.reply("drag")?["error"]["code"] == .string("NATIVE_CANCELLED"))
    rig.call("after", "screenInput", #"{"do":"click"}"#)
    #expect(rig.outbox.reply("after")?["error"] != .null && !rig.journal.all.contains("begin click"))
}

@Test func badRequestsAreAnsweredWithoutTouchingTheOldPath() {
    let rig = Rig()
    #expect(rig.call("1", "screenInput", #"{"do":"fly"}"#))
    #expect(rig.outbox.reply("1")?["error"]["code"] == .string("INVALID_ARGUMENT"))
    #expect(rig.send(#"{"id":"2","method":"lookScreen"}"#))
    #expect(rig.outbox.reply("2")?["error"]["code"] == .string("INVALID_REQUEST"))
    #expect(rig.call("3", "raiseWindow", #"{"windowId":"4"}"#))
    #expect(rig.outbox.reply("3")?["error"]["code"] == .string("UNSUPPORTED"))
    rig.call("4", "lookScreen", #"{"timeoutMs":60000}"#)
    rig.call("4", "lookScreen")
    #expect(rig.outbox.reply("4")?["error"]["code"] == .string("INVALID_REQUEST"))
    rig.lane.disconnect()
}

@Test func aReplyThatIsTooLargeSaysSo() {
    let rig = Rig()
    rig.outbox.limit = 1000
    rig.call("big", "lookScreen", #"{"after":5000}"#)
    #expect(rig.outbox.reply("big")?["error"]["code"] == .string("NATIVE_RESPONSE_LIMIT"))
    #expect(rig.lane.inFlight == 0)
}

@Test func tooManyRequestsInFlightAreRefusedInsteadOfPilingUp() {
    let rig = Rig()
    // 都排在一个长动作后面：不占线程，只数在途的。
    for index in 0...ScreenLane.limit { rig.call("n\(index)", "screenInput", #"{"do":"move","durationMs":10000}"#) }
    #expect(rig.outbox.reply("n\(ScreenLane.limit)")?["error"]["code"] == .string("NATIVE_BUSY"))
    #expect(rig.lane.inFlight == ScreenLane.limit)
    rig.lane.disconnect()
    #expect(rig.outbox.reply("n0") != nil && rig.lane.inFlight == 0)
}

@Test func everyScreenMethodIsInTheProtocol() {
    #expect(ScreenLane.methods.isSubset(of: Set(NativeProtocol.fields.keys)))
}
