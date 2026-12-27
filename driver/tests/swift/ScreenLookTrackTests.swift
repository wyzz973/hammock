// 整块屏的画面：哪儿变了、动没动、停没停、等够了没有。画面都是合成的，时刻都是给定的，不碰屏幕。
import CoreGraphics
import CoreVideo
import Foundation
import Testing
@testable import HammockDriver

/// 合成的画面：白底，往上画色块。缺省和缩小了的真画面一样大。
struct ScreenCanvas {
    let width: Int
    let height: Int
    var bytes: [UInt8]

    init(width: Int = 960, height: Int = 600, gray: UInt8 = 255) {
        self.width = width
        self.height = height
        bytes = [UInt8](repeating: gray, count: width * height * 4)
    }

    mutating func fill(_ x: Int, _ y: Int, _ w: Int, _ h: Int, _ color: (UInt8, UInt8, UInt8) = (0, 0, 0)) {
        for row in max(0, y)..<min(height, y + h) {
            for column in max(0, x)..<min(width, x + w) {
                let i = (row * width + column) * 4
                bytes[i] = color.2; bytes[i + 1] = color.1; bytes[i + 2] = color.0
            }
        }
    }

    /// 像字一样的花纹：一行高矮不齐的竖道。`seed` 不同，字就不同。
    mutating func text(_ x: Int, _ y: Int, length: Int, seed: UInt64, color: (UInt8, UInt8, UInt8) = (30, 30, 30)) {
        var state = seed &* 0x9E37_79B9_7F4A_7C15 | 1
        for index in 0..<length {
            state ^= state << 13; state ^= state >> 7; state ^= state << 17
            let left = x + index * 5
            fill(left, y + Int(state % 3), 1 + Int(state >> 8 & 1), 7 - Int(state % 3), color)
            if state >> 16 & 1 == 1 { fill(left, y + Int(state >> 20 % 5), 4, 1, color) }
        }
    }

    func brightened(_ delta: Int) -> ScreenCanvas {
        var copy = self
        copy.bytes = bytes.map { UInt8(clamping: Int($0) + delta) }
        return copy
    }

    func shifted(x: Int, y: Int) -> ScreenCanvas {
        var copy = ScreenCanvas(width: width, height: height)
        for row in 0..<height {
            for column in 0..<width where (0..<height).contains(row - y) && (0..<width).contains(column - x) {
                for channel in 0..<4 { copy.bytes[(row * width + column) * 4 + channel] = bytes[((row - y) * width + column - x) * 4 + channel] }
            }
        }
        return copy
    }

    var picture: LookPicture { LookPicture(width: width, height: height, bytes: bytes) }
}

/// 一块像列表的画面：左边一栏，右边一行行字。
private func desk() -> ScreenCanvas {
    var canvas = ScreenCanvas()
    canvas.fill(0, 0, 200, 600, (235, 235, 240))
    for row in 0..<20 { canvas.text(220, 40 + row * 24, length: 30, seed: UInt64(row + 1)) }
    return canvas
}

private final class Feeder {
    var track = LookTrack()
    private var next = 0
    @discardableResult
    func add(_ canvas: ScreenCanvas, at: Double) -> Bool {
        track.add(canvas.picture, at: at) { next += 1; return next }
    }
}

// ───── 哪儿变了 ─────

@Test func identicalPicturesHaveNoChange() {
    #expect(LookCompare.changes(desk().picture, desk().picture) == LookChange.none)
}

@Test func aChangeReportsItsShareAndItsBox() throws {
    var after = desk()
    after.fill(300, 200, 100, 50, (200, 30, 30))
    let change = try #require(LookCompare.changes(desk().picture, after.picture))
    #expect(change.box == CGRect(x: 300, y: 200, width: 100, height: 50))
    // 960×600 分成 96×60 格，100×50 正好是 10×5 格。
    #expect(change.share == 50.0 / 5760.0)
}

@Test func aSingleTickIsSeenThoughItIsNotAMove() throws {
    var after = desk()
    after.fill(20, 100, 7, 7, (20, 90, 220))
    let change = try #require(LookCompare.changes(desk().picture, after.picture))
    #expect(change.share > 0 && change.share < LookTrack.movedShare)
}

@Test func aBlinkingCaretIsNoChange() {
    var after = desk()
    after.fill(400, 100, 2, 12)
    #expect(LookCompare.changes(desk().picture, after.picture) == LookChange.none)
}

