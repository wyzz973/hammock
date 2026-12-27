import AppKit
import Carbon.HIToolbox
import ShellCore

// hammock-shell：不出现在程序坞里的 AppKit 进程。标准输入读主机的消息，标准输出写给主机，一行一个 JSON。

signal(SIGPIPE, SIG_IGN)

let options: CLIOptions
switch CLIOptions.parse(CommandLine.arguments) {
case .success(let o):
    options = o
case .failure(let problem):
    Log.write("hammock-shell: \(problem.description)\n\n\(CLIOptions.usage)")
    exit(64)
}

Log.verbose = options.verbose
Announcer.muted = options.muteAnnouncements
SystemPreferences.shared.forceReduceMotion = options.reduceMotion
SystemPreferences.shared.forceIncreaseContrast = options.increaseContrast
SystemPreferences.shared.forceReduceTransparency = options.reduceTransparency

if options.mode == .help {
    print(CLIOptions.usage)
    exit(0)
}

/// 这次运行的设置：文件里的，再叠命令行的。演示、回放、量延迟和快照不读用户的位置记忆，也不写盘（文件给 nil）。
func effectiveSettings(from file: URL?) -> ShellSettings {
    var s = file.map(ShellSettings.load) ?? ShellSettings()
    if let hotkey = options.hotkey { s.hotkey = hotkey }
    return s
}

if case .snapshot(let path) = options.mode {
    // 快照：不开窗口、不连主机、不依赖屏幕是否解锁。
    let directory = URL(fileURLWithPath: (path as NSString).expandingTildeInPath, isDirectory: true)
    let theme = SystemPreferences.shared.theme(from: Appearance.defaultTheme)
    do {
        let entries = options.screenOnly
            ? try ScreenSnapshotRunner(directory: directory, theme: theme).run()
            : try SnapshotRunner(directory: directory, theme: theme, dark: options.darkBackdrop).run()
        for e in entries { print("\(directory.appendingPathComponent(e.file).path)\t\(e.width)×\(e.height)\t\(e.title)") }
        Log.write("hammock-shell: 写了 \(entries.count) 张快照到 \(directory.path)")
        exit(0)
    } catch {
        Log.write("hammock-shell: 快照失败：\(error)")
        exit(1)
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
ActivationGuard.shared.start()

let interactive = options.mode == .run
let writer = LineWriter()
let baseTheme = options.slow > 1 ? Appearance.defaultTheme.slowed(options.slow) : Appearance.defaultTheme
let settingsFile = interactive ? ShellSettings.fileURL : nil
let controller = ShellController(settings: effectiveSettings(from: settingsFile), theme: baseTheme, writer: writer, settingsFile: settingsFile,
                                 hidden: options.hidden, hasSettings: !options.noSettings)
ShellApp.controller = controller
controller.onSceneKindChanged = { kind in
    if !interactive { Log.write("胶囊：\(kind.rawValue)") }
}

/// 各种运行方式的开头。等应用起来之后（第一轮主循环）再执行：实测在 app.run() 之前就把面板摆上屏，
/// 从前台应用里启动时系统会顺手把外壳激活、抢走前台（见 ActivationGuard）。
@MainActor func startMode() {
    switch options.mode {
    case .run:
        controller.start(registerHotkeys: !options.noHotkey)
        LineReader.start(onLine: { line in
            ShellApp.controller?.handle(line: line)
        }, onEnd: {
            // 主机走了：收起所有覆盖层，退出。
            ShellApp.controller?.shutdown()
            exit(0)
        })

    case .demo:
        let primary = NSScreen.screens.first
        let stage = options.stage ? DemoStage(on: primary) : nil
        stage?.show()
        let demo = DemoWindow(on: primary)
        demo.mail?.to = "张三"
        demo.mail?.cc = "李四"
        demo.show()
        controller.start(registerHotkeys: false)
        let captureDir = options.capture.map { URL(fileURLWithPath: ($0 as NSString).expandingTildeInPath, isDirectory: true) }
        if let captureDir { try? FileManager.default.createDirectory(at: captureDir, withIntermediateDirectories: true) }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) {
            MainActor.assumeIsolated {
                let origin = DesktopGeometry(primaryHeight: NSScreen.primaryHeight).quartz(fromAppKit: demo.window.frame).origin
                switch ScriptParser.parse(DemoScript.text(windowOrigin: origin)) {
                case .success(let steps):
                    let runner = ScriptRunner(steps: steps, controller: controller)
                    runner.timeScale = options.slow
                    if let captureDir, let screen = primary {
                        runner.onCapture = { name in
                            DemoCapture.capture(region: DemoCapture.region(named: name, demo: demo.window, screen: screen), to: captureDir.appendingPathComponent(name + ".png"))
                        }
                    }
                    runner.onFinish = {
                        if options.loop {
                            DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { MainActor.assumeIsolated { runner.start() } }
                        } else {
                            Log.write("演示走完了全部状态")
                            DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) { exit(0) }
                        }
                    }
                    DemoHolder.runner = runner
                    DemoHolder.stage = stage
                    runner.start()
                case .failure(let error):
                    Log.write("内置演示脚本有错：\(error)")
                    exit(1)
                }
            }
        }

    case .replay(let path):
        controller.start(registerHotkeys: false)
        do {
            let text = try String(contentsOfFile: (path as NSString).expandingTildeInPath, encoding: .utf8)
            switch ScriptParser.parse(text) {
            case .success(let steps):
                let runner = ScriptRunner(steps: steps, controller: controller)
                runner.onFinish = {
                    Log.write("回放结束")
                    if !options.stay {
                        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { exit(0) }
                    }
                }
                DemoHolder.runner = runner
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { MainActor.assumeIsolated { runner.start() } }
            case .failure(let error):
                Log.write("回放脚本有错：\(error)")
                exit(65)
            }
        } catch {
            Log.write("读不了回放脚本：\(error)")
            exit(66)
        }

    case .measureSummon(let count):
        controller.start(registerHotkeys: false)
        SummonBenchmark.run(count: count, controller: controller)

    case .snapshot, .help:
        break
    }
}

DispatchQueue.main.async { MainActor.assumeIsolated { startMode() } }
app.run()

/// 让演示和回放的执行器活到结束。
@MainActor enum DemoHolder {
    static var runner: ScriptRunner?
    static var stage: DemoStage?
}
