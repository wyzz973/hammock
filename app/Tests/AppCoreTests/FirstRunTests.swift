import Foundation
import Testing
@testable import AppCore

private typealias State = FirstRun.Record.State

/// docs/dev/product-contract.md 第 7 节那张表，一行一行照抄。
@Suite("打开以后先做什么")
struct OpeningTests {
    private struct Row: Sendable, CustomTestStringConvertible {
        var record: State?, again = false, place = Place.fine
        var opening: FirstRun.Opening, after: State?
        var testDescription: String { "记录 \(record.map { $0.rawValue } ?? "没有")\(again ? "、正重新走一遍" : "")，\(place)" }
    }

    private static let table = [
        Row(record: .finished, opening: .host, after: .finished),
        Row(record: .finished, again: true, opening: .again, after: .finished),
        Row(record: .started, opening: .onboarding(resume: true), after: .started),
        Row(record: nil, opening: .onboarding(resume: false), after: .started),
    ]
    /// 放的地方：放在临时的地方，哪一行都是先请他挪走，什么也不记；只是“建议挪一下”的，照上面那张表。
    private static let rows = [Place.fine, .better, .mustMove(.translocated), .mustMove(.diskImage)].flatMap { place in table.map { row in
        var row = row
        row.place = place
        if case .mustMove(let why) = place {
            (row.opening, row.after) = (.move(why), row.record)
        }
        return row
    } }

    @Test(arguments: rows)
    private func followsTheTable(row: Row) throws {
        let dir = TempDir(), store = FirstRun.Store(file: dir.file("a/first-run.json"))
        if let state = row.record { try store.write(FirstRun.Record(state: state, again: row.again)) }
        let opening = FirstRun.opening(store.read(), place: row.place)
        #expect(opening == row.opening && store.read()?.state == row.record, "只是定下来，还没动手")
        try FirstRun.begin(opening, store)
        #expect(store.read() == row.after.map { FirstRun.Record(state: $0, again: row.again) })
    }
}

@Suite("引导停在哪一步")
struct StepTests {
    private let all = FirstRun.Facts(model: true, agreed: true, voice: .dictation(.ready), permissions: Permissions(mic: .granted, control: .all, screenRecording: true))
    private func step(skipped: Set<FirstRun.Step> = [], _ change: (inout FirstRun.Facts) -> Void) -> FirstRun.Step {
        var facts = all
        change(&facts)
        return FirstRun.step(facts, skipped: skipped)
    }

    @Test func theOrderIsFixed() {
        #expect(FirstRun.order == [.bring, .think, .hear, .see, .act, .attempt])
        #expect(Set(FirstRun.order) == Set(FirstRun.Step.allCases))
    }

