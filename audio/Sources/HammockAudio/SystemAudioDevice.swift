import AVFoundation
import AudioCore
import AudioToolbox
import CAudioRT
import CoreAudio
import Foundation

/// 真设备。这一层故意写得薄：只负责“按要求把单元建起来、接上回调、开始/停止”。
/// 选哪条通路、失败了怎么退、看门狗、设备变了怎么办，全在 AudioCore 的 Controller 里，用文件设备测过。
///
/// 回声消除选的是直接用 VoiceProcessingIO 音频单元（不是 AVAudioEngine 的 voice processing），理由：
///  1. 播放必须走同一个语音处理单元，回声消除才拿得到参考信号。用一个单元同时收（总线 1）和放（总线 0），
///     参考信号就是我们放出去的那一路，确定无疑；播放回调就是“声音交给设备”的那一刻，记账也准。
///  2. AVAudioEngine 打开语音处理后输入格式会变成 44.1k 多声道、手动转单声道得到静音（Apple 论坛 771530），
///     还有“被自己的回声打断”的报告；裸单元的客户端格式由我们定死（44.1k 单声道浮点），没有这层隐藏的格式协商。
///  3. macOS 上裸单元只认 44.1k 的客户端格式（AIProxySwift 的实测），采样率换算因此放在 AudioCore 里，离线测得到。
///  4. 回调全是 C（CAudioRT）：实时线程上不跑 Swift。
///
/// 普通通路（没有回声消除）用两个 HAL 单元：一个只收、绑定默认输入设备；一个只放、跟着默认输出设备。
/// 两个单元各自独立，所以输入输出是不同设备时也能用——这正是语音处理打不开（-10875）时要退到的情况。
///
/// 只收不放（start 的 output 为 false）只建前一个：扬声器那边连单元都没有。不能用语音处理单元关掉播放来代替：
/// 它一打开系统就会压低别的应用的声音，而这种开法是整天开着的。
final class SystemAudioDevice: AudioDevice, @unchecked Sendable {
    var onChange: (@Sendable () -> Void)? {
        didSet { startWatching() }
    }

    private let vpioRate: Double
    private let agc: Bool
    private var units: [AudioUnit] = []
    private var attached: DeviceIO?
    private var watcher: DeviceWatcher?

    init(options: Options) {
        vpioRate = Double(options.vpioRate)
        agc = options.agc
    }

    func probe() -> DeviceProbe { CoreAudioProbe.current() }

    func open(path: DevicePath, io: DeviceIO) throws(DeviceError) -> OpenedDevice {
        close()
        attached = io
        switch path {
        case .voiceProcessing: return try openVoiceProcessing(io)
        case .plain: return try openPlain(io)
        case .inputOnly: return try openInputOnly(io)
        }
    }

    func close() {
        // 先让输入回调看不到单元：万一停的时候还有一次回调在路上，它直接返回，不会去渲染一个已经释放的单元。
        if let io = attached { ar_io_set_input_unit(io.raw, nil) }
        for unit in units {
            AudioOutputUnitStop(unit)
            AudioUnitUninitialize(unit)
            AudioComponentInstanceDispose(unit)
        }
        units.removeAll()
        attached = nil
    }

    func shutdown() {
        close()
        watcher?.stop()
        watcher = nil
    }

    private func startWatching() {
        guard watcher == nil, let onChange else { return }
        let w = DeviceWatcher(onChange: onChange)
        w.start()
        watcher = w
    }

    // MARK: - 语音处理通路：一个 VoiceProcessingIO 单元，总线 1 收、总线 0 放

    private func openVoiceProcessing(_ io: DeviceIO) throws(DeviceError) -> OpenedDevice {
        let unit = try makeUnit(kAudioUnitSubType_VoiceProcessingIO, "语音处理单元")
        var format = Self.monoFloat(vpioRate)
        try check(set(unit, kAudioUnitProperty_StreamFormat, kAudioUnitScope_Output, 1, &format), "设不了麦克风一侧的格式")
        try check(set(unit, kAudioUnitProperty_StreamFormat, kAudioUnitScope_Input, 0, &format), "设不了扬声器一侧的格式")
        var no: UInt32 = 0
        _ = set(unit, kAudioUnitProperty_ShouldAllocateBuffer, kAudioUnitScope_Output, 1, &no)   // 我们自己给 AudioUnitRender 缓冲
        var maxFrames: UInt32 = 4096
        _ = set(unit, kAudioUnitProperty_MaximumFramesPerSlice, kAudioUnitScope_Global, 0, &maxFrames)

        let ref = UnsafeMutableRawPointer(io.raw)
        var input = AURenderCallbackStruct(inputProc: ar_input_proc, inputProcRefCon: ref)
        try check(set(unit, kAudioOutputUnitProperty_SetInputCallback, kAudioUnitScope_Global, 1, &input), "接不上麦克风回调")
        var render = AURenderCallbackStruct(inputProc: ar_render_proc, inputProcRefCon: ref)
        try check(set(unit, kAudioUnitProperty_SetRenderCallback, kAudioUnitScope_Input, 0, &render), "接不上播放回调")

        configureVoiceProcessing(unit)
        ar_io_set_input_unit(io.raw, unit)
        try check(AudioUnitInitialize(unit), "语音处理单元初始化失败（输入输出不是同一个设备时常见）")
        configureVoiceProcessing(unit)   // 有报告说初始化会把这些属性复位：再设一遍
        try check(AudioOutputUnitStart(unit), "语音处理单元启动失败")
        return OpenedDevice(path: .voiceProcessing, inputRate: Int(vpioRate), outputRate: Int(vpioRate), aec: true, watchdog: true)
    }

