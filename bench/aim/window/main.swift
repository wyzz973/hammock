// 只装着准头测试面板的一个窗口：给 bench/aim/real.mjs 在真的屏幕上量。
//   参数：面板所在的目录（host/http/aim/）。标准输入一行一条 JSON：{"start":{…}} 开始，{"ask":"summary"} 要结果，{"quit":true} 关掉。
//   标准输出一行一条 JSON：{"ready":true}、{"summary":…}。
import AppKit
import WebKit

final class Panel: NSObject, NSApplicationDelegate, WKNavigationDelegate {
    let folder: URL
    var window: NSWindow!
    var web: WKWebView!

    init(folder: URL) { self.folder = folder }

    func applicationDidFinishLaunching(_: Notification) {
        let room = NSScreen.main!.visibleFrame
        window = NSWindow(contentRect: room, styleMask: [.titled, .closable, .fullSizeContentView], backing: .buffered, defer: false)
        window.title = "Hammock 准头测试窗"
        window.titlebarAppearsTransparent = true
        window.setFrame(room, display: false)
        web = WKWebView(frame: NSRect(origin: .zero, size: room.size))
        web.navigationDelegate = self
        window.contentView = web
        web.loadFileURL(folder.appendingPathComponent("aim.html"), allowingReadAccessTo: folder)
        window.makeKeyAndOrderFront(nil)
        window.makeFirstResponder(web)
        NSApp.activate(ignoringOtherApps: true)
        listen()
    }

    func webView(_: WKWebView, didFinish _: WKNavigation!) { say(["ready": true]) }
    func applicationShouldTerminateAfterLastWindowClosed(_: NSApplication) -> Bool { true }

    private func listen() {
        Thread.detachNewThread {
            while let line = readLine() {
                guard let got = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any] else { continue }
                DispatchQueue.main.async { MainActor.assumeIsolated { self.handle(got) } }
            }
            DispatchQueue.main.async { NSApp.terminate(nil) } // 跑测试的不在了，窗口也不留
        }
    }

    private func handle(_ got: [String: Any]) {
        if got["quit"] != nil { NSApp.terminate(nil); return }
        if let start = got["start"], let data = try? JSONSerialization.data(withJSONObject: start) {
            window.makeFirstResponder(web)
            web.evaluateJavaScript("window.focus(); window.aim.start(\(String(decoding: data, as: UTF8.self))); true") { _, _ in self.say(["started": true]) }
        } else if got["ask"] != nil {
            web.evaluateJavaScript("JSON.stringify({ running: window.aim.running, results: window.aim.results, last: window.aim.last ? { ...window.aim.last, results: undefined } : null, now: window.aim.running ? window.aim.summary() : null })") { value, _ in
                print("{\"summary\":\(value as? String ?? "null")}")
                fflush(stdout)
            }
        }
    }

    private func say(_ what: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: what) else { return }
        print(String(decoding: data, as: UTF8.self))
        fflush(stdout)
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.regular)
let panel = Panel(folder: URL(fileURLWithPath: CommandLine.arguments.dropFirst().first ?? "host/http/aim", isDirectory: true))
app.delegate = panel
app.run()
