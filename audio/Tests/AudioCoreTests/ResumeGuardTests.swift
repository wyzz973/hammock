import Testing
@testable import AudioCore

/// 一个守门的加上记账：一帧一帧喂，记下送出去的、报了几次。
private final class Door {
    var door: ResumeGuard
    let size: Int
    private(set) var sent: [[Int16]] = []
    private(set) var clipped = 0
    private(set) var gaveUp = 0

    init(frameMs: Int = 20) {
        size = frameMs * 16
        door = ResumeGuard(sampleRate: 16_000, frameMs: frameMs)
    }

    func play(_ s: [Int16], echo: Bool = false) {
        for f in Sound.frames(s, size: size) { take(door.push(f, echo: echo)) }
    }

    func release() { take(door.release()) }

    private func take(_ events: [ResumeGuard.Event]) {
        for e in events {
            switch e {
            case .send(let f): sent.append(f)
            case .clipped: clipped += 1
            case .gaveUp: gaveUp += 1
            }
        }
    }

    /// 送出去的声音，取走。
    func take() -> [Int16] {
        defer { sent = [] }
        return sent.flatMap { $0 }
    }
}

/// 送出去的有没有人声：最响的采样。
private func loudest(_ s: [Int16]) -> Int { s.map { abs(Int($0)) }.max() ?? 0 }

@Suite("暂时不听放开之后从哪儿开始听")
struct ResumeGuardTests {
    @Test func nobodyTalkingMeansNoDelayAtAll() {
        let d = Door()
        d.play(Sound.quiet(500))
        d.door.close()
        _ = d.take()
        d.play(Sound.quiet(600))
        #expect(d.sent.isEmpty)
        d.release()
        #expect(d.sent.isEmpty, "放开之前的不补")
        let next = Sound.quiet(100) + Sound.talk(3)
        d.play(next)
        #expect(d.take() == next)
        #expect(d.clipped == 0)
    }

    @Test func theRestOfASentenceIsDroppedUntilAPause() {
        let d = Door()
        d.play(Sound.quiet(500))
        d.door.close()
        _ = d.take()
        d.play(Sound.talk(4))
        d.release()
        #expect(d.clipped == 1, "放开那一刻就报")
        d.play(Sound.quiet(40) + Sound.talk(5) + Sound.quiet(180))
        #expect(d.sent.isEmpty)
        d.play(Sound.quiet(20))
        #expect(d.take() == Sound.quiet(100), "停顿满 200 毫秒：从停顿末尾那 100 毫秒开始送")
        let next = Sound.quiet(60) + Sound.talk(3)
        d.play(next)
        #expect(d.take() == next, "下一句一个采样不少")
        #expect(d.clipped == 1)
    }

    /// 放开正好落在两个词之间：停得还不够久，不算停顿。
    @Test(arguments: [40, 100, 160]) func releasingBetweenWordsIsStillMidSentence(gap: Int) {
        let d = Door()
        d.play(Sound.quiet(500))
        d.door.close()
        _ = d.take()
        d.play(Sound.talk(4) + Sound.quiet(gap))
        d.release()
        #expect(d.clipped == 1)
        d.play(Sound.talk(3))
        #expect(d.sent.isEmpty)
    }

    /// 放开前 40 毫秒才开口：整句都在手里，从开口之前补起，不用请他再说一遍。
    @Test func aSentenceThatOnlyJustBeganIsSentWhole() {
        let d = Door()
        d.play(Sound.quiet(500))
        d.door.close()
        _ = d.take()
        let words = Sound.talk(3)
        d.play(Sound.quiet(400) + words[0..<640])
        d.release()
        d.play(Array(words[640...]))
        #expect(d.take() == Sound.quiet(100) + words)
        #expect(d.clipped == 0)
    }

    /// 它自己说完、放开、没人说话：余音不是用户。末了一帧不少，都补上。
    @Test(arguments: [(-10.0, 0.3), (-20, 0.3), (-10, 0.5), (-20, 0.5), (-15, 0.7)])
    func itsOwnVoiceAndTheRoomAreNotTheUser(db: Double, seconds: Double) {
        let d = Door()
        d.play(Sound.quiet(500))
        d.door.close()
        _ = d.take()
        d.play(Sound.talk(8, db: db), echo: true)
        let tail = Sound.mix(Sound.tail(900, from: db, seconds: seconds), Sound.noise(900, db: -65))
        d.play(Array(tail[0..<4800]))
        d.release()
        d.play(Array(tail[4800...]))
        #expect(d.clipped == 0)
        #expect(d.take() == Array(tail[4800...]), "放开之后的一帧不少、次序不乱")
        let next = Sound.talk(3)
        d.play(next)
        #expect(d.take() == next)
    }

