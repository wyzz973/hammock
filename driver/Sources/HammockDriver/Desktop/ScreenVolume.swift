// `systemVolume`：系统缺省输出设备的音量和静音。直接问声音系统，不要权限，不走鼠标键盘。
import AudioToolbox
import CoreAudio
import Foundation

/// 一个输出设备上的音量旋钮。真的是 `system`，测试给假的。
struct VolumeKnob: Sendable {
    /// 0 到 1；调不了音量的设备（有的 HDMI、DisplayPort 显示器）没有旋钮，也就没有这个结构。
    var level: @Sendable () -> Double?
    var turn: @Sendable (Double) -> Bool
    /// 没有静音开关的是 nil。
    var muted: @Sendable () -> Bool?
    var mute: @Sendable (Bool) -> Bool

    /// 现在的缺省输出设备。换了耳机、音箱就是另一个，每次都重新问。
    @Sendable static func system() -> VolumeKnob? {
        let volume = Sound.address(kAudioHardwareServiceDeviceProperty_VirtualMainVolume), silence = Sound.address(kAudioDevicePropertyMute)
        guard let device = Sound.read(AudioObjectID(kAudioObjectSystemObject), Sound.address(kAudioHardwarePropertyDefaultOutputDevice, kAudioObjectPropertyScopeGlobal), AudioObjectID(kAudioObjectUnknown)),
              device != kAudioObjectUnknown, Sound.adjustable(device, volume) else { return nil }
        return VolumeKnob(level: { Sound.read(device, volume, Float32(0)).map(Double.init) }, turn: { Sound.write(device, volume, Float32($0)) },
                          muted: { Sound.adjustable(device, silence) ? Sound.read(device, silence, UInt32(0)).map { $0 != 0 } : nil }, mute: { Sound.write(device, silence, UInt32($0 ? 1 : 0)) })
    }
}

/// 声音系统的属性，读、写、问能不能写。
private enum Sound {
    static func address(_ selector: AudioObjectPropertySelector, _ scope: AudioObjectPropertyScope = kAudioDevicePropertyScopeOutput) -> AudioObjectPropertyAddress {
        AudioObjectPropertyAddress(mSelector: selector, mScope: scope, mElement: kAudioObjectPropertyElementMain)
    }

    static func read<Value: BitwiseCopyable>(_ object: AudioObjectID, _ address: AudioObjectPropertyAddress, _ empty: Value) -> Value? {
        var address = address, value = empty, size = UInt32(MemoryLayout<Value>.size)
        return AudioObjectGetPropertyData(object, &address, 0, nil, &size, &value) == noErr ? value : nil
    }

    static func write<Value: BitwiseCopyable>(_ object: AudioObjectID, _ address: AudioObjectPropertyAddress, _ value: Value) -> Bool {
        var address = address, value = value
        return AudioObjectSetPropertyData(object, &address, 0, nil, UInt32(MemoryLayout<Value>.size), &value) == noErr
    }

    static func adjustable(_ object: AudioObjectID, _ address: AudioObjectPropertyAddress) -> Bool {
        var address = address, settable = DarwinBoolean(false)
        return AudioObjectHasProperty(object, &address) && AudioObjectIsPropertySettable(object, &address, &settable) == noErr && settable.boolValue
    }
}

final class SystemVolume: @unchecked Sendable {
    /// 调了之后设备要一小会儿才认账（蓝牙耳机）：最多等这么久再报现在是多少。
    static let settleMs = 80.0

    /// 加一点、减一点要先看现在是多少：一个一个来，两次紧挨着的不会丢一次。
    let queue = DispatchQueue(label: "hammock.screen.volume", qos: .userInitiated)
    private let knob: @Sendable () -> VolumeKnob?
    private let pause: @Sendable (Double) -> Void

    init(knob: @escaping @Sendable () -> VolumeKnob? = VolumeKnob.system, pause: @escaping @Sendable (Double) -> Void = { Thread.sleep(forTimeInterval: $0 / 1000) }) {
        self.knob = knob
        self.pause = pause
    }

    func perform(_ params: RequestParameters) throws -> JSONValue {
        let set = params.contains("set") ? try params.within("set", 0...1) : nil, step = params.contains("step") ? try params.within("step", -1...1) : nil
        let wanted = try params.optionalBoolean("muted")
        guard set == nil || step == nil else { throw RequestParameters.invalid("set and step cannot be given together") }
        guard let knob = knob(), let now = knob.level() else { throw NativeFailure(code: "UNSUPPORTED", message: "这个输出设备调不了音量") }
        if wanted == true, knob.muted() == nil { throw NativeFailure(code: "UNSUPPORTED", message: "这个输出设备不能静音，可以把音量调到 0") }

        var level = now
        if let target = set ?? step.map({ now + $0 }) {
            let target = min(1, max(0, target))
            guard knob.turn(target) else { throw Self.refused }
            level = settled(knob, from: now, to: target)
        }
        // 和按键盘上的音量键一样：调了音量就不再静音，除非明说要静音。
        if let silent = wanted ?? (set != nil || step != nil ? false : nil), let muted = knob.muted(), muted != silent {
            guard knob.mute(silent) else { throw Self.refused }
        }
        return .object(["volume": .number((min(1, max(0, level)) * 1000).rounded() / 1000), "muted": .bool(knob.muted() ?? false)])
    }

    private static let refused = NativeFailure(code: "UNSUPPORTED", message: "这个输出设备不让调音量")

    /// 设备自己有几格几格的刻度，报它真正停在哪儿，不报要的数。
    private func settled(_ knob: VolumeKnob, from before: Double, to target: Double) -> Double {
        var waited = 0.0
        while true {
            let now = knob.level() ?? target
            if abs(now - target) < 0.02 || waited >= Self.settleMs || (now != before && waited >= 20) { return now }
            pause(10)
            waited += 10
        }
    }
}
