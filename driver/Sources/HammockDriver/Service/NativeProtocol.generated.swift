// 最初由 DSH 的 native/generate-protocol.ts 生成；那个生成器依赖本仓库没有的内部包。
// 现在与 protocol.schema.json 一起手工维护，tests/swift/ProtocolSchemaTests.swift 校验两者逐项一致。
enum NativeProtocol {
    static let fields: [String: Set<String>] = [
        "elementAt": ["timeoutMs", "x", "y"],
        "findLike": ["max", "near", "radius", "region", "sample", "timeoutMs"],
        "frontElements": ["excludeBundleIds", "maxElements", "maxTexts", "timeoutMs"],
        "locateText": ["radius", "text", "timeoutMs", "x", "y"],
        "lookScreen": ["after", "display", "excludeBundleIds", "excludeWindowIds", "image", "quietMs", "since", "text", "timeoutMs", "trail"],
        "openForward": ["app", "onlyBundleIds", "url"],
        "openPermissionSettings": ["permission", "settingsMessage"],
        "permissionStatus": ["fresh"],
        "raiseWindow": ["windowId"],
        "reflex": ["act", "gapMs", "idleMs", "max", "onlyBundleIds", "region", "same", "sample", "totalMs", "windowId"],
        "requestPermission": ["backLabel", "finderLabel", "instruction", "permission", "pollIntervalMs", "settingsMessage", "unavailableMessage"],
        "requestScreenKeyframe": ["streamId"],
        "screenInput": ["button", "cornerMs", "count", "do", "durationMs", "dx", "dy", "expect", "holdMs", "key", "modifiers", "onlyBundleIds", "path", "text", "x", "y"],
        "screenText": ["display", "region", "timeoutMs"],
        "shapesAt": ["radius", "timeoutMs", "x", "y"],
        "startScreenStream": ["bitrateKbps", "display", "excludeWindowIds", "fps", "keyframeIntervalMs", "maxLongSide", "pauseForBundleIds", "source", "windowId"],
        "stopScreen": [],
        "stopScreenStream": ["streamId"],
        "systemVolume": ["muted", "set", "step"],
        "watchInput": ["on"],
    ]
    static let stringEnums: [String: [String: Set<String>]] = [
        "openPermissionSettings": ["permission": ["accessibility", "screenRecording"]],
        "requestPermission": ["permission": ["accessibility", "screenRecording"]],
        "screenInput": ["button": ["left", "middle", "right"], "do": ["click", "down", "drag", "key", "move", "scroll", "type", "up"], "modifiers": ["alt", "command", "control", "ctrl", "fn", "option", "shift", "win"]],
        "startScreenStream": ["source": ["screen", "test-pattern"]],
    ]
}
