import Foundation

/// 淡入淡出用的增益曲线（半个余弦，两头都平，不出咔哒声）。
public enum Curves {
    /// 淡出：一共 total 个采样，第 index 个（从 0 起）乘的增益。第一个接近 1，最后一个正好是 0。
    @inline(__always)
    public static func fadeOut(_ index: Int, of total: Int) -> Float {
        guard total > 0 else { return 0 }
        let x = Double(min(index + 1, total)) / Double(total)
        return Float(0.5 * (1 + cos(Double.pi * x)))
    }

    /// 淡入：一共 total 个采样，第 index 个乘的增益。第一个是 0，越过 total 之后是 1。
    @inline(__always)
    public static func fadeIn(_ index: Int, of total: Int) -> Float {
        guard total > 0, index < total else { return 1 }
        let x = Double(index) / Double(total)
        return Float(0.5 * (1 - cos(Double.pi * x)))
    }
}
