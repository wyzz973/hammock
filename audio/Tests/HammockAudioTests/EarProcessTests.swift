import AudioCore
import Foundation
import Speech
import Testing

/// 这台机器上有没有能用的本机听写。只看，不触发下载。
private enum LocalModel {
    static func installed(_ id: String) async -> Bool {
        guard #available(macOS 26, *), SpeechTranscriber.isAvailable else { return false }
        return await SpeechTranscriber.installedLocales.contains { $0.identifier(.bcp47) == id }
    }

    /// 系统支持、但是没装模型的一门语言。
    static func missing() async -> String? {
        guard #available(macOS 26, *), SpeechTranscriber.isAvailable else { return nil }
        let have = await Set(SpeechTranscriber.installedLocales.map { $0.identifier(.bcp47) })
        return await SpeechTranscriber.supportedLocales.map { $0.identifier(.bcp47) }.first { !have.contains($0) }
    }
}

/// 用系统的合成声音造一句话（say -o 只写文件，不出声）。没有这个声音时返回 nil。
private func speech(_ text: String, in dir: URL) throws -> [Int16]? {
    let file = dir.appendingPathComponent("\(UUID().uuidString).wav")
    let p = Process()
    p.executableURL = URL(fileURLWithPath: "/usr/bin/say")
    p.arguments = ["-v", "Tingting", "-o", file.path, "--data-format=LEI16@16000", text]
    p.standardError = FileHandle.nullDevice
    try p.run()
    p.waitUntilExit()
    guard p.terminationStatus == 0, let data = try? Data(contentsOf: file), let audio = try? WAV.decode(data), audio.sampleRate == 16000 else { return nil }
    return PCM.int16s(audio.samples)
}

/// 本机听写的整进程测试：文件设备按真实时间跑，识别用系统真的模型。没装模型、没有中文声音的机器上自己跳过。
@Suite("整进程：本机听写（文件设备）", .serialized)
struct EarProcessTests {
    private static let ready: ConditionTrait = .enabled("这台机器没装 zh-CN 的听写模型") { await LocalModel.installed("zh-CN") }

    /// 安静、第一句、安静、第二句、安静，写成一个文件。返回第一句结束在第几毫秒。
    private func recording(_ first: String, _ second: String, in dir: URL) throws -> (file: URL, firstEnds: Int)? {
        guard let a = try speech(first, in: dir), let b = try speech(second, in: dir) else { return nil }
        let quiet = { (ms: Int) in [Int16](repeating: 0, count: ms * 16) }
        let head = quiet(800) + a
        let file = dir.appendingPathComponent("in.wav")
        try WAV.encode(head + quiet(1200) + b + quiet(800), sampleRate: 16000).write(to: file)
        return (file, head.count / 16)
    }

    /// 文件走到了第几毫秒：静音时没有声音帧，但音量照样每 1/30 秒报一次。
    private func position(_ h: HelperProcess) -> Int { h.of("level").count * 100 / 3 }

    private func finals(_ h: HelperProcess) -> [String] { h.of("heard").filter { $0.json["final"] as? Bool == true }.compactMap { $0.json["text"] as? String } }

    @Test(.timeLimit(.minutes(1))) func anUnknownLanguageIsUnavailableAndTheConversationGoesOn() throws {
        let h = try HelperProcess(arguments: ["--file-device"])
        h.start(ear: ("tlh-KX", 200))
        #expect(h.waitFor("status").first?.json["mic"] as? String == "ok", "\(h.diagnosis)")
        let ear = try #require(h.waitFor("ear", timeout: 15).first, "\(h.diagnosis)")
        #expect(ear.json["state"] as? String == "unavailable")
        #expect((ear.json["detail"] as? String)?.isEmpty == false)
        let before = h.of("audio").count
        #expect(h.wait { h.of("audio").count > before + 10 }, "收音照常")
        #expect(h.finish() == 0)
        #expect(h.of("ear").count == 1)
    }

    @Test(.timeLimit(.minutes(1)), .enabled("没有哪门语言是支持而没装的") { await LocalModel.missing() != nil })
    func aLanguageWithoutItsModelIsUnavailable() async throws {
        let id = try #require(await LocalModel.missing())
        let h = try HelperProcess(arguments: ["--file-device"])
        h.start(ear: (id, 200))
        let ear = try #require(h.waitFor("ear", timeout: 15).first, "\(h.diagnosis)")
        #expect(ear.json["state"] as? String == "unavailable")
        #expect((ear.json["detail"] as? String)?.contains("没有装") == true, "\(ear.json)")
        #expect(h.finish() == 0)
        #expect(await !LocalModel.installed(id), "没有替用户下载")
    }

