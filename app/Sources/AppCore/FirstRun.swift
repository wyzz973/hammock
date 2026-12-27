import Foundation

/// 引导：要不要走、走到哪一步、记什么。只有规则，不画窗口；要看的现状由外面问好了送进来。
public enum FirstRun {
    /// 改名以前的设置带不带，四样东西，加最后试一句。rawValue 也是 first-run.json 里 skipped 的写法。
    public enum Step: String, Codable, CaseIterable, Sendable {
        case bring = "import"
        case think, hear, see, act
        case attempt = "try"
    }

    /// 先后只写在这里。
    public static let order: [Step] = [.bring, .think, .hear, .see, .act, .attempt]

    /// 能说不带的、能点“稍后”的。“想”不能：没有基础模型，别的给了也没用。
    public static let skippable: Set<Step> = [.bring, .hear, .see, .act]

    /// 现状。除了 agreed 是记着的，都要当场去问：他中途退出、去系统设置里改了什么、哪样后来被收回，再算一遍就停在对的那一步。
    public struct Facts: Equatable, Sendable {
        /// 怎么和它说话。
        public enum Voice: Equatable, Sendable {
            /// 不听，只打字。
            case off
            /// 听写，要用这台电脑自带的听写（别家连不上时也靠它顶）。
            case dictation(Ear)
            /// 实时对话，用不着自带的听写。
            case live
        }
        public enum Ear: Equatable, Sendable { case ready, missing, unsupported }

        /// 改名以前的设置还在，能带过来。走完过引导的人不再问，不算有。
        public var importable: Bool
        /// 有能用的基础模型。
        public var model: Bool
        /// 说清楚了画面和话会发给谁，他点过头（first-run.json 的 consent）。
        public var agreed: Bool
        public var voice: Voice
        public var permissions: Permissions

        public init(importable: Bool = false, model: Bool, agreed: Bool, voice: Voice, permissions: Permissions) {
            self.importable = importable
            self.model = model
            self.agreed = agreed
            self.voice = voice
            self.permissions = permissions
        }

        /// 这一样有了没有。
        public func has(_ step: Step) -> Bool {
            switch step {
            case .bring: return !importable
            case .think: return model && agreed
            case .hear:
                switch voice {
                case .off: return true
                case .live, .dictation(.ready): return permissions.mic == .granted
                case .dictation: return false
                }
            case .see: return permissions.screenRecording
            // 只给了几个应用不算：点别的应用，系统会悄悄把点击丢掉
            case .act: return permissions.control == .all
            case .attempt: return false
            }
        }
    }

    /// 停在哪一步：按先后，头一个还没有、也没跳过的。都过了就是试一句；到了那一步才起主机。
    public static func step(_ facts: Facts, skipped: Set<Step> = []) -> Step {
        order.first { !facts.has($0) && !skipped.intersection(skippable).contains($0) } ?? .attempt
    }

    // MARK: 打开应用以后先做什么

    public enum Opening: Equatable, Sendable {
        case host
        /// 主机照常起，引导也接着出来：走完过的人正重新走一遍。
        case again
        /// 出引导，主机不起。resume：上次没走完，接着走。
        case onboarding(resume: Bool)
        /// 放的地方用不了，先请他挪走。主机不起，引导的别的几步也不走。
        case move(Place.Reason)
    }

    /// 放的地方用不了的，先不管有没有走过引导：在那儿给的权限留不住。
    /// 有没有设置文件不算数：引导里存了密钥就退出的人也有（见 docs/dev/product-contract.md 第 7 节的表）。
    public static func opening(_ record: Record?, place: Place) -> Opening {
        if case .mustMove(let why) = place { return .move(why) }
        return switch record?.state {
        case .finished: record?.again == true ? .again : .host
        case .started: .onboarding(resume: true)
        case nil: .onboarding(resume: false)
        }
    }

