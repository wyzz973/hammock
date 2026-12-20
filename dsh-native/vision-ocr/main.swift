import Foundation
import Vision
import ImageIO

struct OcrBox: Encodable {
    let text: String
    let x: Int
    let y: Int
    let w: Int
    let h: Int
    let rx: Int
    let ry: Int
    let confidence: Float
}

struct OcrOutput: Encodable {
    let width: Int
    let height: Int
    let boxes: [OcrBox]
}

guard CommandLine.arguments.count >= 2 else {
    fputs("usage: skydive-vision-ocr <png-path>\n", stderr)
    exit(2)
}

let path = CommandLine.arguments[1]
let url = URL(fileURLWithPath: path)
guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
      let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else {
    fputs("failed to load image: \(path)\n", stderr)
    exit(1)
}

let width = image.width
let height = image.height
var boxes: [OcrBox] = []
var requestError: Error?

let request = VNRecognizeTextRequest { req, err in
    if let err { requestError = err; return }
    guard let results = req.results as? [VNRecognizedTextObservation] else { return }
    for obs in results {
        guard let candidate = obs.topCandidates(1).first else { continue }
        let text = candidate.string.trimmingCharacters(in: .whitespacesAndNewlines)
        if text.isEmpty { continue }
        let bb = obs.boundingBox
        // Vision origin is bottom-left normalized [0..1]; convert to top-left pixels and [0..999] center.
        let px = Int((bb.origin.x * Double(width)).rounded())
        let py = Int(((1.0 - bb.origin.y - bb.size.height) * Double(height)).rounded())
        let pw = max(1, Int((bb.size.width * Double(width)).rounded()))
        let ph = max(1, Int((bb.size.height * Double(height)).rounded()))
        let cx = min(999, max(0, Int(((bb.origin.x + bb.size.width * 0.5) * 1000.0).rounded())))
        let cy = min(999, max(0, Int((((1.0 - bb.origin.y - bb.size.height * 0.5)) * 1000.0).rounded())))
        boxes.append(OcrBox(text: text, x: px, y: py, w: pw, h: ph, rx: cx, ry: cy, confidence: candidate.confidence))
    }
}
request.recognitionLevel = .accurate
request.usesLanguageCorrection = true
request.recognitionLanguages = ["zh-Hans", "zh-Hant", "en-US"]

let handler = VNImageRequestHandler(cgImage: image, options: [:])
do {
    try handler.perform([request])
    if let requestError { throw requestError }
} catch {
    fputs("vision ocr error: \(error)\n", stderr)
    exit(1)
}

// Sort top-to-bottom, left-to-right (bucketed by 16px row band)
boxes.sort { a, b in
    let rowA = a.y / 16
    let rowB = b.y / 16
    if rowA != rowB { return rowA < rowB }
    return a.x < b.x
}

let output = OcrOutput(width: width, height: height, boxes: boxes)
let encoder = JSONEncoder()
if let data = try? encoder.encode(output) {
    FileHandle.standardOutput.write(data)
    FileHandle.standardOutput.write(Data([10]))
}