    /// 不旁路语音处理、关自动增益（免得把漏进来的回声放大）、别的应用的声音压得最少。设不上只记日志。
    private func configureVoiceProcessing(_ unit: AudioUnit) {
        var bypass: UInt32 = 0
        var agcOn: UInt32 = agc ? 1 : 0
        var ducking = AUVoiceIOOtherAudioDuckingConfiguration(mEnableAdvancedDucking: false, mDuckingLevel: .min)
        let results = [
            ("旁路", set(unit, kAUVoiceIOProperty_BypassVoiceProcessing, kAudioUnitScope_Global, 0, &bypass)),
            ("自动增益", set(unit, kAUVoiceIOProperty_VoiceProcessingEnableAGC, kAudioUnitScope_Global, 0, &agcOn)),
            ("压低别的声音", set(unit, kAUVoiceIOProperty_OtherAudioDuckingConfiguration, kAudioUnitScope_Global, 0, &ducking)),
        ]
        for (name, status) in results where status != noErr { Log.write("语音处理的“\(name)”设不上（\(status)）") }
    }

    // MARK: - 普通通路：两个 HAL 单元；只收不放时只有收的那一个

    private func openPlain(_ io: DeviceIO) throws(DeviceError) -> OpenedDevice {
        let (inUnit, inputRate) = try makeInputUnit(io)

        // 放：跟着系统默认输出设备的单元，客户端格式用输出设备的采样率（不在单元里再换一次）。
        let outUnit = try makeUnit(kAudioUnitSubType_DefaultOutput, "输出单元")
        let outputDevice = CoreAudioProbe.defaultDevice(input: false)
        let outputRate = CoreAudioProbe.float64(outputDevice, kAudioDevicePropertyNominalSampleRate) ?? 48_000
        var outFormat = Self.monoFloat(outputRate)
        try check(set(outUnit, kAudioUnitProperty_StreamFormat, kAudioUnitScope_Input, 0, &outFormat), "设不了扬声器一侧的格式")
        var maxFrames: UInt32 = 4096
        _ = set(outUnit, kAudioUnitProperty_MaximumFramesPerSlice, kAudioUnitScope_Global, 0, &maxFrames)
        var render = AURenderCallbackStruct(inputProc: ar_render_proc, inputProcRefCon: UnsafeMutableRawPointer(io.raw))
        try check(set(outUnit, kAudioUnitProperty_SetRenderCallback, kAudioUnitScope_Input, 0, &render), "接不上播放回调")
        try check(AudioUnitInitialize(outUnit), "输出单元初始化失败")

        try check(AudioOutputUnitStart(inUnit), "输入单元启动失败")
        try check(AudioOutputUnitStart(outUnit), "输出单元启动失败")
        return OpenedDevice(path: .plain, inputRate: inputRate, outputRate: Int(outputRate), aec: false, watchdog: true)
    }

    private func openInputOnly(_ io: DeviceIO) throws(DeviceError) -> OpenedDevice {
        let (inUnit, inputRate) = try makeInputUnit(io)
        try check(AudioOutputUnitStart(inUnit), "输入单元启动失败")
        return OpenedDevice(path: .inputOnly, inputRate: inputRate, outputRate: inputRate, aec: false, watchdog: true)
    }

