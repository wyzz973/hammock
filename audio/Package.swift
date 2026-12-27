// swift-tools-version: 6.0
import PackageDescription

// 音频进程：对话时的收音、回声消除、播放。和外壳分开，音频出问题不会带倒胶囊；
// 麦克风的系统授权也落在这个很少重新编译的小程序上。
//
// CAudioRT 是实时线程上跑的那一小段 C（环形缓冲和 Core Audio 回调）；
// AudioCore 是纯逻辑（协议、切帧、播放队列、淡出、音量计、采样率换算、设备生命周期），可以离线测；
// HammockAudio 是可执行文件 hammock-audio：真设备和文件设备，加主循环。
//
// 可执行文件里嵌一份 Info.plist（__TEXT,__info_plist 段），系统的麦克风授权询问据此显示名字和用途。
let infoPlist = Context.packageDirectory + "/Support/Info.plist"

let package = Package(
    name: "HammockAudio",
    platforms: [.macOS(.v15)],
    products: [
        .executable(name: "hammock-audio", targets: ["HammockAudio"])
    ],
    targets: [
        .target(
            name: "CAudioRT",
            path: "Sources/CAudioRT",
            linkerSettings: [.linkedFramework("AudioToolbox")]
        ),
        .target(name: "AudioCore", dependencies: ["CAudioRT"], path: "Sources/AudioCore"),
        .executableTarget(
            name: "HammockAudio",
            dependencies: ["AudioCore", "CAudioRT"],
            path: "Sources/HammockAudio",
            linkerSettings: [
                .linkedFramework("AVFoundation"),
                .linkedFramework("CoreAudio"),
                .linkedFramework("AudioToolbox"),
                .linkedFramework("Speech"),
                .unsafeFlags(["-Xlinker", "-sectcreate", "-Xlinker", "__TEXT", "-Xlinker", "__info_plist", "-Xlinker", infoPlist]),
                // 写明记进程序的最低系统和 SDK 版本（约定在 scripts/lib/macho.mjs）：不写的话，各版 Xcode 记的不一样，系统对待它的方式也会跟着变。
                .unsafeFlags(["-Xlinker", "-platform_version", "-Xlinker", "macos", "-Xlinker", "15.0", "-Xlinker", "15.0"], .when(configuration: .release)),
            ]
        ),
        .testTarget(name: "AudioCoreTests", dependencies: ["AudioCore", "CAudioRT"], path: "Tests/AudioCoreTests"),
        // 整进程测试：用文件设备把编出来的 hammock-audio 从头跑到尾，不碰麦克风和扬声器。
        .testTarget(name: "HammockAudioTests", dependencies: ["AudioCore"], path: "Tests/HammockAudioTests"),
    ],
    swiftLanguageModes: [.v6]
)
