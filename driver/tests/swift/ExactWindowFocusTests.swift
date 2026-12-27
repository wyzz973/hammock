// 把别的空间的窗口变成主窗口时发给窗口服务器的那条记录。
import Testing
@testable import HammockDriver

@Test func theKeyWindowRecordNamesTheWindowAndItsRole() {
    let record = ExactWindowFocus.keyWindowRecord(0x0102_0304, kind: 0x02)
    #expect(record.count == 0xF8)
    #expect(Array(record[0x3C..<0x40]) == [0x04, 0x03, 0x02, 0x01])
    #expect(record[0x04] == 0xF8 && record[0x08] == 0x02 && record[0x3A] == 0x10)
    #expect(record[0x20..<0x30].allSatisfy { $0 == 0xFF })
}
