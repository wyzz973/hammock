import AudioCore
import AVFoundation
import CoreMedia
import Foundation
import Speech

/// 系统自带的本机识别（macOS 26 起的 SpeechAnalyzer），接成 AudioCore 的 EarRecognizer。声音不出这台机器。
/// 识别在系统自己的进程（localspeechrecognition）里跑，它出问题不会带倒音频进程。
///
/// 用 SpeechTranscriber 加 .fastResults：和不加的比，短句按拼音一样准，定稿更快也更稳（句子长了也不变慢）。
/// DictationTranscriber 认词表，但是爱漏字。三种的数字见 README。
///
/// 只用已经装好的模型，不会触发下载；喂的是主机本来就要上送的声音，不碰麦克风，也不要语音识别的授权。
@available(macOS 26, *)
final class SpeechRecognizer: EarRecognizer {
    private let analyzer: SpeechAnalyzer
    private let format: AVAudioFormat
    private let input: AsyncStream<AnalyzerInput>.Continuation
    private let marks: AsyncStream<Int64>.Continuation
    private let tasks: [Task<Void, Never>]

    static func open(locale id: String, report: @escaping @Sendable (RecognizerEvent) -> Void) async throws -> SpeechRecognizer {
        guard SpeechTranscriber.isAvailable else { throw EarUnavailable("这台机器不支持系统的本机听写") }
        guard let locale = await SpeechTranscriber.supportedLocale(equivalentTo: Locale(identifier: id)) else {
            throw EarUnavailable("系统的本机听写不支持 \(id)")
        }
        // 不用 AssetInventory.status：没有“预留”过语言的程序，模型装没装它都答 supported。
        let name = locale.identifier(.bcp47)
        guard await SpeechTranscriber.installedLocales.contains(where: { $0.identifier(.bcp47) == name }) else {
            throw EarUnavailable("系统里没有装 \(name) 的听写模型（不会自动下载）")
        }
        let transcriber = SpeechTranscriber(locale: locale, transcriptionOptions: [], reportingOptions: [.volatileResults, .fastResults], attributeOptions: [])
        guard let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [transcriber]),
              format.commonFormat == .pcmFormatInt16, format.sampleRate == Double(EarCore.rate), format.channelCount == 1 else {
            throw EarUnavailable("系统听写要的声音格式不是 16 kHz 单声道 PCM16")
        }
        // 对话结束后模型留一会儿：很快又开始时不用重新装载，长时间不用时系统会收回内存。
        let analyzer = SpeechAnalyzer(modules: [transcriber], options: .init(priority: .userInitiated, modelRetention: .lingering))
        let (stream, input) = AsyncStream<AnalyzerInput>.makeStream()
        try await analyzer.prepareToAnalyze(in: format)
        try await analyzer.start(inputSequence: stream)
        return SpeechRecognizer(analyzer: analyzer, transcriber: transcriber, format: format, input: input, report: report)
    }

    private init(analyzer: SpeechAnalyzer, transcriber: SpeechTranscriber, format: AVAudioFormat,
                 input: AsyncStream<AnalyzerInput>.Continuation, report: @escaping @Sendable (RecognizerEvent) -> Void) {
        self.analyzer = analyzer
        self.format = format
        self.input = input
        let (boundaries, marks) = AsyncStream<Int64>.makeStream()
        self.marks = marks
        let rate = Double(EarCore.rate)
        let results = Task(priority: .userInitiated) {
            do {
                for try await r in transcriber.results {
                    report(.result(from: Int64((r.range.start.seconds * rate).rounded()), to: Int64((r.range.end.seconds * rate).rounded()),
                                   text: String(r.text.characters), final: r.isFinal))
                }
                if !Task.isCancelled { report(.failed("识别的结果流自己结束了")) }
            } catch {
                if !Task.isCancelled { report(.failed(Self.describe(error))) }
            }
        }
        // 一次只催一处，按顺序。
        let settling = Task(priority: .userInitiated) {
            for await sample in boundaries {
                do {
                    try await analyzer.finalize(through: CMTime(value: CMTimeValue(sample), timescale: CMTimeScale(EarCore.rate)))
                    report(.settled(through: sample))
                } catch {
                    if !Task.isCancelled { report(.failed(Self.describe(error))) }
                    return
                }
            }
        }
        tasks = [results, settling]
    }

    func feed(_ samples: [Int16]) {
        guard !samples.isEmpty, let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(samples.count)),
              let channel = buffer.int16ChannelData?[0] else { return }
        buffer.frameLength = AVAudioFrameCount(samples.count)
        samples.withUnsafeBufferPointer { channel.update(from: $0.baseAddress!, count: samples.count) }
        input.yield(AnalyzerInput(buffer: buffer))
    }

    func settle(through sample: Int64) { marks.yield(sample) }

    func close() {
        for t in tasks { t.cancel() }
        marks.finish()
        input.finish()
        let analyzer = self.analyzer
        Task { await analyzer.cancelAndFinishNow() }   // 不等它：对方坏了的时候可能一直不回来
    }

    private static func describe(_ error: Error) -> String {
        let e = error as NSError
        return "系统听写出错（\(e.domain) \(e.code)）"
    }
}
