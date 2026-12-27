import Foundation

/// 设置现在是什么样：设置命令的 status（docs/dev/product-contract.md 第 4 节）。名字和字段照那里的，多出来的字段不理。
/// 密钥不在里面，只有“有没有”和末 4 位。
public struct SettingsStatus: Codable, Equatable, Sendable {
    /// 读不懂的文件，和现在拿什么顶着；都好好的是 nil。
    public var broken: [Broken]?
    public var vendors: [Vendor]
    public var connections: [Connection]
    public var choices: Choices
    public var roles: Roles
    public var voice: Voice
    /// 照现在的设置，什么会发给谁。隐私页和换模型时的提醒只用它，界面自己不推。
    public var sees: [Seen]
    public var settings: Settings
    public var shell: Shell
    /// 刚改的要重启主机才生效。只有 set 和 reset 的回答里会是 true。
    public var restart: Bool
    /// 这儿还没有设置，改名以前的那份还在，能带过来（SettingsService.bringOld）。
    public var importable: Bool
    /// 带的时候没带成的几份。只有 bringOld 的回答里会有。
    public var left: [Left]

    public struct Broken: Codable, Equatable, Sendable {
        public enum Using: String, CodeWord { case backup, defaults, unknown }
        public var file: String
        /// 在哪儿：话里写给他看，也在访达里指给他。
        public var path: String
        public var using: Using
    }

    /// 没带过来的一份旧设置。
    public struct Left: Codable, Equatable, Sendable {
        /// broken 是里面写坏了；unreadable 是太大，或者不是他自己的普通文件。
        public enum Why: String, CodeWord { case broken, unreadable, unknown }
        public var file: String
        public var why: Why
    }

    /// 能接的一家服务。
    public struct Vendor: Codable, Equatable, Sendable, Identifiable {
        /// 除了密钥还要填的一格，比如百炼的业务空间编号。填的放进 ConnectionDraft.fields。
        public struct Field: Codable, Equatable, Sendable, Identifiable {
            public var id: String
            public var name: String
            public var hint: String
            /// 去哪儿看。
            public var url: String?
            /// 用哪几种模型才要填；别的不填也行。
            public var kinds: [ModelKind]
        }
        /// 自己填地址的那一项是 compatible。
        public var id: String
        public var name: String
        public var blurb: String
        public var kinds: [ModelKind]
        /// 去哪儿拿密钥。
        public var keyUrl: String?
        public var keyRequired: Bool
        /// 用真密钥跑通的日期；nil 是还没试过。
        public var verified: String?
        /// 选了这一家时先推荐哪个（choices 里的编号）；nil 是让他自己挑。
        public var pick: String?
        public var fields: [Field]
    }

    /// 接好的一家。
    public struct Connection: Codable, Equatable, Sendable, Identifiable {
        public enum From: String, CodeWord {
            case credentials, config = "config.json", env, unknown
            /// 用户自己写的那份，我们不改也不删。
            case secrets = "secrets.env"
        }
        public var id: String
        public var vendor: String
        public var name: String
        /// 只有自己填地址的有。
        public var baseUrl: String?
        /// 用的不是目录里的地址时，实际连的是哪台主机。
        public var host: String?
        public var hasKey: Bool
        /// 密钥的末 4 位；太短的不给。
        public var tail: String?
        /// 密钥从哪儿来；没有密钥是 nil。
        public var from: From?
        /// 厂商另外要的几格，填过的才有（Vendor.fields 里的编号 → 填的什么）。
        public var fields: [String: String]?
    }

    /// 能选的一个模型。
    public struct Choice: Codable, Equatable, Sendable, Identifiable {
        /// 写进 screenProfile、voiceProfile 这些键里的就是它。
        public var id: String
        public var label: String
        public var model: String
        public var connection: String
        public var vendor: String?
        /// 现在就能用：有密钥，或者用不着密钥。
        public var ready: Bool
        /// 用户自己加的。
        public var mine: Bool
        /// 试通的日期；nil 是还没试过。听写和实时对话的才有。
        public var verified: String?
        /// 下面三样只有实时对话的有。看得了屏幕：
        public var vision: Bool
        /// 能只要文字、不生成声音。
        public var textOnly: Bool
        /// 收在“更多”里。
        public var more: Bool
    }

    public struct Choices: Codable, Equatable, Sendable {
        public var model: [Choice]
        public var ear: [Choice]
        public var live: [Choice]

        public subscript(kind: ModelKind) -> [Choice] {
            switch kind {
            case .model: model
            case .ear: ear
            case .live: live
            }
        }
    }

