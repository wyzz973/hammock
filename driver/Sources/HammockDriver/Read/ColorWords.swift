// 色块在无障碍里叫“rgb 0.399755 0.613349 0.206014 1”：看不出是什么颜色，一百多个排在一起又长。换成人叫它的名字。
import Foundation

enum ColorWords {
    /// “rgb 1 0.149131 0 1” → “红色 #FF2600”。别的名字原样还回去。
    static func plain(_ label: String) -> String {
        guard label.hasPrefix("rgb ") else { return label }
        let parts = label.dropFirst(4).split(separator: " ").map { Double($0) }
        guard parts.count == 3 || parts.count == 4, parts.allSatisfy({ $0.map { (0...1).contains($0) } == true }) else { return label }
        let values = parts.compactMap { $0 }
        if values.count == 4, values[3] == 0 { return "透明" }
        let hex = values.prefix(3).map { String(format: "%02X", Int(($0 * 255).rounded())) }.joined()
        return "\(word(values[0], values[1], values[2])) #\(hex)"
    }

    private static func word(_ red: Double, _ green: Double, _ blue: Double) -> String {
        let high = max(red, green, blue), low = min(red, green, blue), light = (high + low) / 2, spread = high - low
        if spread < 0.06 { return light > 0.97 ? "白色" : light < 0.03 ? "黑色" : light > 0.7 ? "浅灰色" : light < 0.35 ? "深灰色" : "灰色" }
        var hue = high == red ? (green - blue) / spread : high == green ? (blue - red) / spread + 2 : (red - green) / spread + 4
        hue = (hue * 60 + 360).truncatingRemainder(dividingBy: 360)
        let strength = spread / (1 - abs(2 * light - 1))
        // 暗的、不鲜艳的橙和黄，人叫它棕色。
        if (15..<52).contains(hue), light < 0.5, light < 0.36 || strength < 0.65 { return light < 0.25 ? "深棕色" : "棕色" }
        let name = switch hue {
        case ..<14: "红色"
        case ..<43: "橙色"
        case ..<66: "黄色"
        case ..<88: "黄绿色"
        case ..<160: "绿色"
        case ..<195: "青色"
        case ..<255: "蓝色"
        case ..<290: "紫色"
        case ..<336: "玫红色"
        default: "红色"
        }
        if name == "红色", light > 0.72 { return "粉色" }
        return light < 0.32 ? "深\(name)" : light > 0.74 ? "浅\(name)" : name
    }
}
