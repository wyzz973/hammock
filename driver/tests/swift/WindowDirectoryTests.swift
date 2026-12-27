// 只问需要的那一个窗口；屏幕上的一个点落在哪个窗口上，两套坐标怎么换。
import CoreGraphics
import Foundation
import Testing
@testable import HammockDriver

private final class FakeServer: @unchecked Sendable {
    var windows: [(id: UInt32, pid: Int32)] = []
    var available = true
    var asked: [[UInt32]] = []
    var directory: WindowDirectory {
        WindowDirectory(list: { self.available ? self.windows.map(\.id) : nil }, describe: { ids in
            self.asked.append(ids)
            return ids.compactMap { id in
                self.windows.first { $0.id == id }.map { [kCGWindowNumber as String: NSNumber(value: $0.id), kCGWindowOwnerPID as String: NSNumber(value: $0.pid)] }
            }
        })
    }
}

private func ids(_ rows: [WindowDirectory.Row]?) -> [UInt32]? { rows?.compactMap { ($0[kCGWindowNumber as String] as? NSNumber)?.uint32Value } }

@Test func aSingleWindowIsDescribedOnlyWhenItIsListed() {
    let server = FakeServer()
    server.windows = [(1, 10)]
    let directory = server.directory
    #expect(ids(directory.rows(of: 1)) == [1])
    #expect(directory.rows(of: 5)?.isEmpty == true && server.asked == [[1]])
    server.available = false
    #expect(directory.rows(of: 1) == nil)
}

@Test func theSystemDescribesAListedWindowAsTheFullTableDoes() throws {
    let table = CGWindowListCopyWindowInfo(.excludeDesktopElements, kCGNullWindowID) as? [[String: Any]] ?? []
    func number(_ row: [String: Any], _ key: CFString) -> UInt32? { (row[key as String] as? NSNumber)?.uint32Value }
    // 没有窗口服务器的环境里是空的。两次查询之间窗口可能正好关了，头几个里有一个对得上就行。
    let first = table.prefix(5).compactMap { row in number(row, kCGWindowNumber).map { ($0, number(row, kCGWindowOwnerPID)) } }
    #expect(first.isEmpty || first.contains { id, owner in WindowDirectory.shared.rows(of: id)?.first.flatMap { number($0, kCGWindowOwnerPID) } == owner })
}

@Test func everyDisplayConvertsThroughThePrimaryDisplayHeight() {
    #expect(NativePlatform.appKitPoint(CGPoint(x: 120, y: 230), mainDisplayHeight: 900) == CGPoint(x: 120, y: 670))
    #expect(NativePlatform.appKitPoint(CGPoint(x: -800, y: -200), mainDisplayHeight: 900) == CGPoint(x: -800, y: 1100))
    #expect(NativePlatform.appKitPoint(CGPoint(x: 2100, y: 1200), mainDisplayHeight: 900) == CGPoint(x: 2100, y: -300))
}