    @Test func withEverythingInPlaceItTriesASentence() { #expect(step { _ in } == .attempt) }

    /// 改名以前的设置还能带过来的，走到哪一步了都先问；说了不带，就当没有这回事。
    @Test func oldSettingsComeFirstUntilHeSaysNo() {
        #expect(step { $0.importable = true } == .bring)
        #expect(step { ($0.importable, $0.model) = (true, false) } == .bring)
        #expect(step(skipped: [.bring]) { ($0.importable, $0.model) = (true, false) } == .think)
        #expect(step(skipped: [.bring]) { $0.importable = true } == .attempt)
    }

    @Test func stopsAtWhateverIsMissing() {
        #expect(step { $0.model = false } == .think)
        #expect(step { $0.agreed = false } == .think, "有模型，但还没说清楚画面会发给谁")
        #expect(step { $0.permissions.mic = .notAsked } == .hear)
        #expect(step { $0.permissions.screenRecording = false } == .see)
        #expect(step { $0.permissions.control = .none } == .act)
        #expect(step { $0.permissions.control = .some } == .act, "只给了几个应用：点别的应用时，系统会悄悄把点击丢掉")
    }

    @Test func goesInOrderWhenSeveralAreMissing() {
        #expect(step { $0.permissions = Permissions(mic: .denied, control: .none, screenRecording: false) } == .hear)
        #expect(step { $0.permissions = Permissions(mic: .granted, control: .none, screenRecording: false) } == .see)
        #expect(step { $0 = FirstRun.Facts(model: false, agreed: false, voice: .off, permissions: Permissions(mic: .notAsked, control: .none, screenRecording: false)) } == .think)
    }

    @Test func whatHearingNeedsDependsOnHowYouTalkToIt() {
        #expect(step { $0.voice = .off; $0.permissions.mic = .denied } == .attempt, "选了只打字，就不用麦克风")
        #expect(step { $0.voice = .dictation(.missing) } == .hear, "麦克风给了，听写还没装")
        #expect(step { $0.voice = .dictation(.unsupported) } == .hear, "这台电脑用不了听写，得换一种")
        #expect(step { $0.voice = .live } == .attempt, "实时对话用不着自带的听写")
        for mic in [Permissions.Microphone.notAsked, .denied, .restricted] { #expect(step { $0.voice = .live; $0.permissions.mic = mic } == .hear) }
    }

    @Test func laterMeansLater() {
        #expect(step(skipped: [.hear]) { $0.permissions = Permissions(mic: .denied, control: .none, screenRecording: false) } == .see)
        #expect(step(skipped: [.hear, .see, .act]) { $0.permissions = Permissions(mic: .denied, control: .none, screenRecording: false) } == .attempt)
        #expect(step(skipped: [.think]) { $0.model = false } == .think, "没有基础模型，别的给了也没用，不能跳过")
    }

    /// 走完以后回头把哪样收回了，再算一遍就停在那一步。
    @Test func aPermissionTakenBackBringsItsStepBack() {
        #expect(step(skipped: [.see]) { $0.permissions.control = .none } == .act)
    }
}

@Suite("引导的记录")
struct FirstRunStoreTests {
    private let dir = TempDir()
    private var store: FirstRun.Store { FirstRun.Store(file: dir.file("a/b/first-run.json")) }

    @Test func writesWhatTheContractSays() throws {
        #expect(store.read() == nil)
        let record = FirstRun.Record(state: .started, skipped: [.act, .hear, .bring], consent: FirstRun.Record.Consent(at: Date(timeIntervalSince1970: 1_800_000_000)))
        try store.write(record)
        let json = try #require(try JSONSerialization.jsonObject(with: Data(contentsOf: store.file)) as? NSDictionary)
        #expect(json == ["version": 1, "state": "started", "skipped": ["import", "hear", "act"], "consent": ["at": "2027-01-15T08:00:00Z"]] as NSDictionary)
        #expect(store.read() == record)

        try store.write(FirstRun.Record(state: .finished, again: true))
        let walking = try #require(try JSONSerialization.jsonObject(with: Data(contentsOf: store.file)) as? NSDictionary)
        #expect(walking == ["version": 1, "state": "finished", "skipped": [], "again": true] as NSDictionary)
        #expect(store.read() == FirstRun.Record(state: .finished, again: true))
    }

    @Test func changingOneThingKeepsTheRest() throws {
        try store.write(FirstRun.Record(state: .started, skipped: [.see], consent: FirstRun.Record.Consent(at: Date(timeIntervalSince1970: 1_800_000_000))))
        try store.update { $0.state = .finished }
        #expect(store.read() == FirstRun.Record(state: .finished, skipped: [.see], consent: FirstRun.Record.Consent(at: Date(timeIntervalSince1970: 1_800_000_000))))
    }

    /// 读不懂的当作没走完，不能当成没有：那样会从头再来一遍。
    @Test(arguments: ["", "not json", "[]", #"{"version":1}"#, #"{"version":1,"state":"someday"}"#])
    func somethingUnreadableCountsAsUnfinished(text: String) throws {
        try FileManager.default.createDirectory(at: store.file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try Data(text.utf8).write(to: store.file)
        #expect(store.read() == FirstRun.Record(state: .started))
        #expect(FirstRun.opening(store.read(), place: .fine) == .onboarding(resume: true))
    }

    /// 别的版本写的：认得的照用，不认得的略过。
    @Test func toleratesWhatItDoesNotKnow() throws {
        try FileManager.default.createDirectory(at: store.file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try Data(#"{"version":2,"state":"finished","skipped":["hear","smell"],"consent":{"at":"昨天"},"again":"又一遍","extra":1}"#.utf8).write(to: store.file)
        #expect(store.read() == { var record = FirstRun.Record(state: .finished, skipped: [.hear]); record.version = 2; return record }())
    }
}
