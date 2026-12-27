import SwiftUI

/// 把 SVG 的 path 读成 SwiftUI 的 Path。只认设计稿用到的几种：M L H V C S A Z，大小写都行。
enum SVGPath {
    static func path(_ source: String) -> Path {
        var path = Path(), scan = Scanner(source)
        var at = CGPoint.zero, start = CGPoint.zero
        /// 上一段三次曲线的后一个控制点，S 要拿它对称过来。
        var handle: CGPoint?
        while let (command, relative) = scan.command() {
            func point() -> CGPoint {
                let x = scan.number(), y = scan.number()
                return relative ? CGPoint(x: at.x + x, y: at.y + y) : CGPoint(x: x, y: y)
            }
            var curve: CGPoint?
            switch command {
            case "M":
                at = point()
                start = at
                path.move(to: at)
            case "L":
                at = point()
                path.addLine(to: at)
            case "H":
                at.x = scan.number() + (relative ? at.x : 0)
                path.addLine(to: at)
            case "V":
                at.y = scan.number() + (relative ? at.y : 0)
                path.addLine(to: at)
            case "C", "S":
                let first = command == "C" ? point() : handle.map { CGPoint(x: 2 * at.x - $0.x, y: 2 * at.y - $0.y) } ?? at
                let second = point(), end = point()
                path.addCurve(to: end, control1: first, control2: second)
                (at, curve) = (end, second)
            case "A":
                let radii = CGSize(width: scan.number(), height: scan.number()), turn = scan.number()
                let large = scan.flag(), sweep = scan.flag(), end = point()
                arc(&path, from: at, to: end, radii: radii, turn: turn * .pi / 180, large: large, sweep: sweep)
                at = end
            case "Z":
                path.closeSubpath()
                at = start
            default:
                assertionFailure("不认识的 SVG 命令：\(command)")
            }
            handle = curve
        }
        return path
    }

    /// SVG 说的是“从哪儿到哪儿、多大的弧”，先换成圆心和角度（SVG 规范附录 B.2.4），再用三次曲线画。
    private static func arc(_ path: inout Path, from a: CGPoint, to b: CGPoint, radii: CGSize, turn: Double, large: Bool, sweep: Bool) {
        guard a != b else { return }
        var rx = abs(radii.width), ry = abs(radii.height)
        guard rx > 0, ry > 0 else { path.addLine(to: b); return }
        let c = cos(turn), s = sin(turn)
        let dx = (a.x - b.x) / 2, dy = (a.y - b.y) / 2
        let x = c * dx + s * dy, y = -s * dx + c * dy
        let over = x * x / (rx * rx) + y * y / (ry * ry)
        if over > 1 { (rx, ry) = (rx * sqrt(over), ry * sqrt(over)) }
        let below = rx * rx * y * y + ry * ry * x * x
        let k = (large == sweep ? -1 : 1) * sqrt(max(0, (rx * rx * ry * ry - below) / below))
        let cx = k * rx * y / ry, cy = -k * ry * x / rx
        let center = CGPoint(x: c * cx - s * cy + (a.x + b.x) / 2, y: s * cx + c * cy + (a.y + b.y) / 2)
        let from = atan2((y - cy) / ry, (x - cx) / rx)
        var sweepBy = atan2((-y - cy) / ry, (-x - cx) / rx) - from
        if sweep, sweepBy < 0 { sweepBy += 2 * .pi } else if !sweep, sweepBy > 0 { sweepBy -= 2 * .pi }
        // 每段不超过四分之一圈，误差看不出来
        let parts = max(1, Int((abs(sweepBy) / (.pi / 2)).rounded(.up))), step = sweepBy / Double(parts), t = 4 / 3 * tan(step / 4)
        func at(_ u: Double, _ v: Double) -> CGPoint { CGPoint(x: center.x + c * rx * u - s * ry * v, y: center.y + s * rx * u + c * ry * v) }
        for i in 0..<parts {
            let p = from + Double(i) * step, q = p + step
            path.addCurve(to: i == parts - 1 ? b : at(cos(q), sin(q)),
                          control1: at(cos(p) - t * sin(p), sin(p) + t * cos(p)), control2: at(cos(q) + t * sin(q), sin(q) - t * cos(q)))
        }
    }

    private struct Scanner {
        private let text: [Character]
        private var i = 0
        private var last: (Character, Bool)?

        init(_ source: String) { text = Array(source) }

        private mutating func skip() { while i < text.count, text[i] == " " || text[i] == "," || text[i] == "\n" { i += 1 } }

        /// 下一个命令。没写字母、直接接着数字的，是重复上一个（M 后面接着的算 L）。
        mutating func command() -> (Character, relative: Bool)? {
            skip()
            guard i < text.count else { return nil }
            if text[i].isLetter {
                last = (Character(text[i].uppercased()), text[i].isLowercase)
                i += 1
            } else if last?.0 == "M" {
                last?.0 = "L"
            }
            return last
        }

        /// 数字可以贴着写：“.6.5”是两个，“1-2”也是两个。
        mutating func number() -> Double {
            skip()
            let from = i
            var dot = false
            while i < text.count {
                let c = text[i]
                if c == "-", i > from { break }
                if c == ".", dot { break }
                guard c.isNumber || c == "." || c == "-" else { break }
                if c == "." { dot = true }
                i += 1
            }
            return Double(String(text[from..<i])) ?? 0
        }

        /// 弧的两个开关只有一位，可以和后面的数字贴着写。
        mutating func flag() -> Bool {
            skip()
            defer { i += 1 }
            return i < text.count && text[i] == "1"
        }
    }
}