    /// 真要照着 opening 做的时候叫。还没有记录的当场记下“开始了”。要他挪走的什么都不记，因为还没开始。
    public static func begin(_ opening: Opening, _ store: Store) throws {
        if case .move = opening { return }
        if store.read() == nil { try store.write(Record(state: .started)) }
    }

    // MARK: 记录

    public struct Record: Codable, Equatable, Sendable {
        public enum State: String, Codable, Sendable { case started, finished }
        public struct Consent: Codable, Equatable, Sendable {
            public var at: Date
            public init(at: Date) { self.at = at }
        }

        public var version = 1
        public var state: State
        /// 他点了“稍后”的几步。说了不带以前的设置，也记在这里。
        public var skipped: Set<Step> = []
        public var consent: Consent?
        /// 走完过的人正重新走一遍。走完了、他自己关了窗就去掉；走到一半应用退了的（给录屏要重新打开）留着，下次接着走。
        public var again = false

        public init(state: State, skipped: Set<Step> = [], consent: Consent? = nil, again: Bool = false) {
            self.state = state
            self.skipped = skipped
            self.consent = consent
            self.again = again
        }

        private enum CodingKeys: CodingKey { case version, state, skipped, consent, again }

        public init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            version = try c.decodeIfPresent(Int.self, forKey: .version) ?? 1
            state = try c.decode(State.self, forKey: .state)
            skipped = Set(try c.decodeIfPresent([String].self, forKey: .skipped)?.compactMap(Step.init) ?? [])
            consent = try? c.decodeIfPresent(Consent.self, forKey: .consent)
            again = (try? c.decodeIfPresent(Bool.self, forKey: .again)) ?? false
        }

        public func encode(to encoder: any Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(version, forKey: .version)
            try c.encode(state, forKey: .state)
            try c.encode(order.filter(skipped.contains), forKey: .skipped)
            try c.encodeIfPresent(consent, forKey: .consent)
            if again { try c.encode(true, forKey: .again) }
        }
    }

    /// first-run.json 的读写。
    public struct Store: Sendable {
        public let file: URL
        public init(file: URL) { self.file = file }

        /// 没有是 nil。有、但读不懂的，当作开始了没走完：宁可再走一遍，也不能什么都没说清楚就开麦。
        public func read() -> Record? {
            guard FileManager.default.fileExists(atPath: file.path) else { return nil }
            let decoder = JSONDecoder()
            decoder.dateDecodingStrategy = .iso8601
            return (try? Data(contentsOf: file)).flatMap { try? decoder.decode(Record.self, from: $0) } ?? Record(state: .started)
        }

        public func write(_ record: Record) throws {
            let encoder = JSONEncoder()
            encoder.dateEncodingStrategy = .iso8601
            encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
            try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
            try encoder.encode(record).write(to: file, options: .atomic)
        }

        public func update(_ change: (inout Record) -> Void) throws {
            var record = read() ?? Record(state: .started)
            change(&record)
            try write(record)
        }
    }
}

/// 引导能叫启动器做的事。
@MainActor
public protocol OnboardingLauncher: AnyObject {
    /// 到了“试一句”才叫。在那之前主机不起，所以不会开麦，也不会往外发任何东西。
    /// quiet：他说了先不听，可没存进设置：这一回起来别开麦。
    func startHost(quiet: Bool)
    /// 试过以后又回去改了设置。
    func restartHost(quiet: Bool)
    /// 替他说这一句，主机当成他在胶囊里打的。回说出去了没有：主机没起来、手上有事的时候说不了。
    func say(_ words: String) -> Bool
    /// 走完了：记下来，主机接着跑。
    func finishOnboarding()
    /// 请他挪走时用：在访达里把该拖的那个指给他；被隔离着跑的不知道原来在哪儿，打开“应用程序”文件夹。
    func revealForMoving()
    /// 请他挪走时用：以前装的那一份还开着没有。它不退，访达不让换掉。
    var olderIsOpen: Bool { get }
}
