import AudioCore
import Foundation
import Testing

private func frames(_ h: HelperProcess) -> [(seq: Int, pcm: [Int16], at: Double)] {
    h.of("audio").compactMap { m in
        guard let seq = m.json["seq"] as? Int, let b64 = m.json["pcm"] as? String, let pcm = PCM.fromBase64(b64) else { return nil }
        return (seq, pcm, m.at)
    }
}

private func readWAV(_ url: URL) throws -> [Int16] {
    PCM.int16s(try WAV.decode(Data(contentsOf: url)).samples)
}

/// 整进程测试：用文件设备把 hammock-audio 从头跑到尾。不碰麦克风和扬声器。
@Suite("整进程（文件设备）", .serialized)
struct ProcessTests {
    @Test func helloStatusAndCleanExit() throws {
        let h = try HelperProcess(arguments: ["--file-device"])
        let hello = try #require(h.waitFor("hello").first, "\(h.diagnosis)")
        #expect(hello.json["identity"] as? String == "own", "启动时以自己的名义重新执行了一次，标准输入输出照常")
        #expect(hello.json["pid"] as? Int == Int(h.process.processIdentifier), "重新执行不换进程号")
        h.start()
        let st = try #require(h.waitFor("status").first, "\(h.diagnosis)")
        #expect(st.json["mic"] as? String == "ok")
        #expect(st.json["aec"] as? Bool == false)
        #expect(st.json["route"] as? String == "speaker")
        #expect((st.json["detail"] as? String)?.contains("没有回声消除") == true, "语音处理打不开，退回普通通路并说明")
        #expect(h.finish() == 0)
        #expect(!h.errors.contains("pcm"))
    }

    @Test func inheritIdentityWhenAsked() throws {
        let h = try HelperProcess(arguments: ["--file-device"], environment: ["HAMMOCK_AUDIO_INHERIT_IDENTITY": "1"])
        let hello = try #require(h.waitFor("hello").first)
        #expect(hello.json["identity"] as? String == "inherited")
        #expect(h.finish() == 0)
    }

    @Test func simulatedAECAndRoutes() throws {
        let a = try HelperProcess(arguments: ["--file-device", "--simulate-aec"])
        a.start()
        let st = try #require(a.waitFor("status").first, "\(a.diagnosis)")
        #expect(st.json["aec"] as? Bool == true)
        #expect(a.finish() == 0)

        let b = try HelperProcess(arguments: ["--file-device", "--simulate-aec", "--route", "headphones"])
        b.start()
        let st2 = try #require(b.waitFor("status").first)
        #expect(st2.json["aec"] as? Bool == false, "耳机不开语音处理")
        #expect(st2.json["route"] as? String == "headphones")
        #expect(b.finish() == 0)
    }

    /// 合成的 WAV 当麦克风：帧数、时长、内容逐个采样对得上（采样率一样，不换算）。
    @Test func micFramesAreExactCopiesOfTheInputFile() throws {
        let dir = try temporaryDirectory()
        defer { try? FileManager.default.removeItem(at: dir) }
        let samples = (0..<16000).map { Int16(($0 % 12000) - 6000) }
        let wav = dir.appendingPathComponent("in.wav")
        try WAV.encode(samples, sampleRate: 16000).write(to: wav)
        let h = try HelperProcess(arguments: ["--input-file", wav.path, "--fast"])
        h.start(inputRate: 16000, outputRate: 24000, frameMs: 20)
        _ = h.waitFor("audio", count: 50)
        Thread.sleep(forTimeInterval: 0.2)
        let got = frames(h)
        #expect(got.count == 50, "1 秒、20 毫秒一帧，正好 50 帧；\(h.diagnosis)")
        #expect(got.map(\.seq) == Array(0..<50))
        #expect(got.allSatisfy { $0.pcm.count == 320 })
        #expect(got.flatMap(\.pcm) == samples)
        #expect(h.of("level").count >= 29, "大约每 33 毫秒一次音量")
        #expect(h.finish() == 0)
    }