@Test func aCaretBlinkingBesideARealChangeIsLeftOutOfTheBox() throws {
    var after = desk()
    after.fill(700, 500, 2, 12)
    after.fill(300, 200, 40, 20, (0, 120, 255))
    #expect(try #require(LookCompare.changes(desk().picture, after.picture)).box == CGRect(x: 300, y: 200, width: 40, height: 20))
}

/// 两处隔开的小变化是两处，连着的一大片是一处；中间只空着一格的也算一处。
@Test func separateChangesAreReportedAsSeparateParts() throws {
    var lights = desk()
    lights.fill(600, 100, 20, 20, (255, 200, 0))
    lights.fill(700, 420, 40, 30, (255, 200, 0))
    let two = try #require(LookCompare.changes(desk().picture, lights.picture))
    #expect(two.parts == [CGRect(x: 700, y: 420, width: 40, height: 30), CGRect(x: 600, y: 100, width: 20, height: 20)])
    #expect(two.box == CGRect(x: 600, y: 100, width: 140, height: 350))
    var sheet = desk()
    sheet.fill(300, 200, 400, 300, (40, 40, 60))
    #expect(try #require(LookCompare.changes(desk().picture, sheet.picture)).parts == [CGRect(x: 300, y: 200, width: 400, height: 300)])
    // 一格是 10 像素。
    var near = desk()
    near.fill(600, 100, 10, 10, (255, 0, 0)); near.fill(620, 100, 10, 10, (255, 0, 0)); near.fill(650, 100, 10, 10, (255, 0, 0))
    #expect(try #require(LookCompare.changes(desk().picture, near.picture)).parts == [CGRect(x: 600, y: 100, width: 30, height: 10), CGRect(x: 650, y: 100, width: 10, height: 10)])
    // 光标不算一处；再多也只说六处。
    var many = desk()
    many.fill(400, 100, 2, 12)
    for index in 0..<9 { many.fill(40 + index * 100, 560, 10 + index, 10, (255, 0, 0)) }
    let parts = try #require(LookCompare.changes(desk().picture, many.picture)).parts
    #expect(parts.count == LookCompare.partLimit && parts.first == CGRect(x: 840, y: 560, width: 18, height: 10) && parts.allSatisfy { $0.minY == 560 })
    #expect(LookChange.none.parts.isEmpty)
}

@Test func faintDitherIsNoChange() {
    #expect(LookCompare.changes(desk().picture, desk().brightened(-6).picture) == LookChange.none)
}

@Test func picturesOfDifferentSizesCannotBeCompared() {
    #expect(LookCompare.changes(ScreenCanvas(width: 960, height: 600).picture, ScreenCanvas(width: 960, height: 540).picture) == nil)
}

// ───── 留哪些 ─────

@Test func anUnchangedFrameIsNotANewPicture() {
    let feed = Feeder()
    #expect(feed.add(desk(), at: 1000))
    #expect(!feed.add(desk(), at: 1066))
    #expect(feed.track.shots.map(\.seq) == [1])
    #expect(feed.track.movedAt == 1000)
}

@Test func theLastTwentyFourAreKeptAndEightHandedOutOnes() {
    let feed = Feeder()
    var canvas = desk()
    for index in 1...60 {
        canvas.fill((index * 37) % 900, (index * 53) % 540, 60, 60, (UInt8(index * 4 % 256), 80, 160))
        feed.add(canvas, at: Double(index) * 66)
        // 头二十张里每隔一张交出去一次。
        if index <= 20, index % 2 == 1 { feed.track.hand(index) }
    }
    let kept = feed.track.shots.map(\.seq)
    #expect(kept.suffix(24) == ArraySlice(37...60))
    // 交出去过十张（1、3 … 19），只留最近的八张。
    #expect(Array(kept.dropLast(24)) == [5, 7, 9, 11, 13, 15, 17, 19])
    #expect(feed.track.changes(since: 19, now: 4000) != nil)
    #expect(feed.track.changes(since: 1, now: 4000) == nil)
}

@Test func thePictureTheModelIsLookingAtOutlivesManyGlances() {
    let feed = Feeder()
    var canvas = desk()
    for index in 1...90 {
        canvas.fill((index * 37) % 900, (index * 53) % 540, 60, 60, (UInt8(index * 2 % 256), 80, 160))
        feed.add(canvas, at: Double(index) * 66)
        // 第 2 张连图给了模型；它照着做了二三十步，每一步都看几眼，都没要图。
        feed.track.hand(index, shown: index == 2)
    }
    #expect(feed.track.shots.map(\.seq) == [2] + Array(59...90))
    #expect(feed.track.changes(since: 2, now: 6000) != nil)
    // 新的图给出去四张以后，最早的那张才让位。
    for index in 91...130 {
        canvas.fill((index * 37) % 900, (index * 53) % 540, 60, 60, (80, UInt8(index % 256), 160))
        feed.add(canvas, at: Double(index) * 66)
        feed.track.hand(index, shown: [91, 93, 95, 97].contains(index))
    }
    #expect(feed.track.shots.map(\.seq).prefix(4) == [91, 93, 95, 97] && feed.track.shots.count == 36)
}

