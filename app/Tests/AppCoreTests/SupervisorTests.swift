import Foundation
import Testing
@testable import AppCore

// 子进程都是临时目录里的 sh 脚本：不起真的主机，不开窗口。
@Suite("看着主机进程", .serialized)
struct SupervisorTests {
    @Test func becomesReadyWhenTheReadyLineArrives() {
        let dir = TempDir(), r = Recorder()
        let cmd = dir.script("echo hello; echo 'ready 3951'; echo oops >&2; exec sleep 30")
        let s = makeSupervisor(r) { cmd }
        s.start()
        #expect(r.wait { st, lines in st.last == .ready && lines.contains("oops") })
        #expect(r.lines.contains("hello"))
        #expect(r.statuses == [.starting, .ready])
        #expect(stopAndWait(s))
        #expect(r.statuses.last == .stopped)
    }

    @Test func restartsWithGrowingDelaysWhenItKeepsDying() {
        let dir = TempDir(), r = Recorder()
        let cmd = dir.script("echo x >> $DIR/starts; exit 3")
        let s = makeSupervisor(r) { cmd }
        s.start()
        #expect(r.wait { st, _ in st.filter { $0 == .starting }.count >= 4 })
        #expect(stopAndWait(s))
        let waits = r.statuses.compactMap { if case .waiting(let sec, _) = $0 { sec } else { nil } }
        #expect(Array(waits.prefix(3)) == [0.05, 0.1, 0.2], "一次比一次等得久，最后停在最长的那档")
    }

    @Test func aLongHealthyRunResetsTheDelay() {
        let dir = TempDir(), r = Recorder()
        // 前两次一起来就死；第三次撑过了“算稳定”的时间才死
        let cmd = dir.script("echo x >> $DIR/starts; n=$(wc -l < $DIR/starts); echo ready; [ $n -ge 3 ] && sleep 0.5; exit 1")
        let s = makeSupervisor(r, { cmd }) { $0.stableAfter = 0.3 }
        s.start()
        #expect(r.wait { st, _ in st.filter { if case .waiting = $0 { true } else { false } }.count >= 3 })
        #expect(stopAndWait(s))
        let waits = r.statuses.compactMap { if case .waiting(let sec, _) = $0 { sec } else { nil } }
        #expect(Array(waits.prefix(3)) == [0.05, 0.1, 0.05])
    }

    @Test func stopAsksPolitelyFirst() {
        let dir = TempDir(), r = Recorder()
        let cmd = dir.script("trap 'echo bye > $DIR/bye; exit 0' TERM; echo ready; while :; do sleep 0.05; done")
        let s = makeSupervisor(r) { cmd }
        s.start()
        #expect(r.wait { st, _ in st.last == .ready })
        #expect(stopAndWait(s))
        #expect(dir.read("bye") == "bye\n", "先发 TERM，主机有机会自己收拾")
    }

    @Test func stopKillsAProcessThatIgnoresTheRequest() {
        let dir = TempDir(), r = Recorder()
        let cmd = dir.script("trap '' TERM; echo $$ > $DIR/pid; echo ready; while :; do sleep 0.05; done")
        let s = makeSupervisor(r, { cmd }) { $0.termGrace = 0.3 }
        s.start()
        #expect(r.wait { st, _ in st.last == .ready })
        let pid = pid_t(dir.read("pid").trimmingCharacters(in: .whitespacesAndNewlines)) ?? -1
        #expect(isAlive(pid))
        #expect(stopAndWait(s))
        #expect(!isAlive(pid))
    }

    /// 主机自己又起了外壳和音频。主机突然没了，它们不能留在屏幕上、麦克风也不能还开着。
    @Test func leftoverGrandchildrenAreClearedBeforeRestarting() {
        let dir = TempDir(), r = Recorder()
        let cmd = dir.script("(trap '' TERM; echo $(sh -c 'echo $PPID') >> $DIR/kids; while :; do sleep 0.05; done) & sleep 0.2; echo ready; kill -9 $$")
        let s = makeSupervisor(r, { cmd }) { $0.leftoverGrace = 0.2; $0.backoff = Backoff(delays: [0.4]) }
        s.start()
        #expect(r.wait { st, _ in st.contains { if case .waiting = $0 { true } else { false } } })
        let kids = dir.read("kids").split(separator: "\n").compactMap { pid_t($0) }
        #expect(kids.count == 1)
        #expect(kids.allSatisfy { !isAlive($0) }, "说“等会儿重起”之前，上一批的孩子已经清掉")
        #expect(stopAndWait(s))
    }