    /// 一项设置是谁定的。env 是被环境变量定死了，界面只读。
    public enum From: String, CodeWord { case env, config, `default`, unknown }

    /// 动手、细看、顶班里的一个。
    public struct Role: Codable, Equatable, Sendable {
        /// 说的是 using，或者为什么没有（host/models/roles.mjs）。
        public enum Why: String, CodeWord {
            case `default`, chosen
            /// 没写，配了密钥就自动用上。
            case auto
            /// 有细看的，就由它顶班。
            case carefulCovers = "careful_covers"
            case off
            /// 该用的那家没有密钥。写着的、缺省的，using 照样写着是谁；没写、自动的那个，using 是 nil。
            case noKey = "no_key"
            /// 动手的自己就看得准。
            case notNeeded = "not_needed"
            /// 选的就是动手的那个。
            case same
            /// 写位置的办法和动手的不一样，不能搭着用。
            case otherSpace = "other_space"
            case noVision = "no_vision"
            /// 没有这个模型。
            case missing
            case unknown
        }
        /// 他写下来的，可能是 off；没写是 nil。
        public var value: String?
        public var from: From
        /// 现在实际用的；nil 是没有。
        public var using: String?
        public var why: Why
    }

    public struct Roles: Codable, Equatable, Sendable {
        public var hands: Role
        public var careful: Role
        public var standby: Role
    }

    /// 怎么和它说话。
    public struct Voice: Codable, Equatable, Sendable {
        public enum Mode: String, CodeWord { case ear, live, off, unknown }
        public enum Why: String, CodeWord {
            case `default`, chosen
            /// 选的那家没有密钥：听写用这台 Mac 的顶着，实时对话接不上。
            case noKey = "no_key"
            /// 写着的名字没有这一个；也用来接住这一版不认识的。
            case unknown
        }
        public var mode: Mode
        public var value: String?
        public var from: From
        public var using: String?
        public var why: Why
        /// 听哪种话，zh-CN 这样。
        public var locale: String
        /// 实时对话出不出声。
        public var sound: Bool
        /// 对话时也给它看屏幕。这一版没有开关，只如实说。
        public var screen: Bool
    }

    /// 什么、在什么时候、会发给谁。
    public struct Seen: Codable, Equatable, Sendable {
        public enum What: String, CodeWord {
            /// 屏幕画面。
            case screen
            /// 你说的话，已经转成字的。
            case words
            /// 说话的声音。
            case audio
            /// 屏幕上和你说的读音像的那几个名字。
            case names
            /// 做到哪一步、结果是什么。
            case progress
            case unknown
        }
        public enum When: String, CodeWord {
            case always
            /// 找没有字的图标。
            case icons
            /// 沿着路、沿着线走。
            case routes
            /// 卡住了要想一想。
            case stuck
            /// 动手的那个用不了。
            case handsDown = "hands_down"
            /// 你说话的时候。
            case listening
            case unknown
        }
        public var who: String
        public var what: What
        public var when: [When]
    }

    /// 一项设置。
    public struct Setting<Value: Codable & Equatable & Sendable>: Codable, Equatable, Sendable {
        /// 他写下来的；没写是 nil。
        public var value: Value?
        public var from: From
        /// 现在实际用的。
        public var using: Value
    }

    /// 用哪个模型、怎么说话不在这儿，在 roles 和 voice。
    public struct Settings: Codable, Equatable, Sendable {
        public var voiceLocale: Setting<String>
        /// 不进画面的应用（包标识）。
        public var screenHiddenApps: Setting<[String]>
        /// using 是 nil：用必应。
        public var screenSearchUrl: Setting<String?>
        public var screenKeepAwake: Setting<Bool>
        /// value 是 nil：从来没选过。第一次选实时对话时要写成 false。
        public var voiceSound: Setting<Bool>
        public var systemProxy: Setting<Bool>
        public var systemCertificates: Setting<Bool>
        public var checkUpdates: Setting<Bool>
    }

    /// 外壳自己存的两样，只读。要改给主机发 prefs（第 6 节）。
    public struct Shell: Codable, Equatable, Sendable {
        /// cmd+shift+k 这样；nil 是缺省的那个。
        public var hotkey: String?
        /// 少一点动画；nil 是跟着系统走。
        public var reduceMotion: Bool?
    }
}

/// 干什么用的模型：基础模型、听写、实时对话。
public enum ModelKind: String, Codable, CaseIterable, Sendable { case model, ear, live }

