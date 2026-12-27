# macOS client-side engineering for a full-duplex realtime voice session (native Swift accessory app + Node.js host), state as of 2026-12-21

*How this was checked: API names were checked against the macOS 27.3 SDK headers in the Xcode on a test Mac (macOS 27.0.1, Swift 6.4.4, Apple M5 Pro). The links in the form `file:///Applications/Xcode.app/...` point to those header files. Repo and package facts come from the GitHub API and the npm registry, queried on 2026-12-21. The IPC numbers were measured on the same Mac (method under Q5). Everything else is cited inline. Material I could not verify is marked **(unverified)** or listed under Gaps. Note on scope: a sibling note covers which models exist; this note covers only the client side.*

## Q1. Microphone capture, playback and echo cancellation on macOS 26/27

### Takeaway
macOS has one built-in acoustic echo canceller good enough for playing the model through the speakers while listening: Apple's voice-processing I/O (VPIO). There are two ways to reach it. One is AVAudioEngine's `setVoiceProcessingEnabled(true)`, which switches both I/O nodes at once. The other is a raw `kAudioUnitSubType_VoiceProcessingIO` AudioUnit. AVCaptureSession and a plain Core Audio HAL IOProc give no AEC. Plan for these VPIO traps on macOS:
- The input format becomes multichannel at 44.1 kHz, and on macOS the raw unit is reported to work only at 44.1 kHz.
- The canceller needs about 200 ms to converge.
- Device gain shifts slightly.
- Other apps' audio is ducked by default. This is configurable since macOS 14.
- It fails when the input and output devices differ, for example an AirPods mic with the MacBook speakers.
- A Bluetooth mic forces the headset into its low-quality call profile (HFP).
The most battle-tested open-source OpenAI-realtime Swift client uses the raw VPIO AudioUnit on macOS speakers and AVAudioEngine when headphones are connected.

