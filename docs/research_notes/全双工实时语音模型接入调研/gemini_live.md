# Gemini Live API (Google): state as of December 2026, for a full-duplex voice front-end

> Source dating: every official page below was read on 2026-12-21. Most Google doc pages show no "last updated" date. The model pages say "Latest update: December 2026". On 2026-12-21, `ai.google.dev/gemini-api/docs/*` returned 301 redirects to `aistudio.google.com/docs/*`, which is the canonical docs site now. Facts were pulled with a page-summarizing fetch tool, so check exact field and enum strings against the live pages before writing code. Items marked *(search snippet only)* came from search-result summaries; I did not open those pages.

## 1. Which models support the Live API (exact ids, native-audio vs half-cascade, GA vs preview, dates) and what changed in 2025–2026

### Takeaway
As of 2026-12-21 Google recommends **`gemini-live-1`** for production. It is Stable/GA, released 2026-12-16, turn-based, and supports 70+ languages. **`gemini-live-duplex-1`** is Google's first true full-duplex model. It is "released on v1beta" (press calls it experimental), is optimized for English, and works only through the new Live Interactions API. **`gemini-4-live`** (Stable, 2026-12-02) stays available for existing `BidiGenerateContent` integrations. Every current conversational model is native audio. The "half-cascade" family (native audio in, TTS out) was shut down on 2025-12-09. Model turnover is fast: six conversational Live generations shipped in about 20 months.

