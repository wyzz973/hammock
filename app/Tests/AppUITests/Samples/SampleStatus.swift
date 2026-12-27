import AppCore
import AppUI
import Foundation

/// 几种典型的现状。底子是全新的那份（FreshStatus.swift），下面每一份只写和它不一样的地方，也是真的设置命令录下来的。密钥都是假的。
public enum SampleStatus: String, CaseIterable, Sendable {
    /// 刚装上，什么都没有。
    case fresh
    /// 只添加了 DeepSeek，语音用本机识别。
    case deepseek
    /// 添加了三个：DeepSeek 是主模型，OpenAI 是视觉模型，MOSS 做语音识别。
    case three
    /// 主模型、语言、保持屏幕常亮是环境变量定死的；OpenAI 的密钥和地址也是。
    case environment
    /// 设置文件读坏了，用备份顶着；密钥那份也坏了，没有备份。
    case broken
    /// 视觉模型选了 OpenAI，语音识别选了 MOSS，两个的密钥都没有。
    case lostKey
    /// 实时语音。
    case live
    /// 用的是自己填地址的；还添加了一个要多填一格的。
    case own
    /// 实时语音选了百炼，密钥填了，业务空间 ID 没填。
    case halfway

    public var status: SettingsStatus {
        var json = Self.read(freshStatus)
        for (key, new) in Self.read("{\(changes)}") {
            let old = json[key] as? [String: Any], more = new as? [String: Any]
            json[key] = old != nil && more != nil ? old!.merging(more!) { $1 } : new
        }
        var choices = json["choices"] as! [String: [[String: Any]]]
        if self == .own { choices["model"]!.append(["id": "m_1", "label": "本机的 Qwen", "model": "qwen3-vl", "connection": "c_1", "vendor": "compatible", "ready": true, "mine": true]) }
        json["choices"] = choices
        // 样子写错了就该当场停下：假数据要和真的一样
        var status = try! JSONDecoder().decode(SettingsStatus.self, from: JSONSerialization.data(withJSONObject: json))
        status.recount()
        return status
    }

    private static func read(_ text: String) -> [String: Any] { try! JSONSerialization.jsonObject(with: Data(text.utf8)) as! [String: Any] }

