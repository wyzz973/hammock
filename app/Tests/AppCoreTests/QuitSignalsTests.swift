import AppCore
import XCTest

/// 用 XCTest 写：它在主线程上直接跑，不在主队列的回调里，主队列才转得起来。
final class QuitSignalsTests: XCTestCase {
    /// 应用回了“等一下再退”之后，就在退出那个调用里面再转一层事件循环，等“收干净了”从主队列送来。那一层里主队列必须还排得动。
    @MainActor
    func testWhileQuittingTheMainQueueStillTurns() {
        nonisolated(unsafe) var asked = 0, told = false
        let signals = QuitSignals([SIGUSR1]) {
            asked += 1
            DispatchQueue.main.async { told = true }
            let until = Date().addingTimeInterval(2)
            while !told, Date() < until { RunLoop.main.run(mode: .modalPanel, before: Date().addingTimeInterval(0.02)); RunLoop.main.run(mode: .default, before: Date().addingTimeInterval(0.02)) }
            XCTAssertTrue(told, "退出那一层里主队列排不动：程序会一直挂着")
        }
        kill(getpid(), SIGUSR1)
        let until = Date().addingTimeInterval(4)
        while asked == 0 || !told, Date() < until { RunLoop.main.run(mode: .default, before: Date().addingTimeInterval(0.02)) }
        XCTAssertEqual(asked, 1)
        XCTAssertTrue(told)
        withExtendedLifetime(signals) {}
    }
}
