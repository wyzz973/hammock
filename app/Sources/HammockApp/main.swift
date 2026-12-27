import AppCore
import AppKit

// 只问一句权限给了没有，打印出来就退。不抢锁、不出界面，见 PermissionProbe。
if CommandLine.arguments.contains(PermissionProbe.flag) {
    print(try PermissionProbe.answer())
    exit(0)
}

let product = Product(info: Bundle.main.infoDictionary ?? [:])
let paths = AppPaths(contents: Bundle.main.bundleURL.appendingPathComponent("Contents"), home: FileManager.default.homeDirectoryForCurrentUser, name: product.name)

// 只说“打算怎么起”，不起任何东西、不出界面。scripts/build-app.sh --check 用它核对包里的位置。
if CommandLine.arguments.contains("--plan") {
    let missing = paths.required.filter { !FileManager.default.fileExists(atPath: $0.path) }.map(\.path)
    let command = HostLaunch.command(base: [:], paths: paths, product: product, proxy: .none, port: PortPicker.defaultPort)
    // 头一次打开的人会不会先走引导：没有引导就给别人用的包，打包检查不放行
    let guided = FirstRun.opening(nil, place: .fine) == .onboarding(resume: false)
    let plan: [String: Any] = [
        "required": paths.required.map(\.path), "missing": missing, "onboarding": guided,
        "arguments": [command.executable] + command.arguments, "environment": command.environment,
    ]
    let json = try JSONSerialization.data(withJSONObject: plan, options: [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes])
    print(String(decoding: json, as: UTF8.self))
    exit(missing.isEmpty ? 0 : 1)
}

let app = NSApplication.shared
let delegate = AppDelegate(product: product, paths: paths, environment: ProcessInfo.processInfo.environment, reach: .live(product))
app.delegate = delegate
app.setActivationPolicy(.accessory)
// 被要求退出（注销、关机、终端里结束它）时走同一条路：先收干净再走
let signals = QuitSignals { NSApp.terminate(nil) }
app.run()
