// 问权限的短命进程：用脚本冒充它，不碰这台电脑的授权。
import Darwin
import Foundation
import Testing
@testable import HammockDriver

private func script(_ body: String) throws -> String {
    let path = FileManager.default.temporaryDirectory.appendingPathComponent("probe-\(UUID().uuidString)").path
    try Data("#!/bin/sh\n\(body)\n".utf8).write(to: URL(fileURLWithPath: path))
    try FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: path)
    return path
}

private let granted = #"{"accessibility":true,"control":"some","screenRecording":true}"#

@Test(arguments: [(PermissionProbe.Question.everything, "--permission-probe"), (.screenRecording, "--screen-permission-probe")])
func theProbeIsStartedWithOnlyItsQuestionAndItsAnswerIsRead(question: PermissionProbe.Question, flag: String) async throws {
    // 带了别的参数，或者标准输入不是空的，就答不出来。
    let path = try script(#"[ "$#$1" = "1\#(flag)" ] && ! read line && echo '\#(granted)'"#)
    defer { unlink(path) }
    #expect(await PermissionProbe.run(path, question, timeout: 10) == PermissionAnswer(accessibility: true, control: .some, screenRecording: true))
}

@Test(arguments: ["", "echo no", "echo '{}'", #"echo '{"accessibility":true,"control":"most","screenRecording":true}'"#, "exit 3"])
func anAnswerThatIsNotUnderstoodIsNoAnswer(body: String) async throws {
    let path = try script(body)
    defer { unlink(path) }
    #expect(await PermissionProbe.run(path, .everything, timeout: 10) == nil)
    #expect(await PermissionProbe.run("/nonexistent/probe", .everything, timeout: 10) == nil)
}

@Test func aProbeThatNeverAnswersIsKilledInTime() async throws {
    let path = try script("echo $$ > \"$0.pid\"; exec sleep 60")
    defer { unlink(path); unlink(path + ".pid") }
    let started = ContinuousClock.now
    #expect(await PermissionProbe.run(path, .everything, timeout: 3) == nil)
    #expect(ContinuousClock.now - started < .seconds(20))
    let pid = try #require(Int32(String(contentsOfFile: path + ".pid", encoding: .utf8).trimmingCharacters(in: .whitespacesAndNewlines)))
    #expect(kill(pid, 0) != 0 && errno == ESRCH)
}

/// 控制电脑只听沿用身份的那个；录屏两个有一个说有就算有。
@Test func theTwoProbesAnswerWhatEachOfThemCanSee() {
    func answer(_ accessibility: Bool, _ control: ControlAccess, _ screen: Bool) -> PermissionAnswer { .init(accessibility: accessibility, control: control, screenRecording: screen) }
    #expect(PermissionProbe.combine(answer(true, .all, false), screen: answer(false, .none, true)) == answer(true, .all, true))
    #expect(PermissionProbe.combine(answer(false, .none, true), screen: answer(false, .none, false)) == answer(false, .none, true))
    #expect(PermissionProbe.combine(answer(true, .some, false), screen: nil) == answer(true, .some, false))
    #expect(PermissionProbe.combine(nil, screen: answer(false, .none, true)) == nil)
}

/// 放在系统看着的文件夹里时不能让它自己负责：它会卡在加载自己那一步，等人回答能不能读这个文件夹。
@Test func aProbeInAGuardedFolderKeepsItsParentIdentity() {
    let home = "/Users/someone"
    for path in ["Desktop/a", "Documents/x/a", "Downloads/a", "Library/Mobile Documents/a", "Library/CloudStorage/a"] {
        #expect(PermissionProbe.isGuarded("\(home)/\(path)", home: home))
    }
    #expect(PermissionProbe.isGuarded("/Volumes/Disk/a", home: home))
    for path in ["/Applications/A.app/a", "\(home)/Applications/a", "\(home)/Library/Application Support/a", "/Users/other/Desktop/a", "\(home)/Desktopish/a"] {
        #expect(!PermissionProbe.isGuarded(path, home: home), "\(path)")
    }
}