### Cited Findings
**Current lineup (Gemini Developer API)**
- The overview lists these models. `gemini-live-1`: Stable (GA), turn-based conversational agents. `gemini-live-duplex-1`: "Released on `v1beta`", full-duplex audio-visual. `gemini-4-live`: Stable (GA), "for existing `BidiGenerateContent` integrations". `gemini-4-live-translate`: Stable (GA), speech-to-speech translation. `gemini-transcribe-live-1`: Stable (GA), streaming STT. — [AI Studio: Live API overview](https://aistudio.google.com/docs/live-api)
- API surfaces per model:
  - Live Interactions API (WebRTC + WebSocket): `gemini-live-1` and `gemini-live-duplex-1`. Duplex requires it.
  - `BidiGenerateContent` (WebSocket only): `gemini-live-1`, `gemini-4-live`, `gemini-4-live-translate`, `gemini-transcribe-live-1`.
  - Third-party partner integrations, Live Translate and Live Transcription need `BidiGenerateContent`.
  - — [AI Studio: Live API overview](https://aistudio.google.com/docs/live-api)
- The `gemini-live-1` model page calls it "Stable" with no versioned or alias ids. Token limits: input 131,072, output 65,536. Input: text, images, audio, video. Output: text (transcripts) and audio. The `gemini-4-live` page calls `gemini-live-1` "the recommended production Live model". — [gemini-live-1 model page](https://aistudio.google.com/docs/models/gemini-live-1); [gemini-4-live model page](https://aistudio.google.com/docs/models/gemini-4-live)
- `gemini-4-live`: Stable. Same 131,072 / 65,536 token limits. "remains available with no announced shutdown date" for existing `BidiGenerateContent` integrations. Batch, Flex and Priority inference are not supported. — [gemini-4-live model page](https://aistudio.google.com/docs/models/gemini-4-live)

**Deprecation table (release → shutdown → replacement)**
- `gemini-live-1`: 2026-12-16, no shutdown announced.
- `gemini-live-duplex-1` (v1beta): 2026-12-16, none announced.
- `gemini-transcribe-live-1`: 2026-12-10, none.
- `gemini-4-live`: 2026-12-02, none.
- `gemini-4-live-translate`: 2026-12-02, none.
- `gemini-3.8-live`: 2026-09-15, none; replacement `gemini-live-1`.
- `gemini-3.8-live-extended-thinking`: 2026-09-15, none; replacement `gemini-live-1`.
- `gemini-3.5-transcribe-live`: Aug 2026, none; replacement `gemini-transcribe-live-1`.
- `gemini-3.5-live-translate-preview`: Jun 2026, none; replacement `gemini-4-live-translate`.
- `gemini-3.1-flash-live-preview`: 2026-03-11, none; replacement `gemini-live-1`.
- `gemini-2.5-flash-native-audio-preview-12-2025`: 2025-12-12, shutdown **2027-03-31** ("earliest possible"); replacement `gemini-live-1`.
- `gemini-live-2.5-flash-preview`: 2025-06-17, shut down 2025-12-09.
- `gemini-2.0-flash-live-001`: 2025-04-09, shut down 2025-12-09.
- — [AI Studio: Deprecations](https://aistudio.google.com/docs/deprecations)

**Changelog timeline**
- 2025-04-09: `gemini-2.0-flash-live-001` public preview, billing enabled.
- 2025-05-20: `gemini-2.5-flash-preview-native-audio-dialog` and `gemini-2.5-flash-exp-native-audio-thinking-dialog` released. Asynchronous function calls added to the Live API.
- 2025-09-23: `gemini-2.5-flash-native-audio-preview-09-2025`.
- 2025-10-20: the two May native-audio dialog previews shut down. Shutdown announced for `gemini-2.0-flash-live-001` and `gemini-live-2.5-flash-preview`, effective 2025-12-09.
- 2025-12-12: `gemini-2.5-flash-native-audio-preview-12-2025`.
- 2026-03-26: `gemini-3.1-flash-live-preview`.
- 2026-08-26: `gemini-3.5-transcribe-live` GA.
- 2026-09-15: `gemini-3.8-live` and `-extended-thinking` GA.
- 2026-12-02: `gemini-4-live` and `gemini-4-live-translate`.
- 2026-12-10: `gemini-transcribe-live-1`.
- 2026-12-16: `gemini-live-1` GA, `gemini-live-duplex-1` on v1beta, and the Live Interactions API with WebRTC/WebSocket and interaction-scoped ephemeral `auth_tokens`.
- 2026-12-15 (not voice): Lyria RealTime / `BidiGenerateMusic` shut down.
- — [AI Studio: Changelog](https://aistudio.google.com/docs/changelog)
- Date conflict: the changelog gives 2026-03-26 for `gemini-3.1-flash-live-preview`, but the deprecations table gives 2026-03-11. — [Changelog](https://aistudio.google.com/docs/changelog); [Deprecations](https://aistudio.google.com/docs/deprecations)

**Model lineage and status claims**
- Announced 2026-12-16 by Slav Petrov and Tara Sainath. Gemini Live 1 and Live Duplex 1 "share a foundation upgraded from the Gemini 4 Live model". Gemini Live 1 is also rolling out in the Gemini mobile app. The post gives no GA/preview labels and does not mention Vertex AI. — [Google blog, 2026-12-16](https://blog.google/innovation-and-ai/models-and-research/gemini-models/gemini-live-duplex-1/)
- Model card: Gemini Live 1 is "primarily based on Gemini 3 Pro, with extended capabilities from Gemini 4 Hydrogen". Context up to 128K, output up to 64K. Knowledge cutoff January 2025. Known limitations include "occasional slowness or timeout issues". — [DeepMind model card, published 2026-12-16](https://deepmind.google/models/model-cards/gemini-live-1)
- Status conflicts:
  - Docs label `gemini-4-live` Stable (GA). The Batch (2026-12-18) says developers can use "a preview" in AI Studio / Live API. — [Live API overview](https://aistudio.google.com/docs/live-api); contradicted by [The Batch](https://www.deeplearning.ai/the-batch/google-drops-the-awkward-silence/)
  - Duplex is "released on v1beta" in the docs. Artificial Analysis and press call it experimental. — [Live API overview](https://aistudio.google.com/docs/live-api); [search summary of press coverage](https://9to5google.com/2026/12/16/gemini-live-duplex-1/) *(search snippet only)*

**Google Cloud side (formerly Vertex AI)**
- The Live API overview on Google Cloud lists:
  - `gemini-3.8-live`: GA, "Recommended". Native audio, transcription, VAD, affective dialog, proactive audio, tool use, live avatar.
  - `gemini-live-2.5-flash-native-audio`: GA, "Recommended".
  - `gemini-transcribe-live-1`: GA.
  - `gemini-3.5-transcribe-live`: GA.
  - `gemini-robotics-er-2-streaming-preview`: Preview.
  - `gemini-live-1`, `gemini-4-live` and duplex are not listed.
  - — [Google Cloud: Gemini Live API overview](https://docs.cloud.google.com/vertex-ai/generative-ai/docs/live-api)
- Firebase calls the Cloud backend "Agent Platform Gemini API (formerly Vertex AI)". Cloud Live API docs now also live under `docs.cloud.google.com/gemini-enterprise-agent-platform/...`. — [Firebase AI Logic: Live API](https://firebase.google.com/docs/ai-logic/live-api); [Cloud troubleshooting page](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/live-api/troubleshooting)

### Inferences
- Default choice for a new build in Dec 2026: `gemini-live-1`. Use `gemini-live-duplex-1` only as an experimental English-only option. `gemini-4-live` adds nothing a new integration needs; `gemini-live-1` also covers `BidiGenerateContent` and proactive video.
- "Half-cascade vs native audio" no longer matters on the Developer API. Every remaining conversational Live model is native audio.
- Preview Live models have had roughly 2–4 months between shutdown announcement and shutdown (e.g. announced 2025-10-20, shut down 2025-12-09). Keep the model id and the API surface (Bidi vs Interactions) as configuration.

### Gaps
- `gemini-2.5-flash-native-audio-preview-09-2025` is not in the deprecations table. Its current status is unknown.
- I could not confirm whether `gemini-live-1` or `gemini-4-live` is available on Google Cloud (Vertex/Agent Platform). The Cloud overview lists only `gemini-3.8-live` and `gemini-live-2.5-flash-native-audio` for conversation. The duplex guide says Vertex AI is not supported for duplex.
- An Aug-2026 forum post used `gemini-2.5-flash-native-audio-latest`. I did not verify whether that alias still resolves.

## 2. Protocol: WebSocket (BidiGenerateContent) session, auth, messages, resumption, compression, GoAway; WebRTC; Developer API vs Vertex

### Takeaway
There are two surfaces now.
- **Classic Live API (`BidiGenerateContent`):** WebSocket only, JSON frames. The flow is `setup` → `setupComplete` → `realtimeInput` / `clientContent` / `toolResponse`. Server frames are `serverContent`, `toolCall`, `toolCallCancellation`, `goAway`, `sessionResumptionUpdate`, `usageMetadata` and `voiceActivity`. Auth is an API key, or an ephemeral token used on `BidiGenerateContentConstrained`.
- **Live Interactions API (new 2026-12-16):** create an interaction over REST, then attach over WebSocket (`/v1beta/interactions/live`) or native WebRTC (`:webrtc` SDP offer/answer plus an `"events"` DataChannel). Auth tokens are scoped to the interaction. Duplex requires this surface.

Google Cloud offers WebSocket only. WebRTC there comes only through partners.

### Cited Findings
**BidiGenerateContent endpoint and auth**
- URL: `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent`. The API key goes in the `?key=` query parameter.
- For ephemeral tokens, connect to `...v1beta.GenerativeService.BidiGenerateContentConstrained` and pass `access_token` as a query parameter.
- Close cleanly with code 1000.
- — [AI Studio: WebSocket tutorial](https://aistudio.google.com/docs/live-api/get-started-websocket)
- An ephemeral token can also go in an HTTP `Authorization` header with the `Token ` scheme. API version is `v1beta`. — [AI Studio: API reference, Live](https://aistudio.google.com/api-reference/live); [Ephemeral tokens](https://aistudio.google.com/docs/live-api/ephemeral-tokens)
- Setup example: `{"setup":{"model":"models/gemini-live-1","generationConfig":{"responseModalities":["AUDIO"]},"outputAudioTranscription":{},"systemInstruction":{"parts":[{"text":"..."}]}}}`. Wait for `setupComplete` before sending anything else. — [WebSocket tutorial](https://aistudio.google.com/docs/live-api/get-started-websocket)

**Client messages**
- `BidiGenerateContentSetup` (first message only). Fields: `model` (required), `generationConfig`, `systemInstruction`, `tools`, `realtimeInputConfig`, `sessionResumption`, `contextWindowCompression`, `inputAudioTranscription`, `outputAudioTranscription`, `proactivity`, `historyConfig`, `labels`.
- `clientContent`: `turns`, `turnComplete`. Appends to history, and **interrupts current generation**.
- `realtimeInput`: `audio`, `video`, `text`, `activityStart`, `activityEnd`, `audioStreamEnd`, `mediaResolution`. `mediaChunks` is deprecated.
- `toolResponse`: `functionResponses`, matched by `id`.
- — [API reference](https://aistudio.google.com/api-reference/live)

**Server messages**
- `setupComplete`.
- `serverContent` with `modelTurn`, `generationComplete`, `turnComplete`, `interrupted`, `inputTranscription`, `interimInputTranscription`, `outputTranscription`, `waitingForInput`, `interactionStatus` (`IN_PROGRESS`/`IDLE`), `groundingMetadata`, `urlContextMetadata`.
- `toolCall` (`functionCalls`); `toolCallCancellation` (`ids`).
- `goAway` (`timeLeft`).
- `sessionResumptionUpdate` (`newHandle`, `resumable`).
- `usageMetadata`.
- `voiceActivity` (`type`, `audioOffset`).
- — [API reference](https://aistudio.google.com/api-reference/live)

**Close codes and timeouts**
- `1008`: no client messages for 120 s after setup. Logged as `409 ABORTED`, no `GoAway`. WebSocket ping/pong does **not** reset the timer.
- `1011`: session maximum duration exceeded, rate/quota limits, or transient server errors.
- — [API reference](https://aistudio.google.com/api-reference/live); [Session management](https://aistudio.google.com/docs/live-api/session-management)

**Context window compression and session resumption**
- Compression: `contextWindowCompression.slidingWindow` with `triggerTokens` (default 80% of the model's context limit) and `targetTokens` (default trigger/2). In the JS SDK: `contextWindowCompression: { slidingWindow: {} }`. — [API reference](https://aistudio.google.com/api-reference/live); [Session management](https://aistudio.google.com/docs/live-api/session-management)
- Resumption: set `sessionResumption` in setup. Store `newHandle` from `sessionResumptionUpdate` when `resumable` is true. Pass it as `SessionResumptionConfig.handle` on reconnect.
  - Handles on `gemini-4-live` and earlier models are valid 2 h after the session ends.
  - `gemini-live-1` keeps in-memory state up to 24 h, evicts it 1 h after the last client disconnects, and loses it on host restart.
  - `session_resumption.transparent = true` is rejected on `gemini-live-1`.
  - `system_instruction` and `tools` can be updated mid-session on `gemini-live-1` and `gemini-4-live`.
  - — [Session management](https://aistudio.google.com/docs/live-api/session-management)
- Google Cloud best-practice resumption pattern: `SessionResumptionConfig(transparent=True)`, number client messages from 1, and prune using `last_consumed_client_message_index`. (This page targets `gemini-3.8-live`.) — [Cloud best practices](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/live-api/best-practices)
- `GoAway` arrives before planned disconnects. Connection lifetime is about 60 min on `gemini-live-1` and `gemini-4-live` (GoAway at about 57 min) and about 10 min on earlier models. — [Session management](https://aistudio.google.com/docs/live-api/session-management); [Ephemeral tokens](https://aistudio.google.com/docs/live-api/ephemeral-tokens)

**Ephemeral tokens (BidiGenerateContent)**
- Create with `POST https://generativelanguage.googleapis.com/v1beta/auth_tokens` (`x-goog-api-key` header). SDK: `client.auth_tokens.create(...)` / `client.authTokens.create(...)`.
- Fields: `uses` (1 = a single session), `expireTime` (default 30 min), `newSessionExpireTime` (default 1 min), and `liveConnectConstraints` (REST: `bidiGenerateContentSetup`) to lock model and config. Lock more fields with `lock_additional_fields`.
- v1beta only. You can reconnect (resume) with the same token even when `uses: 1`.
- Works with `gemini-live-1`, `gemini-4-live`, `gemini-4-live-translate`, `gemini-transcribe-live-1`.
- — [Ephemeral tokens](https://aistudio.google.com/docs/live-api/ephemeral-tokens)

**Live Interactions API (2026-12-16)**
- REST:
  - `POST /v1beta/interactions` (API key). Body: `model`, `store` (must be `false`), `system_instruction`, `tools`, `generation_config` (`thinking_level`, `speech_config`, `audio_config`), `input`, `input_mode: "silent"` for history seeding.
  - `POST /v1beta/interactions/{id}/auth_tokens`: returns `auth_token` and `expires_at`. Default TTL 30 min, **max 20 h**. Reusable for that interaction.
  - `DELETE .../auth_tokens/{token}`: revoke.
  - — [Live Interactions guide](https://aistudio.google.com/docs/live-api/live-interactions)
- WebSocket: `wss://generativelanguage.googleapis.com/v1beta/interactions/live`. Auth with the `x-goog-api-key` header (server) or `?auth_token=` (browser).
- WebRTC: `POST /v1beta/interactions/{id}:webrtc`, body `{"offer_sdp":...}`, response `{"answer_sdp":...}`. Media travels as RTP tracks (Opus audio), JSON events on the `"events"` DataChannel.
- — [Live Interactions guide](https://aistudio.google.com/docs/live-api/live-interactions)
- Client events: `interaction.create`, `interaction.connect`, `interaction.update` (rejected on `auth_tokens` sessions), `interaction.complete`, `interaction.cancel`, `interaction.disconnect`, `input` (gemini-live-1 only), `input.audio.append`, `input.audio.activity_start`, `input.audio.activity_end`, `input.audio.stop` (WebSocket only), `input.video.append`, `function_result`.
- Server events: `interaction.created`, `interaction.connected`, `interaction.status_update`, `interaction.requires_reconnection`, `interaction.completed`, `interaction.cancelled`, `output.audio.start`/`append`/`stop`, `output.transcript.start`/`delta`/`stop`, `output.interrupted` (gemini-live-1 only), `function_call`, `step.start`/`delta`/`stop`, `usage_update` (token-billed models only), `error`.
- Transport and state rules: one attached transport per `interaction.id`; reconnect to the same id after `interaction.requires_reconnection`.
- — [Live Interactions guide](https://aistudio.google.com/docs/live-api/live-interactions)
- `gemini-live-1` limits on these surfaces:
  - On `BidiGenerateContent`, `setup.history_config` and `role:"model"` turns are not supported.
  - Media must be inline base64; File API URIs are not supported.
  - On Live Interactions there is no `previous_interaction_id` chaining.
  - — [gemini-live-1 model page](https://aistudio.google.com/docs/models/gemini-live-1)

**WebRTC and partners**
- Native WebRTC exists only on Live Interactions. Listed partners: LiveKit, Pipecat by Daily, Agora, Stream Agents, Vercel, Fishjam (Software Mansion), Voximplant, Firebase AI SDK. They connect via `BidiGenerateContent` (gemini-live-1, gemini-4-live) and "do not yet support" duplex or Live Interactions. — [Live API overview](https://aistudio.google.com/docs/live-api)
- Conflict: Vercel's AI Gateway announced `google/gemini-live-duplex-1` on 2026-12-16 through `gateway.experimental_realtime(...)`. — [Vercel changelog](https://vercel.com/changelog/gemini-live-1-and-gemini-live-duplex-1-now-available-on-ai-gateway)
- Google Cloud: the protocol is a "Stateful WebSocket connection (WSS)". There is no native WebRTC. Daily, LiveKit, Twilio and Voximplant integrate over WebRTC. The Cloud overview lists 30 HD voices and 24 languages. — [Google Cloud: Live API overview](https://docs.cloud.google.com/vertex-ai/generative-ai/docs/live-api)

### Inferences
- With a local Node host process, the simplest path is a server-to-server WebSocket using the API key. Ephemeral tokens (`uses:1`, short `expireTime`, locked setup) matter only if a web view or a native client connects to Google directly.
- Build against `BidiGenerateContent` + `gemini-live-1` first: it has the mature partner ecosystem, resumption handles, mid-session tool updates and manual VAD. Add Live Interactions/WebRTC later if duplex becomes viable for the target languages.
- `clientContent` interrupts the model's current generation. Don't use it to push asynchronous planner progress while the model is speaking; use non-blocking tool responses (§5).

### Gaps
- Google Cloud (Vertex/Agent Platform) Live endpoint URL and auth for Dec 2026 were **not verified**. The 2025-era pattern from my training memory, unconfirmed now: `wss://{LOCATION}-aiplatform.googleapis.com/ws/google.cloud.aiplatform.v1.LlmBidiService/BidiGenerateContent`, an OAuth bearer token, and model path `projects/{P}/locations/{L}/publishers/google/models/{M}`.
- The maximum `expireTime` for `/v1beta/auth_tokens` (Bidi) is not stated on the pages read. The interaction tokens' 20-h max is documented.
- No Google-documented native Swift/iOS/macOS WebRTC client for `:webrtc` was found.

## 3. Is it truly full duplex? VAD (auto/manual), interruption/barge-in, proactive audio, affective dialog, turn coverage

### Takeaway
Only **`gemini-live-duplex-1`** is truly full duplex. It listens and speaks on one timeline, accepts backchannels, yields on barge-in and can chime in. It has no VAD knobs; backchannel and interruption are steered with strings in the system instruction. `gemini-live-1` and `gemini-4-live` are turn-based "VAD + barge-in" models. Their transport is bidirectional streaming, and the user can interrupt (`START_OF_ACTIVITY_INTERRUPTS` → `serverContent.interrupted`), but the model does not overlap or backchannel. Proactive audio is always on for `gemini-live-1`, `gemini-4-live` and 3.8. Affective dialog survives only on 2.5 Flash native audio.

### Cited Findings
**VAD and turn handling (BidiGenerateContent)**
- Automatic VAD (`realtimeInputConfig.automaticActivityDetection`) fields:
  - `disabled` (default false)
  - `startOfSpeechSensitivity` (`START_SENSITIVITY_HIGH`/`LOW`)
  - `endOfSpeechSensitivity` (`END_SENSITIVITY_HIGH`/`LOW`)
  - `prefixPaddingMs`
  - `silenceDurationMs`: recommended 500–800 ms; the server default is about 800 ms.
  - — [Capabilities](https://aistudio.google.com/docs/live-api/capabilities); [API reference](https://aistudio.google.com/api-reference/live)
- Manual VAD: set `disabled: true` and send `activityStart`/`activityEnd`. Hybrid: keep auto VAD on and send `audioStreamEnd: true` when client VAD detects the end of speech or after a pause longer than 1 s. — [Capabilities](https://aistudio.google.com/docs/live-api/capabilities)
- `ActivityHandling`: `START_OF_ACTIVITY_INTERRUPTS` / `NO_INTERRUPTION`. On Live Interactions the values are `start_of_activity_interrupts` / `no_interruption`. — [API reference](https://aistudio.google.com/api-reference/live); [Capabilities](https://aistudio.google.com/docs/live-api/capabilities)
- `turnCoverage` values: `TURN_INCLUDES_ONLY_ACTIVITY`, `TURN_INCLUDES_ALL_INPUT`, `TURN_INCLUDES_AUDIO_ACTIVITY_AND_ALL_VIDEO`. The last is the default on most models; 2.5 Flash Live defaults to `TURN_INCLUDES_ONLY_ACTIVITY`. — [Capabilities](https://aistudio.google.com/docs/live-api/capabilities); [API reference](https://aistudio.google.com/api-reference/live)

**Interruption signals**
- On interruption, `server_content.interrupted` is true. Stop and clear queued playback.
- On Bidi, `gemini-live-1` and `gemini-4-live` also emit `turn_complete` and `interaction_status` (`IN_PROGRESS`/`IDLE`).
- On Live Interactions, handle `output.audio.stop`, `output.interrupted` and `interaction.status_update`.
- For `gemini-live-1`, custom VAD is supported on WebSocket but **rejected on WebRTC**.
- — [Capabilities](https://aistudio.google.com/docs/live-api/capabilities)
- Interruption fails if audio is sent in the wrong chunk size. Send 20–40 ms chunks, or no interrupt signal is sent. Flush the playback buffer immediately on interrupt. `explicit_vad_signal=True` returns VAD events. — [Cloud troubleshooting](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/live-api/troubleshooting); [Cloud best practices](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/live-api/best-practices)

**Full-duplex model (`gemini-live-duplex-1`)**
- Reads 200 ms audio frames and 1 FPS video while generating 24 kHz speech. A background reasoning model runs tools and Search "without dead air". The user can backchannel without interrupting and barge in to make the model yield. — [Duplex guide](https://aistudio.google.com/docs/live-api/duplex)
- Turn-taking is fully automatic. `vad_mode: "manual"`, custom VAD knobs and `output.interrupted` are not supported. Configurable VAD sensitivity "isn't supported yet". — [Duplex guide](https://aistudio.google.com/docs/live-api/duplex)
- Steering via strings appended to `system_instruction`:
  - Backchannel (BC) `LOW`/`HIGH` and Interruption (INT) `LOW`/`HIGH`, BC first.
  - Set at session start only; "soft steering, not strict gates".
  - Presets: warm listener, live coach, quiet listener, balanced.
  - Barge-in works by voice only.
  - — [Duplex guide](https://aistudio.google.com/docs/live-api/duplex)
- Google reports 88.4% average on Full-Duplex-Bench v1.5 (user interruption, listener cues, background speech, side conversations). This is vendor-reported. — [Google blog](https://blog.google/innovation-and-ai/models-and-research/gemini-models/gemini-live-duplex-1/)
- Duplex warnings:
  - Without AEC, model playback can be transcribed as user speech. Use WebRTC with `echoCancellation: true`, hardware/OS AEC, or headphones.
  - Heavy ambient noise causes false barge-ins.
  - Not intended for always-on use.
  - — [Duplex guide](https://aistudio.google.com/docs/live-api/duplex)

**Proactivity and affective dialog**
- Proactive audio: `proactivity: { proactiveAudio: true }`. Permanently enabled on `gemini-live-1`, `gemini-4-live` and the 3.8 models; setting `false` returns an error. Configurable on 2.5 Flash Live. Not supported on 3.1 Flash Live Preview. — [Capabilities](https://aistudio.google.com/docs/live-api/capabilities)
- Proactive video: `proactiveVideo: true`, on `gemini-live-1` and `gemini-4-live` over Bidi, off by default. Requires proactive audio and `turn_coverage` set to `..._AND_ALL_VIDEO` or `TURN_INCLUDES_ALL_INPUT`. — [Capabilities](https://aistudio.google.com/docs/live-api/capabilities). The Batch describes it as in preview; it can interrupt with voice when a camera or screen scene changes. — [The Batch](https://www.deeplearning.ai/the-batch/google-drops-the-awkward-silence/)
- Affective dialog (`enableAffectiveDialog`, v1beta) is supported on Gemini 2.5 Flash Live only; omit it on other models. — [Capabilities](https://aistudio.google.com/docs/live-api/capabilities)

### Inferences
- Push-to-talk capsule UIs map cleanly to manual VAD: `activityStart` on press, `activityEnd` on release. Over WebRTC this is rejected for `gemini-live-1`, so use WebSocket for push-to-talk. Open-mic barge-in needs AEC on Mac speakers. macOS's voice-processing audio unit (e.g. AVAudioEngine voice processing) is the obvious native option; this is not Google guidance.
- If the product requirement is truly "full duplex" (backchannels, the model talking over the user), only duplex delivers it, and it is English-optimized and v1beta. For Mandarin users, turn-based `gemini-live-1` with barge-in is the realistic option in Dec 2026.
- Proactive audio being always on means the model decides when to speak. Test whether it stays silent on side conversations or TV audio.

### Gaps
- The Dec 2026 docs I read do not define the exact semantics of "proactive audio". Older 2025 docs described it as the model ignoring irrelevant input; that is unverified for current models.
- No numeric description of HIGH vs LOW start/end sensitivity.

## 4. Audio formats, transcription, voices, language support (Mandarin, mixed Chinese/English)

### Takeaway
Input is 16-bit little-endian PCM at 16 kHz (`audio/pcm;rate=16000`; other rates are resampled if declared). Output is 16-bit PCM at 24 kHz. Live Interactions also accepts WebRTC Opus. Input and output transcription are free-form config flags, with a custom vocabulary of up to 1,000 terms. `gemini-live-1` and `gemini-4-live` list 2,000+ preset voices and 70+ languages, including Chinese as `zh-Hans` and `zh-Hant`, and the docs say native audio models code-switch naturally. Duplex is English-optimized with about 30 voices. I found no independent Mandarin quality evaluation.

### Cited Findings
**Formats**
- Input MIME `audio/pcm;rate=16000`: raw little-endian 16-bit PCM. Other rates are accepted if the MIME type states them; the API resamples. Output is 24 kHz. — [Capabilities](https://aistudio.google.com/docs/live-api/capabilities)
- Per surface:
  - Bidi: 16 kHz in ("8 kHz telephony supported"), 24 kHz out.
  - Live Interactions: WebRTC Opus RTP, or 16 kHz / 24 kHz PCM.
  - — [Live API overview](https://aistudio.google.com/docs/live-api)
- Duplex over WebSocket needs an unbroken 16 kHz mono stream with zero-PCM keepalive chunks every 100–500 ms (example: 3,200 zero bytes every 100 ms). 8 kHz and mu-law are not supported. — [Duplex guide](https://aistudio.google.com/docs/live-api/duplex)
- Resample 44.1/48 kHz mic audio to 16 kHz and send 20–40 ms chunks. — [Cloud best practices](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/live-api/best-practices)

**Transcription**
- Enable with `outputAudioTranscription: {}` and `inputAudioTranscription: {}`. Read `server_content.output_transcription.text` / `input_transcription.text`. `customVocabulary` takes up to 1,000 terms, best with ≤100. — [Capabilities](https://aistudio.google.com/docs/live-api/capabilities)
- `interimInputTranscription` exists on Bidi. Live Interactions transcript deltas carry `transcription_type` (`"interim"`). — [API reference](https://aistudio.google.com/api-reference/live); [Duplex guide](https://aistudio.google.com/docs/live-api/duplex)
- Cloud guidance: set `language_codes` (BCP-47) in `AudioTranscriptionConfig`. Enabling transcription adds tokens. Vocabulary in the system instruction doesn't help transcription. — [Cloud best practices](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/live-api/best-practices)

**Voices**
- Set via `speech_config.voice_config.prebuilt_voice_config.voice_name`, e.g. `"Kore"`. `voice_config.voice` also accepts replicated `voice_...` and stateless `voicekey_...` ids. The default voice is Zephyr.
- `language_code` (BCP-47) works on `gemini-live-1`, `gemini-4-live` and the 3.8 models; it defaults to `en-US`.
- List voices with `GET /v1beta/voices?type=prebuilt`.
- Voice counts: 2,000+ on `gemini-live-1` and `gemini-4-live`; about 30 on duplex (default `Fola`), 3.8, 3.1 and 2.5.
- Custom voice replication requires Tier 3, on `gemini-live-1` and `gemini-4-live`. Designed voices are not supported.
- — [Capabilities](https://aistudio.google.com/docs/live-api/capabilities); [gemini-4-live page](https://aistudio.google.com/docs/models/gemini-4-live)
- Conflict: the Google blog says Duplex 1 "also 2000+ voices". The duplex docs say about 30 preset voices with default `Fola`. — [Google blog](https://blog.google/innovation-and-ai/models-and-research/gemini-models/gemini-live-duplex-1/); contradicted by [Capabilities](https://aistudio.google.com/docs/live-api/capabilities)
- Voice replication requires a consent statement from the person whose voice is copied. All output carries a SynthID watermark. — [The Batch](https://www.deeplearning.ai/the-batch/google-drops-the-awkward-silence/); [Duplex guide](https://aistudio.google.com/docs/live-api/duplex)

**Languages**
- "70+ languages" (99 entries including regional variants). Chinese is listed as **Chinese (Simplified) `zh-Hans`** and **Chinese (Traditional) `zh-Hant`**; `cmn-CN` and `zh` do not appear. "Native audio output models can switch between languages naturally during conversation." Output languages can be restricted in system instructions. — [Capabilities](https://aistudio.google.com/docs/live-api/capabilities)
- Duplex is "optimized for English … other languages may vary". Vercel's gateway page says Duplex 1 "supports English only". — [Duplex model page](https://aistudio.google.com/docs/models/gemini-live-duplex-1); [Vercel changelog](https://vercel.com/changelog/gemini-live-1-and-gemini-live-duplex-1-now-available-on-ai-gateway)
- `gemini-transcribe-live-1` covers 88 languages with a 1,000-term vocabulary. — [Live API overview](https://aistudio.google.com/docs/live-api)
- Google Cloud overview: 24 languages, 30 HD voices for its model set. — [Google Cloud overview](https://docs.cloud.google.com/vertex-ai/generative-ai/docs/live-api)

**Known speech issues (Cloud troubleshooting)**
- "Unexpected language switch": set `language_code` and state the language in the system instruction.
- Speech accelerates in turns over 60 s: keep segments under 100 words or about 50 s of audio.
- Digit sequences are repeated incorrectly.
- A rare voice change lasts one turn.
- — [Cloud troubleshooting](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/live-api/troubleshooting)
- Asking the model to speak faster or slower is unreliable on `gemini-3.8-live`. Google suggests a tempo-adjusted reference voice via `replicated_voice_config` instead. — [Cloud best practices](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/live-api/best-practices)

### Inferences
- For Chinese-speaking users, `gemini-live-1` is the only current conversational Live model with documented Chinese support plus a `language_code` control. Duplex should not be the primary engine for Mandarin in Dec 2026.
- For mixed Chinese/English (English app and menu names inside Mandarin sentences), rely on native code-switching. Try `language_code: zh-Hans` for the voice, add English product and app names to `customVocabulary` for input transcription, and test whether the language pin suppresses English pronunciation. Google publishes no guidance on this.

### Gaps
- I found no independent Mandarin WER/MOS or naturalness evaluation for any 2026 Live model, and no forum threads specifically about Mandarin quality. The search turned up only English-context voice bugs.
- Not verified whether speech `language_code` accepts `zh-CN`/`cmn-CN` in addition to `zh-Hans`.

## 5. Function calling in Live sessions: declarations, BLOCKING vs NON_BLOCKING, response scheduling, built-in tools, combinations

### Takeaway
Function declarations go in `tools` at setup. On `gemini-live-1`, `gemini-4-live` and 3.8 Live, calls are **NON_BLOCKING by default**: the model keeps talking while your code runs. Responses can be scheduled `INTERRUPT`, `WHEN_IDLE` or `SILENT`. With thinking at LOW/MEDIUM/HIGH, only NON_BLOCKING is allowed and scheduling is disabled. Google Search is the only built-in tool on current Live models; code execution, URL context and Maps are not supported. Search can be combined with function declarations. The client must handle tool responses itself; there is no automatic function calling.

### Cited Findings
**Declarations and responses**
- `tools: [{function_declarations:[...]}]`, each with `name` and optional `behavior`, `description`, `parameters`. Search is `{google_search:{}}` / `{googleSearch:{}}`. "Unlike the `generateContent` API, the Live API doesn't support automatic tool response handling." — [Live tools guide](https://aistudio.google.com/docs/live-api/tools)
- Behavior rules:
  - `NON_BLOCKING` is the default on `gemini-live-1`, `gemini-4-live` and `gemini-3.8-live`.
  - `BLOCKING` works in default/`MINIMAL` thinking on `gemini-live-1` and `gemini-4-live`, and on `gemini-3.8-live`.
  - `LOW`/`MEDIUM`/`HIGH` thinking allows only `NON_BLOCKING`, with no scheduling.
  - — [Live tools guide](https://aistudio.google.com/docs/live-api/tools); [gemini-4-live page](https://aistudio.google.com/docs/models/gemini-4-live) (adds that deep-thinking mode needs `server_content.interaction_status` tracking)
- Scheduling semantics: `INTERRUPT` stops and reports immediately; `WHEN_IDLE` waits until the current task is done; `SILENT` absorbs the result for later. — [Live tools guide](https://aistudio.google.com/docs/live-api/tools)
- Sending results: Python `session.send_tool_response(function_responses=[FunctionResponse(id, name, response, scheduling)])`; JS `session.sendToolResponse({functionResponses})`. Calls arrive as `toolCall.functionCalls`. — [Live tools guide](https://aistudio.google.com/docs/live-api/tools)
- `tool_call_cancellation` is emitted on interruption **only** for `BLOCKING` functions on `gemini-live-1` over Bidi in MINIMAL mode. It is never emitted for `NON_BLOCKING` calls or in LOW/MEDIUM/HIGH. — [Live tools guide](https://aistudio.google.com/docs/live-api/tools)

**Per-model support**
- `gemini-live-1` and `gemini-4-live`: sync and async (async only at LOW–HIGH).
- `gemini-live-duplex-1`: async only.
- `gemini-3.8-live`: sync and async.
- `3.8-extended-thinking`: async only.
- `gemini-3.1-flash-live-preview`: sync only.
- 2.5 Flash Live preview: sync and async.
- Search: yes on all. Maps, code execution, URL context: no on all.
- — [Live tools guide](https://aistudio.google.com/docs/live-api/tools); also listed as unsupported on the [gemini-live-1 page](https://aistudio.google.com/docs/models/gemini-live-1) and [gemini-4-live page](https://aistudio.google.com/docs/models/gemini-4-live)

**Combinations and mid-session updates**
- Search and function declarations can share one `tools` list. No other combinations are documented. — [Live tools guide](https://aistudio.google.com/docs/live-api/tools)
- Mid-session updates:
  - `gemini-4-live` has "mid-session instruction and tool updates via `send_context_update`".
  - On Live Interactions, `interaction.update` works only on API-key sessions and is rejected on `auth_tokens` sessions.
  - — [gemini-4-live page](https://aistudio.google.com/docs/models/gemini-4-live); [Live Interactions guide](https://aistudio.google.com/docs/live-api/live-interactions)

**Duplex tool behavior**
- Tools run asynchronously in a background reasoning model while the voice keeps talking. Keep client tools under about 15–20 s with concise schemas. Slow tools cause "repeated filler speech or premature claims of results". Verify state changes against `function_call` events, not spoken confirmations.
- Tools keep running through barge-in, and there is **no server-side cancellation**.
- `interaction.update` rejects `system_instruction` and `google_search` changes.
- — [Duplex guide](https://aistudio.google.com/docs/live-api/duplex)

**Benchmarks and design guidance**
- Tool-use benchmarks (vendor-reported): Tau-Bench 3.0 Voice, `gemini-live-1` 88.0% vs 79.2% for the previous model. Tau Voice v2, `gemini-4-live` 79.6% (4th of 7 charted). — [Google blog](https://blog.google/innovation-and-ai/models-and-research/gemini-models/gemini-live-duplex-1/); [The Batch](https://www.deeplearning.ai/the-batch/google-drops-the-awkward-silence/)
- Cloud design guidance:
  - Give each tool explicit when/when-not invocation conditions.
  - "The model performs best when each step involves a single function call."
  - Use prompt chaining with a "get next prompt" tool.
  - — [Cloud best practices](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/live-api/best-practices)
- Search grounding costs 5,000 free requests a month (shared across Gemini 3+), then $14 per 1,000, capped at 1,500/day. — [Pricing](https://aistudio.google.com/docs/pricing)

### Inferences
- Pattern for handing intents to a separate action planner on `gemini-live-1` at MINIMAL thinking:
  1. Declare e.g. `submit_intent(intent, slots, confirmation_needed)` as `NON_BLOCKING`.
  2. Ack quickly with a `SILENT` response.
  3. Post the planner outcome later as a `WHEN_IDLE` response (or `INTERRUPT` for errors and confirmations).
- At LOW–HIGH thinking, scheduling disappears; track `interaction_status` instead.
- No cancellation arrives for non-blocking calls. Expose your own `cancel_task` / `get_task_status` functions and have the planner check them.
- Duplex conflicts with long desktop actions (more than 20 s). Return an immediate "accepted" result and let the model poll status, or keep long tasks on `gemini-live-1`. Duplex accepts no mid-session text turns, so tool results are the only channel back into it.

### Gaps
- No documented limits on the number of declarations, schema size, or parallel function calls per `toolCall` in Live.
- No published accuracy figures for function-call argument extraction in Mandarin.

## 6. Video / screen input: formats, frame rate, resolution, token cost, desktop-screen understanding

### Takeaway
Video is a stream of individual JPEG/PNG frames at **at most 1 FPS** (`realtimeInput.video`). Per-frame tokens are set by `mediaResolution`. The duplex guide gives concrete sizes: camera 640×360, screen share up to 1280 px on the longest edge at JPEG quality 0.8, faster frames silently dropped. Google itself notes that the fixed resolution limits fine text. Without compression, audio+video sessions on Bidi are capped at **2 minutes**. Live video is fine for coarse awareness but unreliable for reading dense desktop UIs.

### Cited Findings
- Frames are JPEG or PNG images at a maximum of 1 frame per second, MIME e.g. `image/jpeg`, sent through `send_realtime_input` with a `video` blob. `media_resolution` (e.g. `MEDIA_RESOLUTION_LOW`) sets per-frame token allocation. Audio is tokenized at a fixed per-second rate. — [Capabilities](https://aistudio.google.com/docs/live-api/capabilities)
- Duplex video:
  - Camera 640×360.
  - Screen share up to 1280 px longest edge, JPEG quality 0.8.
  - About 1 FPS; faster frames per `stream_id` are "dropped silently".
  - Keep DataChannel JPEGs under about 48 KiB; prefer a WebRTC video track or WebSocket for screen share.
  - Stop video by removing the track; there is no `input.video.stop`.
  - "Video is about 1 FPS at fixed resolution, which limits fast motion and fine text."
  - — [Duplex guide](https://aistudio.google.com/docs/live-api/duplex)
- `gemini-live-1` also accepts PNG frames (JPEG for both models). — [Vercel changelog](https://vercel.com/changelog/gemini-live-1-and-gemini-live-duplex-1-now-available-on-ai-gateway)
- Default turn coverage on most models is `TURN_INCLUDES_AUDIO_ACTIVITY_AND_ALL_VIDEO`: all video frames go into the turn. Proactive video lets `gemini-live-1` and `gemini-4-live` speak up on visual changes. — [Capabilities](https://aistudio.google.com/docs/live-api/capabilities)
- Session limit: audio+video sessions are limited to 2 min without compression; audio-only to 15 min. — [Session management](https://aistudio.google.com/docs/live-api/session-management)
- Video pricing: `gemini-live-1` image/video input costs $1.00/1M tokens "or ~$0.015/min (1 FPS)". `gemini-4-live`, `gemini-3.8-live` and `3.1` list the same $1.00/1M but "$0.002/min" (this conflicts with the live-1 figure). Duplex adds $0.015/min for 1 FPS video ($0.105 vs $0.09/min). — [Pricing](https://aistudio.google.com/docs/pricing); [gemini-4-live page](https://aistudio.google.com/docs/models/gemini-4-live)
- Changelog 2026-12-18: "automatic video processing (`"auto"`) was added". It is unclear whether this applies to Live. — [Changelog](https://aistudio.google.com/docs/changelog)

### Inferences
- $0.015/min at $1/1M tokens implies about 15,000 tokens/min, or about 250 tokens per frame at 1 FPS. At that rate 1 FPS video alone fills a 128K context in about 8–9 minutes, so `contextWindowCompression` is mandatory for any screen-sharing session (it also lifts the 2-minute cap).
- For a desktop computer-use agent, use the live model's vision only for situational awareness ("what am I looking at"). Send frames on meaningful screen change, not a constant 1 FPS, and keep precise perception (accessibility tree, full-resolution screenshots, OCR) in the action planner. At 1 FPS and ≤1280 px, small UI text and fast transitions will be missed.

### Gaps
- Tokens per frame for each `mediaResolution` level on Live models are not stated on the pages read. The ~250 tokens/frame figure is derived from the price.
- The `$0.002/min` video figure for `gemini-4-live` vs `~$0.015/min` for `gemini-live-1` at the same token price is unexplained.
- I found no independent evaluation of Live models reading desktop or IDE screens.

## 7. Session limits, context window, rate limits and concurrency per tier

### Takeaway
On `BidiGenerateContent` without compression, sessions are capped at **15 min audio-only and 2 min audio+video**. Connections last about 60 min on `gemini-live-1` and `gemini-4-live` (GoAway at about 57 min), and resumption plus compression extends sessions indefinitely. Context is 131,072 input / 65,536 output tokens. `gemini-live-1` allows 5 concurrent sessions on Free and 100/250/1,000 on Tiers 1–3. Duplex allows 1/10/25/50. The idle timeout is 120 s on Bidi and 60 s on duplex.

### Cited Findings
**Session and connection lifetime**
- Audio-only (e.g. `gemini-live-1`, `gemini-4-live`) is limited to 15 min and audio-video to 2 min; "Exceeding these limits will terminate the session". Connection lifetime is about 60 min for `gemini-live-1` and `gemini-4-live` (GoAway at about 57 min) and about 10 min for earlier models. `gemini-4-live-translate` streams up to 60 min with transparent refresh. — [Session management](https://aistudio.google.com/docs/live-api/session-management)
- Google Cloud troubleshooting says "Sessions expire after 10 minutes" and gives a session context limit of up to 128k tokens. This reflects its older model set. — [Cloud troubleshooting](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/live-api/troubleshooting)
- Context window:
  - The model pages give 131,072 input / 65,536 output tokens for `gemini-live-1` and `gemini-4-live`.
  - The capabilities page also says "128k tokens for native audio output models; 32k tokens for other Live API models".
  - — [gemini-live-1 page](https://aistudio.google.com/docs/models/gemini-live-1); [Capabilities](https://aistudio.google.com/docs/live-api/capabilities)
- Duplex:
  - In-memory state up to 24 h while connected.
  - Ends after a 60-s `session_idle_timeout` when idle or detached.
  - Stream legs drain within 60 min, so reconnect on `interaction.requires_reconnection`.
  - No cross-session persistence (`store:false`).
  - Best-effort SLOs.
  - — [Duplex guide](https://aistudio.google.com/docs/live-api/duplex)

**Rate limits (per project; RPD resets at midnight Pacific)**

| Model | Tier | Concurrent sessions | RPM | TPM | RPD |
|---|---|---|---|---|---|
| `gemini-live-1` | Free | 5 | 5 | 65,000 | 20 |
| `gemini-live-1` | Tier 1 | 100 | 150 | 250,000 | 5,000 |
| `gemini-live-1` | Tier 2 | 250 | 300 | 600,000 | 15,000 |
| `gemini-live-1` | Tier 3 | 1,000 | 1,000 | 5,000,000 | 50,000 |
| `gemini-live-duplex-1` | Free | 1 | 5 | 65,000 | 5 |
| `gemini-live-duplex-1` | Tier 1 | 10 | 10 | 200,000 | 500 |
| `gemini-live-duplex-1` | Tier 2 | 25 | 25 | 1,000,000 | unlimited |
| `gemini-live-duplex-1` | Tier 3 | 50 | 50 | 2,000,000 | unlimited |

- `gemini-4-live`: TPM 65,000 / 250,000 / 600,000 / 15,000,000; RPM and RPD "Not set".
- Exceeding a limit returns `RESOURCE_EXHAUSTED`: HTTP 429 on REST and WebRTC handshakes, WebSocket close 1011, or a JSON error event.
- Tier qualification:
  - Tier 1: billing plus about a $5 prepay.
  - Tier 2: $100 total.
  - Tier 3: $1,000 total; postpay also needs 30 days.
- Spend-based limits: Tier 1 is **$10 per rolling 10 min**; Tiers 2 and 3 are $200.
- — [Rate limits](https://aistudio.google.com/docs/rate-limits)

### Inferences
- A single-user desktop agent will never hit the concurrency caps. The free tier's 20 RPD for `gemini-live-1` (if each session counts as a request) and 5 RPD for duplex are too tight for real use. The Tier 1 spend cap of $10 per 10 min is unlikely to bind for one user.
- The 120-s inactivity close, the 60-s duplex idle timeout and duplex standby billing all point the same way: open sessions on demand (wake word or capsule press) instead of holding a socket open all day.

### Gaps
- Whether RPD counts sessions/connections or individual messages is not stated.
- Concurrency caps for `gemini-4-live` and the 3.x models are not listed on the rate-limits page.

## 8. Latency: published and independently measured time-to-first-audio

### Takeaway
Google says `gemini-4-live` cut time-to-first-audio (TTFA) to **0.39 s**, more than 3× faster than Gemini 3.8 Live. Artificial Analysis lists TTFA of 0.41 s for Gemini 4 Live (High), 0.55 s for Gemini Live 1 (High) and 0.58 s for Duplex 1 (Medium). OpenAI's GPT-Realtime-2 (High) measures 1.14 s on the same page. Developers reported multi-second real-world latency on 2025/early-2026 models, plus latency growth in long sessions.

### Cited Findings
**Artificial Analysis speech-to-speech page (read 2026-12-21; no data date shown)**
- TTFA ("seconds required to generate the first token of audio output", averaged over Big Bench Audio):
  - Gemini Live Duplex 1 (Medium): 0.58 s
  - Gemini Live 1 (High): 0.55 s
  - Gemini 4 Live (High): 0.41 s
  - Gemini 3.8 Live: 1.18 s
  - Gemini 3.8 Live Extended Thinking (High): 1.35 s
  - Gemini 3.1 Flash Live Minimal: 0.96 s; High: 2.99 s
  - Gemini 2.5 Flash Native Audio Dialog: 0.63 s
- Competitors: GPT-Realtime-2 (High) 1.14 s; GPT-Live-1.2 1.40 s; Grok Voice 3.0 0.81 s; Phonic 1.1 0.80 s.
- Index scores: Duplex 1 91, Live 1 90, 4 Live 87.
- — [Artificial Analysis S2S](https://artificialanalysis.ai/speech-to-speech)

**Google's claim and secondary coverage**
- Gemini 4 Live reaches 0.39 s TTFA, second fastest of 16 models. Gemini 3.8 Live is 1.18 s, 3.8 Extended Thinking 1.35 s, OpenAI's models 0.81–1.34 s. "Google hasn't reported speed or accuracy at the default, low, or medium thinking levels." — [The Batch, 2026-12-18](https://www.deeplearning.ai/the-batch/google-drops-the-awkward-silence/)
- Conflict over the thinking level behind the headline number. Some secondary write-ups say 0.39 s "at minimal thinking". Others say Artificial Analysis measured it at the high setting; AA lists Gemini 4 Live only at High (0.41 s). — [AlphaSignal](https://alphasignal.ai/news/google-s-gemini-4-live-answers-voice-calls-in-0-39-seconds) *(search snippet only)*; [Artificial Analysis](https://artificialanalysis.ai/speech-to-speech)
- TTFA measures the first sound, not useful content. AlphaSignal reports that 95% of responses start with filler phrases. — [AlphaSignal](https://alphasignal.ai/news/google-s-gemini-4-live-answers-voice-calls-in-0-39-seconds) *(search snippet only)*

**Duplex and VAD timing**
- Duplex output streams faster than real time with about a 2–3 s lead. Keep client playback buffers near 250 ms to avoid multi-second lag after barge-in. — [Duplex guide](https://aistudio.google.com/docs/live-api/duplex)
- The server-default end-of-speech silence is about 800 ms; 500–800 ms is recommended. — [Capabilities](https://aistudio.google.com/docs/live-api/capabilities)

**Developer reports**
- Latency grows over long audio sessions on `gemini-2.5-flash-native-audio-preview-12-2025`. Restarting the session resets it. Text in the same session answered in under ~1 s. Posted 2026-01-15; no Google reply. — [Forum thread](https://discuss.ai.google.dev/t/gemini-live-api-native-audio-response-latency-gradually-increases-during-long-sessions/115508)
- Other reports *(search snippets only)*:
  - "end-to-end perceived latency often 5–6s" on a 2.5 native-audio model — [Forum](https://discuss.ai.google.dev/t/live-api-5-6-second-response-latency/123254)
  - 6–12 s on the first response after a pre-recorded greeting with `gemini-3.1-flash-live` via LiveKit — [LiveKit community](https://community.livekit.io/t/title-6-12s-latency-on-the-first-model-response-after-a-pre-recorded-greeting-even-with-early-session-initialization-gemini-3-1-flash-live/1431)

### Inferences
- Perceived latency ≈ end-of-speech detection (about 0.5–0.8 s with auto VAD) + TTFA (about 0.4–0.6 s on the Dec 2026 models) + network + client buffer. Expect roughly 1–1.5 s with automatic VAD. Push-to-talk with an explicit `activityEnd` removes most of the VAD hangover.
- Benchmarks are measured from US infrastructure on clean inputs. Users far from Google's serving regions, or on congested links, will see more.

### Gaps
- No independent TTFA for `gemini-live-1` at its default `minimal` thinking level; AA lists only High.
- No p95/p99 latency data and no region-specific (e.g. East Asia) measurements were found.

## 9. Pricing per model and rough cost per hour (with and without screen video)

### Takeaway
Token-billed Live models (`gemini-live-1`, `gemini-4-live`, 3.8, 3.1) all cost **$0.75 text / $3.00 audio / $1.00 image-video per 1M input** and **$4.50 text / $12.00 audio per 1M output**. That is about $0.005/min of audio in and $0.018/min out; audio is about 25 tokens/s. `gemini-live-1` adds implicit caching at a 95% discount. Duplex is billed **per minute**: $0.09/min audio, $0.105/min with 1 FPS video, $0.02/min standby, plus thinking tokens. Google Cloud docs say each turn bills the whole accumulated context, so real cost grows with session length and turn count.

### Cited Findings
**Price list (paid tier, USD)**
- `gemini-live-1`:
  - Input per 1M: text $0.75; audio $3.00 ($0.005/min); image/video $1.00 (~$0.015/min at 1 FPS).
  - Output per 1M: text $4.50; audio $12.00 ($0.018/min). Thinking tokens are billed as output.
  - Implicit-cache price per 1M: text $0.0375, audio $0.15, image/video $0.05 (95% off). Explicit caching is not supported.
  - Free tier: free, data used to improve products.
  - — [gemini-live-1 page](https://aistudio.google.com/docs/models/gemini-live-1); [Pricing](https://aistudio.google.com/docs/pricing)
- `gemini-live-duplex-1`:
  - Session: $0.09/min audio; $0.105/min audio + 1 FPS video; $0.02/min standby.
  - Thinking: input $1.50/1M; output (incl. thoughts and function calls) $7.50/1M; cached thinking input $0.075/1M.
  - Billed per second, rounded down. WebRTC sessions with no conversation have a 15-s minimum. Setup failures bill $0.
  - Free on the free tier.
  - — [Duplex model page](https://aistudio.google.com/docs/models/gemini-live-duplex-1); [Pricing](https://aistudio.google.com/docs/pricing)
- `gemini-4-live`, and also `gemini-3.8-live`, `3.8-live-extended-thinking` and `3.1-flash-live-preview`:
  - Input per 1M: text $0.75; audio $3.00 ($0.005/min); image/video $1.00 ($0.002/min as listed).
  - Output per 1M: text $4.50; audio $12.00 ($0.018/min).
  - No caching price is listed for these models.
  - — [Pricing](https://aistudio.google.com/docs/pricing); [gemini-4-live page](https://aistudio.google.com/docs/models/gemini-4-live)
- `gemini-2.5-flash-native-audio-preview-12-2025`: text in $0.50, audio/video in $3.00; text out $2.00, audio out $12.00. — [Pricing](https://aistudio.google.com/docs/pricing)
- `gemini-4-live-translate`: audio in $3.50/1M ($0.0053/min), audio out $21.00/1M ($0.0315/min), about $0.0368/min. `gemini-transcribe-live-1`: audio in $2.50/1M ($0.0038/min), text out $15/1M, about $0.0064/min. Audio = 25 tokens/s. — [Pricing](https://aistudio.google.com/docs/pricing)
- From 2027-01-12, cache writes on all Gemini 4 models cost 1.25× the base input rate. — [Changelog](https://aistudio.google.com/docs/changelog); [Pricing](https://aistudio.google.com/docs/pricing)

**How context is billed**
- "Each turn bills for all context, including conversation history and the system instruction." Live audio is about 25 tokens/s. — [Cloud best practices](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/live-api/best-practices)
- Developer reconciliation: summing per-turn usage snapshots matched actual charges to within about 3%; pricing only the largest snapshot came out about 1.6× too low. *(search snippet only)* — [Forum thread](https://discuss.ai.google.dev/t/does-gemini-live-native-audio-bill-cumulative-prompt-tokens-on-every-turn-cost-seems-to-scale-with-turn-count-not-call-duration/173248)
- Older forum replies said Live had no caching. That has been superseded for `gemini-live-1` by implicit caching. — [Search summary of forum threads](https://discuss.ai.google.dev/t/gemini-live-api-caching/174701) *(search snippet only)*; [gemini-live-1 page](https://aistudio.google.com/docs/models/gemini-live-1)

**Independent benchmark cost**
- Artificial Analysis "cost per hour of input audio" (a benchmark cost, not a list price): Duplex 1 (Medium) $8.12; Live 1 (High) $3.59; 4 Live (High) $4.15; 3.8 Live $0.84. — [Artificial Analysis S2S](https://artificialanalysis.ai/speech-to-speech)

### Inferences
Rough estimates. Assumptions: 25 tokens/s audio, about 250 tokens per video frame (derived from the live-1 price), and per-turn re-billing of context.
- **`gemini-live-1`, audio only, 1 h**, 40 turns, about 30 min user speech and 20 min model speech:
  - Fresh tokens only: about $0.15–0.30 audio in plus about $0.36 audio out, so about $0.5–0.7 as a floor.
  - Context re-billing: about 75K tokens of context by the end, average about 37K × 40 turns ≈ 1.5M input tokens. That is about $4.5 uncached, or under $0.5 if most of it hits the 95% implicit cache.
  - Realistic range: **about $1–5/hour**, plus thinking tokens if not at MINIMAL.
- **`gemini-live-1` + 1 FPS screen video, 1 h:**
  - Fresh video is about $0.90/h.
  - Video fills the window in minutes. With the default sliding window (trigger about 80% of 128K, target about half of that), average context is about 80K tokens × 40 turns ≈ 3.2M tokens: about $3.2 uncached, or about $0.2 if cached.
  - Realistic range: **about $1.5–6/hour**. Sending frames only on screen change and using `MEDIA_RESOLUTION_LOW` cuts this sharply.
- **Duplex:** $5.40/h audio-only, $6.30/h with 1 FPS video, plus thinking tokens (Medium is the default). Keepalive silence is billed as active time, so expect **about $6–8/h**, consistent with AA's $8.12.
- Free tier costs nothing but "data is used to improve products". Screen frames of a user's desktop on the free tier are a privacy problem, so use a paid tier for production.

### Gaps
- No official worked example of Live per-turn billing. I did not confirm whether silence in the mic stream is billed under the default turn coverage (`TURN_INCLUDES_AUDIO_ACTIVITY_AND_ALL_VIDEO`, which includes only audio *activity*).
- The tokens-per-frame basis for the per-minute video prices, and the reason for $0.002/min vs $0.015/min, are unexplained.

## 10. SDK support: google-genai (Python, JS/Node), connecting from Node.js or native Swift, OpenAI-compatible realtime shims

### Takeaway
The official Live clients are the `google-genai` Python SDK and the `@google/genai` JS/Node SDK. Both are ≥3.11.0 for typed Live Interactions schemas; JS also ships `InteractionWebRTCTransport`. A Node process can use `ai.live.connect(...)` for `BidiGenerateContent` or plain `ws` against the documented JSON protocol. For native Swift, the only Google SDK is **Firebase AI Logic** (Live API in Preview). It lists `gemini-4-live` and `gemini-3.8-live`, not `gemini-live-1`; otherwise use a raw WebSocket. Google's OpenAI-compatibility layer does not mention the Realtime API, and I found no official OpenAI-Realtime shim. Vercel's AI SDK `experimental_realtime` and LiveKit/Pipecat are the provider-abstraction routes.

### Cited Findings
**Google SDKs**
- JavaScript: `InteractionWebRTCTransport` in `@google/genai` (≥3.11.0 for typed schemas). Python: `google-genai` ≥3.11.0; examples use WebSocket. Swift, iOS and Android are not mentioned. — [Live Interactions guide](https://aistudio.google.com/docs/live-api/live-interactions)
- SDK paths named:
  - GenAI SDK (Python/JS) server-to-server tutorial.
  - Raw WebSocket tutorial with ephemeral tokens.
  - ADK streaming.
  - Examples repo `google-gemini/gemini-live-api-examples`.
  - — [Live API overview](https://aistudio.google.com/docs/live-api)
- With ephemeral tokens in the SDK, pass `token.name` as `apiKey` and call `ai.live.connect(...)`. Token creation is `client.auth_tokens.create` / `client.authTokens.create`. — [Ephemeral tokens](https://aistudio.google.com/docs/live-api/ephemeral-tokens)

**Firebase AI Logic (Preview)**
- No SLA; it may change incompatibly.
- Platforms: Swift, Kotlin/Java (Android), Web, Flutter, Unity (C# sample).
- Models: Developer API `gemini-4-live` and `gemini-3.8-live`. Agent Platform (formerly Vertex): `gemini-3.8-live`, not in the `global` location.
- Output is 24 kHz PCM.
- No Count Tokens and no `UsageMetadata` in responses.
- — [Firebase AI Logic: Live API](https://firebase.google.com/docs/ai-logic/live-api)

**OpenAI compatibility and gateways**
- Google's OpenAI-compatible base URL is `https://generativelanguage.googleapis.com/v1beta/openai/`. It lists chat completions, images, audio input in chat, embeddings, batch and models. The page never mentions realtime, WebSocket/WebRTC or Live models. — [AI Studio: OpenAI compatibility](https://aistudio.google.com/docs/openai)
- Vercel AI Gateway (2026-12-16):
  - Exposes `google/gemini-live-1` and `google/gemini-live-duplex-1` through `gateway.experimental_realtime(...)`, the `useRealtime` hook from `@ai-sdk/react`, and short-lived tokens from `gateway.experimental_realtime.getToken(...)`.
  - "no markup".
  - Duplex: 16 kHz audio and video only, no text.
  - The video event is not yet in the AI SDK types.
  - — [Vercel changelog](https://vercel.com/changelog/gemini-live-1-and-gemini-live-duplex-1-now-available-on-ai-gateway)

### Inferences
- **Node.js host:** use `@google/genai` `ai.live.connect({model:'gemini-live-1', config, callbacks})` on Bidi, or raw `ws` with the documented setup/realtimeInput JSON. Both are straightforward. Live Interactions/WebRTC from Node needs a Node WebRTC stack; the doc targets browsers.
- **Native Swift (macOS):** the most controllable path is `URLSessionWebSocketTask` speaking the raw Bidi JSON protocol: base64 PCM16 at 16 kHz in, 24 kHz out, with an ephemeral token minted by the host. Firebase AI Logic Swift is Preview and lags on models. WebRTC to `:webrtc` would need a third-party WebRTC framework.
- To stay provider-agnostic across Gemini, OpenAI Realtime, Qwen and others, put a thin internal "realtime session" interface in front, or use LiveKit/Pipecat. Do not expect an OpenAI-Realtime wire-compatible endpoint from Google.

### Gaps
- Whether Firebase AI Logic's Swift Live API runs on macOS (vs iOS only), and when it will add `gemini-live-1`, was not confirmed.
- Live support status in the Go/Java/Dart `google-genai` SDKs was not checked.

## 11. Known limitations and common failure modes (2026)

### Takeaway
The recurring problems are:
- the 120-s inactivity close (1008), which ping/pong does not prevent, and 1011 closes;
- short default session caps (15 min audio, 2 min with video) unless compression and resumption are wired up;
- interruption failing when playback buffers aren't flushed or chunks are too large;
- echo self-transcription without AEC;
- voice and language drift;
- latency creeping up over long sessions;
- per-turn context billing surprises.

Duplex adds its own constraints: English-optimized, v1beta, best-effort, no cancellation, no mid-session text, keepalive needed on WebSocket, 60-s idle timeout.

### Cited Findings
**Official documentation**
- 1008 after 120 s with no client messages (ping/pong does not count). 1011 for max duration, quota or transient errors. — [Session management](https://aistudio.google.com/docs/live-api/session-management); [API reference](https://aistudio.google.com/api-reference/live)
- Google Cloud troubleshooting:
  - Drops come from context limit exceeded (enable compression), 10-min session expiry (use resumption) or unstable networks.
  - "No response" happens when VAD is disabled without `ActivityStart`/`ActivityEnd`.
  - "Can't interrupt" comes from playback not flushed or chunks outside 20–40 ms.
  - The model accelerates speech in turns over 60 s.
  - Unexpected language switches.
  - Digit sequences repeated wrong.
  - Priority PayGo is not supported.
  - — [Cloud troubleshooting](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/live-api/troubleshooting)
- Duplex limitations:
  - Best-effort SLOs, not for always-on use.
  - Live Interactions only; no Vertex, telephony, partner plugins or translation mode.
  - No mid-session text, files or URIs.
  - `store:false`, with no cross-session resumption.
  - Without AEC, playback is transcribed as user speech; noise triggers false barge-ins.
  - Slow tools (>15–20 s) cause filler or fabricated results.
  - No tool cancellation.
  - Keepalive silence is billed.
  - — [Duplex guide](https://aistudio.google.com/docs/live-api/duplex)
- `gemini-live-1` constraints:
  - No `role:"model"` history or `history_config` on Bidi.
  - Inline media only.
  - Transparent resumption rejected.
  - Code execution, URL context, structured outputs, Batch/Flex/Priority not supported.
  - The model card lists "occasional slowness or timeout issues".
  - — [gemini-live-1 page](https://aistudio.google.com/docs/models/gemini-live-1); [Session management](https://aistudio.google.com/docs/live-api/session-management); [Model card](https://deepmind.google/models/model-cards/gemini-live-1)

**Developer reports**
- 2026-08-27 thread:
  - Hard closures with code 1007, "The audio content type (CONTENT_TYPE_AUDIO) is not supported for this model configuration", during responses leading into tool calls.
  - 74% error rate, about 1-min average latency, 4-min p99, stalls of 24–26 s.
  - Setup: Twilio→Gemini Live on `gemini-2.5-flash-native-audio-latest`. Also reproduced on `gemini-3.1-flash-live-preview` and on `...-preview-12-2025` via LiveKit.
  - No fix or root cause posted.
  - — [Forum thread](https://discuss.ai.google.dev/t/live-api-bidigeneratecontent-hard-closures-severe-latency-content-type-audio-error-close-code-1007/179817)
- Latency grows over long audio sessions; resets on restart (2026-01-15). — [Forum thread](https://discuss.ai.google.dev/t/gemini-live-api-native-audio-response-latency-gradually-increases-during-long-sessions/115508)
- Voice bugs *(search snippets only)*:
  - Prebuilt voice "Kore" intermittently switches to a male-sounding speaker for a whole reply on `gemini-3.8-live`; Google replied "we're looking into this". — [Forum](https://discuss.ai.google.dev/t/gemini-3-8-live-prebuilt-voice-kore-intermittently-switches-to-a-different-male-sounding-speaker-for-a-whole-reply/187351); [Forum](https://discuss.ai.google.dev/t/live-api-prebuilt-voice-kore-intermittently-sounds-male-including-on-the-first-utterance/196863)
  - `voiceName` silently ignored on `gemini-3.1-flash-live-preview`. — [Forum](https://discuss.ai.google.dev/t/bug-voicename-configuration-is-silently-ignored-in-gemini-3-1-flash-live-preview-multimodal-live-api/179065)
  - Audio quality and volume degrade after about 1 min of continuous speech on 3.1 Flash Live. — [Forum](https://discuss.ai.google.dev/t/gemini-3-1-flash-live-voice-slowly-changing-massive-audio-quality-volume-dropping-on-tts-requests-longer-than-1-minute/142499)
- Benchmark criticism: listeners preferred the older Gemini 3.8 Live over Gemini 4 Live at high thinking (5th vs 20th of 33 in AA blind tests). Neither model tops the accuracy rankings. — [The Batch](https://www.deeplearning.ai/the-batch/google-drops-the-awkward-silence/)

### Inferences
Engineering checklist:
- Send something (audio or silence) at least every 120 s.
- Always enable `contextWindowCompression` + `sessionResumption` and handle `goAway` and `interaction.requires_reconnection`.
- Stream 20–40 ms PCM chunks; flush playback on `interrupted`.
- Use OS-level AEC.
- Pin `language_code` and state the language in the system prompt.
- Keep model turns short.
- Log `usageMetadata` per turn to watch cost growth.
- Treat any model id as replaceable on 3–6 months' notice.

Most 2026 forum failures involve the older 2.5/3.1 preview models. Reliability evidence for `gemini-live-1` and duplex, both five days old at the time of writing, does not exist yet.

### Gaps
- No developer reports yet on `gemini-live-1` or `gemini-live-duplex-1` reliability (released 2026-12-16).
- No Google status-page or incident history for the Live API was checked.
- Several issue threads were seen only as search snippets; their dates and resolution status are unverified.