### Cited Findings
**API surface (checked in the SDK)**
- `setVoiceProcessingEnabled(_:)` (macOS 10.15+) documents these rules:
  - "Voice processing requires both input and output nodes to be in the voice processing mode. Enabling this mode on either of the IO nodes automatically enables it on the other IO node."
  - It does not work in manual rendering mode.
  - It "can only be enabled or disabled when the engine is in a stopped state."
  - "The output format of the input node and the input format of the output node have to be the same."
  
  — [SDK AVAudioIONode.h](file:///Applications/Xcode.app/Contents/Developer/Platforms/MacOSX.platform/Developer/SDKs/MacOSX.sdk/System/Library/Frameworks/AVFAudio.framework/Headers/AVAudioIONode.h)
- The other per-node controls are:
  - `voiceProcessingBypassed`, `voiceProcessingAGCEnabled` and `voiceProcessingInputMuted` (macOS 10.15+).
  - `setMutedSpeechActivityEventListener` (macOS 14+). It expects you to mute through `voiceProcessingInputMuted`.
  - `voiceProcessingOtherAudioDuckingConfiguration` (macOS 14+), a struct with `enableAdvancedDucking` and `duckingLevel` (Default/Min/Mid/Max = 0/10/20/30). By default advanced ducking is off and the level is Default.
  
  — [SDK AVAudioIONode.h](file:///Applications/Xcode.app/Contents/Developer/Platforms/MacOSX.platform/Developer/SDKs/MacOSX.sdk/System/Library/Frameworks/AVFAudio.framework/Headers/AVAudioIONode.h)
- The raw AudioUnit equivalents are:
  - `kAudioUnitSubType_VoiceProcessingIO = 'vpio'`.
  - `kAUVoiceIOProperty_BypassVoiceProcessing` (2100), `_VoiceProcessingEnableAGC` (2101), `_MuteOutput` (2104), `_MutedSpeechActivityEventListener` (2106) and `_OtherAudioDuckingConfiguration` (2108).
  - `kAUVoiceIOProperty_VoiceProcessingQuality` has been deprecated since 10.9, and `_DuckNonVoiceAudio` is iOS-only and deprecated.
  - There is no separate noise-suppression or AEC on/off property; only bypass, AGC and mute are exposed.
  
  — [SDK AudioUnitProperties.h](file:///Applications/Xcode.app/Contents/Developer/Platforms/MacOSX.platform/Developer/SDKs/MacOSX.sdk/System/Library/Frameworks/AudioToolbox.framework/Headers/AudioUnitProperties.h), [SDK AUComponent.h](file:///Applications/Xcode.app/Contents/Developer/Platforms/MacOSX.platform/Developer/SDKs/MacOSX.sdk/System/Library/Frameworks/AudioToolbox.framework/Headers/AUComponent.h)
- One third-party write-up says the single flag turns on AEC, noise suppression and AGC together, and that there is no independent `setNoiseSuppressionEnabled`. — [Fora Soft "spatial audio vpio"](https://www.forasoft.com/ship-log/spatial-audio-vpio) (search excerpt only)
- WWDC23 "What's new in voice processing" says:
  - "All the audio streams other than the voice audio stream from your app are considered as 'other audio'… your voice audio gets mixed in with other audio before getting played to the output device… we duck the volume level of other audio."
  - The default ducking amount is unchanged from earlier releases.
  - Advanced ducking "will adjust the ducking level dynamically based on the presence of voice activity from either side."
  - The Min level is "the setting to use if you want other audio volume to be as loud as possible."
  - Muted-talker detection arrived on macOS 14.
  
  — [WWDC23 session 10235](https://developer.apple.com/videos/play/wwdc2023/10235/)
- The HAL offers voice activity detection on echo-cancelled input:
  - The properties are `kAudioDevicePropertyVoiceActivityDetectionEnable` ('vAd+') and `…State` ('vAdS'). The header says it "can be used with input audio and has echo cancellation. Detection works when a process mute is used, but not with hardware mute." — [SDK AudioHardware.h](file:///Applications/Xcode.app/Contents/Developer/Platforms/MacOSX.platform/Developer/SDKs/MacOSX.sdk/System/Library/Frameworks/CoreAudio.framework/Headers/AudioHardware.h)
  - WWDC23 calls it "detecting voice activity from echo-cancelled microphone input". It also says HAL process mute "suppresses the recording indicator light in the menu bar." — [WWDC23 10235](https://developer.apple.com/videos/play/wwdc2023/10235/)
- **New in macOS 27:** `kAudioDevicePropertySuggestedReferenceDevice` ('eord', `API_AVAILABLE(macos(27.0))`) is "A Device UID CFStringRef that suggests which output device to use as a reference for echo cancellation when this input device is used with voice activity detection enabled. If not set, the system uses the system default output device." — [SDK AudioHardware.h](file:///Applications/Xcode.app/Contents/Developer/Platforms/MacOSX.platform/Developer/SDKs/MacOSX.sdk/System/Library/Frameworks/CoreAudio.framework/Headers/AudioHardware.h)
- **Other macOS 27 SDK additions:**
  - Throwing variants `AVAudioEngine.connectNode(_:to:format:)` and `connectNode(_:to:fromBus:toBus:format:)` (macOS 27.0). The older `connect` raises an Objective-C exception on a format mismatch.
  - New "RealtimeSafe" block variants: `AVAudioSourceNode initWithRealtimeSafeRenderBlock`, `AVAudioSinkNode initWithRealtimeSafeReceiverBlock` and `AVAudioIONodeInputBlockRealtimeSafe`. They are marked `CA_REALTIME_API` (`[[clang::nonblocking]]`) and `__SWIFT_UNAVAILABLE_MSG("Swift is not supported for use with audio realtime threads")`.
  
  — [SDK AVAudioEngine.h](file:///Applications/Xcode.app/Contents/Developer/Platforms/MacOSX.platform/Developer/SDKs/MacOSX.sdk/System/Library/Frameworks/AVFAudio.framework/Headers/AVAudioEngine.h), [SDK AVAudioSourceNode.h](file:///Applications/Xcode.app/Contents/Developer/Platforms/MacOSX.platform/Developer/SDKs/MacOSX.sdk/System/Library/Frameworks/AVFAudio.framework/Headers/AVAudioSourceNode.h), [SDK AVAudioIONode.h](file:///Applications/Xcode.app/Contents/Developer/Platforms/MacOSX.platform/Developer/SDKs/MacOSX.sdk/System/Library/Frameworks/AVFAudio.framework/Headers/AVAudioIONode.h)
- On device changes: "When the engine's I/O unit observes a change to the audio input or output hardware's channel count or sample rate, the engine stops itself." You must observe `AVAudioEngineConfigurationChangeNotification` and restart or rebuild. — [SDK AVAudioEngine.h](file:///Applications/Xcode.app/Contents/Developer/Platforms/MacOSX.platform/Developer/SDKs/MacOSX.sdk/System/Library/Frameworks/AVFAudio.framework/Headers/AVAudioEngine.h)
- Microphone modes: `AVCaptureDevice.MicrophoneMode` offers `standard`, `wideSpectrum` and `voiceIsolation` (macOS 12+). `preferredMicrophoneMode` is "The microphone mode that the user selects in Control Center", and `activeMicrophoneMode` is the mode in effect. Both are read-only class properties. — [Apple docs: MicrophoneMode](https://developer.apple.com/documentation/avfoundation/avcapturedevice/microphonemode), [SDK AVCaptureDevice.h](file:///Applications/Xcode.app/Contents/Developer/Platforms/MacOSX.platform/Developer/SDKs/MacOSX.sdk/System/Library/Frameworks/AVFoundation.framework/Headers/AVCaptureDevice.h)

**Practitioner findings and bugs**
- One developer (louzell, Jan 30, 2025) reported rewriting the audio layer three times: AVCaptureSession, then AVAudioEngine, then AudioToolbox VPIO. Their findings:
  - "On macOS, the voice processing unit must be initialized at 44.1 kHz", the only rate it accepts. They then convert to 24 kHz.
  - `AVAudioConverter`'s convenience methods cause audible pops; follow TN3136 instead.
  - The playback AVAudioEngine has to be initialized before the VPIO unit, otherwise playback is very quiet (an iOS quirk).
  - Other developers using AVAudioEngine voice processing reported "consistent interruption issues". In other words, the model was interrupted by its own echo.
  
  — [OpenAI community: Audio notes for OpenAI realtime on Apple platforms](https://community.openai.com/t/audio-notes-for-openai-realtime-on-apple-platforms/1108404)
- AIProxySwift (main branch, December 2026) shows the resulting design:
  - Its controller picks the path by platform and headphones: macOS with headphones uses AVAudioEngine, macOS without headphones uses AudioToolbox VPIO. — [AudioController.swift](https://github.com/lzell/AIProxySwift/blob/main/Sources/AIProxy/AudioController.swift)
  - The VPIO path sets `kAUVoiceIOProperty_BypassVoiceProcessing = 0` "so route changes do not accidentally bypass AEC".
  - It disables VPIO AGC "to avoid amplifying far-end leakage into the uplink".
  - It requests `kAudioDevicePropertyBufferFrameSize` = 2205 frames (50 ms at 44.1 kHz) and builds 100 ms payloads.
  - Code comments mark ASBDs at 24 kHz or at the hardware rate as "Does not work on macOS".
  
  — [MicrophonePCMSampleVendorAT.swift](https://github.com/lzell/AIProxySwift/blob/main/Sources/AIProxy/MicrophonePCMSampleVendorAT.swift)
- In the same project, playback is a separate AVAudioEngine with an AVAudioPlayerNode at 24 kHz, and `interruptPlayback()` is `playerNode.stop()`. — [AudioPCMPlayer.swift](https://github.com/lzell/AIProxySwift/blob/main/Sources/AIProxy/AudioPCMPlayer.swift)
- Forum report (Dec 2024): enabling voice processing changed the input node format from `1 ch, 48000 Hz, Float32` to `5 ch, 44100 Hz, Float32, deinterleaved`. A manual `AVAudioConverter` to mono PCM16 then produced silence. The workaround was to call `installTap` with the desired mono format and let the engine convert. — [Apple forums 771530](https://developer.apple.com/forums/thread/771530)
- Apple engineer, June 2026: the AEC "requires a short convergence period before it can achieve effective suppression (typically >20 dB)… within approximately 200ms". The suggested mitigation is to ramp the playback volume up over the first ~200 ms. — [Apple forums 829784](https://developer.apple.com/forums/thread/829784)
- Apple engineer, July 2023: "A slight gain change is expected when enabling voice processing." Turning AGC off did not remove it. A later reply says macOS 14's ducking API works well. — [Apple forums 733733](https://developer.apple.com/forums/thread/733733)
- Forum report (Dec 2025, no answer): voice processing fails with an AirPods mic plus MacBook Pro speakers. The error is `AUVPAggregate… client-side input and output formats do not match (err=-10875)`, with aggregate-device channel-count assertions. The same-device case works. — [Apple forums 810129](https://developer.apple.com/forums/thread/810129)
- Forum report (2025): with voice processing enabled, screen recordings capture no app audio (iOS). Apple asked for a bug report. — [Apple forums 775675](https://developer.apple.com/forums/thread/775675)
- macOS 26 beta: AVAudioEngine threw -10877 with no devices visible through AVFoundation while the HAL still worked (FB19024508). — [Apple forums 794843](https://developer.apple.com/forums/thread/794843) (search excerpt only)
- Browser vendors hit the same quality problems:
  - Firefox disabled macOS "platform processing" (Apple voice processing) after users reported hearing echo from peers on external speakers. — [Mozilla bug 1895787](https://bugzilla.mozilla.org/show_bug.cgi?id=1895787) (search excerpt only)
  - An open 2026 bug says enabling echo cancellation on macOS makes WebAudio output sound poor. — [Mozilla bug 2090426](https://bugzilla.mozilla.org/show_bug.cgi?id=2090426) (search excerpt only)
- Firebase's Live quickstart (iOS) turns voice processing on only when no headphones are connected. Its comment: "bluetooth headphones have integrated AEC, so if we don't disable VP IO we get muted output". It also builds a new AVAudioEngine on restart "if the output device changed". — [Firebase AudioController.swift](https://github.com/firebase/quickstart-ios/blob/main/firebaseai/FirebaseAIExample/Shared/Audio/AudioController.swift)
- Bluetooth: community reports say that when an app opens the AirPods mic, macOS switches the headset to the HFP/SCO call profile and output quality drops, reportedly to 8 or 16 kHz mono. One report from macOS 26.2 (Jan 2026) still shows the device stuck at "1 ch". — [Apple Community 256230929](https://communities.apple.com/de/thread/256230929), [Apple Discussions 251837322](https://discussions.apple.com/thread/251837322) (community reports, search excerpts)
- Google's upstream libwebrtc audio device for macOS (`modules/audio_device/mac/audio_device_mac.cc`) is a plain HAL `AudioDeviceCreateIOProcID` device with no VPIO, so echo cancellation there is done by WebRTC's own software audio processing (APM). — [audio_device_mac.cc (webrtc-sdk m150)](https://github.com/webrtc-sdk/webrtc/blob/m150_release/modules/audio_device/mac/audio_device_mac.cc)
- LiveKit's libwebrtc fork adds an AVAudioEngine-based `AudioEngineDevice`: "Built-in AEC/AGC/NS via VPIO", with `TARGET_OS_OSX` code paths and advanced-ducking/ducking-level controls. — [audio_engine_device.h (webrtc-sdk m150_release)](https://github.com/webrtc-sdk/webrtc/blob/m150_release/modules/audio_device/audio_engine_device.h)

**Formats and latency**
- OpenAI Realtime input: `{"type":"audio/pcm","rate":24000}`, 24 kHz mono, sent base64 in `input_audio_buffer.append` over WebSocket. An example also uses `audio/pcmu`. — [OpenAI realtime-conversations](https://developers.openai.com/api/docs/guides/realtime-conversations.md)
- Gemini Live input is "raw 16-bit PCM audio, 16kHz, little-endian" (`audio/pcm;rate=16000`), and other input rates are resampled by the API. "Audio output always uses a sample rate of 24kHz." — [Google AI Studio Live API capabilities](https://aistudio.google.com/docs/live-api/capabilities)
- Firebase's sample uses an Int16 16 kHz mono model-input format, Int16 24 kHz output, 50 ms tap buffers, and `setPreferredIOBufferDuration(0.01)` (the last is iOS-only). — [Firebase AudioController.swift](https://github.com/firebase/quickstart-ios/blob/main/firebaseai/FirebaseAIExample/Shared/Audio/AudioController.swift), [Microphone.swift](https://github.com/firebase/quickstart-ios/blob/main/firebaseai/FirebaseAIExample/Shared/Audio/Microphone.swift)
- A typical budget table gives "macOS mic input 40 ms" and "macOS speaker output 15 ms". — [Voice AI & Voice Agents primer (June 2026 update)](https://voiceaiandvoiceagents.com/)

### Inferences
- **Recommended macOS capture path:**
  - Use a raw VPIO AudioUnit (or AVAudioEngine voice processing) at the unit's native 44.1 kHz mono Float32.
  - Resample to 16 kHz (Gemini) or 24 kHz (OpenAI) PCM16 with a stateful AVAudioConverter (TN3136 pattern).
  - Keep bypass off and AGC off.
  - Set the ducking level to `.min`, so the user's music is not crushed while the session is open.
  - Fade in the first ~200 ms of model audio.
  - Rebuild the unit or engine on device change.
  - With headphones, consider bypassing voice processing: this sidesteps the HFP and -10875 mismatched-device problems, and with headphones there is no acoustic echo.
- **Playback** can be a separate AVAudioEngine with an AVAudioPlayerNode at 24 kHz; AIProxySwift does exactly this on macOS. WWDC23 describes voice processing treating everything on the output device as "other audio". Together these suggest the macOS VPIO references the device output mix, but no Apple document says so. Measure echo return loss on the target Macs before relying on it.
- **Push-to-talk mute:** keep the unit running and mute it (`voiceProcessingInputMuted`, or HAL process mute) rather than stopping it. This avoids start-up latency and AEC re-convergence, enables muted-talker events, and per WWDC23 HAL process mute hides the menu-bar recording indicator.
- **Swift 6:** keep render and tap callbacks tiny and free of allocation and locks, and hand buffers off through a lock-free ring buffer. Apple's own SDK now states Swift is not supported on audio realtime threads for the new realtime-safe APIs. C or Objective-C is the safe choice for the render callback.
- **Budget:** ~40 ms capture plus ~15 ms output plus any app buffering. AIProxySwift's 50 ms buffers and 100 ms send chunks add up to 100 ms on their own. For a "live" feel, send 20 ms (or at most 40 ms) frames.

### Gaps
- Apple publishes no figure for how much latency VPIO itself adds, and I found no measurement.
- I found no macOS 27-specific voice-processing regression reports. The 27.x changes I found concern TCC (see Q2/Q3), not audio. Absence of reports is not proof the audio path is unchanged.
- It is undocumented whether macOS VPIO cancels audio played by other processes (a system-wide reference) or only the same process's output.
- It is undocumented how the user's Control Center Mic Mode (Voice Isolation) interacts with VPIO on macOS.

## Q2. Permissions: microphone and speech TCC, Info.plist, entitlements, responsible process, signing

### Takeaway
To get its own permission entry, the helper needs all of the following:
- A bundle identity: either an `.app` with Info.plist, or an Info.plist embedded in `__TEXT,__info_plist`, carrying `NSMicrophoneUsageDescription`.
- A hardened-runtime signature with `com.apple.security.device.audio-input`, made with a **stable** signing identity. Ad-hoc signatures reset grants on every rebuild.
- To be the **responsible process**.

If it is not responsible, TCC charges mic access to whatever app started the chain: Terminal, iTerm2, an IDE, or the Electron or Node host app. That app's usage string and grant are used, and if the app lacks them the call fails silently or the process is killed. The fixes are to launch the helper through LaunchServices (`open` or NSWorkspace) or to spawn it with the private `responsibility_spawnattrs_setdisclaim`.

### Cited Findings
- The `com.apple.security.device.audio-input` entitlement is "A Boolean value that indicates whether the app may record audio using the built-in microphone and access audio input using Core Audio". You add it under Hardened Runtime › Resource Access › Audio Input. — [Apple docs: audio-input entitlement](https://developer.apple.com/documentation/bundleresources/entitlements/com.apple.security.device.audio-input)
- A Mac app needs both the `NSMicrophoneUsageDescription` text and the `com.apple.security.device.audio-input` entitlement. — [Eclectic Light: Managing privacy-protected devices (Mar 2025)](https://eclecticlight.co/2025/03/03/managing-privacy-protected-devices/) (search excerpt)
- If a protected resource is touched without the usage-description key, the process is killed with "Termination Reason: Namespace TCC… attempted to access privacy-sensitive data without a usage description". Reported for bare command-line tools too. — [Apple forums 691896](https://developer.apple.com/forums/thread/691896), [Apple forums 111100](https://developer.apple.com/forums/thread/111100) (forum reports, search excerpts)
- Embedding a plist in a command-line tool:
  - Link with `-Xlinker -sectcreate -Xlinker __TEXT -Xlinker __info_plist -Xlinker <Info.plist>` (SwiftPM `linkerSettings: .unsafeFlags`). Minimum keys: `CFBundleIdentifier`, `CFBundleName`, `CFBundleVersion`, plus the usage string.
  - Verify with `otool -s __TEXT __info_plist <bin> | xxd -r -p | plutil -p -` and `codesign -d --entitlements - <bin>`.
  - Reset during testing with `tccutil reset <Service> <bundle-id>`.
  
  — [Peter Steinberger, AppleScript CLI macOS complete guide (2025)](https://steipete.me/posts/2025/applescript-cli-macos-complete-guide)
- A forum answer points to Apple's "Adding an Info.plist to Single-File Tools" for the same technique. — [Apple forums 111100](https://developer.apple.com/forums/thread/111100)
- How TCC picks the responsible process (Qt blog, Tor Arne Vestbø, Feb 4, 2022, updated Jun 11, 2024):
  - "permissions are inherited by child processes"; TCC uses the responsible process for the request and the stored decision.
  - An app launched from iTerm2 is charged to iTerm2. An app launched from Finder or `open` is charged to itself, but `open` "only works for application bundles and not for standalone executables".
  - Qt Creator had to carry its child apps' usage descriptions until it adopted the disclaim trick, which LLDB, Mozilla and Chromium also use.
  - Inspect with `sudo launchctl procinfo <pid> | grep responsible`, and watch `log stream` with a `com.apple.TCC` predicate.
  
  — [Qt blog: The Curious Case of the Responsible Process](https://www.qt.io/blog/the-curious-case-of-the-responsible-process); commentary [Michael Tsai (Jul 7, 2025)](https://mjtsai.com/blog/2025/07/07/the-curious-case-of-the-responsible-process/)
- **Disclaim API** (undocumented):
  - LLDB declares `errno_t responsibility_spawnattrs_setdisclaim(posix_spawnattr_t *attrs, bool disclaim)`. It looks the symbol up with `dlsym(RTLD_DEFAULT, …)` behind `dispatch_once`, calls it with `true` before `posix_spawn`, and treats a missing symbol as success. — [LLDB PosixSpawnResponsible.h](https://lldb.llvm.org/cpp_reference/PosixSpawnResponsible_8h_source.html)
  - The Swift pattern is `@_silgen_name("responsibility_spawnattrs_setdisclaim")`, then `posix_spawnattr_init`, then `setdisclaim(&attr, 1)`, then `posix_spawn`. This makes the tool "responsible for its own permissions, not its parent process." — [Steinberger guide](https://steipete.me/posts/2025/applescript-cli-macos-complete-guide)
  - When Qt Creator disclaims, its launched apps "will no longer inherit hardened runtime entitlements", so children need their own entitlements. — [Qt blog](https://www.qt.io/blog/the-curious-case-of-the-responsible-process)
- Apple DTS separates "responsible code" from "responsible process" and notes that in TCC "it's common for there to be responsible code but no responsible process." — [Apple forums 731504](https://developer.apple.com/forums/thread/731504) (search excerpt)
- Real-world Node/Electron case (Mar 2026): apps launched from an Electron app's integrated terminal never got a mic or camera prompt and "silently" failed, while the same apps worked from a standalone terminal. Per the report, TCC needs "a valid code signature on the parent app bundle" plus usage keys in its Info.plist. Ad-hoc re-signing the patched Electron bundle fixed the dev build. — [pingdotgg/t3code issue 728](https://github.com/pingdotgg/t3code/issues/728)
- Stable identity:
  - DTS: "macOS tracks code identity using the code's designated requirement. Ad hoc signed code does not include a stable DR", so grants are lost after rebuilds or updates. — [Apple forums 795739](https://developer.apple.com/forums/thread/795739) (search excerpt)
  - Community write-ups: an ad-hoc designated requirement pins the cdhash, while signing every build with the same self-signed certificate makes it reference the leaf-certificate hash, so grants persist. — [nickboy: TCC cdhash trap](https://nickboy-github-io.pages.dev/posts/tcc-cdhash-trap/), [skhd.zig CODE_SIGNING.md](https://raw.githubusercontent.com/jackielii/skhd.zig/main/docs/CODE_SIGNING.md) (community, search excerpts)
  - skhd.zig also reports that on macOS Tahoe the Accessibility "+" picker silently rejects a bare Mach-O, and recommends an `.app` wrapper. — [skhd.zig CODE_SIGNING.md](https://raw.githubusercontent.com/jackielii/skhd.zig/main/docs/CODE_SIGNING.md) (search excerpt)
- Permission APIs available on macOS:
  - `AVAudioApplication.shared.recordPermission` and `requestRecordPermission` (macOS 14+).
  - `AVCaptureDevice.authorizationStatus(for: .audio)` and `requestAccess(for:)` (macOS 10.14+).
  - `AVAudioApplication.setInputMuteStateChangeHandler` (macOS 14, macOS-only).
  
  — [SDK AVAudioApplication.h](file:///Applications/Xcode.app/Contents/Developer/Platforms/MacOSX.platform/Developer/SDKs/MacOSX.sdk/System/Library/Frameworks/AVFAudio.framework/Headers/AVAudioApplication.h), [SDK AVCaptureDevice.h](file:///Applications/Xcode.app/Contents/Developer/Platforms/MacOSX.platform/Developer/SDKs/MacOSX.sdk/System/Library/Frameworks/AVFoundation.framework/Headers/AVCaptureDevice.h)
- macOS 27.3 ("Golden Gate", released Dec 14, 2026) reorganized TCC:
  - "Device Control and Data Access" (introduced in 27.0) was split. **Accessibility** is now limited to assistive technologies, and apps requesting it "must be signed with a designated entitlement governed by Apple". **System & App Protection Override** is new, for apps that control other apps.
  - Earlier grants are kept. In September 2026, 27.0 had moved the per-user TCC.db to a SIP-protected path.
  
  — [Huntress: macOS 27.3 TCC controls](https://www.huntress.com/blog/macos-tcc-privacy-controls), [Eclectic Light (Dec 16, 2026)](https://eclecticlight.co/2026/12/16/how-macos-golden-gate-27-3-has-changed-privacy-settings/), [Apple Support 149699](https://support.apple.com/149699) (search excerpt)
- A commenter on the 27.3 article (Howard Oakley) confirms that "macOS does require such strings" (usage descriptions) for resources like the microphone. — [Eclectic Light (Dec 16, 2026)](https://eclecticlight.co/2026/12/16/how-macos-golden-gate-27-3-has-changed-privacy-settings/)

### Inferences
- **Recommended dev setup:**
  - Ship the helper as `Helper.app` with `LSUIElement=YES` and `NSMicrophoneUsageDescription`.
  - Sign it on every build with one persistent identity (an Apple Development certificate or a self-signed code-signing certificate), with hardened runtime and `com.apple.security.device.audio-input`.
  - Check with `launchctl procinfo` that it is its own responsible process.
- **Two ways to make the helper responsible when launched from Node:**
  - (a) `open -n -g -a Helper.app --args --ipc /path.sock` (LaunchServices). This loses stdio pipes, so use a Unix socket for IPC.
  - (b) Node spawns the inner Mach-O, and the helper immediately re-execs itself with `posix_spawn` plus disclaim, passing the inherited fds down. This keeps stdio.
  - Node's `child_process` cannot set the disclaim attribute.
  - If the Node host is itself inside a signed parent `.app` that declares `NSMicrophoneUsageDescription`, being charged to the parent is acceptable. It gives one permission entry, as long as it is chosen deliberately.
- Never rely on the terminal's grant during development. It masks missing plist or entitlement problems that will appear when the host is launched from Finder or launchd.

### Gaps
- Apple documents neither `responsibility_spawnattrs_setdisclaim` nor whether 27.3's TCC rework changes its behavior. I found no 27.3 reports either way.
- Whether `NSSpeechRecognitionUsageDescription` and speech-recognition authorization are required for the new `SpeechAnalyzer`/`SpeechDetector` modules (as opposed to `SFSpeechRecognizer`) was not verified.
- I did not find Apple's text for "Adding an Info.plist to Single-File Tools"; it is cited only through a forum answer.

## Q3. Detecting a held modifier key globally (e.g., Right Option push-to-talk) from a non-activating accessory app

### Takeaway
Use a **listen-only `CGEventTap`** for `kCGEventFlagsChanged`, gated by **Input Monitoring** (TCC ListenEvent). The Right Option key is `kVK_RightOption` = 0x3D; compare the keycode and the `kCGEventFlagMaskAlternate` bit on each flags-changed event. Avoid:
- `NSEvent` global monitors. Apple's docs gate key events on Accessibility, which macOS 27.3 now reserves for assistive technology.
- Active (modifying) taps. These need the PostEvent service, shown under System & App Protection Override in 27.3.

`IOHIDManager` also works under Input Monitoring. On 27.3 betas and RC, `CGRequestListenEventAccess` showed no prompt, so the app must send the user to System Settings itself.

### Cited Findings
- `NSEvent.addGlobalMonitorForEvents`:
  - "Key-related events may only be monitored if accessibility is enabled or if your application is trusted for accessibility access (see AXIsProcessTrusted())."
  - "your handler will not be called for events that are sent to your own application."
  - Events can be observed but not modified.
  - Flags-changed is one of the monitorable types.
  
  — [Apple docs: addGlobalMonitorForEvents(matching:handler:)](https://developer.apple.com/documentation/appkit/nsevent/addglobalmonitorforevents(matching:handler:))
- DTS: for "weird historical reasons", the NSEvent global monitor requires Accessibility while a CGEventTap requires Input Monitoring. DTS recommends CGEventTap, which is also available to sandboxed apps. — [Apple forums 707680](https://developer.apple.com/forums/thread/707680) (search excerpt)
- DTS (Kevin Elliott, May 2026): "'Accessibility' basically grants event posting and listening, while 'Input Monitoring' only grants listening." `IOHIDRequestAccess()` (WWDC19 session 701) is the call that registers an app in the Input Monitoring list. — [Apple forums 828052](https://developer.apple.com/forums/thread/828052?page=1)
- `IOHIDRequestAccess`/`IOHIDCheckAccess` with `kIOHIDRequestTypeListenEvent` is "Request to listen to event through IOHIDManager/IOHIDDevice API… If you do not request access… the request will be made on the process's behalf in IOHIDManagerOpen/IOHIDDeviceOpen calls." — [SDK IOHIDLib.h](file:///Applications/Xcode.app/Contents/Developer/Platforms/MacOSX.platform/Developer/SDKs/MacOSX.sdk/System/Library/Frameworks/IOKit.framework/Headers/hidsystem/IOHIDLib.h)
- `CGPreflightListenEventAccess`, `CGRequestListenEventAccess`, `CGPreflightPostEventAccess` and `CGRequestPostEventAccess` are macOS 10.15+. — [SDK CGEvent.h](file:///Applications/Xcode.app/Contents/Developer/Platforms/MacOSX.platform/Developer/SDKs/MacOSX.sdk/System/Library/Frameworks/CoreGraphics.framework/Headers/CGEvent.h)
- `kVK_RightOption = 0x3D` and `kVK_Option = 0x3A`; `kCGEventFlagsChanged = NX_FLAGSCHANGED`. — [SDK HIToolbox Events.h](file:///Applications/Xcode.app/Contents/Developer/Platforms/MacOSX.platform/Developer/SDKs/MacOSX.sdk/System/Library/Frameworks/Carbon.framework/Frameworks/HIToolbox.framework/Headers/Events.h), [SDK CGEventTypes.h](file:///Applications/Xcode.app/Contents/Developer/Platforms/MacOSX.platform/Developer/SDKs/MacOSX.sdk/System/Library/Frameworks/CoreGraphics.framework/Headers/CGEventTypes.h)
- macOS 27.3 forum thread (Nov–Dec 2026):
  - DTS (Quinn): "Historically, Input Monitor gated access to `CGEventTap`… If you only need `CGEventTap` and don't need other Accessibility APIs, that's the direction I'd go."
  - Modifying events uses the separate `PostEvent` TCC service, listed "under Accessibility (pre-27.3) or System & App Protection Override (27.3)". "Accessibility is reserved for assistive technology products."
  - Developer test matrix on 27.3b2:
    - A listen-only tap receives **FlagsChanged even without Input Monitoring, but only while the app is frontmost**.
    - keyDown/keyUp listen-only taps fail without Input Monitoring, and work in the background with it.
    - `defaultTap` (active) failed in every configuration.
  - `CGRequestListenEventAccess()` showed an alert on 26.6.2 but **no alert on 27.3b2, b3 or RC**. DTS: "This stuff is changing rapidly."
  
  — [Apple forums 857997](https://developer.apple.com/forums/thread/857997?answerId=917645022)
- Developers have reported prompt and list quirks: Input Monitoring entries don't always appear, and `IOHIDRequestAccess` returned stale results until reboot. — [Apple forums 828052](https://developer.apple.com/forums/thread/828052?page=1), [Apple forums 696673](https://developer.apple.com/forums/thread/696673) (search excerpt)

### Inferences
- A non-activating panel is never frontmost, so the frontmost-only FlagsChanged loophole does not apply; plan on needing Input Monitoring.
- **Implementation:** create `CGEvent.tapCreate(tap: .cgSessionEventTap, place: .headInsertEventTap, options: .listenOnly, eventsOfInterest: 1 << CGEventType.flagsChanged.rawValue, …)` on a dedicated run-loop thread. On each event, read `keyboardEventKeycode == 0x3D` and test the Alternate flag for down or up. Also handle `tapDisabledByTimeout` and `tapDisabledByUserInput` by re-enabling the tap.
- **Onboarding:** check `CGPreflightListenEventAccess()`/`IOHIDCheckAccess`. If access is missing, call `IOHIDRequestAccess(kIOHIDRequestTypeListenEvent)` so the app is listed, then open System Settings › Privacy & Security › Input Monitoring with instructions. 27.3 may show no system prompt.
- The Input Monitoring grant attaches to the **responsible process**, exactly like the microphone grant. If the helper is spawned under the Node host without disclaim, the grant lands on the host's parent app.
- **Unverified:** a Carbon `RegisterEventHotKey` hotkey would need no TCC permission but cannot express "hold a lone modifier". I did not verify this on 27.3.

### Gaps
- The 27.3 test matrix does not include "FlagsChanged, background, Input Monitoring on". That it works is an inference from the keyDown row.
- The thread was unresolved as of its last post, and Apple has not documented the final 27.3 behavior of `CGRequestListenEventAccess`.

## Q4. Realtime transport from native code and from Node.js; what official samples use

### Takeaway
- **OpenAI** recommends WebRTC for browser and mobile clients. Over WebRTC the server buffers the output audio and truncates it automatically on barge-in. WebSocket is the server-side path, and there the client must track playback and send `conversation.item.truncate`.
- **Google**: the classic `BidiGenerateContent` Live API is WebSocket-only. The newer Live Interactions API supports WebRTC and WebSocket, and "Gemini Live Duplex 1" recommends WebRTC.
- **WebRTC in Swift**, two maintained choices:
  - `stasel/WebRTC`: upstream Google builds, M159 as of Dec 11, 2026, 44 MB zipped xcframework, macOS 12+. Its macOS audio device has no Apple VPIO.
  - LiveKit's `LiveKitWebRTC`: an M150-based fork whose AVAudioEngine audio device uses Apple VPIO. It is used by `swift-realtime-openai` and the LiveKit Swift SDK.
- **WebSocket in Swift**: `URLSessionWebSocketTask` (Firebase uses it for Gemini Live) or Network.framework.
- **Node**: the built-in `WebSocket` is stable since 22.4. `ws` is what the official OpenAI Agents and Google GenAI JS SDKs depend on. Node WebRTC is weak for audio: `@roamhq/wrtc` is libwebrtc M106 with PCM source/sink, while werift and node-datachannel handle RTP only and include no Opus codec.
- **Official native samples**: OpenAI has no official Swift sample. Google's native sample is the Firebase AI Logic iOS quickstart, which uses WebSocket.

### Cited Findings
- OpenAI on WebRTC:
  - For browser or mobile clients, "we recommend using WebRTC rather than WebSockets for more consistent performance"; you "don't have to handle audio events from the model in the same granular way you must with WebSockets."
  - The microphone goes in as a media track and model speech arrives as a remote track. JSON events use the `oai-events` data channel.
  - SDP is posted to `https://api.openai.com/v1/realtime/calls`, either relayed by your server or sent directly with an ephemeral key from `/v1/realtime/client_secrets`.
  - GPT-Live sessions start with `POST /v1/live/sessions` and are aimed at "a browser or mobile app".
  - Current model IDs in the guide: `gpt-realtime-2.1`, `gpt-live-1.2`, `gpt-live-1.1`.
  
  — [OpenAI: Realtime API with WebRTC](https://developers.openai.com/api/docs/guides/realtime-webrtc.md)
- Over WebRTC and SIP "the server manages a buffer of output audio, and thus knows how much audio has been played… The server will automatically truncate unplayed audio when there's a user interruption." With WebSocket "the client manages audio playback, and thus must stop playback and handle truncation." — [OpenAI realtime-conversations](https://developers.openai.com/api/docs/guides/realtime-conversations.md)
- **WARP** (OpenAI's faster WebRTC setup for native libwebrtc clients):
  - It combines DTLS 1.3, SPED and SNAP with a pre-negotiated data channel.
  - Enable it before creating the peer connection factory with field trials `WebRTC-ForceDtls13/Enabled/WebRTC-Sctp-Snap/Enabled/WebRTC-IceHandshakeDtls/Enabled/`.
  - Send `dcid` as a query parameter (`/v1/realtime/calls?dcid=4`) or as `transport.dcid` in the GPT-Live body.
  - Native LiveKit SDKs should pass the field-trial string through their configuration.
  - The specs are IETF drafts, and the guide gives no setup-time numbers.
  
  — [OpenAI: WebRTC with WARP](https://developers.openai.com/api/docs/guides/realtime-webrtc-warp.md)
- OpenAI's WebRTC edge (May 4, 2026) is a Go/Pion "transceiver" behind a stateless UDP relay. Client-side jitter buffering and echo cancellation are listed as standard WebRTC client features. The post gives no latency numbers. — [OpenAI: Delivering low-latency voice AI at scale](https://openai.com/index/delivering-low-latency-voice-ai-at-scale)
- Gemini transports:
  - "Live Interactions API: supports WebRTC and WebSocket"; custom VAD is rejected on WebRTC for Gemini Live 1.
  - "Gemini Live Duplex 1… WebRTC recommended, WebSocket supported."
  - "`BidiGenerateContent`: WebSocket only."
  - Use ephemeral tokens for client-to-server connections.
  - Audio-only sessions last 15 minutes unless session management is used.
  
  — [Google AI Studio Live API capabilities](https://aistudio.google.com/docs/live-api/capabilities)
- **stasel/WebRTC**:
  - "community-driven distribution of… WebRTC framework binaries for iOS and macOS". It exists because Google stopped shipping mobile binaries after M80.
  - It supports iOS 15+, macOS 12+ and Catalyst on arm64 and x86_64, through SPM, CocoaPods or Carthage.
  - Latest release `159.0.0` (2026-12-11). The `WebRTC-M159.xcframework.zip` asset is 44 MB, with a 415 MB dSYM zip alongside. It shipped about 10 releases in Jul–Dec 2026.
  
  — [stasel/WebRTC README](https://github.com/stasel/WebRTC), [releases](https://github.com/stasel/WebRTC/releases)
- **LiveKit**:
  - `livekit/webrtc-xcframework` latest release `150.7871.10` (2026-12-04). The `LiveKitWebRTC.xcframework.zip` asset is 655 MB, covering all platforms. — [releases](https://github.com/livekit/webrtc-xcframework/releases)
  - `livekit/client-sdk-swift` latest release 2.21.0 (2026-12-07); iOS, macOS, tvOS, visionOS. — [repo](https://github.com/livekit/client-sdk-swift)
  - Its `AudioManager` exposes `isAdvancedDuckingEnabled`, `duckingLevel`, `setPlatformVoiceProcessingAllowed(_:)` and `isVoiceProcessingBypassed`, which correspond to the Apple VPIO controls. — [AudioManager.swift](https://github.com/livekit/client-sdk-swift/blob/main/Sources/LiveKit/Audio/Manager/AudioManager.swift)
- **m1guelpf/swift-realtime-openai**:
  - Supports macOS 14+ and iOS 17+, and depends on `livekit/webrtc-xcframework` (LiveKitWebRTC).
  - The WebRTC connector creates the audio source with `googEchoCancellation`, `googNoiseSuppression`, `googAutoGainControl` and `googHighpassFilter` set to true. It opens the `oai-events` data channel and skips AVAudioSession configuration on macOS. It also ships a WebSocket connector.
  - 435 stars; last push 2025-10-06.
  
  — [Package.swift](https://github.com/m1guelpf/swift-realtime-openai/blob/main/Package.swift), [WebRTCConnector.swift](https://github.com/m1guelpf/swift-realtime-openai/blob/main/Sources/WebRTC/WebRTCConnector.swift)
- **Firebase AI Logic Swift SDK** (firebase-ios-sdk 13.3.0, 2026-12-09): Live sessions run over `AsyncWebSocket`, which "just wraps around a `URLSessionWebSocketTask`". The package lists macOS 11+. — [AsyncWebSocket.swift](https://github.com/firebase/firebase-ios-sdk/blob/main/FirebaseAI/Sources/Types/Internal/Live/AsyncWebSocket.swift), [Package.swift](https://github.com/firebase/firebase-ios-sdk/blob/main/Package.swift)
- **Apple WebSocket APIs**:
  - `URLSessionWebSocketTask` (macOS 10.15+) has `maximumMessageSize` and `sendPing(pongReceiveHandler:)`. — [SDK NSURLSession.h](file:///Applications/Xcode.app/Contents/Developer/Platforms/MacOSX.platform/Developer/SDKs/MacOSX.sdk/System/Library/Frameworks/Foundation.framework/Headers/NSURLSession.h)
  - Network.framework offers `nw_protocol_copy_ws_definition`, `nw_ws_options_set_auto_reply_ping` and `nw_ws_options_set_maximum_message_size` (Swift: `NWProtocolWebSocket`). — [SDK ws_options.h](file:///Applications/Xcode.app/Contents/Developer/Platforms/MacOSX.platform/Developer/SDKs/MacOSX.sdk/System/Library/Frameworks/Network.framework/Headers/ws_options.h)
- **Node built-in `WebSocket`**: added in v21.0.0/v20.10.0, unflagged in v22.0.0, "No longer experimental" in v22.4.0. It is browser-compatible. — [Node.js globals docs](https://nodejs.org/api/globals.html)
  - Present on the test Mac's Node v26.13.0 (`typeof WebSocket === "function"`). — local check
- **Official JS SDKs use `ws`**: `ws` 8.23.4 was published 2026-12-18. `@openai/agents-realtime` 0.24.0 and `@google/genai` 3.12.0 both list `ws` as a dependency. — [npm ws](https://www.npmjs.com/package/ws), [npm @openai/agents-realtime](https://www.npmjs.com/package/@openai/agents-realtime), [npm @google/genai](https://www.npmjs.com/package/@google/genai)
- **@roamhq/wrtc** 0.10.0 (2026-09-22):
  - "bindings to WebRTC M106".
  - Nonstandard `RTCAudioSource.onData` and `RTCAudioSink` work in 10 ms Int16 PCM frames.
  - Prebuilt binaries exist for macOS x64 and arm64 on Node 20 and 22.
  
  — [WonderInventions/node-webrtc README](https://github.com/WonderInventions/node-webrtc), [nonstandard-apis.md](https://github.com/WonderInventions/node-webrtc/blob/develop/docs/nonstandard-apis.md)
- **werift** 0.29.4 (2026-12-12), pure TypeScript: "The core `PeerConnection` does not encode or decode raw audio/video". Media is packet-oriented RTP, with Opus RTP payload helpers but no device capture. — [werift-webrtc README](https://github.com/shinyoshiaki/werift-webrtc)
- **node-datachannel** v0.33.7 (2026-11-29) binds libdatachannel. It offers `Audio` media with `addOpusCodec`/`addAudioCodec`, RTP packetizers, RTCP sessions, and a built-in WebSocket client/server. It has no codec. — [node-datachannel](https://github.com/murat-dogan/node-datachannel), [src/lib/index.ts](https://github.com/murat-dogan/node-datachannel/blob/master/src/lib/index.ts)
- `@livekit/rtc-node` 1.2.4 (2026-12-09) is LiveKit's Node SDK, built on Rust FFI bindings. — [npm](https://www.npmjs.com/package/@livekit/rtc-node)
- **Official repos**:
  - The `openai` GitHub org's realtime repos are TypeScript, JavaScript, Go and embedded: `openai-realtime-agents`, `openai-realtime-console`, `openai-realtime-embedded`, `openai-realtime-api-beta` and others. There is no Swift or iOS sample. — [github.com/openai?q=realtime](https://github.com/openai?q=realtime) (GitHub search, 2026-12-21)
  - Google's are web: `live-api-web-console` and `gemini-live-api-examples`. — [google-gemini/gemini-live-api-examples](https://github.com/google-gemini/gemini-live-api-examples)
  - The Firebase Swift quickstart has a Live feature. — [quickstart-ios Live](https://github.com/firebase/quickstart-ios/tree/main/firebaseai/FirebaseAIExample/Features/Live)
- A widely read primer: "WebSockets shouldn't be used in production for client-server, realtime media connections"; it recommends WebRTC for native apps where latency matters. — [Voice AI & Voice Agents primer](https://voiceaiandvoiceagents.com/)

### Inferences
- If you choose **WebRTC** (needed for OpenAI's server-side truncation and WARP, and recommended for Gemini Live Duplex), it belongs in the **Swift app**. Node has no current libwebrtc with Opus, AEC and audio devices: wrtc is M106 from 2022, and the others are RTP-only.
  - **LiveKitWebRTC** gives Apple VPIO through its AVAudioEngine audio device; **stasel** gives the newest upstream but uses HAL capture with WebRTC's software AEC on macOS.
  - The Node host then handles signaling only: minting ephemeral keys and relaying the SDP. It receives transcripts and tool calls from Swift over IPC, or through an `oai-events` sideband if the API supports a server-side control channel.
- If you choose **WebSocket**, either side works. Running the session in **Node** keeps API keys and tool logic in one place with official SDKs (`ws`-based), and Swift only moves PCM (Q5). Running it in **Swift** with URLSessionWebSocketTask avoids one IPC hop, but that hop costs about 10 µs (Q5), which is negligible.
- For a desktop agent whose tools and model logic already live in Node, the lowest-risk combination is:
  - Swift does capture, VPIO, playback, local VAD and playback-position tracking.
  - Node runs the realtime WebSocket session.
  - PCM goes over a Unix socket.
  - Move to WebRTC in Swift only if measured latency or jitter, or features such as WARP or server-side truncation, demand it.

### Gaps
- I did not measure the installed size of a macOS arm64 slice of the stasel or LiveKit xcframeworks. Only the zip sizes are known, and the LiveKit zip covers all platforms.
- I did not verify whether M150/M159 Objective-C builds still expose a field-trial initialization API for WARP. The LiveKit fork has a branch named `strip-fieldtrialdictionary`, so check before relying on it.
- I could not confirm whether GPT-Live sessions can be driven over WebSocket at all; the docs show only WebRTC.

## Q5. Moving PCM between the Swift app and the Node host

### Takeaway
At realtime-voice rates (20 ms frames, 640 bytes for 16 kHz or 960 bytes for 24 kHz PCM16 mono, 50 frames/s each way), both stdin/stdout pipes and Unix domain sockets add only microseconds. Measured on the test Mac: round trip p50 ≈ 8–12 µs, p99 ≤ 45 µs, and about 0.5% of one core in Node for a 50 fps stream. Shared memory is unnecessary. A Unix socket has slightly lower tail latency, survives `open`/LaunchServices launches, and keeps stdout free for logs and JSON, so prefer it.

### Cited Findings
- **Local measurement** (author's benchmark, run 2026-12-21; Apple M5 Pro, macOS 27.0.1, Node v26.13.0; a C child echoing length-prefixed frames, 5,000 sequential ping-pongs after 100 warm-ups):

  | Transport | Frame | p50 | p90 | p99 | max |
  |---|---|---|---|---|---|
  | stdin/stdout pipe | 960 B | 12.0 µs | 19.1 µs | 43.4 µs | 349 µs |
  | Unix domain socket | 960 B | 8.2 µs | 11.5 µs | 18.1 µs | 92 µs |
  | stdin/stdout pipe | 3,840 B | 9.6 µs | 14.6 µs | 23.6 µs | 183 µs |
  | Unix domain socket | 3,840 B | 9.8 µs | 11.7 µs | 16.3 µs | 73 µs |

  - Streaming 500 frames at 50 fps from the child to Node used about 70–72 ms of Node CPU over about 13 s wall time, roughly 0.54% of one core including spawn. The child used about 16–17 ms of CPU.
  - The benchmark scripts were temporary and are not in this repository.
  
  — local benchmark (no external source)
- Side observation from the same run: the child's `nanosleep(20 ms)` pacing loop took about 13 s for 500 iterations, about 26 ms each. Timer-based pacing on macOS oversleeps. — local benchmark
- No published macOS ping-pong benchmark covering pipes, Unix sockets and shared memory was found. Linux and older studies generally rank shared memory first, then pipes, then sockets, for latency and throughput. — [goldsborough/ipc-bench](https://github.com/goldsborough/ipc-bench), [UW: Evaluation of IPC Mechanisms](https://pages.cs.wisc.edu/~adityav/Evaluation_of_Inter_Process_Communication_Mechanisms.pdf) (search excerpts)
- On Apple M4 in one real workload, socket buffer size (8 KiB versus 4 MiB) mattered more than the choice of mechanism. — [rustyconover memory-passing benchmark](https://awesome.ecosyste.ms/projects/github.com%2Frustyconover%2Fmemory-passing-speed-benchmark) (search excerpt)

### Inferences
- **Framing:** use a 4-byte length plus a 1-byte type: `PCM_IN`, `PCM_OUT`, `PLAYBACK_POS`, `VAD`, `CONTROL_JSON`. Send raw little-endian PCM16; base64 belongs only at the API boundary, if at all. Put a monotonic timestamp (`mach_absolute_time`) and a sequence number in every audio frame, so Node can compute `audio_end_ms` and measure jitter.
- **Pacing:** drive sending from the audio-device callback (VPIO input proc or tap), not from timers; the observed oversleep shows why. On playback, Swift should keep a jitter buffer of about 40–60 ms in front of the player node and report played-sample counts back to Node.
- **Backpressure:** pipes block when full, and Node's `child.stdout` can pause. Keep the audio thread from ever blocking by writing from a separate I/O thread fed by a ring buffer, and drop or summarize frames on overflow.
- Shared memory (`mmap` or POSIX shm plus a semaphore) only pays off for much larger payloads, such as video frames. It is not worth the complexity for 1 KB audio frames.

### Gaps
- The numbers are for a C child. A Swift child with Foundation `FileHandle` or `NWConnection` may add tens of microseconds; I did not measure that.
- I did not measure Node event-loop stalls under load, for example during JSON tool calls. They, not the IPC itself, are the realistic tail-latency risk.

## Q6. Voice activity detection, end-of-turn and barge-in

### Takeaway
Run **server-side VAD** for end-of-turn by default:
- OpenAI: `server_vad` or `semantic_vad`. Gemini: `automaticActivityDetection`, with a default silence of about 800 ms.
- Add **on-device VAD only for fast barge-in and gating**: Silero VAD (512-sample windows at 16 kHz, under 1 ms per window on CPU; a CoreML build ships in FluidAudio), the WebRTC VAD (libfvad), or Apple's echo-cancelled HAL/VPIO voice-activity events.

Apple's new `SpeechDetector` (macOS 26+) is not a standalone VAD: it "only functions in conjunction with a SpeechTranscriber or DictationTranscriber".

Barge-in steps:
- Stop local playback within one buffer.
- OpenAI over WebSocket: send `conversation.item.truncate` with `audio_end_ms` equal to the milliseconds actually played. Over WebRTC, the server truncates by itself, and push-to-talk uses `output_audio_buffer.clear`.
- Gemini: on `serverContent.interrupted`, stop playback and clear the queue.

### Cited Findings
- **Silero VAD**:
  - v6.3 released 2026-11-23, MIT licensed.
  - "One audio chunk (30+ ms) takes less than 1ms to be processed on a single CPU thread". Supports 8 and 16 kHz.
  - The code requires exactly 512 samples at 16 kHz (32 ms) or 256 at 8 kHz per call.
  
  — [silero-vad README](https://github.com/snakers4/silero-vad), [utils_vad.py](https://github.com/snakers4/silero-vad/blob/master/src/silero_vad/utils_vad.py), [releases](https://github.com/snakers4/silero-vad/releases)
- **FluidAudio** v0.18.8 (2026-12-20), a Swift SDK running CoreML models on the Apple Neural Engine. It includes:
  - "Voice Activity Detection (VAD): Voice activity detection with Silero models".
  - "LocalVQE (4.8M) removes loudspeaker echo, noise and reverb from 16 kHz mic audio given a far-end reference; streaming with 16 ms latency (beta)".
  - "Parakeet EOU (120m) for streaming ASR with end-of-utterance detection (English only)".
  
  — [FluidAudio README](https://github.com/FluidInference/FluidAudio)
- **WebRTC VAD** (libfvad fork): modes 0–3 ("quality", "low bitrate", "aggressive", "very aggressive"); frames of 10, 20 or 30 ms; sample rates 8000, 16000, 32000 or 48000 (processing is internally done at 8 kHz). — [libfvad fvad.h](https://github.com/dpirch/libfvad/blob/master/include/fvad.h)
- **Apple SpeechDetector** (macOS 26+):
  - "A module that performs a voice activity detection (VAD) analysis… gate transcription by the presence of voices, saving power."
  - "This module only functions in conjunction with a `SpeechTranscriber` or `DictationTranscriber` module."
  - `SensitivityLevel` is low/medium/high ("`medium` is recommended").
  - Results must be enabled via `init(detectionOptions:reportResults:)` and "currently only support error handling from the VAD model".
  
  — [Apple docs: SpeechDetector](https://developer.apple.com/documentation/speech/speechdetector)
  - The SDK shows `@available(anyAppleOS 26, *) final public class SpeechDetector : SpeechModule`. `Result` carries `range`, `resultsFinalizationTime` and `speechDetected: Bool`. `SpeechAnalyzer` is an `actor` with `prepareToAnalyze(in:)` and `bestAvailableAudioFormat(compatibleWith:)`. — [SDK Speech.swiftinterface](file:///Applications/Xcode.app/Contents/Developer/Platforms/MacOSX.platform/Developer/SDKs/MacOSX.sdk/System/Library/Frameworks/Speech.framework/Modules/Speech.swiftmodule/arm64e-apple-macos.swiftinterface)
- **Apple echo-cancelled VAD**:
  - VPIO muted-talker events (`setMutedSpeechActivityEventListener`, macOS 14) fire only while muted.
  - The HAL `kAudioDevicePropertyVoiceActivityDetectionState` "is detecting voice activity from echo-cancelled microphone input" and "works regardless of process mute state". macOS 27 adds `kAudioDevicePropertySuggestedReferenceDevice` to choose the echo reference.
  
  — [WWDC23 10235](https://developer.apple.com/videos/play/wwdc2023/10235/), [SDK AudioHardware.h](file:///Applications/Xcode.app/Contents/Developer/Platforms/MacOSX.platform/Developer/SDKs/MacOSX.sdk/System/Library/Frameworks/CoreAudio.framework/Headers/AudioHardware.h)
- **OpenAI turn detection**:
  - `session.audio.input.turn_detection` defaults to `server_vad`, with parameters `threshold`, `prefix_padding_ms` and `silence_duration_ms` (the example uses 0.5/300/500; the page gives no defaults).
  - `semantic_vad` has `eagerness` auto (= medium), low or high.
  - `create_response` and `interrupt_response` flags.
  - `turn_detection: null` disables VAD.
  
  — [OpenAI realtime-vad](https://developers.openai.com/api/docs/guides/realtime-vad.md)
- **OpenAI barge-in over WebSocket**:
  - On `input_audio_buffer.speech_started`, stop playback, discard queued audio, record "how many milliseconds of that item's audio the user actually heard", and send `conversation.item.truncate` with `item_id`, `content_index` and `audio_end_ms`. Don't wait for `response.done` (`cancelled`).
  - With `interrupt_response: false`, send `response.cancel` first.
  - "Neither that transcript event nor response.output_audio.done means local audio playback has finished."
  
  — [OpenAI realtime-conversations](https://developers.openai.com/api/docs/guides/realtime-conversations.md)
- **OpenAI push-to-talk**:
  - WebSocket key-down: `response.cancel` if the model is generating, stop playback, and send `conversation.item.truncate`. Key-up: `input_audio_buffer.append`, then `commit`, then `response.create`.
  - WebRTC key-down: `input_audio_buffer.clear`, `response.cancel`, and `output_audio_buffer.clear`, which "both stops the audio and truncates the conversation". Key-up: `commit` then `response.create`.
  
  — [OpenAI realtime-conversations](https://developers.openai.com/api/docs/guides/realtime-conversations.md)
- **Gemini**:
  - `realtimeInputConfig.automaticActivityDetection` has `disabled`, `startOfSpeechSensitivity`, `endOfSpeechSensitivity`, `prefixPaddingMs` and `silenceDurationMs` ("recommends 500–800 ms… server default is about 800 ms").
  - Manual mode: set `disabled: true`, then send `activityStart`/`activityEnd`. In this mode the server does no pre-speech buffering, so use client silence of at least 500 ms.
  - Send `audioStreamEnd` after pauses longer than 1 s. "Hybrid VAD" means the client sends `audio_stream_end` at its own end-of-speech to skip the server's silence delay.
  - `activity_handling` is `start_of_activity_interrupts` or `no_interruption`.
  - On interruption, check `serverContent.interrupted`, stop playback and clear the queue.
  
  — [Google AI Studio Live API capabilities](https://aistudio.google.com/docs/live-api/capabilities)
  - In Firebase's quickstart, `content.wasInterrupted` calls `audioController.interrupt()`, which is `playbackNode.stop()`. — [LiveViewModel.swift](https://github.com/firebase/quickstart-ios/blob/main/firebaseai/FirebaseAIExample/Features/Live/ViewModels/LiveViewModel.swift), [AudioPlayer.swift](https://github.com/firebase/quickstart-ios/blob/main/firebaseai/FirebaseAIExample/Shared/Audio/AudioPlayer.swift)
- **Pipecat's layered approach**: a short (200 ms) VAD trigger, then the small Smart Turn audio model, then LLM token tagging. It decides turns "in about 250 ms after a user pauses". Pipecat's default VAD stop is 0.8 s, which the primer advises against using alone. Silero is "the most-used VAD model". — [Voice AI & Voice Agents primer](https://voiceaiandvoiceagents.com/)
- **AEC limitation**: Apple's canceller needs about 200 ms to converge. Before that, the model's own voice leaks into the mic, which is a classic source of self-interruption. — [Apple forums 829784](https://developer.apple.com/forums/thread/829784)
  - The "consistent interruption issues" reported with AVAudioEngine voice processing were self-barge-in. — [OpenAI community thread](https://community.openai.com/t/audio-notes-for-openai-realtime-on-apple-platforms/1108404)

### Inferences
- **Suggested local barge-in gate:**
  - Silero VAD on the echo-cancelled 16 kHz stream.
  - Require at least ~150–250 ms of speech above threshold while the model is speaking before acting.
  - Then stop the player node at once. `AVAudioPlayerNode.stop()` discards scheduled buffers.
  - Compute `audio_end_ms` from the player's rendered sample time minus the item's start sample, not from bytes received.
  - Send cancel and truncate (WebSocket), or `output_audio_buffer.clear` (WebRTC push-to-talk).
- Keep server VAD as the authority for end-of-turn, to avoid double-triggering. Use client VAD to cut playback early, then let the server's `speech_started` (OpenAI) or `interrupted` (Gemini) confirm.
- In push-to-talk mode, disable server VAD (`turn_detection: null` for OpenAI; `automaticActivityDetection.disabled: true` with `activityStart`/`activityEnd` for Gemini). The held Right Option key then provides the turn boundaries exactly.
- Do not use `SpeechDetector` as the end-of-turn detector. It only gates a transcriber and does not report speech segments for general use.

### Gaps
- I did not find a documented Gemini equivalent of OpenAI's `truncate`, so it is unclear how Gemini reconciles the unplayed part of an interrupted turn in its context.
- I found no measured false-barge-in rates for Apple VPIO combined with Silero on Mac speakers.

## Q7. Latency budget for a "live" feel and measured numbers

### Takeaway
Humans expect about 500 ms turn gaps. Production voice agents usually land at 0.8–1.7 s voice-to-voice, and practitioners treat 1.5 s as the upper bound that still feels acceptable. On the Mac the client side should cost about 100 ms in total: roughly 40 ms mic, 20 ms framing, a 40 ms jitter buffer and 15 ms output. The model's response latency dominates everything else. Independent November 2026 measurements put current OpenAI and Gemini live models at about 0.8–1.75 s voice-to-voice. I found no measurements specific to native macOS clients.

### Cited Findings
- The primer says:
  - "A response time of 500ms is typical" in human conversation.
  - "1,500 ms voice-to-voice latency is an important target to aim for."
  - Pipecat demos reached about 500 ms with co-located models.
  - Its example round trip is about 1.2–1.3 s: macOS mic input 40 ms; Opus encoding 21; network 10; packet handling 2; jitter buffer 40; Opus decoding 1; transcription and endpointing 300; LLM time to first byte 650; sentence aggregation 20; TTS time to first byte 120; then the same return path; macOS speaker output 15 ms.
  
  — [Voice AI & Voice Agents primer (June 2026 update)](https://voiceaiandvoiceagents.com/)
- Coval (published Nov 10, 2026; 30-day averages as of Nov 4; measured from call recordings), voice-to-voice:
  - GPT Realtime 2: 1,523–1,755 ms.
  - GPT-Live-1: 1,279–1,755 ms, with a p95 of 2,390 ms.
  - Gemini 3.1 Flash Live: 910–1,375 ms.
  - Gemini 3.8 Live: 813–1,653 ms (1,653 ms with a far-away speakerphone).
  
  — [Coval: GPT Realtime vs Gemini Live](https://www.coval.ai/blog/gpt-realtime-vs-gemini-live)
- Agora (Jul 10, 2026; ChatGPT iOS app on an iPhone 13; artificial mouth; waveform-measured; n=30):
  - GPT-Live takes about 1.1 s to acknowledge and about 1.4 s to yield when interrupted.
  - It adds about 314 ms under 10% packet loss.
  - Its P90 was about 104 ms above its median.
  
  — [Agora: OpenAI didn't publish GPT-Live's latency, so we measured it](https://prod.agora.io/en/blog/openai-didnt-publish-gpt-lives-latency-so-we-measured-it)
- An aggregator reports Speko data (Oct 28, 2026): GPT-Realtime 2.1 task-content p50 of 1,145 ms (first sound p50 1,022 ms) against 1,569 ms for Gemini 3.8 Live. — [gradually.ai comparison](https://www.gradually.ai/en/ai-audio-model-comparison/gpt-realtime-2.1-vs-gemini-3.8-live/) (aggregator, search excerpt; low confidence)
- OpenAI's edge post (May 2026) publishes no latency numbers. — [OpenAI blog](https://openai.com/index/delivering-low-latency-voice-ai-at-scale)

### Inferences
- **Client budget target, mouth to network:** about 40 ms device capture, plus 20 ms frame accumulation, plus under 1 ms IPC, plus about 5 ms resampling and VAD. **Network to ear:** a 40–60 ms jitter buffer plus about 15 ms output.
  - That totals roughly 120–140 ms of client overhead per round trip, so the client should never be the bottleneck.
  - 100 ms send chunks (as in AIProxySwift) and 50 ms device buffers each add avoidable latency.
- **Barge-in "stop" latency** should be measured separately. Target under about 150 ms from user onset to silence of the model's audio: VAD confirmation plus one output buffer.
- **Measuring on a Mac:** record mic and speaker with a loopback interface, or use an external recorder and artificial mouth, following Agora's method. Log `mach_absolute_time` at each hop: capture callback, socket send, first response delta, player schedule, render callback.

### Gaps
- I found no published mouth-to-ear numbers for native macOS clients of the OpenAI or Gemini realtime APIs. All measured data are phone or telephony clients, which helps comparability little.
- I found no figures for WARP's connection-setup savings.

## Q8. Reference implementations (Swift) with links to the relevant files

### Takeaway
The most useful Swift references, in order:
1. **AIProxySwift**: production-maintained, macOS VPIO capture via AudioToolbox, separate 24 kHz player, interruption.
2. **Firebase AI Logic quickstart**: Gemini Live, AVAudioEngine voice processing, interruption. It is iOS-only (AVAudioSession).
3. **m1guelpf/swift-realtime-openai**: OpenAI over WebRTC (LiveKitWebRTC) or WebSocket, macOS 14+. Not updated since October 2025.
4. **LiveKit Swift SDK and its WebRTC fork**: how to drive Apple VPIO, ducking and bypass inside WebRTC.
5. **PallavAg/VoiceModeWebRTCSwift**: a minimal iOS demo with stasel WebRTC, stale since January 2025.

### Cited Findings
- **AIProxySwift** (lzell; 452 stars; pushed 2026-12-20; latest release 0.157.0, 2026-08-28):
  - The platform and headphones selection table. — [AudioController.swift](https://github.com/lzell/AIProxySwift/blob/main/Sources/AIProxy/AudioController.swift)
  - Raw VPIO at 44.1 kHz, 50 ms buffer request, bypass off, AGC off, optional speaker bus for AEC on iOS manual rendering. — [MicrophonePCMSampleVendorAT.swift](https://github.com/lzell/AIProxySwift/blob/main/Sources/AIProxy/MicrophonePCMSampleVendorAT.swift)
  - The AVAudioEngine path with `setVoiceProcessingEnabled(true)` and an `installTap` at sampleRate/20. — [MicrophonePCMSampleVendorAE.swift](https://github.com/lzell/AIProxySwift/blob/main/Sources/AIProxy/MicrophonePCMSampleVendorAE.swift)
  - The 24 kHz `AVAudioPlayerNode` player, `interruptPlayback()`, and the documented init-order bug. — [AudioPCMPlayer.swift](https://github.com/lzell/AIProxySwift/blob/main/Sources/AIProxy/AudioPCMPlayer.swift)
  - The realtime session (`input_audio_buffer.speech_started` handling and other events). — [OpenAI/Realtime/](https://github.com/lzell/AIProxySwift/tree/main/Sources/AIProxy/OpenAI/Realtime)
  
  — repo metadata via GitHub API, 2026-12-21
- **Firebase quickstart-ios, Gemini Live feature**:
  - Voice processing only without headphones; Int16 16 kHz in and 24 kHz out; new engine per start. — [Shared/Audio/AudioController.swift](https://github.com/firebase/quickstart-ios/blob/main/firebaseai/FirebaseAIExample/Shared/Audio/AudioController.swift)
  - `installTap` with 50 ms buffers. — [Microphone.swift](https://github.com/firebase/quickstart-ios/blob/main/firebaseai/FirebaseAIExample/Shared/Audio/Microphone.swift)
  - The converter and `interrupt()` → `playbackNode.stop()`. — [AudioPlayer.swift](https://github.com/firebase/quickstart-ios/blob/main/firebaseai/FirebaseAIExample/Shared/Audio/AudioPlayer.swift)
  - The `wasInterrupted` handling. — [Features/Live/ViewModels/LiveViewModel.swift](https://github.com/firebase/quickstart-ios/blob/main/firebaseai/FirebaseAIExample/Features/Live/ViewModels/LiveViewModel.swift)
  - The SDK transport. — [firebase-ios-sdk AsyncWebSocket.swift](https://github.com/firebase/firebase-ios-sdk/blob/main/FirebaseAI/Sources/Types/Internal/Live/AsyncWebSocket.swift)
- **m1guelpf/swift-realtime-openai** (435 stars, MIT, last push 2025-10-06):
  - The LiveKitWebRTC peer connection, the goog* audio constraints, the `oai-events` channel, and no AVAudioSession on macOS. — [Sources/WebRTC/WebRTCConnector.swift](https://github.com/m1guelpf/swift-realtime-openai/blob/main/Sources/WebRTC/WebRTCConnector.swift)
  - The WebSocket connector. — [Sources/WebSocket/WebSocketConnector.swift](https://github.com/m1guelpf/swift-realtime-openai/blob/main/Sources/WebSocket/WebSocketConnector.swift)
  - The UI-side conversation state. — [Sources/UI/Conversation.swift](https://github.com/m1guelpf/swift-realtime-openai/blob/main/Sources/UI/Conversation.swift)
- **LiveKit**:
  - VPIO, ducking and bypass controls. — [client-sdk-swift AudioManager.swift](https://github.com/livekit/client-sdk-swift/blob/main/Sources/LiveKit/Audio/Manager/AudioManager.swift)
  - The AVAudioEngine audio device with VPIO and macOS paths. — [webrtc-sdk audio_engine_device.h (m150_release)](https://github.com/webrtc-sdk/webrtc/blob/m150_release/modules/audio_device/audio_engine_device.h)
- **PallavAg/VoiceModeWebRTCSwift**: "OpenAI Swift Realtime API with WebRTC", an iOS SwiftUI demo using the WebRTC package (stasel); 104 stars; last push 2025-01-04. — [repo](https://github.com/PallavAg/VoiceModeWebRTCSwift)
- **Pipecat** has an iOS client transport for OpenAI WebRTC. — [Pipecat docs: iOS OpenAI WebRTC transport](https://docs.pipecat.ai/api-reference/client/ios/transports/openai-webrtc.md) (search result only; not inspected)
- An npm package `gpt-realtime` claims to include a native macOS voice companion with a Node.js library and bridge, targeting `gpt-realtime-2.1`. — [gpt-realtime README (jsDelivr)](https://cdn.jsdelivr.net/npm/gpt-realtime@0.4.0/README.md) (search excerpt only; **unverified**, not inspected)

### Inferences
- For the macOS audio core, **AIProxySwift's AT and AE vendors plus its player** are the closest match to a "Swift captures and plays, something else talks to the model" architecture. Its controller already separates the mic stream (an AsyncStream of PCM16) from the transport.
- For a WebRTC-in-Swift variant, start from **swift-realtime-openai's connector**. Then switch on LiveKitWebRTC's platform voice processing, or use the LiveKit SDK directly, so that AEC is Apple VPIO rather than WebRTC's software AEC. Update the WebRTC pin, because the repo has been idle since October 2025.
- No reference project combines a **non-activating accessory panel, a Node parent process, and TCC disclaim**. That integration (Q2, Q3, Q5) is novel work and should be prototyped early on macOS 27.3.

### Gaps
- I did not find an open-source **macOS-first** (as opposed to iOS) realtime-voice Swift app with documented AEC test results.
- I did not inspect the `gpt-realtime` package's macOS companion or the Pipecat iOS transport source.
