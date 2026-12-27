// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "HammockDriver",
    platforms: [.macOS(.v14)],
    products: [.executable(name: "hammock-driver", targets: ["HammockDriver"])],
    targets: [
        // 屏幕流的合成测试图案（source: 'test-pattern'）只编进调试构建；scripts/build-screen-driver.sh 在开发构建里显式打开它。
        .executableTarget(name: "HammockDriver", swiftSettings: [.define("HAMMOCK_SCREEN_TEST_PATTERN", .when(configuration: .debug))]),
        .testTarget(name: "HammockDriverTests", dependencies: ["HammockDriver"], path: "tests/swift",
                    swiftSettings: [.define("HAMMOCK_SCREEN_TEST_PATTERN", .when(configuration: .debug))]),
    ],
    swiftLanguageModes: [.v6]
)