/// 一组代号。来了一个这一版不认识的，读成 unknown，不让整份都读不出来。
public protocol CodeWord: RawRepresentable, Codable, CaseIterable, Hashable, Sendable where RawValue == String {
    static var unknown: Self { get }
}

extension CodeWord {
    public init(from decoder: any Decoder) throws {
        self = Self(rawValue: try decoder.singleValueContainer().decode(String.self)) ?? .unknown
    }
}

// 有几格不是每次都有，读的时候补上缺省的。

extension KeyedDecodingContainer {
    fileprivate func read<Value: Decodable>(_ key: Key, or missing: Value) throws -> Value { try decodeIfPresent(Value.self, forKey: key) ?? missing }
    /// 不认识的那种模型，这一版也用不上，略过。
    fileprivate func kinds(_ key: Key) throws -> [ModelKind] { try read(key, or: [String]()).compactMap(ModelKind.init) }
}

extension SettingsStatus {
    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        broken = try c.decodeIfPresent([Broken].self, forKey: .broken)
        vendors = try c.decode([Vendor].self, forKey: .vendors)
        connections = try c.decode([Connection].self, forKey: .connections)
        choices = try c.decode(Choices.self, forKey: .choices)
        roles = try c.decode(Roles.self, forKey: .roles)
        voice = try c.decode(Voice.self, forKey: .voice)
        sees = try c.decode([Seen].self, forKey: .sees)
        settings = try c.decode(Settings.self, forKey: .settings)
        shell = try c.read(.shell, or: Shell())
        restart = try c.read(.restart, or: false)
        importable = try c.read(.importable, or: false)
        left = try c.read(.left, or: [])
    }
}

extension SettingsStatus.Vendor {
    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = try c.decode(String.self, forKey: .name)
        blurb = try c.read(.blurb, or: "")
        kinds = try c.kinds(.kinds)
        keyUrl = try c.decodeIfPresent(String.self, forKey: .keyUrl)
        keyRequired = try c.read(.keyRequired, or: true)
        verified = try c.decodeIfPresent(String.self, forKey: .verified)
        pick = try c.decodeIfPresent(String.self, forKey: .pick)
        fields = try c.read(.fields, or: [])
    }
}

extension SettingsStatus.Vendor.Field {
    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = try c.read(.name, or: id)
        hint = try c.read(.hint, or: "")
        url = try c.decodeIfPresent(String.self, forKey: .url)
        kinds = try c.kinds(.kinds)
    }
}

extension SettingsStatus.Choice {
    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        model = try c.read(.model, or: id)
        label = try c.read(.label, or: model)
        connection = try c.decode(String.self, forKey: .connection)
        vendor = try c.decodeIfPresent(String.self, forKey: .vendor)
        ready = try c.decode(Bool.self, forKey: .ready)
        mine = try c.read(.mine, or: false)
        verified = try c.decodeIfPresent(String.self, forKey: .verified)
        vision = try c.read(.vision, or: false)
        textOnly = try c.read(.textOnly, or: false)
        more = try c.read(.more, or: false)
    }
}

extension SettingsStatus.Voice {
    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        mode = try c.decode(Mode.self, forKey: .mode)
        value = try c.decodeIfPresent(String.self, forKey: .value)
        from = try c.decode(SettingsStatus.From.self, forKey: .from)
        using = try c.decodeIfPresent(String.self, forKey: .using)
        why = try c.read(.why, or: .default)
        locale = try c.decode(String.self, forKey: .locale)
        sound = try c.read(.sound, or: true)
        screen = try c.read(.screen, or: false)
    }
}

extension SettingsStatus.Settings {
    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        voiceLocale = try c.decode(SettingsStatus.Setting<String>.self, forKey: .voiceLocale)
        screenHiddenApps = try c.decode(SettingsStatus.Setting<[String]>.self, forKey: .screenHiddenApps)
        screenSearchUrl = try c.decode(SettingsStatus.Setting<String?>.self, forKey: .screenSearchUrl)
        screenKeepAwake = try c.decode(SettingsStatus.Setting<Bool>.self, forKey: .screenKeepAwake)
        voiceSound = try c.read(.voiceSound, or: SettingsStatus.Setting(from: .default, using: true))
        systemProxy = try c.decode(SettingsStatus.Setting<Bool>.self, forKey: .systemProxy)
        systemCertificates = try c.decode(SettingsStatus.Setting<Bool>.self, forKey: .systemCertificates)
        checkUpdates = try c.decode(SettingsStatus.Setting<Bool>.self, forKey: .checkUpdates)
    }
}
