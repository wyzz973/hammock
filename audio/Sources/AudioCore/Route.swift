/// 声音从哪里出来：由输出设备的传输方式、数据源和终端类型判断（Core Audio 的四字符码）。
///
/// 判断不了的（USB、虚拟设备、聚合设备）报 unknown。语音前台在没有回声消除时按“扬声器”对待更稳妥。
public enum RouteClassifier {
    public static func fourCC(_ s: String) -> UInt32 {
        s.utf8.prefix(4).reduce(0) { ($0 << 8) | UInt32($1) }
    }

    public static func fourCCString(_ v: UInt32) -> String {
        let bytes = [UInt8((v >> 24) & 0xFF), UInt8((v >> 16) & 0xFF), UInt8((v >> 8) & 0xFF), UInt8(v & 0xFF)]
        if bytes.allSatisfy({ $0 >= 0x20 && $0 < 0x7F }) { return String(decoding: bytes, as: UTF8.self) }
        return String(v)
    }

    /// transport：kAudioDevicePropertyTransportType；dataSource：输出范围的 kAudioDevicePropertyDataSource；
    /// terminal：第一个输出流的 kAudioStreamPropertyTerminalType。后两者没有时传 nil。
    public static func classify(transport: UInt32, dataSource: UInt32?, terminal: UInt32?) -> Route {
        switch transport {
        case fourCC("blue"), fourCC("blea"):
            return .bluetooth
        default:
            break
        }
        if let dataSource {
            switch dataSource {
            case fourCC("hdpn"): return .headphones
            case fourCC("ispk"), fourCC("espk"): return .speaker
            default: break
            }
        }
        if let terminal {
            switch terminal {
            case fourCC("hdph"): return .headphones
            case fourCC("spkr"), fourCC("lfes"), fourCC("rspk"): return .speaker
            default: break
            }
        }
        switch transport {
        case fourCC("bltn"):
            return .speaker   // 内置设备看不出是不是耳机时，按扬声器（宁可多加小心）
        case fourCC("hdmi"), fourCC("dprt"), fourCC("airp"), fourCC("thun"):
            return .speaker   // 显示器、电视、隔空播放：声音在房间里
        default:
            return .unknown
        }
    }
}