    private var changes: String {
        switch self {
        case .fresh: ""
        case .deepseek: #"""
            "connections": [{"id": "deepseek", "vendor": "deepseek", "name": "DeepSeek", "hasKey": true, "tail": "4f2a", "from": "credentials"}],
            "roles": {"hands": {"value": null, "from": "default", "using": "deepseek-flash", "why": "default"}, "standby": {"value": null, "from": "default", "using": null, "why": "same"}},
            "voice": {"mode": "ear", "value": "on-device", "from": "config", "using": "on-device", "why": "chosen", "locale": "zh-CN", "sound": true, "screen": false},
            "sees": [{"who": "DeepSeek", "what": "screen", "when": ["always"]}, {"who": "DeepSeek", "what": "words", "when": ["always"]}]
            """#
        case .three: #"""
            "connections": [{"id": "deepseek", "vendor": "deepseek", "name": "DeepSeek", "hasKey": true, "tail": "4f2a", "from": "credentials"}, {"id": "openai", "vendor": "openai", "name": "OpenAI", "hasKey": true, "tail": "91bc", "from": "credentials"}, {"id": "moss", "vendor": "moss", "name": "MOSS", "hasKey": true, "tail": "07de", "from": "credentials"}],
            "roles": {"hands": {"value": null, "from": "default", "using": "deepseek-flash", "why": "default"}, "careful": {"value": "gpt-6.1-terra", "from": "config", "using": "gpt-6.1-terra", "why": "chosen"}, "standby": {"value": null, "from": "default", "using": "gpt-6.1-terra", "why": "careful_covers"}},
            "voice": {"mode": "ear", "value": "moss-ear", "from": "config", "using": "moss-ear", "why": "chosen", "locale": "zh-CN", "sound": true, "screen": false},
            "sees": [{"who": "DeepSeek", "what": "screen", "when": ["always"]}, {"who": "OpenAI", "what": "screen", "when": ["icons", "routes", "stuck", "hands_down"]}, {"who": "DeepSeek", "what": "words", "when": ["always"]}, {"who": "OpenAI", "what": "words", "when": ["icons", "stuck", "hands_down"]}, {"who": "MOSS", "what": "audio", "when": ["listening"]}, {"who": "MOSS", "what": "names", "when": ["listening"]}]
            """#
        case .environment: #"""
            "connections": [{"id": "deepseek", "vendor": "deepseek", "name": "DeepSeek", "hasKey": true, "tail": "4f2a", "from": "credentials"}, {"id": "openai", "vendor": "openai", "name": "OpenAI", "hasKey": true, "tail": "91bc", "from": "env", "host": "gateway.example"}],
            "roles": {"hands": {"value": "gpt-6.1-terra", "from": "env", "using": "gpt-6.1-terra", "why": "chosen"}, "careful": {"value": null, "from": "default", "using": null, "why": "not_needed"}, "standby": {"value": null, "from": "default", "using": "deepseek-flash", "why": "auto"}},
            "voice": {"mode": "ear", "value": "on-device", "from": "config", "using": "on-device", "why": "chosen", "locale": "zh-CN", "sound": true, "screen": false},
            "sees": [{"who": "OpenAI（经 gateway.example）", "what": "screen", "when": ["always"]}, {"who": "DeepSeek", "what": "screen", "when": ["hands_down"]}, {"who": "OpenAI（经 gateway.example）", "what": "words", "when": ["always"]}, {"who": "DeepSeek", "what": "words", "when": ["hands_down"]}],
            "settings": {"voiceLocale": {"value": "zh-CN", "from": "env", "using": "zh-CN"}, "screenKeepAwake": {"value": false, "from": "env", "using": false}}
            """#
        case .broken: #"""
            "broken": [{"file": "config.json", "path": "\#(NSHomeDirectory())/.config/hammock/config.json", "using": "backup"}, {"file": "credentials.json", "path": "\#(NSHomeDirectory())/.config/hammock/credentials.json", "using": "defaults"}],
            "connections": [{"id": "deepseek", "vendor": "deepseek", "name": "DeepSeek", "hasKey": false, "tail": null, "from": null}],
            "voice": {"mode": "ear", "value": "on-device", "from": "config", "using": "on-device", "why": "chosen", "locale": "zh-CN", "sound": true, "screen": false}
            """#
        case .lostKey: #"""
            "connections": [{"id": "deepseek", "vendor": "deepseek", "name": "DeepSeek", "hasKey": true, "tail": "4f2a", "from": "credentials"}],
            "roles": {"hands": {"value": null, "from": "default", "using": "deepseek-flash", "why": "default"}, "careful": {"value": "gpt-6.1-terra", "from": "config", "using": "gpt-6.1-terra", "why": "no_key"}, "standby": {"value": null, "from": "default", "using": "gpt-6.1-terra", "why": "no_key"}},
            "voice": {"mode": "ear", "value": "moss-ear", "from": "config", "using": "on-device", "why": "no_key", "locale": "zh-CN", "sound": true, "screen": false},
            "sees": [{"who": "DeepSeek", "what": "screen", "when": ["always"]}, {"who": "DeepSeek", "what": "words", "when": ["always"]}]
            """#
        case .live: #"""
            "connections": [{"id": "deepseek", "vendor": "deepseek", "name": "DeepSeek", "hasKey": true, "tail": "4f2a", "from": "credentials"}, {"id": "gemini", "vendor": "gemini", "name": "Google", "hasKey": true, "tail": "c39e", "from": "credentials"}],
            "roles": {"hands": {"value": null, "from": "default", "using": "deepseek-flash", "why": "default"}, "standby": {"value": null, "from": "default", "using": null, "why": "same"}},
            "voice": {"mode": "live", "value": "gemini-live", "from": "config", "using": "gemini-live", "why": "chosen", "locale": "zh-CN", "sound": false, "screen": false},
            "sees": [{"who": "DeepSeek", "what": "screen", "when": ["always"]}, {"who": "DeepSeek", "what": "words", "when": ["always"]}, {"who": "Google", "what": "audio", "when": ["always"]}, {"who": "Google", "what": "progress", "when": ["always"]}],
            "settings": {"voiceSound": {"value": false, "from": "config", "using": false}}
            """#
        case .own: #"""
            "connections": [{"id": "qwen", "vendor": "qwen", "name": "阿里云百炼", "hasKey": true, "tail": "77aa", "from": "credentials", "fields": {"workspace": "ws-0000"}}, {"id": "c_1", "vendor": "compatible", "name": "本机的", "baseUrl": "http://localhost:11434/v1", "hasKey": false, "tail": null, "from": null}],
            "roles": {"hands": {"value": "m_1", "from": "config", "using": "m_1", "why": "chosen"}},
            "voice": {"mode": "ear", "value": "on-device", "from": "config", "using": "on-device", "why": "chosen", "locale": "zh-CN", "sound": true, "screen": false},
            "sees": [{"who": "本机的", "what": "screen", "when": ["always"]}, {"who": "本机的", "what": "words", "when": ["always"]}]
            """#
        case .halfway: #"""
            "connections": [{"id": "deepseek", "vendor": "deepseek", "name": "DeepSeek", "hasKey": true, "tail": "4f2a", "from": "credentials"}, {"id": "qwen", "vendor": "qwen", "name": "阿里云百炼", "hasKey": true, "tail": "77aa", "from": "credentials"}],
            "roles": {"hands": {"value": null, "from": "default", "using": "deepseek-flash", "why": "default"}, "standby": {"value": null, "from": "default", "using": null, "why": "same"}},
            "voice": {"mode": "live", "value": "qwen-audio-live", "from": "config", "using": null, "why": "no_key", "lacking": "no_base", "locale": "zh-CN", "sound": true, "screen": false},
            "sees": [{"who": "DeepSeek", "what": "screen", "when": ["always"]}, {"who": "DeepSeek", "what": "words", "when": ["always"]}]
            """#
        }
    }
}

extension SettingsStatus {
    /// 添加的服务商变了：哪几个模型现在能用，照主机的规矩重算。有密钥，这种用法另外要的几格也填了，才算。
    package mutating func recount() {
        for (list, kind) in [(\Choices.model, ModelKind.model), (\.ear, .ear), (\.live, .live)] {
            for i in choices[keyPath: list].indices {
                let one = choices[keyPath: list][i], home = connections.first { $0.id == one.connection }
                guard one.vendor != nil, one.vendor != "compatible" else { continue }
                let filled = vendor(one.vendor)?.fields.allSatisfy { !$0.kinds.contains(kind) || home?.fields?[$0.id] != nil } ?? true
                choices[keyPath: list][i].ready = home?.hasKey == true && filled
            }
        }
    }
}

extension SettingsStatus.Left {
    /// 没带过来的一份：哪个文件，为什么。
    package init(_ file: String, _ why: Why) { self = try! JSONDecoder().decode(Self.self, from: Data(#"{"file":"\#(file)","why":"\#(why.rawValue)"}"#.utf8)) }
}

extension VoiceStatus {
    /// 对话那边报上来的一种毛病。
    package static func ended(_ code: String) -> VoiceStatus { VoiceStatus(available: true, state: "ended", muted: false, reason: "error", code: code) }
}
