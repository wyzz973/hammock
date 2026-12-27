import Foundation
import Testing
@testable import AppCore

@Suite("看有没有新版本", .serialized, .timeLimit(.minutes(1)))
@MainActor
struct UpdatesTests {
    private static let path = "/someone/pond/releases/latest/download/latest.json"
    private let dir = TempDir()
    private let site = FakeSite()
    private var repository: String { "http://127.0.0.1:\(site.port)/someone/pond" }

    /// 照 scripts/lib/latest.mjs 写的样子。
    private func latest(build: Int = 8, minimumSystem: String = "26.0") -> String {
        """
        { "name": "Pond", "version": "0.2.0", "build": \(build), "minimumSystem": "\(minimumSystem)", "architecture": "arm64",
          "page": "\(repository)/releases/tag/v0.2.0", "download": "\(repository)/releases/download/v0.2.0/Pond-0.2.0.dmg",
          "sha256": "0", "size": 1, "commit": "0", "notes": "修了几样" }
        """
    }
    private var release: Updates.Release { .init(version: "0.2.0", build: 8, notes: "修了几样", page: URL(string: "\(repository)/releases/tag/v0.2.0")!) }

    /// 外面的样子：现在几点、设置里让不让看，和它问过几次、记了什么。
    private final class World {
        var now = Date(timeIntervalSince1970: 1_800_000_000), allowed = true, asked = 0, notes: [String] = []
    }
    /// 缺省是第 7 版。
    private func updates(_ world: World, build: String = "7", repository: String? = nil) throws -> Updates {
        let paths = AppPaths(contents: dir.file("Pond.app/Contents"), home: dir.url, name: "Pond")
        try FileManager.default.createDirectory(at: paths.product.deletingLastPathComponent(), withIntermediateDirectories: true)
        try JSONSerialization.data(withJSONObject: ["name": "Lake", "repository": repository ?? self.repository, "release": ["name": "Pond"]]).write(to: paths.product)
        return Updates(product: Product(info: ["CFBundleName": "Pond", "CFBundleVersion": build]), paths: paths,
                       system: OperatingSystemVersion(majorVersion: 27, minorVersion: 1, patchVersion: 0),
                       now: { world.now }, allowed: { world.asked += 1; return world.allowed }, note: { world.notes.append($0) })
    }

    /// 发布页上的 latest 会先指到那一版，再指到放文件的地方。
    @Test func findsANewerOneAndRemembersIt() async throws {
        let world = World(), updates = try updates(world)
        site.put(.moved(to: "/someone/pond/releases/download/v0.2.0/latest.json"), at: Self.path)
        site.put(.moved(to: "/files/1"), at: "/someone/pond/releases/download/v0.2.0/latest.json")
        site.put(.text(latest()), at: "/files/1")
        var changes = 0
        updates.changed = { changes += 1 }
        await updates.look()
        #expect(updates.found == release && changes == 1 && world.notes.isEmpty)
        #expect(site.asked == [Self.path, "/someone/pond/releases/download/v0.2.0/latest.json", "/files/1"])

        #expect(try self.updates(World()).found == release, "重开以后还提着")
        #expect(try self.updates(World(), build: "8").found == nil, "已经换上了，就不提了")
    }

    @Test func looksOnceADay() async throws {
        let world = World(), updates = try updates(world), begun = world.now
        site.put(.text(latest(build: 7)), at: Self.path)
        for _ in 0..<3 { await updates.look() }
        #expect(site.asked.count == 1 && world.asked == 1 && updates.found == nil)
        world.now = begun + 23 * 3600
        await updates.look()
        await (try self.updates(world)).look()
        #expect(site.asked.count == 1, "重开也算在这一天里")
        world.now = begun + 25 * 3600
        site.put(.text(latest()), at: Self.path)
        await updates.look()
        #expect(site.asked.count == 2 && updates.found == release)
        world.now = begun - 100 * 24 * 3600
        await (try self.updates(world)).look()
        #expect(site.asked.count == 3, "电脑的钟往回拨过，不能等到那一天才再看")
    }