    @Test func stopAlsoClearsGrandchildren() {
        let dir = TempDir(), r = Recorder()
        let cmd = dir.script("sleep 60 & echo $! > $DIR/kid; trap 'exit 0' TERM; echo ready; while :; do sleep 0.05; done")
        let s = makeSupervisor(r) { cmd }
        s.start()
        #expect(r.wait { st, _ in st.last == .ready })
        let kid = pid_t(dir.read("kid").trimmingCharacters(in: .whitespacesAndNewlines)) ?? -1
        #expect(isAlive(kid))
        #expect(stopAndWait(s))
        #expect(!isAlive(kid))
    }

    @Test func aMissingExecutableIsRetriedNotFatal() {
        let r = Recorder()
        let s = makeSupervisor(r) { HostCommand(executable: "/nonexistent/node", arguments: [], environment: [:], workingDirectory: nil) }
        s.start()
        #expect(r.wait { st, _ in st.filter { $0 == .starting }.count >= 2 })
        #expect(stopAndWait(s))
        #expect(r.lines.contains { $0.contains("/nonexistent/node") }, "日志里说清楚是哪个文件起不来")
    }

    @Test func neverBecomingReadyCountsAsAFailure() {
        let dir = TempDir(), r = Recorder()
        let cmd = dir.script("echo x >> $DIR/starts; exec sleep 30")
        let s = makeSupervisor(r, { cmd }) { $0.readyTimeout = 0.2; $0.termGrace = 0.3 }
        s.start()
        #expect(r.wait { st, _ in st.filter { $0 == .starting }.count >= 2 })
        #expect(stopAndWait(s))
    }

    @Test func stoppingWhileWaitingDoesNotStartAgain() {
        let dir = TempDir(), r = Recorder()
        let cmd = dir.script("echo x >> $DIR/starts; exit 1")
        let s = makeSupervisor(r, { cmd }) { $0.backoff = Backoff(delays: [0.3]) }
        s.start()
        #expect(r.wait { st, _ in st.contains { if case .waiting = $0 { true } else { false } } })
        #expect(stopAndWait(s))
        usleep(500_000)
        #expect(dir.read("starts") == "x\n")
        #expect(r.statuses.last == .stopped)
    }

    @Test func linesSentReachItsStandardInput() {
        let dir = TempDir(), r = Recorder()
        let cmd = dir.script("echo ready; while read -r line; do echo \"got $line\"; done; echo eof >> $DIR/eof")
        let s = makeSupervisor(r) { cmd }
        #expect(!s.send("too early"), "还没起来时说发不出去")
        s.start()
        #expect(r.wait { st, _ in st.last == .ready })
        #expect(s.send(#"{"type":"capsule"}"#))
        #expect(r.wait { _, lines in lines.contains(#"got {"type":"capsule"}"#) })
        #expect(stopAndWait(s))
    }

    /// 主机崩之前说的最后几句，正是日志里最要紧的。一写完就死，好和“它死了”的消息抢先后。
    @Test func theLastWordsBeforeACrashAreNotLost() {
        let dir = TempDir(), r = Recorder()
        let cmd = HostCommand(executable: "/bin/sh", arguments: ["-c", "printf 'Error: boom\\n    at server.mjs:1' >&2"], environment: [:], workingDirectory: dir.url.path)
        let s = makeSupervisor(r, { cmd }) { $0.backoff = Backoff(delays: [0]) }
        s.start()
        #expect(r.wait(20) { st, _ in st.filter { $0 == .starting }.count > 400 })
        #expect(stopAndWait(s))
        let deaths = r.statuses.filter { if case .waiting = $0 { true } else { false } }.count
        #expect(r.lines.filter { $0 == "Error: boom" }.count >= deaths)
        #expect(r.lines.filter { $0 == "    at server.mjs:1" }.count >= deaths, "最后一行没有换行也算")
    }

    @Test func childGetsOnlyItsThreePipes() {
        let dir = TempDir(), r = Recorder()
        // 启动器自己开着的文件（锁文件、日志）不能漏给子进程：锁漏出去了，启动器退了锁还占着
        let leak = open(dir.file("leak").path, O_CREAT | O_RDWR, 0o600)
        defer { close(leak) }
        let cmd = dir.script("[ -e /dev/fd/\(leak) ] && echo leaked || echo clean; echo ready; exec sleep 30")
        let s = makeSupervisor(r) { cmd }
        s.start()
        #expect(r.wait { st, _ in st.last == .ready })
        #expect(r.lines.contains("clean"))
        #expect(stopAndWait(s))
    }

