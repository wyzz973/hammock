// JSON values and immutable process/window data exchanged between helper executors.
import Foundation

indirect enum JSONValue: Codable, Sendable, Equatable {
    case null
    case bool(Bool)
    case number(Double)
    case string(String)
    case array([JSONValue])
    case object([String: JSONValue])

    init(from decoder: Decoder) throws {
        let value = try decoder.singleValueContainer()
        if value.decodeNil() { self = .null }
        else if let flag = try? value.decode(Bool.self) { self = .bool(flag) }
        else if let number = try? value.decode(Double.self) { self = .number(number) }
        else if let text = try? value.decode(String.self) { self = .string(text) }
        else if let values = try? value.decode([JSONValue].self) { self = .array(values) }
        else { self = .object(try value.decode([String: JSONValue].self)) }
    }

    func encode(to encoder: Encoder) throws {
        var value = encoder.singleValueContainer()
        switch self {
        case .null: try value.encodeNil()
        case .bool(let flag): try value.encode(flag)
        case .number(let number): try value.encode(number)
        case .string(let text): try value.encode(text)
        case .array(let values): try value.encode(values)
        case .object(let values): try value.encode(values)
        }
    }

    var object: [String: JSONValue]? {
        guard case .object(let value) = self else { return nil }
        return value
    }
    var string: String? {
        guard case .string(let value) = self else { return nil }
        return value
    }
    var number: Double? {
        guard case .number(let value) = self else { return nil }
        return value
    }
    subscript(_ key: String) -> JSONValue { object?[key] ?? .null }
}

struct NativeFailure: Error, Sendable {
    let code: String
    let message: String
    /// 写进错误回复的额外字段，例如 APP_NOT_FOUND 的 candidates。不能覆盖 code 和 message。
    let details: [String: JSONValue]?

    init(code: String, message: String, details: [String: JSONValue]? = nil) {
        self.code = code
        self.message = message
        self.details = details
    }

    /// 错误回复里的 error 对象：code、message，加上 details 里的字段。
    var body: JSONValue {
        var fields = details ?? [:]
        fields["code"] = .string(code)
        fields["message"] = .string(message)
        return .object(fields)
    }
}

struct NativeRequest: Sendable {
    let id: String
    let method: String
    let params: JSONValue

    init(data: Data) throws {
        let invalid = NativeFailure(code: "INVALID_REQUEST", message: "Expected id, method and params")
        let decoded = try JSONDecoder().decode(JSONValue.self, from: data)
        guard let object = decoded.object, Set(object.keys) == ["id", "method", "params"],
              Self.envelopeSeparatorCount(data) == object.count - 1,
              let id = object["id"]?.string, let method = object["method"]?.string,
              let params = object["params"] else { throw invalid }
        self.id = id
        self.method = method
        self.params = params
    }

    // Foundation collapses repeated object keys. A validated envelope has one
    // separator fewer than fields outside strings and nested values.
    private static func envelopeSeparatorCount(_ data: Data) -> Int {
        var depth = 0
        var quoted = false
        var escaped = false
        var separators = 0
        for byte in data {
            if quoted {
                if escaped { escaped = false }
                else if byte == 92 { escaped = true }
                else if byte == 34 { quoted = false }
                continue
            }
            switch byte {
            case 34: quoted = true
            case 123, 91: depth += 1
            case 125, 93: depth -= 1
            case 44: if depth == 1 { separators += 1 }
            default: break
            }
        }
        return separators
    }
}

struct ProcessIdentity: Hashable, Sendable {
    let pid: Int32
    let startedSeconds: UInt64
    let startedMicroseconds: UInt64
}
