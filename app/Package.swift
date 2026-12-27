// swift-tools-version: 6.0
import PackageDescription

// 启动器：双击 Hammock.app 时跑起来的那个很小的程序。它只管三件事：
// 把主机进程起起来并看着它、在菜单栏放一个图标、退出时把自己起的进程收干净。
//
// AppCore 是不沾界面的部分（进程看护、选端口、只开一份、日志、菜单上写什么、引导走到哪一步、问设置和权限），可以离线测；
// AppUI 是引导和设置两扇窗（零件怎么用、谁填哪些文件见 Sources/AppUI/README.md）；
// HammockApp 是 AppKit 的壳，编出来的可执行文件叫 Hammock。
//
// AppUISamples（假数据和离屏画法）、AppUIShots（把窗口画成图）只给测试和看样子用，不进应用。
let package = Package(
    name: "HammockApp",
    platforms: [.macOS(.v15)],
    products: [
        .executable(name: "Hammock", targets: ["HammockApp"])
    ],
    targets: [
        .target(name: "AppCore", path: "Sources/AppCore"),
        .target(name: "AppUI", dependencies: ["AppCore"], path: "Sources/AppUI", exclude: ["README.md"]),
        .executableTarget(name: "HammockApp", dependencies: ["AppCore", "AppUI"], path: "Sources/HammockApp"),
        .target(name: "AppUISamples", dependencies: ["AppCore", "AppUI"], path: "Tests/AppUITests/Samples"),
        .testTarget(name: "AppCoreTests", dependencies: ["AppCore", "AppUI", "AppUISamples", "HammockApp"], path: "Tests/AppCoreTests"),
        .executableTarget(name: "AppUIShots", dependencies: ["AppUISamples"], path: "Tests/AppUITests/Shots"),
        .testTarget(name: "AppUITests", dependencies: ["AppCore", "AppUI", "AppUISamples"], path: "Tests/AppUITests", exclude: ["Samples", "Shots"]),
    ],
    swiftLanguageModes: [.v6]
)
