// 表格的一行整行取回：结果怎么换算，哪些节点要留给调用方单独读。
// 元素引用是现造的，不和任何应用通信。
import ApplicationServices
import Foundation
import Testing
@testable import HammockDriver

/// 互不相等的元素引用。只拿来当键，从不向它们发消息。
private func element(_ index: Int32) -> AXUIElement { AXUIElementCreateApplication(900_000 + index) }
private func axError(_ code: AXError) -> CFTypeRef { var code = code; return AXValueCreate(.axError, &code)! }
/// 系统返回的是 CFDictionary，键是元素引用。元素不能复制，写不成 NSDictionary 字面量，从 Swift 的字典桥接过去。
private func hierarchy(_ nodes: [AXUIElement: NSDictionary]) -> NSDictionary { nodes as NSDictionary }

@Test func subtreeResultsBecomeTheSameAttributesAsABatchRead() throws {
    let row = element(1), cell = element(2), child = element(3)
    let nodes = hierarchy([
        row: ["AXRole": ["value": "AXRow"], "AXChildren": ["value": [cell, child], "count": 2], "AXTitle": ["error": axError(.attributeUnsupported)]],
        cell: ["AXRole": ["value": "AXCell"], "AXTitle": ["value": "张伟"]],
    ])
    let result = AXSubtreeReader.attributes(nodes, names: ["AXRole", "AXTitle", "AXChildren"])
    #expect(result.count == 2)
    let first = try #require(result[row])
    #expect(first["AXRole"] as? String == "AXRow")
    #expect((first["AXChildren"] as? [AXUIElement])?.count == 2)
    // 出错的给包着的错误，没有值的给空值，和批量读一样：两样读出来都是“没有”。
    #expect(first["AXTitle"].map { CFEqual($0, axError(.attributeUnsupported)) } == true)
    #expect(result[cell]?["AXChildren"].map { CFEqual($0, kCFNull) } == true)
    #expect(result[cell]?["AXTitle"] as? String == "张伟")
}

@Test func incompleteSubtreeNodesAreLeftForAnIndividualRead() {
    let partial = element(1), roleless = element(2), truncated = element(3), good = element(4)
    let nodes = hierarchy([
        partial: ["AXRole": ["value": "AXGroup"], "incmplt": true],
        roleless: ["AXTitle": ["value": "x"]],
        truncated: ["AXRole": ["value": "AXRow"], "AXChildren": ["value": [good], "count": 5]],
        good: ["AXRole": ["value": "AXCell"]],
    ])
    #expect(Set(AXSubtreeReader.attributes(nodes, names: ["AXRole", "AXChildren"]).keys) == [good])
}
