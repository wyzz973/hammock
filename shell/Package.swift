// swift-tools-version: 6.0
import PackageDescription

// 外壳：用户在屏幕上能看到、能打断的一切。
// ShellCore 是纯逻辑（消息、状态机、几何、快捷键规则、主题数据），可以离线测；
// HammockShell 是 AppKit 进程，负责面板机制和绘制。外观只在主题数据和 Render 目录里。
let package = Package(
    name: "HammockShell",
    platforms: [.macOS(.v14)],
    products: [
        .executable(name: "hammock-shell", targets: ["HammockShell"])
    ],
    targets: [
        .target(name: "ShellCore", path: "Sources/ShellCore"),
        // 写明记进程序的最低系统和 SDK 版本（约定在 scripts/lib/macho.mjs）：不写的话，各版 Xcode 记的不一样，系统对待它的方式也会跟着变。
        .executableTarget(name: "HammockShell", dependencies: ["ShellCore"], path: "Sources/HammockShell",
                          linkerSettings: [.unsafeFlags(["-Xlinker", "-platform_version", "-Xlinker", "macos", "-Xlinker", "14.0", "-Xlinker", "14.0"], .when(configuration: .release))]),
        .testTarget(name: "ShellCoreTests", dependencies: ["ShellCore"], path: "Tests/ShellCoreTests"),
        // 面板机制里离不开 AppKit 的部分（点击怎么分发）。只建不上屏的窗口，不碰用户的屏幕和键盘。
        .testTarget(name: "HammockShellTests", dependencies: ["HammockShell", "ShellCore"], path: "Tests/HammockShellTests"),
    ],
    swiftLanguageModes: [.v6]
)
