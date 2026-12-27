// 整行取回：表格里的一行，一次往返拿到这一行所有节点的属性，内容和逐个读完全一样。逐个读一个节点要两到四次进程间往返，467 个节点的表格窗口要 250 毫秒左右。
import ApplicationServices
import Foundation

/// HIServices 导出的整棵取回。系统的 SDK 里有这个符号，但没有文档，所以按名字查，查不到就不用。
/// 实测（macOS 27）：深度和数组长度两个选项管不住遍历，对整个窗口用会让对方的界面线程一口气忙到读完（3000 个节点要将近一秒）。
/// 所以只对表格的一行用：一行通常十来个节点，块与块之间照常响应停止，也照常受元素数上限约束。
struct AXSubtreeReader: @unchecked Sendable {
    typealias Function = @convention(c) (AXUIElement, CFArray, CFDictionary?, UnsafeMutablePointer<Unmanaged<CFTypeRef>?>) -> AXError

    /// 结果字典里的键。系统把它们导出成常量，照样按名字查。
    struct Keys: Sendable, Equatable {
        var value = "value"
        var error = "error"
        var count = "count"
        var incomplete = "incmplt"
    }

    let function: Function
    let keys: Keys
    private let options: CFDictionary

    init?(framework: UnsafeMutableRawPointer?) {
        guard let framework, let symbol = dlsym(framework, "AXUIElementCopyHierarchy") else { return nil }
        func constant(_ name: String) -> String? {
            dlsym(framework, "kAXUIElementCopyHierarchy" + name).map { $0.assumingMemoryBound(to: CFString.self).pointee as String }
        }
        guard let value = constant("ResultValueKey"), let error = constant("ResultErrorKey"), let count = constant("ResultCountKey"),
              let incomplete = constant("IncompleteResultKey"), let arrays = constant("ArrayAttributesKey"),
              let errors = constant("ReturnAttributeErrorsKey") else { return nil }
        function = unsafeBitCast(symbol, to: Function.self)
        keys = Keys(value: value, error: error, count: count, incomplete: incomplete)
        options = [arrays: ["AXChildren"], errors: true] as [String: Any] as CFDictionary
    }

    /// 元素和它所有后代的属性；对方不支持、超时或结果不是字典时返回 nil。
    func read(_ element: AXUIElement, names: [String]) -> [AXUIElement: [String: CFTypeRef]]? {
        var output: Unmanaged<CFTypeRef>?
        let error = function(element, names as CFArray, options, &output)
        guard let result = output?.takeRetainedValue(), error == .success, let nodes = result as? NSDictionary else { return nil }
        return Self.attributes(nodes, names: names, keys: keys)
    }

    /// 把结果换成和批量读属性同样的形式：有值给值，出错给 AXValue 包着的错误，两样都没有就是没有值。
    /// 标了不完整的、没有角色的、子节点列表被截短的节点不要，留给调用方单独读。
    static func attributes(_ nodes: NSDictionary, names: [String], keys: Keys = Keys()) -> [AXUIElement: [String: CFTypeRef]] {
        var result: [AXUIElement: [String: CFTypeRef]] = [:]
        result.reserveCapacity(nodes.count)
        for (key, node) in nodes {
            let key = key as CFTypeRef
            guard CFGetTypeID(key) == AXUIElementGetTypeID(), let node = node as? NSDictionary, node[keys.incomplete] == nil,
                  (node["AXRole"] as? NSDictionary)?[keys.value] != nil else { continue }
            var attributes: [String: CFTypeRef] = [:]
            attributes.reserveCapacity(names.count)
            var whole = true
            for name in names {
                guard let entry = node[name] as? NSDictionary else { attributes[name] = kCFNull; continue }
                guard let value = entry[keys.value] else {
                    attributes[name] = entry[keys.error].map { $0 as CFTypeRef } ?? kCFNull
                    continue
                }
                if let count = entry[keys.count] as? Int, (value as? NSArray)?.count != count { whole = false; break }
                attributes[name] = value as CFTypeRef
            }
            if whole { result[unsafeDowncast(key, to: AXUIElement.self)] = attributes }
        }
        return result
    }
}