    @Test func micFramesFromA48kFileAreResampled() throws {
        let dir = try temporaryDirectory()
        defer { try? FileManager.default.removeItem(at: dir) }
        let tone = (0..<48000).map { Int16(16384 * sin(2 * Double.pi * 1000 * Double($0) / 48000)) }
        let wav = dir.appendingPathComponent("in48.wav")
        try WAV.encode(tone, sampleRate: 48000).write(to: wav)
        let h = try HelperProcess(arguments: ["--input-file", wav.path, "--fast"])
        h.start(inputRate: 16000, outputRate: 24000)
        _ = h.waitFor("audio", count: 49)
        Thread.sleep(forTimeInterval: 0.2)
        let got = frames(h)
        try #require((49...50).contains(got.count), "1 秒换到 16k（换算器压着最后不到 2 毫秒）：\(got.count)；\(h.diagnosis)")
        let joined = PCM.floats(got.flatMap(\.pcm))
        var w = 0.0, c = 0.0, s1 = 0.0, s2 = 0.0
        w = 2 * Double.pi * 1000 / 16000
        c = 2 * cos(w)
        for v in joined[1600..<14400] { let s = Double(v) + c * s1 - s2; s2 = s1; s1 = s }
        let magnitude = (s1 * s1 + s2 * s2 - c * s1 * s2).squareRoot() * 2 / 12800
        #expect(abs(magnitude - 0.5) < 0.01, "1 kHz 的音还在、幅度不变（\(magnitude)）")
        #expect(h.finish() == 0)
    }