    @Test(.timeLimit(.minutes(1)), ready) func hearsEachSentence() throws {
        let dir = try temporaryDirectory()
        defer { try? FileManager.default.removeItem(at: dir) }
        guard let (file, _) = try recording("往下滚一点。", "取消勾选。", in: dir) else { return }   // 没有中文声音
        let h = try HelperProcess(arguments: ["--input-file", file.path, "--stats"])
        h.start(ear: ("zh-CN", 200))
        #expect(h.wait(timeout: 20) { finals(h).count >= 2 }, "\(h.diagnosis)")
        let heard = h.of("heard")
        #expect(h.of("ear").first?.json["state"] as? String == "ok")
        #expect(finals(h).first?.contains("往下") == true, "\(finals(h))")
        #expect(finals(h).last?.contains("取消") == true, "\(finals(h))")
        #expect(heard.filter { $0.json["final"] as? Bool == true }.compactMap { $0.json["n"] as? Int } == [0, 1])
        for m in heard where m.json["final"] as? Bool == true {
            #expect((200...3000).contains(m.json["silenceMs"] as? Int ?? -1), "停满 200 毫秒才定稿：\(m.json)")
        }
        #expect(h.finish() == 0)
        #expect(!h.errors.contains("往下"), "日志里没有用户说的话")
        #expect(h.errors.contains("\"segments\":2"))
    }

    /// 只收不放加听写，就是“打开就听”那种开法：每句先报开口、再报停顿，然后才是定稿的字；说到一半就有还会变的字。
    @Test(.timeLimit(.minutes(1)), ready) func receiveOnlyHearsAndReportsSpeaking() throws {
        let dir = try temporaryDirectory()
        defer { try? FileManager.default.removeItem(at: dir) }
        guard let (file, _) = try recording("把备注改成上海出差。", "取消勾选。", in: dir) else { return }
        let h = try HelperProcess(arguments: ["--input-file", file.path])
        h.start(ear: ("zh-CN", 200), output: false, speaking: true)
        #expect(h.wait(timeout: 20) { finals(h).last?.contains("取消") == true }, "\(h.diagnosis)")
        let spoken = h.of("speaking").compactMap { $0.json["speaking"] as? Bool }
        #expect(spoken.count >= 4 && spoken.count % 2 == 0, "\(spoken)")
        #expect(zip(spoken, spoken.dropFirst()).allSatisfy { $0 != $1 }, "开口、停顿一对一对的：\(spoken)")
        let order = h.messages.filter { $0.type == "speaking" || $0.type == "heard" }
        #expect(order.first?.json["speaking"] as? Bool == true, "开口最先到")
        #expect(h.of("heard").contains { $0.json["final"] as? Bool == false }, "说话途中有没定稿的字")
        #expect(h.finish() == 0)
    }

    /// 静音、暂时不听时说的一句都不出来；恢复之后照常听。
    @Test(.timeLimit(.minutes(1)), ready, arguments: [("mute", "muted"), ("gate", "gated")])
    func nothingSaidWhileMutedOrGatedIsHeard(command: String, field: String) throws {
        let dir = try temporaryDirectory()
        defer { try? FileManager.default.removeItem(at: dir) }
        guard let (file, firstEnds) = try recording("往下滚一点。", "取消勾选。", in: dir) else { return }
        let h = try HelperProcess(arguments: ["--input-file", file.path])
        h.start(ear: ("zh-CN", 200))
        h.send(["type": command, field: true])
        #expect(h.wait(timeout: 20) { position(h) >= firstEnds + 400 }, "\(h.diagnosis)")
        h.send(["type": command, field: false])
        #expect(h.wait(timeout: 20) { !finals(h).isEmpty }, "\(h.diagnosis)")
        #expect(finals(h).count == 1)
        #expect(finals(h).first?.contains("取消") == true, "\(finals(h))")
        #expect(h.of("heard").allSatisfy { ($0.json["text"] as? String)?.contains("往") == false })
        #expect(h.finish() == 0)
        #expect(h.of("clipped").isEmpty, "说完了才放开，没有说到一半的")
    }

    /// 说到“不要”的后面才恢复听：剩下的“点通过”一个字也不能出来。
    @Test(.timeLimit(.minutes(1)), ready) func halfASentenceIsNotHeard() throws {
        let dir = try temporaryDirectory()
        defer { try? FileManager.default.removeItem(at: dir) }
        guard let (file, firstEnds) = try recording("不要点通过。", "取消勾选。", in: dir) else { return }
        let h = try HelperProcess(arguments: ["--input-file", file.path])
        h.start(ear: ("zh-CN", 200))
        h.send(["type": "gate", "gated": true])
        #expect(h.wait(timeout: 20) { position(h) >= 1100 }, "\(h.diagnosis)")
        h.send(["type": "gate", "gated": false])
        #expect(h.wait(timeout: 20) { !finals(h).isEmpty }, "\(h.diagnosis)")
        #expect(finals(h).count == 1)
        #expect(finals(h).first?.contains("取消") == true, "\(finals(h))")
        #expect(h.of("heard").allSatisfy { ($0.json["text"] as? String)?.contains("过") == false })
        #expect(h.of("clipped").count == 1)
        #expect(firstEnds > 1500)
        #expect(h.finish() == 0)
    }
}
