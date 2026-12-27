import Foundation

/// 被要求退出的信号（注销、关机、终端里结束它）接住，换成一次正常的退出。
///
/// 不能在主队列的回调里直接叫退出：应用回了“等一下再退”（terminateLater）之后，会在里面再转一层事件循环等收尾的消息；
/// 主队列这时还压在这个回调底下，一件事也排不出来，“收干净了”永远送不到，程序就一直挂在那儿。
/// 所以换到事件循环上去叫：那儿不占着主队列。
public final class QuitSignals {
    private var sources: [DispatchSourceSignal] = []

    public init(_ signals: [Int32] = [SIGTERM, SIGINT, SIGHUP], then quit: @escaping @MainActor @Sendable () -> Void) {
        sources = signals.map { sig in
            signal(sig, SIG_IGN)
            let source = DispatchSource.makeSignalSource(signal: sig, queue: .main)
            source.setEventHandler {
                RunLoop.main.perform(inModes: [.common]) { MainActor.assumeIsolated { quit() } }
                CFRunLoopWakeUp(CFRunLoopGetMain())
            }
            source.resume()
            return source
        }
    }

    deinit { for source in sources { source.cancel() } }
}