    /// 没连上也算看过一次，不缠着；已经知道的不忘。
    @Test func failingCountsToo() async throws {
        let world = World(), updates = try updates(world)
        site.put(.text(latest()), at: Self.path)
        await updates.look()
        world.now += 25 * 3600
        site.put(.moved(to: "/nowhere"), at: Self.path)
        await updates.look()
        await updates.look()
        #expect(site.asked == [Self.path, Self.path, "/nowhere"] && updates.found == release)
        #expect(world.notes == ["看有没有新版本，没看成：网络 \(URLError.badServerResponse.rawValue)"])
    }

    @Test func offMeansItNeverAsksAnyone() async throws {
        let world = World(), updates = try updates(world)
        site.put(.text(latest()), at: Self.path)
        world.allowed = false
        for _ in 0..<3 { await updates.look() }
        #expect(site.asked.isEmpty && world.asked == 1, "关着的一天也只问一次设置")
        #expect(await updates.check() == .newer(release), "自己点的照样看")
        #expect(site.asked == [Self.path] && updates.found == release)
    }

    @Test func withNowhereToLookItStaysQuiet() async throws {
        let world = World()
        for updates in [try updates(world, repository: ""), try updates(world, build: "dev")] {
            await updates.look()
            #expect(await updates.check() == .unavailable)
            #expect(!updates.available)
        }
        #expect(world.asked == 0 && site.asked.isEmpty)
    }

    @Test func saysHowTheManualLookWent() async throws {
        let world = World(), updates = try updates(world)
        #expect(await updates.check() == .failed, "那边没有这个文件")
        for odd in ["", "<html>要先登录</html>", #"{ "version": "0.2.0", "build": "8" }"#, String(repeating: " ", count: 2 << 20)] {
            site.put(.text(odd), at: Self.path)
            #expect(await updates.check() == .failed)
        }
        site.put(.text(latest(minimumSystem: "28.0")), at: Self.path)
        #expect(await updates.check() == .latest, "这台电脑装不了的不提")
        site.put(.text(latest()), at: Self.path)
        #expect(await updates.check() == .newer(release))
        site.put(.text(latest(build: 7)), at: Self.path)
        #expect(await updates.check() == .latest)
        #expect(updates.found == nil, "那一版撤下来了，就不再提")
    }

    @Test func comparesOnlyTheBuild() throws {
        let system = OperatingSystemVersion(majorVersion: 26, minorVersion: 3, patchVersion: 1)
        func newer(_ more: String, than build: Int = 7) throws -> Updates.Release? {
            try Updates.newer(in: Data("{ \"version\": \"0.1.0\", \(more) }".utf8), than: build, on: system, from: "https://example.com/a/b")
        }
        for (more, found) in [
            (#""build": 8"#, true), (#""build": 7"#, false), (#""build": 6"#, false), (#""build": 10"#, true),
            (#""build": 8, "minimumSystem": "26.3.1""#, true), (#""build": 8, "minimumSystem": "26.0""#, true), (#""build": 8, "minimumSystem": "26""#, true),
            (#""build": 8, "minimumSystem": "26.3.2""#, false), (#""build": 8, "minimumSystem": "26.10""#, false), (#""build": 8, "minimumSystem": "27""#, false),
        ] { #expect(try (newer(more) != nil) == found, "\(more)") }
    }

    /// 点了要打开的只能是自己仓库里的页。
    @Test func opensOnlyItsOwnPages() throws {
        func page(_ page: String) throws -> String? {
            try Updates.newer(in: Data(#"{ "version": "1", "build": 2, "page": \#(page) }"#.utf8), than: 1, on: OperatingSystemVersion(), from: "https://example.com/a/b")?.page.absoluteString
        }
        #expect(try page(#""https://example.com/a/b/releases/tag/v1""#) == "https://example.com/a/b/releases/tag/v1")
        for odd in [#""https://example.com/a/bad/releases""#, #""https://elsewhere.example/""#, #""file:///Applications""#, "null"] {
            #expect(try page(odd) == "https://example.com/a/b/releases/latest", "\(odd)")
        }
    }
}