@Test func droppingUnseenPicturesKeepsTheHandedOutOnes() {
    let feed = Feeder()
    var canvas = desk()
    for index in 1...4 { canvas.fill(index * 100, 100, 80, 80, (200, 0, 0)); feed.add(canvas, at: Double(index) * 100) }
    feed.track.hand(2)
    feed.track.dropUnseen()
    #expect(feed.track.shots.map(\.seq) == [2])
}

@Test func aNewResolutionStartsOver() {
    let feed = Feeder()
    feed.add(ScreenCanvas(width: 960, height: 600), at: 1000)
    #expect(feed.add(ScreenCanvas(width: 960, height: 540), at: 2000))
    #expect(feed.track.shots.map(\.seq) == [2])
    #expect(feed.track.changes(since: 1, now: 2000) == nil)
}

// ───── 动没动、停没停 ─────

@Test func aSlowFadeAddsUpToAMove() {
    let feed = Feeder()
    feed.add(desk(), at: 0)
    var moved: [Bool] = []
    // 一次只变一小条，每次都不到门槛；攒够了要算动了。
    for step in 1...8 {
        var canvas = desk()
        canvas.fill(300, 100, 12 * step, 60, (250, 200, 0))
        feed.add(canvas, at: Double(step) * 100)
        moved.append(feed.track.last?.moved ?? false)
    }
    #expect(moved.contains(true))
    #expect(moved.first == false)
}

@Test func withoutATimeoutTheLatestPictureComesBackAtOnce() {
    let feed = Feeder()
    #expect(feed.track.verdict(LookWish(), start: 0, now: 0) == nil)
    feed.add(desk(), at: 1000)
    #expect(feed.track.verdict(LookWish(), start: 1010, now: 1010) == .go(fresh: true, quiet: false))
    #expect(feed.track.verdict(LookWish(), start: 1400, now: 1400) == .go(fresh: true, quiet: true))
    // 刚动完手就看、又不肯等：手头这张不是之后的样子。
    #expect(feed.track.verdict(LookWish(after: 1400), start: 1410, now: 1410) == .go(fresh: false, quiet: false))
    // 过了一帧的工夫还没有新画面，画面就是没动。
    #expect(feed.track.verdict(LookWish(after: 1400), start: 1500, now: 1500) == .go(fresh: true, quiet: false))
}

@Test func nothingMovingAfterTheActionWaitsOutAndIsFresh() {
    let feed = Feeder()
    feed.add(desk(), at: 1000)
    let wish = LookWish(after: 5000, timeoutMs: 600)
    #expect(feed.track.verdict(wish, start: 5010, now: 5010) == .wait(until: 5610))
    // 只有光标闪：不算新画面，接着等。
    var blink = desk()
    blink.fill(400, 100, 2, 12)
    #expect(!feed.add(blink, at: 5200))
    #expect(feed.track.verdict(wish, start: 5010, now: 5210) == .wait(until: 5610))
    #expect(feed.track.verdict(wish, start: 5010, now: 5610) == .go(fresh: true, quiet: true))
    #expect(feed.track.changes(since: 1, now: 5610) == LookChange.none)
}

@Test func aNewPictureEndsTheWait() {
    let feed = Feeder()
    feed.add(desk(), at: 1000)
    var after = desk()
    after.fill(300, 200, 300, 200, (240, 240, 250))
    feed.add(after, at: 5080)
    #expect(feed.track.verdict(LookWish(after: 5000, timeoutMs: 600), start: 5010, now: 5100) == .go(fresh: true, quiet: false))
}