    /// 只开输入的 HAL 单元，绑在默认麦克风上，接好回调、初始化好，还没启动。返回它和麦克风的采样率。
    private func makeInputUnit(_ io: DeviceIO) throws(DeviceError) -> (AudioUnit, Int) {
        let inputDevice = CoreAudioProbe.defaultDevice(input: true)
        guard inputDevice != AudioObjectID(kAudioObjectUnknown) else { throw DeviceError(message: "没有找到麦克风", mic: .unavailable) }

        // HAL 单元不在输入一侧换采样率，所以客户端格式用设备的采样率。
        let inUnit = try makeUnit(kAudioUnitSubType_HALOutput, "输入单元")
        var on: UInt32 = 1
        var off: UInt32 = 0
        try check(set(inUnit, kAudioOutputUnitProperty_EnableIO, kAudioUnitScope_Input, 1, &on), "开不了输入")
        try check(set(inUnit, kAudioOutputUnitProperty_EnableIO, kAudioUnitScope_Output, 0, &off), "关不了输入单元的输出")
        var device = inputDevice
        try check(set(inUnit, kAudioOutputUnitProperty_CurrentDevice, kAudioUnitScope_Global, 0, &device), "绑不上默认输入设备")
        var hardware = AudioStreamBasicDescription()
        var size = UInt32(MemoryLayout<AudioStreamBasicDescription>.size)
        try check(AudioUnitGetProperty(inUnit, kAudioUnitProperty_StreamFormat, kAudioUnitScope_Input, 1, &hardware, &size), "读不到麦克风的格式")
        let inputRate = hardware.mSampleRate > 0 ? hardware.mSampleRate : (CoreAudioProbe.float64(inputDevice, kAudioDevicePropertyNominalSampleRate) ?? 48_000)
        var inFormat = Self.monoFloat(inputRate)
        try check(set(inUnit, kAudioUnitProperty_StreamFormat, kAudioUnitScope_Output, 1, &inFormat), "设不了麦克风一侧的格式")
        _ = set(inUnit, kAudioUnitProperty_ShouldAllocateBuffer, kAudioUnitScope_Output, 1, &off)
        var maxFrames: UInt32 = 4096
        _ = set(inUnit, kAudioUnitProperty_MaximumFramesPerSlice, kAudioUnitScope_Global, 0, &maxFrames)
        var input = AURenderCallbackStruct(inputProc: ar_input_proc, inputProcRefCon: UnsafeMutableRawPointer(io.raw))
        try check(set(inUnit, kAudioOutputUnitProperty_SetInputCallback, kAudioUnitScope_Global, 0, &input), "接不上麦克风回调")
        ar_io_set_input_unit(io.raw, inUnit)
        try check(AudioUnitInitialize(inUnit), "输入单元初始化失败")
        return (inUnit, Int(inputRate))
    }

    // MARK: - 小工具

    /// 建一个苹果的输出类音频单元。建好就记进 units，失败时 close() 会把它收掉。
    private func makeUnit(_ subType: UInt32, _ name: String) throws(DeviceError) -> AudioUnit {
        var desc = AudioComponentDescription(componentType: kAudioUnitType_Output, componentSubType: subType,
                                             componentManufacturer: kAudioUnitManufacturer_Apple, componentFlags: 0, componentFlagsMask: 0)
        guard let component = AudioComponentFindNext(nil, &desc) else { throw DeviceError(message: "系统里找不到\(name)") }
        var unit: AudioUnit?
        let status = AudioComponentInstanceNew(component, &unit)
        guard status == noErr, let unit else { throw DeviceError(code: status, message: "建不了\(name)") }
        units.append(unit)
        return unit
    }

    private func set<T: BitwiseCopyable>(_ unit: AudioUnit, _ property: AudioUnitPropertyID, _ scope: AudioUnitScope, _ element: AudioUnitElement, _ value: inout T) -> OSStatus {
        withUnsafeMutablePointer(to: &value) { AudioUnitSetProperty(unit, property, scope, element, $0, UInt32(MemoryLayout<T>.size)) }
    }

    private func check(_ status: OSStatus, _ message: String) throws(DeviceError) {
        guard status == noErr else { throw DeviceError(code: status, message: message) }
    }

    static func monoFloat(_ rate: Double) -> AudioStreamBasicDescription {
        AudioStreamBasicDescription(mSampleRate: rate, mFormatID: kAudioFormatLinearPCM,
                                    mFormatFlags: kAudioFormatFlagIsFloat | kAudioFormatFlagIsPacked | kAudioFormatFlagIsNonInterleaved,
                                    mBytesPerPacket: 4, mFramesPerPacket: 1, mBytesPerFrame: 4, mChannelsPerFrame: 1, mBitsPerChannel: 32, mReserved: 0)
    }
}

/// 真的麦克风授权：只在 start 时用。请求授权会弹出系统的询问，这是产品的正常行为。
final class SystemAuthorizer: MicAuthorizer, @unchecked Sendable {
    func status() -> MicAuthorization {
        switch AVCaptureDevice.authorizationStatus(for: .audio) {
        case .authorized: .authorized
        case .notDetermined: .notDetermined
        case .denied: .denied
        case .restricted: .restricted
        @unknown default: .denied
        }
    }

    func request(_ completion: @escaping @Sendable (Bool) -> Void) {
        AVCaptureDevice.requestAccess(for: .audio, completionHandler: completion)
    }
}
