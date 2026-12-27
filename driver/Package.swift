// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "HammockDriver",
    platforms: [.macOS(.v14)],
    products: [.executable(name: "hammock-driver", targets: ["HammockDriver"])],
    targets: [
        // 屏幕流的合成测试图案（source: 'test-pattern'）只编进调试构建；scripts/build-screen-driver.sh 在开发构建里显式打开它。
        // 写明记进程序的最低系统和 SDK 版本（约定在 scripts/lib/macho.mjs）：不写的话，各版 Xcode 记的不一样，系统对待它的方式也会跟着变。
        .executableTarget(name: "HammockDriver",
                          swiftSettings: [.define("HAMMOCK_SCREEN_TEST_PATTERN", .when(configuration: .debug))],
                          linkerSettings: [.unsafeFlags(["-Xlinker", "-platform_version", "-Xlinker", "macos", "-Xlinker", "14.0", "-Xlinker", "14.0"], .when(configuration: .release))]),
        .testTarget(name: "HammockDriverTests", dependencies: ["HammockDriver"], path: "tests/swift",
                    swiftSettings: [.define("HAMMOCK_SCREEN_TEST_PATTERN", .when(configuration: .debug))]),
    ],
    swiftLanguageModes: [.v6]
)
