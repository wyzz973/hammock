import AppKit
import Foundation
import WebKit

@MainActor
final class DesktopAppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, NSWindowDelegate {
    private var window: NSWindow?
    private var webView: WKWebView?
    private var hostProcess: Process?
    private let port: Int
    private let repoRoot: String
    private let url: URL

    override init() {
        let env = ProcessInfo.processInfo.environment
        self.port = Int(env["SKYDIVE_PORT"] ?? "") ?? 3947
        self.repoRoot = env["SKYDIVE_REPO_ROOT"] ?? "/Users/sd3/Desktop/skydive"
        self.url = URL(string: "http://127.0.0.1:\(self.port)/")!
        super.init()
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.regular)
        setupMenu()
        createWindow()
        ensureHostAndLoad()
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if !flag { window?.makeKeyAndOrderFront(nil) }
        return true
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        return true
    }

    func applicationWillTerminate(_ notification: Notification) {
        if let proc = hostProcess, proc.isRunning {
            proc.terminate()
        }
    }

    private func setupMenu() {
        let mainMenu = NSMenu()

        // App Menu
        let appItem = NSMenuItem()
        mainMenu.addItem(appItem)
        let appMenu = NSMenu()
        appItem.submenu = appMenu
        appMenu.addItem(withTitle: "关于 DeepSeek Harness (Skydive)", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "隐藏", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "退出", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")

        // Edit Menu (CRITICAL for native Cmd+C / Cmd+V / Cmd+A / Cmd+Z / IME in WKWebView!)
        let editItem = NSMenuItem()
        mainMenu.addItem(editItem)
        let editMenu = NSMenu(title: "编辑")
        editItem.submenu = editMenu
        editMenu.addItem(withTitle: "撤销", action: Selector(("undo:")), keyEquivalent: "z")
        let redo = editMenu.addItem(withTitle: "重做", action: Selector(("redo:")), keyEquivalent: "Z")
        redo.keyEquivalentModifierMask = [.command, .shift]
        editMenu.addItem(.separator())
        editMenu.addItem(withTitle: "剪切", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "拷贝", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "粘贴", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: "全选", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")

        // View Menu
        let viewItem = NSMenuItem()
        mainMenu.addItem(viewItem)
        let viewMenu = NSMenu(title: "显示")
        viewItem.submenu = viewMenu
        let reloadItem = NSMenuItem(title: "重新加载", action: #selector(reloadPage), keyEquivalent: "r")
        reloadItem.target = self
        viewMenu.addItem(reloadItem)

        // Window Menu
        let winItem = NSMenuItem()
        mainMenu.addItem(winItem)
        let winMenu = NSMenu(title: "窗口")
        winItem.submenu = winMenu
        winMenu.addItem(withTitle: "最小化", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        winMenu.addItem(withTitle: "关闭窗口", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")

        NSApp.mainMenu = mainMenu
    }

    @objc private func reloadPage() {
        webView?.reload()
    }

    private func createWindow() {
        let config = WKWebViewConfiguration()
        config.preferences.setValue(true, forKey: "developerExtrasEnabled")
        let web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self
        web.setValue(false, forKey: "drawsBackground")
        self.webView = web

        let rect = NSRect(x: 0, y: 0, width: 1180, height: 780)
        let win = NSWindow(
            contentRect: rect,
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        win.title = "DeepSeek Harness · 自动电脑操作"
        win.minSize = NSSize(width: 860, height: 580)
        win.backgroundColor = NSColor.white
        win.appearance = NSAppearance(named: .aqua)
        win.contentView = web
        win.delegate = self
        win.center()
        win.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        self.window = win
    }

    private func isHostReachable() async -> Bool {
        var req = URLRequest(url: URL(string: "http://127.0.0.1:\(port)/api/sessions")!)
        req.timeoutInterval = 0.8
        do {
            let (_, resp) = try await URLSession.shared.data(for: req)
            return (resp as? HTTPURLResponse)?.statusCode == 200
        } catch {
            return false
        }
    }

    private func findNodeExecutable() -> String? {
        let env = ProcessInfo.processInfo.environment
        if let explicit = env["SKYDIVE_NODE"], FileManager.default.isExecutableFile(atPath: explicit) {
            return explicit
        }
        let candidates = [
            "/Users/sd3/.nvm/versions/node/v26.13.0/bin/node",
            "/opt/homebrew/bin/node",
            "/usr/local/bin/node",
        ]
        for path in candidates where FileManager.default.isExecutableFile(atPath: path) {
            return path
        }
        return nil
    }

    private func startHostIfNeeded() {
        guard hostProcess == nil else { return }
        guard let node = findNodeExecutable() else {
            fputs("Skydive Desktop: node executable not found\n", stderr)
            return
        }
        let serverScript = "\(repoRoot)/host/server.mjs"
        guard FileManager.default.fileExists(atPath: serverScript) else {
            fputs("Skydive Desktop: missing \(serverScript)\n", stderr)
            return
        }
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: node)
        proc.arguments = ["--no-warnings", serverScript]
        proc.currentDirectoryURL = URL(fileURLWithPath: repoRoot)
        var env = ProcessInfo.processInfo.environment
        env["SKYDIVE_PORT"] = String(port)
        proc.environment = env
        do {
            try proc.run()
            self.hostProcess = proc
        } catch {
            fputs("Skydive Desktop: failed to launch host: \(error)\n", stderr)
        }
    }

    private func ensureHostAndLoad() {
        Task { @MainActor in
            if !(await isHostReachable()) {
                startHostIfNeeded()
                for _ in 0..<40 {
                    try? await Task.sleep(nanoseconds: 150_000_000)
                    if await isHostReachable() { break }
                }
            }
            webView?.load(URLRequest(url: url))
        }
    }
}

@main
struct SkydiveDesktopMain {
    @MainActor
    static func main() {
        let app = NSApplication.shared
        let delegate = DesktopAppDelegate()
        app.delegate = delegate
        withExtendedLifetime(delegate) {
            app.run()
        }
    }
}