    /// 送进去的声音原样出现在输出文件里，played 的毫秒数对得上。
    @Test func playbackIsWrittenExactlyAndAccounted() throws {
        let dir = try temporaryDirectory()
        defer { try? FileManager.default.removeItem(at: dir) }
        let out = dir.appendingPathComponent("out.wav")
        let a = (0..<7200).map { Int16(1000 + $0 % 5000) }      // 300 毫秒（24k），没有一个零
        let b = (0..<4800).map { Int16(-1000 - $0 % 3000) }     // 200 毫秒
        let h = try HelperProcess(arguments: ["--file-device", "--fast", "--device-rate", "24000", "--output-file", out.path])
        h.start(inputRate: 16000, outputRate: 24000)
        _ = h.waitFor("status")
        h.play("a", a)
        h.send(#"{"type":"end","stream":"a"}"#)
        h.play("b", b)
        h.send(#"{"type":"end","stream":"b"}"#)
        let played = h.waitFor("played", count: 2)
        #expect(played.count == 2)
        #expect(played.map { $0.json["stream"] as? String } == ["a", "b"], "按顺序放完")
        #expect(played.map { $0.json["ms"] as? Int } == [300, 200])
        #expect(played.allSatisfy { $0.json["done"] as? Bool == true })
        #expect(h.finish() == 0)
        let wav = try readWAV(out)
        #expect(wav.filter { $0 != 0 } == a + b, "去掉静音之后逐个采样相同")
        let first = try #require(wav.firstIndex { $0 != 0 })
        #expect(Array(wav[first..<(first + a.count)]) == a, "一句话中间没有空隙")
    }

    /// 放到一半 clear：60 毫秒内淡出到零，回答的毫秒数就是输出文件里有声音的长度。
    @Test func clearFadesOutWithin60ms() throws {
        let dir = try temporaryDirectory()
        defer { try? FileManager.default.removeItem(at: dir) }
        let out = dir.appendingPathComponent("out.wav")
        let amplitude: Int16 = 8000
        let tone = (0..<48000).map { $0 % 2 == 0 ? amplitude : -amplitude }   // 2 秒，绝对值恒定
        let h = try HelperProcess(arguments: ["--file-device", "--device-rate", "24000", "--output-file", out.path])
        h.start(inputRate: 16000, outputRate: 24000)
        _ = h.waitFor("status")
        h.play("a", tone, chunk: 2400)
        #expect(h.wait(timeout: 3) { h.of("level").contains { ($0.json["output"] as? Double ?? 0) > 0.5 } }, "开始放了")
        Thread.sleep(forTimeInterval: 0.25)
        let sentAt = h.elapsed
        h.send(#"{"type":"clear"}"#)
        let reply = try #require(h.waitFor("played").first)
        #expect(reply.at - sentAt < 0.2, "clear 马上回答")
        #expect(reply.json["stream"] as? String == "a")
        #expect(reply.json["done"] as? Bool == false)
        let ms = try #require(reply.json["ms"] as? Int)
        #expect((200...1500).contains(ms), "放了 \(ms) 毫秒")
        Thread.sleep(forTimeInterval: 0.3)
        #expect(h.finish() == 0)
        #expect(h.errors.contains("clear：句子 a"))

        let wav = try readWAV(out)
        let start = try #require(wav.firstIndex { $0 != 0 })
        let end = try #require(wav.lastIndex { $0 != 0 })
        let audible = end - start + 1
        #expect(abs(audible - ms * 24) <= 24, "有声音的长度 \(audible) 个采样 ≈ \(ms) 毫秒")
        let fadeStart = try #require((start...end).first { abs(Int(wav[$0])) < Int(amplitude) })
        let fade = Array(wav[fadeStart...end].map { abs(Int($0)) })
        #expect(fade.count <= 60 * 24, "淡出不超过 60 毫秒（\(fade.count) 个采样）")
        #expect(fade.count >= 50 * 24, "也确实是淡出，不是一刀切（\(fade.count) 个采样）")
        #expect(zip(fade, fade.dropFirst()).allSatisfy { $0 >= $1 }, "越来越小")
        #expect(wav[start..<fadeStart].allSatisfy { abs(Int($0)) == Int(amplitude) }, "淡出之前原样")
        #expect(wav[(end + 1)...].allSatisfy { $0 == 0 }, "之后全是静音")
    }

    /// 静音、暂时不听期间不上送；帧号接着编，声音是丢掉不是攒着。
    @Test func muteAndGateHoldFrames() throws {
        let dir = try temporaryDirectory()
        defer { try? FileManager.default.removeItem(at: dir) }
        let samples = (0..<32000).map { Int16($0) }   // 2 秒，每个采样就是它的下标
        let wav = dir.appendingPathComponent("in.wav")
        try WAV.encode(samples, sampleRate: 16000).write(to: wav)
        let h = try HelperProcess(arguments: ["--input-file", wav.path])
        h.start(inputRate: 16000, outputRate: 24000)
        _ = h.waitFor("status")
        Thread.sleep(forTimeInterval: 0.25)
        h.send(#"{"type":"mute","muted":true}"#)
        Thread.sleep(forTimeInterval: 0.05)
        let beforeMute = frames(h).count
        let muteLevelsFrom = h.of("level").count
        Thread.sleep(forTimeInterval: 0.3)
        let duringMute = frames(h).count
        let mutedLevels = h.of("level").dropFirst(muteLevelsFrom)
        h.send(#"{"type":"mute","muted":false}"#)
        Thread.sleep(forTimeInterval: 0.2)
        h.send(#"{"type":"gate","gated":true}"#)
        Thread.sleep(forTimeInterval: 0.05)
        let beforeGate = frames(h).count
        Thread.sleep(forTimeInterval: 0.3)
        let duringGate = frames(h).count
        h.send(#"{"type":"gate","gated":false}"#)
        Thread.sleep(forTimeInterval: 0.2)
        #expect(h.finish() == 0)

        #expect(duringMute == beforeMute, "静音期间一帧也不上送")
        #expect(duringGate == beforeGate, "暂时不听期间一帧也不上送")
        #expect(!mutedLevels.isEmpty && mutedLevels.allSatisfy { ($0.json["input"] as? Double) == 0 }, "静音时你的音量报 0")
        let got = frames(h)
        #expect(got.map(\.seq) == Array(0..<got.count), "帧号只给发出去的帧，连续")
        // 每帧的第一个采样就是它在文件里的位置：静音和暂时不听的时候文件照样往前走（丢掉，不是攒着）。
        let positions = got.map { Int($0.pcm[0]) }
        #expect(positions.allSatisfy { $0 % 320 == 0 })
        let jumps = zip(positions, positions.dropFirst()).filter { $1 - $0 > 320 }.map { $1 - $0 }
        #expect(jumps.count == 2, "两处跳过：静音和暂时不听（\(jumps)）")
        #expect(jumps.allSatisfy { $0 >= 16000 * 25 / 100 }, "每处跳过至少 250 毫秒的声音")
    }

    /// 说到一半放开，没开听写：暂时不听的那种，剩下的半句不上送，报一次 clipped，停顿之后照常；静音的那种马上就送。
    @Test(arguments: [("gate", "gated"), ("mute", "muted")]) func openingInTheMiddleOfASentence(command: String, field: String) throws {
        let dir = try temporaryDirectory()
        defer { try? FileManager.default.removeItem(at: dir) }
        let word = (0..<2560).map { i in Int16(4600 * min(1, Double(2560 - i) / 160) * sin(Double(i) * 0.118)) }   // 160 毫秒
        let quiet = { (ms: Int) in [Int16](repeating: 0, count: ms * 16) }
        let talk = { (n: Int) in Array((0..<n).map { _ in word }.joined(separator: quiet(40))) }
        let wav = dir.appendingPathComponent("in.wav")
        try WAV.encode(quiet(800) + talk(8) + quiet(400) + talk(3) + quiet(500), sampleRate: 16000).write(to: wav)
        let h = try HelperProcess(arguments: ["--input-file", wav.path])
        h.start()
        h.send(["type": command, field: true])
        let position = { h.of("level").count * 100 / 3 }   // 文件走到了第几毫秒
        #expect(h.wait(timeout: 20) { position() >= 1300 }, "\(h.diagnosis)")
        h.send(["type": command, field: false])
        #expect(h.wait(timeout: 20) { position() >= 3600 }, "\(h.diagnosis)")
        #expect(h.finish() == 0)

        let loud = frames(h).filter { f in f.pcm.contains { abs(Int($0)) > 1000 } }.count
        let clipped = h.of("clipped")
        guard command == "gate" else {
            #expect(clipped.isEmpty)
            #expect(loud > 32, "剩下的半句也送了（\(loud) 帧）")
            return
        }
        #expect(clipped.count == 1, "\(h.diagnosis)")
        #expect(loud == 24, "只有第二句的 3 个字、每个 8 帧（\(loud) 帧）")
        #expect(frames(h).map(\.seq) == Array(0..<frames(h).count))
        let from = try #require(h.messages.firstIndex { $0.type == "clipped" })
        let to = try #require(h.messages.firstIndex { $0.type == "audio" })
        #expect(from < to)
        let between = h.messages[from..<to].filter { $0.type == "level" }.compactMap { $0.json["input"] as? Double }
        #expect(between.count > 10 && between.max()! > 0.3, "等停顿的时候音量照报（\(between.count) 条）")
    }

    @Test func badLinesAreReportedAndIgnored() throws {
        let h = try HelperProcess(arguments: ["--file-device"])
        _ = h.waitFor("hello")
        h.send("this is not json")
        h.send(#"{"type":"teleport"}"#)
        h.send(#"{"type":"play","stream":"","pcm":""}"#)
        let errors = h.waitFor("error", count: 3)
        #expect(errors.count == 3)
        #expect(errors.allSatisfy { $0.json["code"] as? String == "bad_message" })
        h.start()
        #expect(h.waitFor("status").first?.json["mic"] as? String == "ok", "后面的消息照常处理")
        #expect(h.finish() == 0)
    }

    @Test func clearAndEndBeforeStartStillAnswer() throws {
        let h = try HelperProcess(arguments: ["--file-device"])
        h.send(#"{"type":"clear"}"#)
        h.send(#"{"type":"end","stream":"x"}"#)
        let played = h.waitFor("played", count: 2)
        #expect(played.map { $0.json["stream"] as? String } == ["", "x"])
        #expect(played.map { $0.json["done"] as? Bool } == [false, true])
        #expect(h.finish() == 0)
    }

    @Test func permissionAskingThenGranted() throws {
        let h = try HelperProcess(arguments: ["--file-device", "--simulate-mic", "ask-grant"])
        h.start()
        let st = try #require(h.waitFor("status").first)
        #expect(st.json["mic"] as? String == "ok")
        let asking = try #require(h.of("permission").first)
        #expect(asking.json["mic"] as? String == "asking")
        #expect(asking.at <= st.at)
        #expect(h.finish() == 0)
    }

    @Test func permissionDenied() throws {
        for mode in ["denied", "ask-deny", "restricted"] {
            let h = try HelperProcess(arguments: ["--file-device", "--simulate-mic", mode])
            h.start()
            let st = try #require(h.waitFor("status").first)
            #expect(st.json["mic"] as? String == "denied", "\(mode)")
            Thread.sleep(forTimeInterval: 0.1)
            #expect(h.of("audio").isEmpty, "没有授权就没有麦克风帧")
            #expect(h.finish() == 0)
        }
    }

    @Test func routeChangeReportsStatusAgain() throws {
        let h = try HelperProcess(arguments: ["--file-device", "--simulate-aec"])
        h.start()
        let first = try #require(h.waitFor("status").first)
        #expect(first.json["route"] as? String == "speaker")
        #expect(first.json["aec"] as? Bool == true)
        Thread.sleep(forTimeInterval: 0.1)
        kill(h.process.processIdentifier, SIGUSR1)   // 文件设备：模拟插上耳机
        let all = h.waitFor("status", count: 2)
        let second = try #require(all.dropFirst().first)
        #expect(second.json["route"] as? String == "headphones")
        #expect(second.json["aec"] as? Bool == false)
        #expect(h.finish() == 0)
    }

    /// 没有输入文件的文件设备就是一个收到的全是 0 的麦克风：3 秒后换到不带回声消除的通路，再 3 秒换回来、报一次 silent，对话不断。
    @Test func silentMicrophoneIsReportedOnce() throws {
        let h = try HelperProcess(arguments: ["--file-device", "--simulate-aec"])
        h.start()
        let begin = try #require(h.waitFor("status").first, "\(h.diagnosis)").at
        let silent = try #require(h.waitFor("silent", timeout: 15).first, "\(h.diagnosis)")
        #expect(silent.at - begin >= 5, "两条通路各听满 3 秒，收到的时刻可能差一点")
        #expect(h.of("status").map { $0.json["aec"] as? Bool } == [true, false, true])
        #expect(h.of("status").allSatisfy { $0.json["mic"] as? String == "ok" })
        let frames = h.of("audio").count
        #expect(h.wait { h.of("audio").count > frames + 10 }, "换回来以后帧照常上送")
        #expect(h.of("silent").count == 1)
        #expect(h.finish() == 0)
    }

    /// 拿文件当麦克风：文件里垫的静音就是 0，不算没声音（端到端的输入开头垫着好几秒静音）。
    @Test func silenceInsideAnInputFileIsNotReported() throws {
        let dir = try temporaryDirectory()
        defer { try? FileManager.default.removeItem(at: dir) }
        let wav = dir.appendingPathComponent("in.wav")
        try WAV.encode([Int16](repeating: 0, count: 16000 * 4), sampleRate: 16000).write(to: wav)
        let h = try HelperProcess(arguments: ["--input-file", wav.path, "--simulate-aec"])
        h.start()
        _ = h.waitFor("status")
        #expect(h.wait(timeout: 15) { h.of("audio").count >= 180 }, "\(h.diagnosis)")   // 3.6 秒
        #expect(h.of("status").map { $0.json["aec"] as? Bool } == [true])
        #expect(h.of("silent").isEmpty)
        #expect(h.finish() == 0)
    }

    /// 只收不放：麦克风那一份逐个采样照送，输出文件连建都不建，播放的命令照样有回音。假装有回声消除也不用它。
    @Test(arguments: [true, false]) func receiveOnlyNeverTouchesTheOutput(fast: Bool) throws {
        let dir = try temporaryDirectory()
        defer { try? FileManager.default.removeItem(at: dir) }
        let samples = (0..<16000).map { Int16(($0 % 12000) - 6000) }
        let wav = dir.appendingPathComponent("in.wav")
        let out = dir.appendingPathComponent("out.wav")
        try WAV.encode(samples, sampleRate: 16000).write(to: wav)
        let h = try HelperProcess(arguments: ["--input-file", wav.path, "--output-file", out.path, "--simulate-aec"] + (fast ? ["--fast"] : []))
        h.start(output: false)
        let st = try #require(h.waitFor("status").first, "\(h.diagnosis)")
        #expect(st.json["mic"] as? String == "ok")
        #expect(st.json["aec"] as? Bool == false)
        h.play("a", (0..<7200).map { Int16(1000 + $0 % 5000) })
        h.send(#"{"type":"end","stream":"a"}"#)
        h.send(#"{"type":"clear"}"#)
        let played = h.waitFor("played", count: 2)
        #expect(played.map { $0.json["ms"] as? Int } == [0, 0], "\(h.diagnosis)")
        #expect(played.map { $0.json["done"] as? Bool } == [true, false])
        #expect(h.waitFor("audio", count: 50).count >= 50, "\(h.diagnosis)")
        #expect(frames(h).prefix(50).flatMap(\.pcm) == samples)
        #expect(h.of("level").allSatisfy { $0.json["output"] as? Double == 0 })
        #expect(h.finish() == 0)
        #expect(!FileManager.default.fileExists(atPath: out.path), "放音那一路没有打开")
    }

    @Test func sigtermFinishesTheOutputFile() throws {
        let dir = try temporaryDirectory()
        defer { try? FileManager.default.removeItem(at: dir) }
        let out = dir.appendingPathComponent("out.wav")
        let h = try HelperProcess(arguments: ["--file-device", "--device-rate", "16000", "--output-file", out.path, "--stats"])
        h.start()
        _ = h.waitFor("status")
        Thread.sleep(forTimeInterval: 0.3)
        h.process.terminate()
        h.process.waitUntilExit()
        #expect(h.process.terminationStatus == 0)
        let wav = try readWAV(out)
        #expect(wav.count >= 16000 * 2 / 10, "文件头写对了，长度有 \(wav.count) 个采样")
        #expect(h.wait(timeout: 1) { h.errors.contains("处理耗时") })
    }

    @Test func helpAndBadArguments() throws {
        let h = try HelperProcess(arguments: ["--help"])
        #expect(h.finish() == 0)
        let bad = try HelperProcess(arguments: ["--fast"])
        #expect(bad.finish() == 64)
        #expect(bad.errors.contains("只能和文件设备一起用"))
    }
}