    /// 它说着，用户也说着，一直说到放开之后。它的声音停了，用户的还在：看得出来。
    @Test(arguments: [-20.0, -28, -36]) func talkingOverItIsNoticed(db: Double) {
        let d = Door()
        d.play(Sound.quiet(500))
        d.door.close()
        _ = d.take()
        let user = Sound.talk(20, db: db)
        let own = Sound.talk(8, db: -14)
        d.play(Sound.add(own, Array(user[0..<own.count])), echo: true)
        let tail = Sound.tail(300, from: -14, seconds: 0.4)
        d.play(Sound.add(tail, Array(user[own.count..<(own.count + tail.count)])))
        d.release()
        d.play(Array(user[(own.count + tail.count)...]))
        #expect(d.clipped == 1)
        #expect(loudest(d.take()) == 0, "这半句一点也不送")
        d.play(Sound.quiet(300))
        let next = Sound.talk(3)
        d.play(next)
        #expect(Array(d.take().suffix(next.count)) == next)
    }

    /// 用户点了麦克风钮：清掉它的声音、马上放开。这时它的尾巴还在响，不能拦，他要开始说了。
    @Test func releasedWhileItIsStillSoundingListensAtOnce() {
        let d = Door()
        d.play(Sound.quiet(500))
        d.door.close()
        _ = d.take()
        d.play(Sound.talk(4, db: -12), echo: true)
        d.release()
        let rest = Sound.voice(100, db: -20)
        d.play(rest, echo: true)
        let words = Sound.tail(200, from: -20, seconds: 0.4) + Sound.talk(4)
        d.play(words)
        #expect(d.take() == rest + words)
        #expect(d.clipped == 0)
    }

    @Test func givesUpAfterFiveSeconds() {
        let d = Door()
        d.play(Sound.quiet(500))
        d.door.close()
        _ = d.take()
        d.play(Sound.talk(2))
        d.release()
        let endless = Sound.talk(40)   // 8 秒，中间只有词和词之间的空隙
        d.play(Array(endless[0..<(4980 * 16)]))
        #expect(d.sent.isEmpty && d.gaveUp == 0)
        d.play(Array(endless[(4980 * 16)...]))
        #expect(d.gaveUp == 1)
        #expect(d.clipped == 1)
        #expect(d.take() == Array(endless[(4980 * 16)...]), "从满 5 秒的那一帧起照常送")
    }

    @Test func closingAgainStartsOver() {
        let d = Door()
        d.play(Sound.quiet(500))
        d.door.close()
        _ = d.take()
        d.play(Sound.talk(3))
        d.release()
        d.door.close()   // 还在等停顿，它又开口了
        d.play(Sound.quiet(40) + Sound.talk(2) + Sound.quiet(400))
        #expect(d.sent.isEmpty, "停顿满了也不送：现在是不听")
        d.release()
        d.play(Sound.quiet(20))
        #expect(d.sent.count == 1)
        #expect(d.clipped == 1)
        d.door.close()
        d.play(Sound.talk(2))
        d.release()
        #expect(d.clipped == 2, "每次放开各报各的")
    }

    /// 静音放开：用户自己点的，从哪儿开始说他知道。
    @Test func openingDoesNotLookAtAll() {
        let d = Door()
        d.play(Sound.quiet(500))
        d.door.close()
        _ = d.take()
        d.play(Sound.talk(3))
        d.release()
        #expect(d.door.isWaiting)
        d.door.open()
        let rest = Sound.talk(2)
        d.play(rest)
        #expect(d.take() == rest)
        d.release()
        #expect(d.clipped == 1, "没有不听过，放开什么也不做")
    }

    /// 风扇一直响着：不是人声。它说话的时候不学底噪，说完还记得原来的。
    @Test func steadyNoiseIsNotTheUser() {
        let d = Door()
        let fan = Sound.noise(6000, db: -40, pink: true)
        func under(_ s: [Int16], from ms: Int) -> [Int16] { Sound.mix(s, Array(fan[(ms * 16)...])) }
        d.play(under(Sound.quiet(2500), from: 0))
        d.door.close()
        _ = d.take()
        d.play(under(Sound.talk(10, db: -15), from: 2500), echo: true)
        d.play(under(Sound.quiet(300), from: 4460))
        d.release()
        d.play(under(Sound.quiet(400), from: 4760))
        #expect(d.clipped == 0)
        #expect(d.sent.count == 20)
    }

    @Test(arguments: [10, 40]) func timesAreInMillisecondsWhateverTheFrame(frameMs: Int) {
        let d = Door(frameMs: frameMs)
        d.play(Sound.quiet(480))
        d.door.close()
        _ = d.take()
        d.play(Sound.voice(400))
        d.release()
        #expect(d.clipped == 1)
        d.play(Sound.voice(400) + Sound.quiet(160))
        #expect(d.sent.isEmpty)
        d.play(Sound.quiet(80))
        #expect(!d.sent.isEmpty)
    }
}
