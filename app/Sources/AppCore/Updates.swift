import Foundation

/// 有没有新版本。只提醒：点了打开发布页，不下载，也不替换自己。
/// 发版时和安装包一起放上去一份 latest.json（scripts/lib/latest.mjs）。自己去看的一天最多一次，设置里随时能手动看。
@MainActor
public final class Updates {
    public struct Release: Codable, Equatable, Sendable {
        public var version: String
        public var build: Int
        /// 这一版改了什么。没写是空的。
        public var notes: String
        public var page: URL
    }

    public enum Answer: Equatable, Sendable {
        /// 已经是最新的。有更新的、但这台电脑的系统太旧装不了，也这么答。
        case latest
        case newer(Release)
        /// 没连上，或者那边放的不是我们要的。
        case failed
        /// 这一份没写发布的地方，没处看。
        case unavailable
    }

    private struct Record: Codable {
        var checkedAt: Date
        var found: Release?
    }

    /// 有比这一份新的。上次看见的，重开以后还在。
    public private(set) var found: Release? { didSet { if found != oldValue { changed() } } }
    /// found 变了。
    public var changed: () -> Void = {}
    /// 有没有地方可看。
    public var available: Bool { source != nil }
    /// 去哪个网站看。
    public var site: String? { source.flatMap { URL(string: $0.repository)?.host() } }

    private let source: (repository: String, build: Int)?
    private let file: URL
    private let system: OperatingSystemVersion
    private let now: () -> Date
    private let allowed: () async -> Bool
    private let note: (String) -> Void
    /// 到这个时候才再自己去看。
    private var next = Date.distantPast
    private static let day: TimeInterval = 24 * 3600

    /// allowed：自己去看之前问一声，设置里关没关。问不出来的算关着。
    public init(product: Product, paths: AppPaths, system: OperatingSystemVersion = ProcessInfo.processInfo.operatingSystemVersion,
                now: @escaping () -> Date = { .now }, allowed: @escaping () async -> Bool, note: @escaping (String) -> Void) {
        source = product.build.flatMap { build in product.repository(in: paths.product).map { ($0, build) } }
        file = paths.updates
        (self.system, self.now, self.allowed, self.note) = (system, now, allowed, note)
        guard let source, let record = (try? Data(contentsOf: file)).flatMap({ try? JSONDecoder().decode(Record.self, from: $0) }) else { return }
        // 记的比现在还晚，是电脑的钟往回拨过，不算数
        if record.checkedAt <= now() { next = record.checkedAt + Self.day }
        if let seen = record.found, seen.build > source.build { found = seen }
    }

    /// 自己去看一眼。隔多久叫一次都行，不到一天的什么也不做。
    public func look() async {
        guard source != nil, now() >= next else { return }
        next = now() + Self.day // 关着的也等一天再问：每问一次都要起一个设置命令
        guard await allowed() else { return }
        _ = await ask(patient: true)
    }

    /// 现在就看。是用户点的，设置里关着也看。
    public func check() async -> Answer { await ask(patient: false) }

    private func ask(patient: Bool) async -> Answer {
        guard let source else { return .unavailable }
        let answer: Answer
        do {
            let data = try await Self.fetch("\(source.repository)/releases/latest/download/latest.json", patient: patient)
            let release = try Self.newer(in: data, than: source.build, on: system, from: source.repository)
            found = release
            answer = release.map(Answer.newer) ?? .latest
        } catch {
            note("看有没有新版本，没看成：\((error as? URLError).map { "网络 \($0.errorCode)" } ?? "\(error)")")
            answer = .failed
        }
        next = now() + Self.day
        do {
            try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
            try JSONEncoder().encode(Record(checkedAt: now(), found: found)).write(to: file, options: .atomic)
        } catch { note("看新版本的记录没写成：\(error)") }
        return answer
    }

    /// 那边说的是不是比这一份新、这台电脑又装得了的。只比 build：比版本号会在“1.10 和 1.9 哪个新”上出错。
    nonisolated static func newer(in data: Data, than build: Int, on system: OperatingSystemVersion, from repository: String) throws -> Release? {
        struct Latest: Decodable { var version: String, build: Int, minimumSystem: String?, notes: String?, page: String? }
        let latest = try JSONDecoder().decode(Latest.self, from: data)
        let need = (latest.minimumSystem ?? "").split(separator: ".").compactMap { Int($0) } + [0, 0, 0]
        guard latest.build > build, (system.majorVersion, system.minorVersion, system.patchVersion) >= (need[0], need[1], need[2]) else { return nil }
        // 只打开自己仓库里的页，别的一律换成最新一版的发布页
        let page = latest.page.flatMap { $0.hasPrefix(repository + "/") ? URL(string: $0) : nil } ?? URL(string: "\(repository)/releases/latest")
        guard let page else { throw URLError(.badURL) }
        return Release(version: latest.version, build: latest.build, notes: latest.notes ?? "", page: page)
    }

    /// patient：网络还没通的话等一等。登录时跟着打开的，常常比网络先起来。
    private nonisolated static func fetch(_ link: String, patient: Bool) async throws -> Data {
        guard let url = URL(string: link) else { throw URLError(.badURL) }
        let config = URLSessionConfiguration.ephemeral
        config.waitsForConnectivity = patient
        config.timeoutIntervalForRequest = 20
        config.timeoutIntervalForResource = patient ? 600 : 30
        let session = URLSession(configuration: config)
        defer { session.invalidateAndCancel() }
        let (bytes, response) = try await session.bytes(from: url)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
        var data = Data()
        for try await byte in bytes {
            data.append(byte)
            if data.count > 1 << 20 { throw URLError(.dataLengthExceedsMaximum) }
        }
        return data
    }
}
