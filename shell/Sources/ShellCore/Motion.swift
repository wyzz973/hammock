import CoreGraphics
import Foundation

// 动效的纯函数。数值从主题来，这里只有公式。

public enum Motion {
    /// 先快后慢：三次缓出。
    public static func easeOut(_ t: Double) -> Double {
        let u = min(1, max(0, t))
        return 1 - pow(1 - u, 3)
    }

    public static func easeInOut(_ t: Double) -> Double {
        let u = min(1, max(0, t))
        return u < 0.5 ? 4 * u * u * u : 1 - pow(-2 * u + 2, 3) / 2
    }
}
