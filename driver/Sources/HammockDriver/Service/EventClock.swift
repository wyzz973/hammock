// 时刻有两种写法：开机后的纳秒，用来算隔了多久；墙上时钟的毫秒，发给主机。都从这里拿。
import Darwin
import Foundation

/// Quartz 事件时间戳与开机后单调时钟之间的换算。只用于报告延迟，判定逻辑一律用收到事件时的本机时钟。
enum EventClock {
    /// 当前开机后的纳秒数，不含睡眠，与 Quartz 时间戳同源。
    static func uptimeNanoseconds() -> UInt64 { clock_gettime_nsec_np(CLOCK_UPTIME_RAW) }

    /// Quartz 时间戳在不同机型上可能是纳秒，也可能是 mach 时钟单位。取与当前时刻最接近的一种解释；
    /// 两种都离当前时刻超过一分钟时返回 nil。
    static func uptimeNanoseconds(fromEventTimestamp raw: UInt64, now: UInt64 = uptimeNanoseconds(),
                                  timebase: (numer: UInt32, denom: UInt32) = machTimebase) -> UInt64? {
        guard raw > 0 else { return nil }
        let limit: UInt64 = 60_000_000_000
        func distance(_ value: UInt64) -> UInt64 { value > now ? value - now : now - value }
        var candidates: [UInt64] = [raw]
        if timebase.numer != timebase.denom, timebase.denom > 0 {
            let scaled = raw.multipliedReportingOverflow(by: UInt64(timebase.numer))
            if !scaled.overflow { candidates.append(scaled.partialValue / UInt64(timebase.denom)) }
        }
        guard let best = candidates.min(by: { distance($0) < distance($1) }), distance(best) <= limit else { return nil }
        return best
    }

    static let machTimebase: (numer: UInt32, denom: UInt32) = {
        var info = mach_timebase_info_data_t()
        mach_timebase_info(&info)
        return (info.numer, info.denom)
    }()

    /// 墙上时钟毫秒，和 Node 侧的 Date.now() 可以直接比较。
    static func epochMilliseconds() -> Double { Date().timeIntervalSince1970 * 1000 }

    /// 把一个开机后纳秒时刻换成墙上时钟毫秒。
    static func epochMilliseconds(uptime: UInt64, now: UInt64 = uptimeNanoseconds(), epochNow: Double = epochMilliseconds()) -> Double {
        epochNow - (Double(now) - Double(uptime)) / 1_000_000
    }
}