@Test func quietCountsFromTheActionNotFromBefore() {
    let feed = Feeder()
    feed.add(desk(), at: 1000)
    // 按钮按下去变了个颜色，很小，不算明显动；真正的窗口要过一会儿才出来，不能马上当成停了。
    var pressed = desk()
    pressed.fill(300, 200, 40, 14, (0, 100, 230))
    feed.add(pressed, at: 5030)
    let wish = LookWish(after: 5000, quietMs: 150, timeoutMs: 2000)
    #expect(feed.track.verdict(wish, start: 5010, now: 5040) == .wait(until: 5150))
    var dialog = pressed
    dialog.fill(250, 150, 400, 260, (246, 246, 246))
    feed.add(dialog, at: 5120)
    #expect(feed.track.verdict(wish, start: 5010, now: 5150) == .wait(until: 5270))
    #expect(feed.track.verdict(wish, start: 5010, now: 5270) == .go(fresh: true, quiet: true))
}

@Test func somethingAlwaysMovingEndsAtTheTimeoutWithoutQuiet() {
    let feed = Feeder()
    feed.add(desk(), at: 1000)
    let wish = LookWish(after: 5000, quietMs: 200, timeoutMs: 700)
    var time = 5020.0
    var step = 0
    while time < 5710 {
        var canvas = desk()
        canvas.fill(100 + step * 30, 300, 120, 120, (200, 60, 60))
        feed.add(canvas, at: time)
        if case .go = feed.track.verdict(wish, start: 5010, now: time) { Issue.record("动着就不该回") }
        step += 1
        time += 66
    }
    #expect(feed.track.verdict(wish, start: 5010, now: 5710) == .go(fresh: true, quiet: false))
}

@Test func movingThenStoppingIsQuietAfterTheAskedTime() {
    let feed = Feeder()
    for step in 0..<5 {
        var canvas = desk()
        canvas.fill(100 + step * 60, 300, 120, 120, (200, 60, 60))
        feed.add(canvas, at: 1000 + Double(step) * 66)
    }
    let wish = LookWish(quietMs: 250, timeoutMs: 3000)
    #expect(feed.track.verdict(wish, start: 1000, now: 1300) == .wait(until: 1514))
    #expect(feed.track.verdict(wish, start: 1000, now: 1514) == .go(fresh: true, quiet: true))
}

@Test func aBlockCursorIsRecognizedAsBlinking() {
    let feed = Feeder()
    var on = desk()
    on.fill(500, 300, 5, 10, (60, 60, 60))
    feed.add(desk(), at: 0)
    var added: [Bool] = []
    for flip in 1...12 { added.append(feed.add(flip % 2 == 1 ? on : desk(), at: Double(flip) * 550)) }
    // 头几下分不清是不是真的在变；认出来之后就不再算新画面。
    #expect(added.prefix(2) == [true, true])
    #expect(added.suffix(8).allSatisfy { !$0 })
    // 别处真的变了照样看得见，框里不带着光标。
    var real = on
    real.fill(300, 100, 80, 40, (0, 120, 255))
    #expect(feed.add(real, at: 13 * 550))
    #expect(feed.track.last?.at == 7150.0)
}

@Test func trailPicksMovedPicturesInOrderWithoutTheLast() {
    let feed = Feeder()
    var canvas = desk()
    feed.add(canvas, at: 0)
    for index in 1...10 {
        canvas.fill(index * 80, 300, 80, 120, (UInt8(index * 20), 90, 200))
        feed.add(canvas, at: Double(index) * 100)
    }
    #expect(feed.track.trail(since: 1, max: 3).map(\.seq) == [2, 6, 10])
    #expect(feed.track.trail(since: 1, max: 1).count == 1)
    #expect(feed.track.trail(since: 9, max: 5).map(\.seq) == [10])
    #expect(feed.track.trail(since: 11, max: 5).isEmpty)
    // 小变化不进这几张。
    var tick = canvas
    tick.fill(20, 20, 7, 7, (0, 160, 0))
    feed.add(tick, at: 1100)
    feed.add(desk(), at: 1200)
    #expect(!feed.track.trail(since: 1, max: 20).map(\.seq).contains(12))
}

// ───── 落点周围 ─────

private func difference(_ old: ScreenCanvas, _ new: ScreenCanvas, x: Double = 290, y: Double = 140) -> Double {
    LookCompare.difference(old.picture, new.picture, x: x, y: y, radius: 15.5) ?? -1
}

@Test func theTargetIsUnchangedWhenTheScreenChangesElsewhere() {
    var after = desk()
    after.fill(600, 400, 200, 100, (0, 0, 0))
    #expect(difference(desk(), after) == 0)
}

@Test func aSlightlyBrighterOrShiftedTargetStillMatches() {
    #expect(difference(desk(), desk().brightened(-12)) < 0.05)
    #expect(difference(desk(), desk().shifted(x: 2, y: 1)) < 0.05)
    #expect(difference(desk(), desk().shifted(x: 0, y: -2)) < 0.05)
}

