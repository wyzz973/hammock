// 在一小块画面里认字，给 `locateText` 用。只在内存里：画面和认出来的字都不落盘、不进日志。
// 自己一个后台队列，一次只认一块，不耽误看画面和键鼠。
import AppKit
import CoreGraphics
import Foundation
import Vision

/// 从现在这一帧里裁出来的一块：BGRA，一行紧挨一行。
struct TextPatch: Sendable {
    let width: Int
    let height: Int
    let bytes: [UInt8]
    /// 占屏幕上的哪儿，全局屏幕点。
    let frame: CGRect

    var image: CGImage? {
        guard let provider = CGDataProvider(data: Data(bytes) as CFData), let space = CGColorSpace(name: CGColorSpace.sRGB) else { return nil }
        return CGImage(width: width, height: height, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: width * 4, space: space,
                       bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue),
                       provider: provider, decode: nil, shouldInterpolate: false, intent: .defaultIntent)
    }
}

final class TextEye: @unchecked Sendable {
    /// 认一块。`halt` 收一个叫停的办法。
    typealias Read = @Sendable (TextPatch, _ halt: (@escaping @Sendable () -> Void) -> Void) throws -> [TextLine]

    private let queue = DispatchQueue(label: "hammock.screen.text", qos: .userInitiated)
    private let lock = NSLock()
    private let recognise: Read
    private var warmed = false

    init(read: @escaping Read = TextEye.vision) { recognise = read }

    /// 排在前一块后面。轮到的时候已经没人要了就不做；做到一半没人要了就停，不让后面的白等。
    func read(into answer: Answer<[TextLine]>, patch: @escaping @Sendable () throws -> TextPatch) {
        queue.async { [recognise] in
            guard !answer.isSettled else { return }
            let lines = try? recognise(patch()) { halt in answer.whenSettled(halt) }
            answer.give(lines)
        }
    }

    /// 画几个字认一遍，把模型装进来。这一遍不能打断：打断了下次还得从头装。
    func warmUp() {
        guard lock.withLock({ defer { warmed = true }; return !warmed }) else { return }
        queue.async(qos: .utility) { [recognise] in
            if let patch = Self.sample() { _ = try? recognise(patch) { _ in } }
        }
    }

    private static func sample() -> TextPatch? {
        let width = 240, height = 64
        var bytes = [UInt8](repeating: 255, count: width * height * 4)
        let drawn = bytes.withUnsafeMutableBytes { memory -> Bool in
            guard let space = CGColorSpace(name: CGColorSpace.sRGB),
                  let context = CGContext(data: memory.baseAddress, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4, space: space,
                                          bitmapInfo: CGImageAlphaInfo.noneSkipFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue) else { return false }
            let line = CTLineCreateWithAttributedString(NSAttributedString(string: "你好 Hello 123", attributes: [.font: NSFont.systemFont(ofSize: 28)]))
            context.textPosition = CGPoint(x: 10, y: 20)
            CTLineDraw(line, context)
            return true
        }
        return drawn ? TextPatch(width: width, height: height, bytes: bytes, frame: CGRect(x: 0, y: 0, width: 120, height: 32)) : nil
    }

    private struct Held: @unchecked Sendable { let text: VNRecognizedText }
    private struct Running: @unchecked Sendable { let request: VNRequest }

    static let vision: Read = { patch, halt in
        guard let image = patch.image else { return [] }
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.recognitionLanguages = ["zh-Hans", "en-US"]
        // 屏幕上的字多半是名字、文件名、数字，按语言习惯“改正”反而改错。
        request.usesLanguageCorrection = false
        let running = Running(request: request)
        halt { running.request.cancel() }
        try VNImageRequestHandler(cgImage: image).perform([request])
        let frame = patch.frame
        // Vision 的框是 0 到 1 的比例，原点在左下角。
        @Sendable func place(_ box: CGRect) -> CGRect {
            CGRect(x: frame.minX + box.minX * frame.width, y: frame.minY + (1 - box.maxY) * frame.height, width: box.width * frame.width, height: box.height * frame.height)
        }
        return (request.results ?? []).compactMap { seen in
            guard let top = seen.topCandidates(1).first else { return nil }
            let held = Held(text: top)
            return TextLine(text: top.string, bounds: place(seen.boundingBox)) { range in
                guard let own = Range(range, in: held.text.string), let box = try? held.text.boundingBox(for: own) else { return nil }
                return place(box.boundingBox)
            }
        }
    }
}
