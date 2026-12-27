import AudioCore
import CoreAudio
import Foundation

/// 读 Core Audio 硬件属性的几个小工具，加上“现在用的是哪对设备、声音从哪里出”的探测。只读，不打开设备。
enum CoreAudioProbe {
    static func address(_ selector: AudioObjectPropertySelector, _ scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal,
                        _ element: AudioObjectPropertyElement = kAudioObjectPropertyElementMain) -> AudioObjectPropertyAddress {
        AudioObjectPropertyAddress(mSelector: selector, mScope: scope, mElement: element)
    }

    static func uint32(_ object: AudioObjectID, _ selector: AudioObjectPropertySelector, scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal) -> UInt32? {
        var addr = address(selector, scope)
        guard AudioObjectHasProperty(object, &addr) else { return nil }
        var value: UInt32 = 0
        var size = UInt32(MemoryLayout<UInt32>.size)
        guard AudioObjectGetPropertyData(object, &addr, 0, nil, &size, &value) == noErr else { return nil }
        return value
    }

    static func float64(_ object: AudioObjectID, _ selector: AudioObjectPropertySelector, scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal) -> Double? {
        var addr = address(selector, scope)
        guard AudioObjectHasProperty(object, &addr) else { return nil }
        var value: Float64 = 0
        var size = UInt32(MemoryLayout<Float64>.size)
        guard AudioObjectGetPropertyData(object, &addr, 0, nil, &size, &value) == noErr else { return nil }
        return value
    }

    static func string(_ object: AudioObjectID, _ selector: AudioObjectPropertySelector) -> String? {
        var addr = address(selector)
        guard AudioObjectHasProperty(object, &addr) else { return nil }
        var value: Unmanaged<CFString>?
        var size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
        guard AudioObjectGetPropertyData(object, &addr, 0, nil, &size, &value) == noErr, let s = value else { return nil }
        return s.takeRetainedValue() as String
    }

    static func defaultDevice(input: Bool) -> AudioObjectID {
        uint32(AudioObjectID(kAudioObjectSystemObject), input ? kAudioHardwarePropertyDefaultInputDevice : kAudioHardwarePropertyDefaultOutputDevice)
            .map { AudioObjectID($0) } ?? AudioObjectID(kAudioObjectUnknown)
    }

    static func streams(_ device: AudioObjectID, scope: AudioObjectPropertyScope) -> [AudioObjectID] {
        var addr = address(kAudioDevicePropertyStreams, scope)
        var size: UInt32 = 0
        guard AudioObjectGetPropertyDataSize(device, &addr, 0, nil, &size) == noErr, size > 0 else { return [] }
        var ids = [AudioObjectID](repeating: 0, count: Int(size) / MemoryLayout<AudioObjectID>.size)
        guard AudioObjectGetPropertyData(device, &addr, 0, nil, &size, &ids) == noErr else { return [] }
        return ids
    }

    /// 现在的默认输入、输出设备，以及声音从哪里出。
    static func current() -> DeviceProbe {
        let input = defaultDevice(input: true)
        let output = defaultDevice(input: false)
        let unknown = AudioObjectID(kAudioObjectUnknown)
        let hasInput = input != unknown && !streams(input, scope: kAudioObjectPropertyScopeInput).isEmpty
        var route = Route.unknown
        var dataSource: UInt32? = nil
        if output != unknown {
            let transport = uint32(output, kAudioDevicePropertyTransportType) ?? 0
            dataSource = uint32(output, kAudioDevicePropertyDataSource, scope: kAudioObjectPropertyScopeOutput)
            let terminal = streams(output, scope: kAudioObjectPropertyScopeOutput).first.flatMap { uint32($0, kAudioStreamPropertyTerminalType) }
            route = RouteClassifier.classify(transport: transport, dataSource: dataSource, terminal: terminal)
        }
        let inUID = string(input, kAudioDevicePropertyDeviceUID) ?? "-"
        let outUID = string(output, kAudioDevicePropertyDeviceUID) ?? "-"
        let microphone = "in:\(input):\(inUID)"
        let fingerprint = "\(microphone)|out:\(output):\(outUID):\(dataSource.map(RouteClassifier.fourCCString) ?? "-")"
        return DeviceProbe(hasInput: hasInput, route: route, fingerprint: fingerprint, input: microphone, detail: hasInput ? nil : "没有找到麦克风")
    }
}

/// 盯着默认设备和输出数据源的变化（插拔耳机、在系统设置里换设备），变了就调用 onChange。
/// 只加属性监听，不打开设备。
final class DeviceWatcher: @unchecked Sendable {
    private let queue = DispatchQueue(label: "hammock-audio.device-watcher")
    private let onChange: @Sendable () -> Void
    private var systemBlock: AudioObjectPropertyListenerBlock?
    private var sourceBlock: AudioObjectPropertyListenerBlock?
    private var watchedOutput = AudioObjectID(kAudioObjectUnknown)
    private let systemSelectors = [kAudioHardwarePropertyDefaultInputDevice, kAudioHardwarePropertyDefaultOutputDevice, kAudioHardwarePropertyDevices]

    init(onChange: @escaping @Sendable () -> Void) {
        self.onChange = onChange
    }

    func start() {
        queue.sync {
            let block: AudioObjectPropertyListenerBlock = { [weak self] _, _ in
                self?.rewatchOutput()
                self?.onChange()
            }
            systemBlock = block
            for selector in systemSelectors {
                var addr = CoreAudioProbe.address(selector)
                AudioObjectAddPropertyListenerBlock(AudioObjectID(kAudioObjectSystemObject), &addr, queue, block)
            }
            rewatchOutput()
        }
    }

    func stop() {
        queue.sync {
            if let block = systemBlock {
                for selector in systemSelectors {
                    var addr = CoreAudioProbe.address(selector)
                    AudioObjectRemovePropertyListenerBlock(AudioObjectID(kAudioObjectSystemObject), &addr, queue, block)
                }
            }
            systemBlock = nil
            unwatchOutput()
        }
    }

    /// 在 queue 上调用。
    private func rewatchOutput() {
        let output = CoreAudioProbe.defaultDevice(input: false)
        guard output != watchedOutput else { return }
        unwatchOutput()
        guard output != AudioObjectID(kAudioObjectUnknown) else { return }
        var addr = CoreAudioProbe.address(kAudioDevicePropertyDataSource, kAudioObjectPropertyScopeOutput)
        guard AudioObjectHasProperty(output, &addr) else { return }
        let block: AudioObjectPropertyListenerBlock = { [weak self] _, _ in self?.onChange() }
        if AudioObjectAddPropertyListenerBlock(output, &addr, queue, block) == noErr {
            sourceBlock = block
            watchedOutput = output
        }
    }

    private func unwatchOutput() {
        if let block = sourceBlock, watchedOutput != AudioObjectID(kAudioObjectUnknown) {
            var addr = CoreAudioProbe.address(kAudioDevicePropertyDataSource, kAudioObjectPropertyScopeOutput)
            AudioObjectRemovePropertyListenerBlock(watchedOutput, &addr, queue, block)
        }
        sourceBlock = nil
        watchedOutput = AudioObjectID(kAudioObjectUnknown)
    }
}