@Test func aHoverTintOrACaretAtTheTargetStillMatches() {
    var hovered = desk()
    // 鼠标移上去，这一行的底色浅浅变了一点，字还是那些字。
    for row in 132..<150 { for column in 210..<700 { let i = (row * 960 + column) * 4; for c in 0..<3 where hovered.bytes[i + c] == 255 { hovered.bytes[i + c] = 238 } } }
    #expect(difference(desk(), hovered) < 0.25)
    var caret = desk()
    caret.fill(292, 136, 1, 9)
    #expect(difference(desk(), caret) < 0.25)
}

@Test func otherTextAtTheTargetIsADifference() {
    // 列表往上滚了一行。
    #expect(difference(desk(), desk().shifted(x: 0, y: 24)) > 0.25)
    var dialog = desk()
    dialog.fill(240, 100, 300, 200, (246, 246, 246))
    #expect(difference(desk(), dialog) > 0.25)
}

@Test func aSelectedRowOrANewColorIsADifference() {
    var selected = desk()
    selected.fill(210, 130, 500, 22, (10, 90, 220))
    #expect(difference(desk(), selected) > 0.25)
    var plain = ScreenCanvas(gray: 240)
    let before = plain
    plain.fill(0, 0, 960, 600, (60, 160, 90))
    #expect(difference(before, plain) > 0.25)
}

@Test func theTargetAtTheScreenEdgeIsCompared() {
    var after = desk()
    after.fill(0, 0, 40, 40, (0, 0, 0))
    #expect(difference(desk(), desk(), x: 1, y: 1) == 0)
    #expect(difference(desk(), after, x: 1, y: 1) > 0.25)
    #expect(LookCompare.difference(desk().picture, desk().picture, x: 5000, y: 10, radius: 15) == nil)
}

// ───── 缩小、裁块、编 JPEG ─────

/// 一帧合成的原始画面：BGRA 像素缓冲。
func lookPixels(width: Int, height: Int, paint: (inout ScreenCanvas) -> Void = { _ in }) throws -> CVPixelBuffer {
    var canvas = ScreenCanvas(width: width, height: height)
    paint(&canvas)
    var buffer: CVPixelBuffer?
    CVPixelBufferCreate(nil, width, height, kCVPixelFormatType_32BGRA, [kCVPixelBufferIOSurfacePropertiesKey: [String: Any]()] as CFDictionary, &buffer)
    let pixels = try #require(buffer)
    CVPixelBufferLockBaseAddress(pixels, [])
    defer { CVPixelBufferUnlockBaseAddress(pixels, []) }
    let base = try #require(CVPixelBufferGetBaseAddress(pixels)), stride = CVPixelBufferGetBytesPerRow(pixels)
    canvas.bytes.withUnsafeBytes { source in
        for row in 0..<height { memcpy(base + row * stride, source.baseAddress! + row * width * 4, width * 4) }
    }
    return pixels
}

@Test func aFrameShrinksToTheKeptSize() throws {
    let picture = try #require(LookPicture(try lookPixels(width: 1920, height: 1200) { $0.fill(960, 600, 960, 600) }))
    #expect(picture.width == 960 && picture.height == 600)
    let dark = (450 * 960 + 700) * 4, light = (100 * 960 + 100) * 4
    #expect(picture.bytes[dark] < 5 && picture.bytes[light] > 250)
    let small = try #require(LookPicture(try lookPixels(width: 300, height: 200)))
    #expect(small.width == 300 && small.height == 200)
}

@Test func aCropIsNeverEnlargedAndOnlyShrinksPastTheLimit() throws {
    let pixels = try lookPixels(width: 1920, height: 1200) { $0.fill(400, 300, 200, 100, (250, 10, 10)) }
    let close = try LookPixels.jpeg(pixels, crop: LookCrop(x: 400, y: 300, width: 200, height: 100), maxLongSide: 1600, quality: 0.8)
    #expect(close.width == 200 && close.height == 100)
    #expect(close.data.prefix(2) == Data([0xFF, 0xD8]))
    let whole = try LookPixels.jpeg(pixels, crop: LookCrop(x: 0, y: 0, width: 1920, height: 1200), maxLongSide: 960, quality: 0.6)
    #expect(whole.width == 960 && whole.height == 600)
    #expect(throws: NativeFailure.self) { try LookPixels.jpeg(pixels, crop: LookCrop(x: 1900, y: 0, width: 100, height: 10), maxLongSide: 100, quality: 0.5) }
}
