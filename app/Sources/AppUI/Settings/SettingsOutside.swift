import AppCore
import AppKit
import AVFoundation
import Speech
import UniformTypeIdentifiers

/// 只有设置窗口要向系统要的东西（两扇窗都要的在 Outside）。真的从系统来，测试和出图换成假的。
@MainActor
package struct SettingsOutside {
    /// 装着的一个应用。
    package struct App {
        package var id: String
        package var name: String
        package var icon: NSImage?

        package init(id: String, name: String, icon: NSImage? = nil) {
            self.id = id
            self.name = name
            self.icon = icon
        }
    }

    /// 用到的一份开源代码，和它的许可证。
    package struct License: Equatable, Sendable {
        package var name: String
        package var text: String

        package init(name: String, text: String) {
            self.name = name
            self.text = text
        }
    }

    /// 包标识说的是哪个应用；这台电脑上没装的是 nil。
    package var app: (String) -> App?
    /// 出系统的选应用窗口。回挑中的几个，取消了是空的。
    package var chooseApps: @MainActor () async -> [URL]
    /// 系统占着哪些组合键。
    package var keys: () -> SystemKeys
    package var proxy: () -> SystemProxy
    /// 本机识别支持哪几种语言，zh-CN 这样。问不出来是空的。
    package var languages: () async -> [String]
    /// 下载这种语言的语音组件。系统自己去下载，要一会儿；后一个是下载到几成。
    private let install: (String, @escaping @MainActor (Double) -> Void) async throws -> Void
    let installed = Installed()
    /// 头一次要麦克风：系统会弹一句问他。
    package var askMicrophone: () async -> Void
    /// 系统设置里管登录项的那一页。
    package var openLoginItems: () -> Void
    package var licenses: () -> [License]

    package init(app: @escaping (String) -> App?, chooseApps: @escaping @MainActor () async -> [URL], keys: @escaping () -> SystemKeys, proxy: @escaping () -> SystemProxy, languages: @escaping () async -> [String],
                 installEar: @escaping (String, @escaping @MainActor (Double) -> Void) async throws -> Void, askMicrophone: @escaping () async -> Void, openLoginItems: @escaping () -> Void, licenses: @escaping () -> [License]) {
        (self.app, self.chooseApps, self.keys, self.proxy, self.languages) = (app, chooseApps, keys, proxy, languages)
        (install, self.askMicrophone, self.openLoginItems, self.licenses) = (installEar, askMicrophone, openLoginItems, licenses)
    }

    /// 语音组件下载到几成了，0 到 1。
    @MainActor @Observable final class Installed { fileprivate(set) var done = 0.0 }

    func installEar(_ language: String) async throws {
        installed.done = 0
        try await install(language) { [installed] in installed.done = $0 }
    }

    package static let live = SettingsOutside(
        app: { id in
            guard let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: id) else { return nil }
            return App(id: id, name: name(of: url), icon: NSWorkspace.shared.icon(forFile: url.path))
        },
        chooseApps: {
            let panel = NSOpenPanel()
            panel.directoryURL = URL(fileURLWithPath: "/Applications")
            panel.allowedContentTypes = [.application]
            panel.allowsMultipleSelection = true
            panel.message = "选择要隐藏的应用"
            panel.prompt = "添加"
            let answer = if let window = NSApp.keyWindow { await panel.beginSheetModal(for: window) } else { await panel.begin() }
            return answer == .OK ? panel.urls : []
        },
        keys: { .current() },
        proxy: { .current() },
        languages: {
            guard #available(macOS 26, *), SpeechTranscriber.isAvailable else { return [] }
            return await SpeechTranscriber.supportedLocales.map { $0.identifier(.bcp47) }
        },
        installEar: { try await SystemDictation().install($0, progress: $1) },
        askMicrophone: { _ = await AVCaptureDevice.requestAccess(for: .audio) },
        openLoginItems: { LoginItem.openSystemSettings() },
        licenses: { licenses(in: Bundle.main.resourceURL?.appendingPathComponent("licenses")) })

    /// 访达里看到的名字，不带 .app。
    package static func name(of app: URL) -> String {
        let shown = FileManager.default.displayName(atPath: app.path)
        return shown.hasSuffix(".app") ? String(shown.dropLast(4)) : shown
    }

    /// 打包时放进去的那几份，一份一个 txt。文件名是给打包脚本看的，头几份换成人认得的名字。
    package static func licenses(in folder: URL?) -> [License] {
        let names = ["deepseek-harness": "DeepSeek Harness", "cua-driver": "Cua Driver", "miniskydive": "MiniSkydive", "node": "Node.js", "icon": "Lucide 图标"]
        let files = folder.flatMap { try? FileManager.default.contentsOfDirectory(at: $0, includingPropertiesForKeys: nil) } ?? []
        return files.filter { $0.pathExtension == "txt" }.compactMap { file in
            let name = file.deletingPathExtension().lastPathComponent
            return (try? String(contentsOf: file, encoding: .utf8)).map { License(name: names[name] ?? name, text: $0) }
        }
        .sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
    }
}
