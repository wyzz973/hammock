import AppCore
import Foundation
import Speech

/// 这台 Mac 的听写：装没装，替他装上。请云端来听的也要有它：一句说完没有、喊没喊“停”，都靠它听。
@MainActor
package protocol Dictation: AnyObject {
    /// locale 是 zh-CN 这样。
    func state(_ locale: String) async -> FirstRun.Facts.Ear
    /// 装上，要联网。progress 是装到几成。取消叫它的那个 Task 就停。
    func install(_ locale: String, progress: @escaping @MainActor (Double) -> Void) async throws
}

/// 真的那一个。怎么算装好了，和真正听的时候是同一套判断（audio 的 SpeechRecognizer），两边要一起改。
@MainActor
final class SystemDictation: Dictation {
    private struct Unsupported: Error {}

    func state(_ locale: String) async -> FirstRun.Facts.Ear {
        guard #available(macOS 26, *), let own = await Self.supported(locale) else { return .unsupported }
        // 不看 AssetInventory.status：没预留过语言的程序，装没装它都答 supported
        return await SpeechTranscriber.installedLocales.contains { $0.identifier(.bcp47) == own.identifier(.bcp47) } ? .ready : .missing
    }

    func install(_ locale: String, progress: @escaping @MainActor (Double) -> Void) async throws {
        guard #available(macOS 26, *), let own = await Self.supported(locale) else { throw Unsupported() }
        // 要下哪些东西由这几样定，所以和真正听的时候写得一样
        let ear = SpeechTranscriber(locale: own, transcriptionOptions: [], reportingOptions: [.volatileResults, .fastResults], attributeOptions: [])
        guard let request = try await AssetInventory.assetInstallationRequest(supporting: [ear]) else { return } // 已经有了
        let done = request.progress
        let telling = Task {
            while !Task.isCancelled {
                progress(done.fractionCompleted)
                try? await Task.sleep(for: .milliseconds(200))
            }
        }
        defer { telling.cancel() }
        try await withTaskCancellationHandler { try await request.downloadAndInstall() } onCancel: { done.cancel() }
    }

    @available(macOS 26, *)
    private static func supported(_ locale: String) async -> Locale? {
        SpeechTranscriber.isAvailable ? await SpeechTranscriber.supportedLocale(equivalentTo: Locale(identifier: locale)) : nil
    }
}
