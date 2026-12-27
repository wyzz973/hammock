// Wire validation does not require desktop access.
import Foundation
import Testing
@testable import HammockDriver

@Test func preservesJSONKindsAndNulls() throws {
    let value = JSONValue.object([
        "missing": .null,
        "flags": .array([.bool(true), .bool(false)]),
        "number": .number(1),
        "text": .string("中文 🧪"),
    ])
    let encoded = try JSONEncoder().encode(value)
    #expect(try JSONDecoder().decode(JSONValue.self, from: encoded) == value)
    #expect(value["absent"] == .null)
    #expect(value["flags"].number == nil)
    #expect(value["number"].string == nil)
}

@Test(arguments: [
    "{}", "[]", "null", "true",
    #"{"id":7,"method":"stopScreen","params":{}}"#,
    #"{"id":"a","method":null,"params":{}}"#,
    #"{"id":"a","method":"stopScreen"}"#,
    #"{"id":"a","method":"stopScreen","params":{},"extra":true}"#,
    #"{"id":"a","method":"stopScreen","params":{},"prepare":true}"#,
    #"{"id":"a","id":"b","method":"stopScreen","params":{}}"#,
    #"{"id":"a","method":"stopScreen","params":{},"params":{}}"#,
])
func refusesInvalidRequestEnvelopes(_ source: String) {
    #expect(throws: NativeFailure.self) {
        try NativeRequest(data: Data(source.utf8))
    }
}

@Test func retainsTheRequestIDForMethodLevelParameterErrors() throws {
    let request = try NativeRequest(data: Data(#"{"id":"call-7","method":"stopScreen","params":[]}"#.utf8))
    #expect(request.id == "call-7")
    #expect(request.method == "stopScreen")
    #expect(request.params == .array([]))
}

@Test func separatesUnsupportedMethodsFromInvalidParameters() throws {
    let unsupported = try NativeRequest(data: Data(#"{"id":"call","method":"absent","params":{}}"#.utf8))
    do {
        _ = try RequestParameters(unsupported)
        Issue.record("Unsupported operation was admitted")
    } catch let error as NativeFailure {
        #expect(error.code == "UNSUPPORTED")
    }
    for source in [
        #"{"id":"call","method":"stopScreen","params":[]}"#,
        #"{"id":"call","method":"stopScreen","params":{"launch":true}}"#,
    ] {
        do {
            _ = try RequestParameters(NativeRequest(data: Data(source.utf8)))
            Issue.record("Invalid operation parameters were admitted")
        } catch let error as NativeFailure {
            #expect(error.code == "INVALID_ARGUMENT")
        }
    }
}

@Test func acceptsWindowIDStrings() throws {
    let request = try NativeRequest(data: Data(#"{"id":"call","method":"raiseWindow","params":{"windowId":"7"}}"#.utf8))
    let params = try RequestParameters(request)
    #expect(try params.windowID() == 7)
    #expect(try params.optionalWindowID() == 7)
}

@Test(arguments: ["true", "null", "7"])
func rejectsNonStringWindowIDs(_ value: String) throws {
    let request = try NativeRequest(data: Data("{\"id\":\"call\",\"method\":\"raiseWindow\",\"params\":{\"windowId\":\(value)}}".utf8))
    #expect(throws: NativeFailure.self) { try RequestParameters(request) }
}

@Test func validatesOptionalWindowIDsBeforeOperationDispatch() throws {
    let absent = try RequestParameters(NativeRequest(data: Data(#"{"id":"call","method":"reflex","params":{}}"#.utf8)))
    #expect(try absent.optionalWindowID() == nil)
    let numeric = try NativeRequest(data: Data(#"{"id":"call","method":"reflex","params":{"windowId":7}}"#.utf8))
    #expect(throws: NativeFailure.self) { try RequestParameters(numeric) }
}

@Test func rejectsRoundedIntegerOverflowWithoutTrapping() throws {
    let request = try NativeRequest(data: Data(#"{"id":"call","method":"screenInput","params":{"count":9223372036854775808}}"#.utf8))
    let params = try RequestParameters(request)
    #expect(throws: NativeFailure.self) { try params.integer("count", in: 0...Int.max) }
}

@Test func nestedSeparatorsAndEscapedQuotesDoNotChangeEnvelopeFieldCount() throws {
    let request = try NativeRequest(data: Data(#"{"id":"call","method":"screenInput","params":{"text":"comma, quote\" braces{}[] slash\\","nested":[1,{"x":2,"y":3}]}}"#.utf8))
    #expect(request.id == "call")
    #expect(request.params["nested"] == .array([.number(1), .object(["x": .number(2), "y": .number(3)])]))
}

@Test func flagsRejectNonBooleanWireValues() throws {
    func fresh(_ source: String) throws -> Bool? {
        try RequestParameters(NativeRequest(data: Data("{\"id\":\"status\",\"method\":\"permissionStatus\",\"params\":{\(source)}}".utf8))).optionalBoolean("fresh")
    }
    #expect(try fresh(#""fresh":true"#) == true && fresh(#""fresh":false"#) == false && fresh("") == nil)
    for source in ["1", "null", "\"true\""] {
        #expect(throws: NativeFailure.self) { try fresh("\"fresh\":\(source)") }
    }
}

@Test(arguments: ["null", "true", "[1]", "[\"\"]"])
func rejectsMalformedStringLists(_ value: String) throws {
    let request = try NativeRequest(data: Data("{\"id\":\"list\",\"method\":\"frontElements\",\"params\":{\"excludeBundleIds\":\(value)}}".utf8))
    #expect(throws: NativeFailure.self) { try RequestParameters(request).strings("excludeBundleIds") }
}