    @Test func eachStartAsksForAFreshCommand() {
        let dir = TempDir(), r = Recorder(), count = Counter()
        let cmd = dir.script("exit 1")
        let s = makeSupervisor(r) { count.bump(); return cmd }
        s.start()
        #expect(r.wait { st, _ in st.filter { $0 == .starting }.count >= 3 })
        #expect(stopAndWait(s))
        #expect(count.value >= 3, "端口可能又被占了，每次重起都重新挑")
    }
}

/// 改了设置，换一个新的主机。
@Suite("换一个新的", .serialized)
struct RestartTests {
    private let polite = "echo x >> $DIR/starts; trap 'echo term >> $DIR/terms; sleep 0.1; exit 0' TERM; echo ready; while :; do sleep 0.02; done"
    /// 说什么就回什么：测试靠它让主机报“在忙”“忙完了”。
    private let echoing = "echo x >> $DIR/starts; echo ready; while read -r line; do echo \"$line\"; done"

    private func starts(_ dir: TempDir) -> Int { dir.read("starts").split(separator: "\n").count }
    private func readies(_ r: Recorder) -> Int { r.statuses.filter { $0 == .ready }.count }

    @Test func theOldOneLeavesCleanlyAndItIsNotAFailure() {
        let dir = TempDir(), r = Recorder()
        let cmd = dir.script("[ -e $DIR/kid ] && kill -0 $(cat $DIR/kid) && echo x > $DIR/overlapped; sleep 60 & echo $! > $DIR/kid; " + polite)
        let s = makeSupervisor(r) { cmd }
        s.start()
        #expect(r.wait { st, _ in st.last == .ready })
        s.restart()
        #expect(r.wait { _, _ in true } && eventually { readies(r) == 2 })
        #expect(starts(dir) == 2 && dir.read("terms") == "term\n")
        #expect(dir.read("overlapped") == "", "新的起来之前，旧的那一组已经收干净")
        #expect(r.statuses == [.starting, .ready, .starting, .starting, .ready], "没有“掉了，等会儿重起”")
        #expect(stopAndWait(s))
    }

    @Test func whileWaitingToRetryItStartsRightAway() {
        let dir = TempDir(), r = Recorder()
        let cmd = dir.script("echo x >> $DIR/starts; [ $(wc -l < $DIR/starts) -ge 2 ] || exit 1; echo ready; exec sleep 30")
        let s = makeSupervisor(r, { cmd }) { $0.backoff = Backoff(delays: [60]) }
        s.start()
        #expect(r.wait { st, _ in st.last == .waiting(60, failures: 1) })
        s.restart()
        #expect(r.wait { st, _ in st.last == .ready })
        #expect(stopAndWait(s))
    }

    @Test func theRetryItReplacedDoesNotFireLater() {
        let dir = TempDir(), r = Recorder()
        let cmd = dir.script("echo x >> $DIR/starts; [ $(wc -l < $DIR/starts) -ge 2 ] || exit 1; echo ready; exec sleep 30")
        let s = makeSupervisor(r, { cmd }) { $0.backoff = Backoff(delays: [0.3]) }
        s.start()
        #expect(r.wait { st, _ in st.last == .waiting(0.3, failures: 1) })
        s.restart()
        usleep(600_000)
        #expect(starts(dir) == 2)
        #expect(stopAndWait(s))
    }

    @Test func aBusyHostFinishesFirst() {
        let dir = TempDir(), r = Recorder(), cmd = dir.script(echoing), s = makeSupervisor(r) { cmd }
        s.start()
        #expect(r.wait { st, _ in st.last == .ready })
        #expect(s.send("busy") && r.wait { _, lines in lines.contains("busy") })
        s.restart()
        usleep(200_000)
        #expect(starts(dir) == 1, "手上有事，不打断")
        #expect(s.send("idle"))
        #expect(eventually { readies(r) == 2 })
        #expect(starts(dir) == 2)
        #expect(stopAndWait(s))
    }

    @Test func aBusyHostCanBeReplacedAnyway() {
        let dir = TempDir(), r = Recorder(), cmd = dir.script(echoing), s = makeSupervisor(r) { cmd }
        s.start()
        #expect(r.wait { st, _ in st.last == .ready })
        #expect(s.send("busy") && r.wait { _, lines in lines.contains("busy") })
        s.restart()
        s.restart(now: true)
        #expect(eventually { readies(r) == 2 })
        // 新的那个不忙：忙不忙是跟着进程走的
        s.restart()
        #expect(eventually { readies(r) == 3 })
        #expect(stopAndWait(s))
    }

