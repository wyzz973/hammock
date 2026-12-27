// protocol.schema.json 与 NativeProtocol 的字段表、枚举表手工维护，这里逐项校验两者一致。
import Foundation
import Testing
@testable import HammockDriver

private func schema() throws -> [String: Any] {
    let url = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        .appendingPathComponent("protocol.schema.json")
    return try #require(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
}

/// 一个方法的参数可以是单个对象，也可以是 anyOf/oneOf 的几种对象（例如点击的元素目标和坐标目标）。
private func properties(_ value: [String: Any]) -> [String: [String: Any]] {
    var output = value["properties"] as? [String: [String: Any]] ?? [:]
    for key in ["anyOf", "oneOf", "allOf"] {
        for variant in value[key] as? [[String: Any]] ?? [] { output.merge(properties(variant)) { first, _ in first } }
    }
    return output
}

private func methods() throws -> [String: [String: [String: Any]]] {
    let variants = try #require(try schema()["oneOf"] as? [[String: Any]])
    var output: [String: [String: [String: Any]]] = [:]
    for variant in variants {
        let envelope = try #require(variant["properties"] as? [String: Any])
        let method = try #require((envelope["method"] as? [String: Any])?["const"] as? String)
        let params = try #require(envelope["params"] as? [String: Any])
        #expect(output[method] == nil, "Duplicate schema entry for \(method)")
        output[method] = properties(params)
    }
    return output
}

@Test func schemaAndFieldTableListTheSameMethodsAndParameters() throws {
    let schema = try methods()
    #expect(Set(schema.keys) == Set(NativeProtocol.fields.keys))
    for (method, fields) in NativeProtocol.fields {
        #expect(Set(schema[method]?.keys.map { $0 } ?? []) == fields, "Parameters differ for \(method)")
    }
}

@Test func schemaAndEnumTableListTheSameStringEnums() throws {
    var schemaEnums: [String: [String: Set<String>]] = [:]
    for (method, fields) in try methods() {
        for (name, spec) in fields {
            let values = spec["enum"] as? [String] ?? (spec["items"] as? [String: Any])?["enum"] as? [String]
            if let values { schemaEnums[method, default: [:]][name] = Set(values) }
        }
    }
    #expect(schemaEnums == NativeProtocol.stringEnums)
}

@Test func readyFrameAnnouncesLiveFeaturesWithoutChangingTheHandshakeFields() throws {
    let options = try SharedHelperOptions(arguments: ["--serve", "--runtime-key", String(repeating: "a", count: 64),
                                                      "--runtime-directory", "/tmp/hammock-driver-test", "--startup-timeout-ms", "1000"])
    let ready = options.ready(pid: 42, instanceID: "x")
    #expect(ready["type"] == .string("ready") && ready["protocol"] == .number(1) && ready["pid"] == .number(42))
    #expect(ready["features"] == .array(["esc-stop", "permission-fresh", "screen", "screen-like", "screen-reflex", "screen-shapes", "screen-stream", "screen-text",
                                         "stop"].map(JSONValue.string)))
}
