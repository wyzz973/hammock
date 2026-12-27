import AppKit
import AppUISamples
import SwiftUI
import Testing
@testable import AppUI

@Suite("线条图标的路径")
struct PathTests {
    private func near(_ a: CGRect, _ b: CGRect, _ most: CGFloat = 0.01) -> Bool {
        abs(a.minX - b.minX) < most && abs(a.minY - b.minY) < most && abs(a.maxX - b.maxX) < most && abs(a.maxY - b.maxY) < most
    }

    @Test func 设计稿里的路径读得对() {
        #expect(SVGPath.path("M1 2h3v4H1z").boundingRect == CGRect(x: 1, y: 2, width: 3, height: 4))
        #expect(SVGPath.path("M1.5.5l-1-.5").boundingRect == CGRect(x: 0.5, y: 0, width: 1, height: 0.5), "数字贴着写也分得开")
        #expect(SVGPath.path("M0 0 2 0 2 2").boundingRect == CGRect(x: 0, y: 0, width: 2, height: 2), "M 后面接着的算直线")
        #expect(near(SVGPath.path("M12 4a6 6 0 1 0 0 12a6 6 0 1 0 0-12z").boundingRect, CGRect(x: 6, y: 4, width: 12, height: 12)), "两段半圆弧拼成一个圆")
        #expect(near(SVGPath.path("M0 5a5 5 0 0 1 10 0").boundingRect, CGRect(x: 0, y: 0, width: 10, height: 5)), "sweep 是 1 往上拱")
        #expect(near(SVGPath.path("M0 5a5 5 0 0 0 10 0").boundingRect, CGRect(x: 0, y: 5, width: 10, height: 5)), "sweep 是 0 往下拱")
        // S 接着上一段的方向走：两段对称的曲线，中间那点两边的切线一样
        let wave = SVGPath.path("M0 0C0 2 2 2 2 0S4-2 4 0")
        #expect(near(wave.boundingRect, CGRect(x: 0, y: -1.5, width: 4, height: 3)))
    }
}

extension Screens {
@Suite("零件画出来")
@MainActor
struct DrawnTests {
    @Test(arguments: Glyph.allCases) func 图标都画在格子里(_ glyph: Glyph) throws {
        let size = 240.0, ink = try #require(Ink(Icon(glyph, size: size).foregroundStyle(.black), CGSize(width: size, height: size)))
        #expect(ink.count > 0, "画得出东西")
        #expect(ink.minX > 0 && ink.minY > 0 && ink.maxX < size - 1 && ink.maxY < size - 1, "线没有被格子切掉")
    }

    /// 颜色只有一个意思：挑中的、正轮到的是薄荷绿，蓝圈只说键盘在这儿。
    @Test(.enabled(if: Offscreen.available, "没有显卡，画不了")) func 挑中的正轮到的都圈薄荷绿() {
        Offscreen.prepare()
        let items = [(id: "a", title: "甲", note: ""), (id: "b", title: "乙", note: "")], mint: [UInt8] = [0xA9, 0xCD, 0x35] // 蓝在前
        func pixel(_ view: some View, _ x: Int) -> [UInt8] {
            let image = Offscreen.image(view.padding(10).frame(width: 320, height: 80, alignment: .leading), size: CGSize(width: 320, height: 80), scale: 2), data = image.dataProvider!.data! as Data, at = 80 * image.bytesPerRow + x * 8
            return Array(data[at..<at + 3])
        }
        #expect(pixel(Ways("", [("a", "甲", .words), ("b", "乙", .wave)], chosen: "a") { _ in }, 11) == mint)
        #expect(pixel(Tiles("", items, chosen: "a") { _ in }, 9) == mint, "这一圈画在外面")
        #expect(pixel(StepDots(.hear, done: [.think]), 37) == mint && pixel(StepDots(.hear, done: [.think]), 60) != mint, "引导里正在的那一步，后面的还灰着")
        #expect(pixel(TraySteps(["甲"], now: 0), 11) == mint, "浮条上正做的那一步")
    }

    @Test func 弹出菜单() throws {
        var picked: [String] = []
        let popup = Popup("模型", [
            Popup.Part([.init("a", "甲"), .init("b", "乙", note: "先接上 OpenAI", enabled: false)], title: "常用"),
            Popup.Part([.init("c", "丙")]),
            Popup.Part([.init("d", "丁"), .init("e", "戊")], title: "更多", folded: true),
        ], chosen: "d") { picked.append($0) }
        let menu = popup.menu(), rows = menu.items
        #expect(rows.map(\.title) == ["常用", "甲", "乙", "", "丙", "更多"], "头上的灰字、隔线、收起来的一组")
        #expect(rows[1].isEnabled && !rows[2].isEnabled)
        #expect(rows[2].subtitle == "先接上 OpenAI")
        #expect(rows[5].state == .mixed, "挑中的在里面一级，外面也看得出")
        let inner = try #require(rows[5].submenu)
        #expect(inner.items.map(\.state) == [.on, .off])
        inner.performActionForItem(at: 1)
        menu.performActionForItem(at: 1)
        #expect(picked == ["e", "a"])
    }

    /// 行高要自己补，就得知道 SwiftUI 一行自己有多高。它换了取整的办法，这条会先知道。
    @Test func 一行字有多高算得和系统一样() {
        for size in stride(from: 11.0, through: 41, by: 0.5) {
            let real = NSHostingView(rootView: Text("字").font(.system(size: size))).fittingSize.height
            #expect(Lettering.natural(size) == real, "\(size) 号")
        }
    }

    @Test func 字放大只往大里放() {
        #expect((1...1.35).contains(Look.systemScale))
        #expect(Look(scale: 1.35).tall(28) == 38)
        #expect(Look().tall(28) == 28)
    }
}
}

/// 把一小块界面画出来，有墨的地方占到哪儿。
private struct Ink {
    var count = 0, minX = Double.infinity, minY = Double.infinity, maxX = -Double.infinity, maxY = -Double.infinity

    @MainActor init?(_ view: some View, _ size: CGSize) {
        let renderer = ImageRenderer(content: view.frame(width: size.width, height: size.height))
        renderer.scale = 1
        guard let image = renderer.cgImage, let data = image.dataProvider?.data as Data? else { return nil }
        let step = image.bitsPerPixel / 8, alpha = image.alphaInfo == .premultipliedFirst || image.alphaInfo == .first ? 0 : 3
        for y in 0..<image.height {
            for x in 0..<image.width where data[y * image.bytesPerRow + x * step + alpha] > 8 {
                count += 1
                (minX, maxX) = (min(minX, Double(x)), max(maxX, Double(x)))
                (minY, maxY) = (min(minY, Double(y)), max(maxY, Double(y)))
            }
        }
    }
}