    /// 等它做完的时候它自己崩了：照平时那样重起，起来的已经是新的，不用再换一次。
    @Test func aBusyHostThatCrashesIsNotReplacedTwice() {
        let dir = TempDir(), r = Recorder()
        let cmd = dir.script("echo x >> $DIR/starts; echo ready; while read -r line; do echo \"$line\"; [ \"$line\" = die ] && exit 1; done")
        let s = makeSupervisor(r) { cmd }
        s.start()
        #expect(r.wait { st, _ in st.last == .ready })
        #expect(s.send("busy") && r.wait { _, lines in lines.contains("busy") })
        s.restart()
        #expect(s.send("die"))
        #expect(eventually { readies(r) == 2 })
        #expect(s.send("idle") && r.wait { _, lines in lines.contains("idle") })
        usleep(200_000)
        #expect(starts(dir) == 2)
        #expect(stopAndWait(s))
    }

    @Test func askingSeveralTimesReplacesItOnce() {
        let dir = TempDir(), r = Recorder(), cmd = dir.script(polite), s = makeSupervisor(r) { cmd }
        s.start()
        #expect(r.wait { st, _ in st.last == .ready })
        for _ in 0..<5 { s.restart() }
        #expect(eventually { readies(r) == 2 })
        usleep(200_000)
        #expect(starts(dir) == 2)
        #expect(dir.read("terms") == "term\n", "只请它走一次：主机每收到一次就从头收尾一遍")
        #expect(stopAndWait(s))
    }

    @Test func anUnwillingHostIsKilledThenReplaced() {
        let dir = TempDir(), r = Recorder()
        let cmd = dir.script("trap '' TERM; echo x >> $DIR/starts; echo ready; while :; do sleep 0.05; done")
        let s = makeSupervisor(r, { cmd }) { $0.termGrace = 0.3 }
        s.start()
        #expect(r.wait { st, _ in st.last == .ready })
        s.restart()
        #expect(eventually { readies(r) == 2 })
        #expect(starts(dir) == 2)
        #expect(stopAndWait(s))
    }

    @Test func quittingWinsOverAReplacement() {
        let dir = TempDir(), r = Recorder(), cmd = dir.script(polite), s = makeSupervisor(r) { cmd }
        s.start()
        #expect(r.wait { st, _ in st.last == .ready })
        s.restart()
        #expect(stopAndWait(s))
        s.restart()
        usleep(300_000)
        #expect(starts(dir) == 1, "退出的路上不能又被带起来")
        #expect(dir.read("terms") == "term\n")
        #expect(r.statuses.last == .stopped)
    }

    @Test func nothingHappensBeforeItWasEverStarted() {
        let dir = TempDir(), r = Recorder(), cmd = dir.script(polite), s = makeSupervisor(r) { cmd }
        s.restart()
        usleep(200_000)
        #expect(starts(dir) == 0 && r.statuses.isEmpty)
    }

    @Test func itCanStartAgainAfterStopping() {
        let dir = TempDir(), r = Recorder(), cmd = dir.script(polite), s = makeSupervisor(r) { cmd }
        s.start()
        #expect(r.wait { st, _ in st.last == .ready })
        #expect(stopAndWait(s))
        s.start()
        #expect(eventually { readies(r) == 2 })
        #expect(stopAndWait(s))
        #expect(starts(dir) == 2)
    }

    /// 还没收干净就又要它起：等收干净，停的那一方照样得到回话。
    @Test func startingWhileItIsStillLeavingWaitsForIt() {
        let dir = TempDir(), r = Recorder(), cmd = dir.script(polite), s = makeSupervisor(r) { cmd }
        s.start()
        #expect(r.wait { st, _ in st.last == .ready })
        let done = DispatchSemaphore(value: 0)
        s.stop { done.signal() }
        s.start()
        #expect(done.wait(timeout: .now() + 5) == .success)
        #expect(eventually { readies(r) == 2 })
        #expect(r.statuses == [.starting, .ready, .stopped, .starting, .ready])
        #expect(stopAndWait(s))
    }
}

final class Counter: @unchecked Sendable {
    private let lock = NSLock()
    private var n = 0
    func bump() { lock.withLock { n += 1 } }
    var value: Int { lock.withLock { n } }
}
