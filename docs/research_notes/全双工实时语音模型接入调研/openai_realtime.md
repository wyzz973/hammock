# OpenAI realtime / "live" speech-to-speech APIs and models: state as of 21 December 2026

Research date: 2026-12-21. Primary sources are OpenAI's developer docs on developers.openai.com. These are living pages, all read on 2026-12-21; the changelog's newest entry is 18 Dec 2026. OpenAI blog posts carry their own publication dates. Pages were read through an automated fetch-and-summarise tool, so very long pages were read only in part, for example the roughly 1 MB Realtime API reference. Anything not confirmed is listed under Gaps. Items from 2025 or earlier are flagged where they may be stale.

**The main finding up front:** as of December 2026 OpenAI ships two separate speech-to-speech products that use different protocols.
1. **Realtime API** (`/v1/realtime`). Turn-based speech-to-speech models with voice activity detection (VAD): `gpt-realtime-2.1`, `gpt-realtime-2.1-mini`, `gpt-realtime-1.5`, plus older ones being retired. Billing is per token, and tools are called directly by the voice model.
2. **Live API / GPT-Live** (`/v1/live/sessions`). Full-duplex models `gpt-live-1.1` and `gpt-live-1.2`, with `gpt-live-1` deprecated. Billing is per minute. The voice model "delegates" reasoning and tool use to a backend: either an OpenAI Responses model or your own agent. OpenAI rejects a Live model on `/v1/realtime` with `invalid_model` ([LiteLLM docs](https://docs.litellm.ai/docs/live_sessions)).

---

## Q1. Which realtime / speech-to-speech models exist (exact ids, dates, GA/preview/deprecated) and what changed in 2025–2026?

### Takeaway
On 21 Dec 2026 the current models are as follows. For full duplex, use **`gpt-live-1.2`** (adds live video; released 18 Dec 2026) or **`gpt-live-1.1`**. For the turn-based Realtime API, use **`gpt-realtime-2.1`** and **`gpt-realtime-2.1-mini`** (6 Jul 2026), with **`gpt-realtime-1.5`** (23 Feb 2026) still offered as a non-reasoning model. The 2025 lineup (`gpt-realtime`, `gpt-realtime-mini`) is deprecated and shuts down on 20 Jan 2027. The gpt-4o realtime previews and the Realtime beta interface were removed in May 2026.

### Cited Findings
**Current models (status as listed on 2026-12-21)**
- `gpt-live-1.2`: "Full-duplex voice model with live video input." Input is audio, text and video; output is audio and text. Endpoint `v1/live/sessions` only. Released 18 Dec 2026. — [Model page](https://developers.openai.com/api/docs/models/gpt-live-1.2); [Changelog](https://developers.openai.com/api/docs/changelog)
- `gpt-live-1.1`: full-duplex and multilingual. Compared with GPT-Live-1 it transcribes more accurately and keeps a more consistent accent and voice across languages. Audio and text in and out; no image or video. Released 19 Nov 2026. — [Model page](https://developers.openai.com/api/docs/models/gpt-live-1.1); [Changelog](https://developers.openai.com/api/docs/changelog)
- `gpt-live-1`: **deprecated**, shutting down **1 Jun 2027**. The page says "For new sessions, it recommends `gpt-live-1.1`." Knowledge cutoff 31 Jul 2025. Audio and text in and out; image and video unsupported. — [Model page](https://developers.openai.com/api/docs/models/gpt-live-1); [Deprecations](https://developers.openai.com/api/docs/deprecations)
- `gpt-realtime-2.1`: "Reasoning model with tool use". It improves on GPT-Realtime-2 in alphanumeric recognition, silence and noise handling, and interruption behavior. Context window 128,000, max output 32,000, knowledge cutoff 30 Sep 2024. Input is text, audio and image; output is text and audio. Endpoint `v1/realtime` only. Released 6 Jul 2026. — [Model page](https://developers.openai.com/api/docs/models/gpt-realtime-2.1); [Changelog](https://developers.openai.com/api/docs/changelog)
- `gpt-realtime-2.1-mini`: a "distilled reasoning model for faster, lower-cost realtime voice interactions." Works over WebRTC, WebSocket or SIP. Context 128,000, max output 32,000, image input supported. Released 6 Jul 2026. — [Model page](https://developers.openai.com/api/docs/models/gpt-realtime-2.1-mini)
- `gpt-realtime-1.5`: described as "our flagship audio model for voice agents and customer support." Context 32,000, max output 4,096, knowledge cutoff 30 Sep 2024. Input is text, audio and image. Released 23 Feb 2026, at the same time as `gpt-audio-1.5` for Chat Completions. It is not on the deprecation list, and it is the named replacement for the gpt-4o realtime previews. — [Model page](https://developers.openai.com/api/docs/models/gpt-realtime-1.5); [Changelog](https://developers.openai.com/api/docs/changelog); [Deprecations](https://developers.openai.com/api/docs/deprecations)
- `gpt-realtime-2`: released 7 May 2026 with configurable reasoning. Now **deprecated** (announced 1 Dec 2026); shuts down **1 Jun 2027** with `gpt-realtime-2.1` as the replacement. — [Model page](https://developers.openai.com/api/docs/models/gpt-realtime-2); [Deprecations](https://developers.openai.com/api/docs/deprecations)
- Streaming speech-to-text and translation models (not speech-to-speech) launched in 2026: `gpt-realtime-whisper` and `gpt-realtime-translate` on 7 May 2026, `gpt-live-transcribe` and `gpt-transcribe` on 28 Jul 2026. — [Changelog](https://developers.openai.com/api/docs/changelog)

**Deprecated or removed**
- `gpt-realtime` / `gpt-realtime-2025-08-28` and `gpt-realtime-mini` / `gpt-realtime-mini-2025-12-15`: notice 20 Jul 2026, **shutdown 20 Jan 2027**. Replacements are `gpt-realtime-2.1` and `gpt-realtime-2.1-mini`. `gpt-4o-realtime` and `gpt-4o-mini-realtime` are on the same schedule. — [Deprecations](https://developers.openai.com/api/docs/deprecations)
- `gpt-realtime-mini-2025-10-06` was shut down on **23 Jul 2026**. — [Deprecations](https://developers.openai.com/api/docs/deprecations)
- `gpt-4o-realtime-preview` (including the 2025-06-03 and 2024-12-17 snapshots) and `gpt-4o-mini-realtime-preview` were shut down on **7 May 2026**. The 2024-10-01 snapshot went earlier, on 10 Oct 2025. — [Deprecations](https://developers.openai.com/api/docs/deprecations)
- The **Realtime API beta interface** (`OpenAI-Beta: realtime=v1` header) was "deprecated and removed from the API on May 12, 2026." — [Changelog](https://developers.openai.com/api/docs/changelog); [Deprecations](https://developers.openai.com/api/docs/deprecations)
- TTS models `tts-1`, `tts-1-hd` and `gpt-4o-mini-tts`: notice 1 Oct 2026, shutdown 6 Jan 2027. The listed replacement is `gpt-realtime-2.1-mini`, which "can't run on `/v1/audio/speech`." — [Deprecations](https://developers.openai.com/api/docs/deprecations)
- Legacy transcription models `whisper-1`, `gpt-4o-transcribe`, `gpt-4o-mini-transcribe` and `gpt-4o-transcribe-diarize`, plus the `/v1/audio/translations` endpoint: notice 26 Aug 2026, shutdown 26 Feb 2027. Replacements are `gpt-live-transcribe` or `gpt-transcribe`, and `/v1/realtime/translations`. — [Deprecations](https://developers.openai.com/api/docs/deprecations)

**Timeline of changes (2025 → 2026)**
- 28 Aug 2025: the Realtime API became GA, and `gpt-realtime` launched with asynchronous function calling, remote MCP servers, image input, SIP, reusable prompts and the new voices Marin and Cedar. Price was "20% lower" than `gpt-4o-realtime-preview`. Vendor benchmarks: Big Bench Audio 82.8% (vs 65.6% for Dec 2024), MultiChallenge 30.5% (vs 20.6%), ComplexFuncBench 66.5% (vs 49.7%). *(2025 source.)* — [OpenAI blog, 28 Aug 2025](https://openai.com/index/introducing-gpt-realtime/)
- 6 Oct 2025 (DevDay): `gpt-realtime-mini` released. 20 Nov 2025: DTMF support (`input_audio_buffer.dtmf_event_received` over a sideband connection). 15 Dec 2025: `gpt-realtime-mini-2025-12-15` plus new mini transcribe and TTS snapshots; custom voices for eligible customers. — [Changelog](https://developers.openai.com/api/docs/changelog)
- 13 Jan 2026: dedicated SIP IP ranges, and "`sip.api.openai.com` does GeoIP routing". The `gpt-realtime-mini` slug was repointed to the 2025-12-15 snapshot. — [Changelog](https://developers.openai.com/api/docs/changelog)
- 7 May 2026: `gpt-realtime-2` launched with "GPT-5-class reasoning" and five reasoning levels: **minimal, low, medium, high, xhigh**, with **low as the default**. Other additions: preambles ("let me check that"), parallel tool calls the model can narrate aloud, and a context window raised **from 32K to 128K**. Vendor claims: GPT-Realtime-2 (high) scores 15.2% higher than GPT-Realtime-1.5 on Big Bench Audio, and (xhigh) 13.8% higher on Audio MultiChallenge. — [OpenAI blog, 7 May 2026](https://openai.com/index/advancing-voice-intelligence-with-new-models-in-the-api/)
- 8 Jul 2026: GPT-Live introduced in ChatGPT as GPT-Live-1 and GPT-Live-1 mini. It is full-duplex and hands hard requests to a frontier text model (GPT-5.5 at launch) while the conversation continues. — [TechCrunch, 8 Jul 2026](https://techcrunch.com/2026/07/08/openai-releases-new-voice-models-for-more-natural-live-conversations/); [OpenAI "Introducing GPT-Live"](https://openai.com/index/introducing-gpt-live/) (seen only through search snippets)
- 10 Sep 2026: GPT-Live-1 became GA in the API at "$0.05 per minute, billed per second, with backend model and tool usage billed separately." — [Changelog](https://developers.openai.com/api/docs/changelog); [OpenAI blog, 10 Sep 2026](https://openai.com/index/introducing-gpt-live-1-in-the-api/)
- 15 Oct to 18 Dec 2026, all GPT-Live updates:
  - 15 Oct: native "Decisions" integration (`gpt-6-luna`).
  - 16 Oct: prompt-to-voice custom voices opened to all customers.
  - 2 Nov: outbound SIP calling.
  - 19 Nov: `gpt-live-1.1`, plus standby mode for WebRTC sessions.
  - 18 Dec: `gpt-live-1.2` with video input, ten new voices, `session.delegation.responses.include_input_audio`, and `session.speech_eagerness` (default `"medium"`).
  - Source: [Changelog](https://developers.openai.com/api/docs/changelog)

### Inferences
- Realtime model ids have changed roughly every 2–5 months, and models are retired about 6 months after their deprecation notice. An integration should keep the model id in configuration and handle events in a way that does not depend on the model.
- New builds should not target `gpt-realtime`, `gpt-realtime-mini`, `gpt-realtime-2` or `gpt-live-1`; all of them are deprecated. Code or samples that still use the 2024–25 beta interface (`OpenAI-Beta: realtime=v1`) stopped working on 12 May 2026.
- "GPT-Live-1 mini" appears to exist only in ChatGPT. No API model id for it was found.

### Gaps
- The 7 May 2026 announcement says reasoning defaults to `low`. A search summary also quoted an April 2026 changelog line, "Reasoning effort now defaults to medium". It was not found on the fetched changelog page and may concern a different model, so the default is not fully confirmed.
- The exact name of the reasoning field in a Realtime session config (presumably `reasoning.effort`) was not confirmed in the reference, which was too long to read in full.
- Model pages for `gpt-realtime-2.1` and the gpt-live models carry no explicit GA or preview label. The APIs themselves are GA: Realtime since 28 Aug 2025, Live since 10 Sep 2026.

---

## Q2. Transports (WebRTC, WebSocket, SIP): purpose, session creation and authentication, URL shapes, and which to use for a native desktop client vs a server

### Takeaway
- **Realtime API.** WebRTC goes through `POST /v1/realtime/calls`, authenticated either with a server API key (the "unified" flow, where the server relays the SDP) or with a short-lived **ephemeral client secret** (`ek_…`, default 600 s, range 10–7200 s). WebSocket uses `wss://api.openai.com/v1/realtime?model=…`, and SIP uses `sip:proj_…@sip.api.openai.com`.
- **GPT-Live.** WebRTC goes through `POST /v1/live/sessions` with the SDP inside JSON. **Only a trusted server holding the API key** can do this; no ephemeral client secret is documented for Live. WebSocket uses `wss://api.openai.com/v1/live/sessions` with **no query parameters**, and the first message must be `session.start`. SIP and a "sideband" attach socket are also available.
- **Recommendation.** OpenAI recommends WebRTC for browser and mobile clients on both APIs, and **for GPT-Live even server-to-server**. For the Realtime API it calls WebSocket "a great choice" server-to-server.

### Cited Findings
**Realtime API**
- WebRTC "unified interface": `POST https://api.openai.com/v1/realtime/calls` with a standard API key. The body is a multipart form with `sdp` (`application/sdp`) and `session` (JSON), for example `type: "realtime"`, `model: "gpt-realtime-2.1"`, `audio.output.voice: "marin"`. The response is an SDP answer plus an optional `Location` header. An optional `OpenAI-Safety-Identifier` header takes up to 128 characters. — [Voice WebRTC guide](https://developers.openai.com/api/docs/guides/voice-webrtc)
- Ephemeral flow: the server mints a key with `POST https://api.openai.com/v1/realtime/client_secrets`, giving `session` and optionally `expires_after`. `expires_after.anchor` must be `"created_at"`, and `seconds` defaults to **600** within a range of **10–7200** (2 h). The response has `value` (like `ek_1234`), `expires_at` and `session`. The browser then posts its SDP to `/v1/realtime/calls` with `Authorization: Bearer <ephemeral>` and `Content-Type: application/sdp`. "Never put a standard API key in the browser." — [Client secrets reference](https://developers.openai.com/api/reference/resources/realtime/subresources/client_secrets/methods/create); [Voice WebRTC guide](https://developers.openai.com/api/docs/guides/voice-webrtc)
- The WebRTC data channel is labelled `"oai-events"`. JSON events go over the channel, and audio goes over media tracks. — [Voice WebRTC guide](https://developers.openai.com/api/docs/guides/voice-webrtc)
- WebSocket: `wss://api.openai.com/v1/realtime?model=gpt-realtime-2.1`. Servers send `Authorization: Bearer <API key>`. Browsers pass an ephemeral key as the subprotocol `"openai-insecure-api-key." + key`. The client waits for `session.created`, then configures the session with `session.update` (`session.type: "realtime"`). — [Voice WebSockets guide](https://developers.openai.com/api/docs/guides/voice-websockets)
- Transcription-only sessions use `wss://api.openai.com/v1/realtime?intent=transcription` with no model in the URL, or a client secret with `session.type: "transcription"`. — [Realtime transcription guide](https://developers.openai.com/api/docs/guides/realtime-transcription)
- SIP: `sip:$PROJECT_ID@sip.api.openai.com;transport=tls`, with regional variants `sip-eu.api.openai.com` and `sip-in.api.openai.com`. The webhook is `realtime.call.incoming` (carrying `data.call_id` and `data.sip_headers`). Call control uses `POST /v1/realtime/calls/{call_id}/accept|reject|refer|hangup`. The sideband socket is `wss://api.openai.com/v1/realtime?call_id={call_id}`, with no model parameter. Signaling is TLS on port 5061; media is UDP SRTP to the listed /28 ranges. — [Voice SIP guide](https://developers.openai.com/api/docs/guides/voice-sip)

**GPT-Live (Live API)**
- WebRTC session creation:
  - Request: `POST /v1/live/sessions` from your server with a project API key. The JSON body is `{ session: { model: "gpt-live-1.2", … }, transport: { type: "webrtc", sdp: <offer> } }`.
  - Response: HTTP 201 with `session.id` and `transport.sdp` (the answer).
  - Do **not** send `session.start` on the data channel. Wait for `session.started` on `"oai-events"`.
  - Billing: session startup "bills 15 seconds" of voice time up front, which is credited against later duration charges.
  - Source: [Voice WebRTC guide](https://developers.openai.com/api/docs/guides/voice-webrtc)
- "Instant Connect" prepares the WebRTC connection before the user speaks:
  - Prepare: `POST https://api.openai.com/v1/live/connections` returns `id`, `expires_at` and `transport.sdp`.
  - Refresh: `POST /v1/live/connections/{id}`. A 200 keeps the existing connection; a 201 returns a replacement ticket.
  - Return the answer with `Cache-Control: private, no-store`.
  - If `session` is left out, the session must be started from your server, which needs a webhook subscription and a sideband WebSocket.
  - Preparing or refreshing a ticket carries no voice charge.
  - Sources: [Voice WebRTC guide](https://developers.openai.com/api/docs/guides/voice-webrtc); [Voice latency & cost guide](https://developers.openai.com/api/docs/guides/voice-latency-cost)
- WebSocket: `wss://api.openai.com/v1/live/sessions` "with no query parameters", using `Authorization: Bearer $OPENAI_API_KEY` from a trusted server. The first message must be `session.start`, carrying `model`, `instructions`, `audio`, voice and `delegation`. Wait for `session.started` before sending audio. Model, initial instructions, audio format, voice and delegation mode are fixed once the session starts. — [Voice WebSockets guide](https://developers.openai.com/api/docs/guides/voice-websockets)
- `gpt-live-1` "is required in the session configuration for every transport; do not pass it as a URL query parameter." The WARP guide also states "GPT-Live rejects query parameters." — [Voice WebSockets guide](https://developers.openai.com/api/docs/guides/voice-websockets) (via search snippet); [WARP guide](https://developers.openai.com/api/docs/guides/realtime-webrtc-warp)
- SIP for GPT-Live:
  - Inbound calls arrive through the webhook `live.transport.incoming` (legacy name `live.call.incoming`).
  - Call control: `POST /v1/live/sessions/{session_id}/accept|reject|refer|hangup`.
  - Outbound calls: `POST /v1/live/sessions` with `transport.type: "sip"`. The trunk must support TLS signaling and SDES-SRTP media, and destinations must be E.164 numbers. Ringing is capped at 3 min and connected calls at 2 h.
  - DTMF: `transport.dtmf.received` and `transport.dtmf.send`.
  - Source: [Voice SIP guide](https://developers.openai.com/api/docs/guides/voice-sip)
- Sideband: a second, server-side WebSocket that monitors or controls an existing session at `wss://api.openai.com/v1/live/sessions/{session_id}/attach`. Audio stays on the primary connection. On attach the server replays the last 3 s of events, so deduplicate by `event_id`. — [Voice SIP guide](https://developers.openai.com/api/docs/guides/voice-sip); [GPT-Live guide](https://developers.openai.com/api/docs/guides/live)
- Quickstart prerequisites: "a trusted server holding an OpenAI project API key. The key must stay on the server." — [GPT-Live guide](https://developers.openai.com/api/docs/guides/live)

**Recommendations and latency features**
- GPT-Live: WebRTC is recommended, "including server-to-server"; WebSocket is supported. Realtime: WebSocket is "a great choice" server-to-server. Both APIs recommend WebRTC for browser and mobile clients. — [Voice WebSockets guide](https://developers.openai.com/api/docs/guides/voice-websockets)
- **WARP** shortens WebRTC connection setup:
  - It combines DTLS 1.3, SPED and SNAP with a pre-negotiated data channel.
  - Native `libwebrtc` clients enable it with the field trials `WebRTC-ForceDtls13/Enabled/WebRTC-Sctp-Snap/Enabled/WebRTC-IceHandshakeDtls/Enabled/`.
  - The pre-negotiated channel uses `negotiated: true, id: 4`. Realtime passes it as `POST /v1/realtime/calls?dcid=4`; GPT-Live passes it as `transport.dcid` in the body.
  - Browsers cannot fully enable WARP. Chrome supports DTLS 1.3, and SNAP is available only through an origin trial in Chrome 151–156.
  - The guide notes that SDKs wrapping `libwebrtc` should accept the same field-trial string, citing a native LiveKit SDK as an example.
  - Source: [WARP guide](https://developers.openai.com/api/docs/guides/realtime-webrtc-warp)

### Inferences
- **Native macOS client.**
  - For GPT-Live, OpenAI's preferred path is WebRTC through `libwebrtc`, for example the Google WebRTC framework or a LiveKit native SDK, with WARP field trials enabled. Your own backend does the `POST /v1/live/sessions` SDP exchange, or Instant Connect for lower startup latency.
  - The simpler alternative is a WebSocket from a trusted process that holds the key, such as a local helper or your own server, streaming PCM16 at 24 kHz.
  - Because GPT-Live listens while it speaks, a WebSocket client must do its own acoustic echo cancellation, for example with macOS voice-processing I/O. Otherwise the model hears its own speaker output. WebRTC's built-in audio processing covers this; WebSocket does not. This is engineering judgement, not a doc statement; it is backed by the doc-listed failure mode "responding to background sounds" (Q11).
- **Keys.** The Realtime API lets a client connect directly with an ephemeral `ek_` key. GPT-Live has no such documented flow; the SDP exchange or the WebSocket must come from a key-holding server. A desktop app that ships without a server would therefore need a local process that holds the user's own key, or a relay you operate.
- **Media path.** With WebRTC, the HTTP request only carries signalling. Media goes over UDP/SRTP to OpenAI's media endpoints, which the SDP answer names; for SIP the docs publish the media IP ranges. An HTTP-only reverse proxy therefore cannot relay WebRTC audio. Where OpenAI is not directly reachable, a WebSocket relay is the practical transport (see Q10).

### Gaps
- No documented TTL or expiry for GPT-Live WebRTC session ids. Instant Connect tickets expose `expires_at`, but no duration was found.
- Whether OpenAI publishes an official native Swift/macOS SDK for GPT-Live: none was found. The docs cite only LiveKit native SDKs, Switchboard's third-party React Native iOS toolkit, and the `openai/openai-live-console` sample app ([GPT-Live guide](https://developers.openai.com/api/docs/guides/live)).
- Inference regions for WebRTC: not documented beyond SIP regional hosts and GeoIP routing.

---

## Q3. Is it truly full duplex? Turn detection, barge-in, cancellation, truncation, and the event vocabulary

### Takeaway
**GPT-Live is full duplex.** It listens while speaking, backchannels ("mm-hmm"), may interrupt the user, and decides by itself when to speak. There is no client-side VAD, commit, cancel or truncate, and no end-of-response event. Its only turn-taking control is `speech_eagerness`, set at startup to low, medium or high.

**The Realtime API is turn-based over two-way audio streams.** Server VAD or semantic VAD decides when the user has finished. When the user starts speaking, the default `interrupt_response` setting cancels the model's reply. Over WebRTC and SIP the server trims the unplayed audio itself; over WebSocket the client must send `conversation.item.truncate` with `audio_end_ms`.

### Cited Findings
**GPT-Live**
- "It can listen while it speaks, which the page calls 'full duplex'." Backend work continues even if the caller interrupts. — [GPT-Live guide](https://developers.openai.com/api/docs/guides/live)
- OpenAI states that GPT-Live "is not turn-based, but it natively supports turn detection." It "responds to interruptions and acknowledgements as they happen while delegated work runs in the background" and "handles background noise and silence without interrupting." — [OpenAI blog, 10 Sep 2026](https://openai.com/index/introducing-gpt-live-1-in-the-api/)
- The ChatGPT launch post says the model makes interaction decisions "many times per second": whether to speak, listen, pause, interrupt or call a tool. — [OpenAI "Introducing GPT-Live"](https://openai.com/index/introducing-gpt-live/) (seen only through search snippets)
- Backchannels: the model can produce brief listening sounds such as "mm-hmm" while the caller is still speaking, and a prompt's `Backchannel policy` controls them. On interruptions, "it may stop when the caller interrupts", but "may still speak over the caller for a moment". The model can also interrupt the caller. "Stopping speech leaves backend work running." — [Prompting GPT-Live](https://developers.openai.com/api/docs/guides/live-prompting)
- `speech_eagerness` takes `low`, `medium` (default) or `high` and is fixed at startup; changing it needs a new session. — [Managing GPT-Live sessions](https://developers.openai.com/api/docs/guides/live-conversations)
- Things GPT-Live removes or lacks:
  - Manual audio commits and voice-turn triggers: "Stream audio continuously; GPT-Live decides when to speak."
  - An end-of-response event: "GPT-Live has no corresponding event marking the end of each spoken response."
  - Over WebSocket, `session.output_audio.delta` has no timing fields and there is no output-audio-done event.
  - Sources: [Live migration guide](https://developers.openai.com/api/docs/guides/live-migration); [Voice WebSockets guide](https://developers.openai.com/api/docs/guides/voice-websockets)
- LiveKit's plugin describes the same behavior: "No client event creates, cancels, or truncates a response". On barge-in, the framework can stop playback, but "the model keeps talking until it stops on its own". "The model's context keeps the full turn even when playback is cut short." — [LiveKit GPT-Live plugin docs](https://docs.livekit.io/agents/models/realtime/plugins/gpt-live)
- `session.instructions.append` "can interrupt speech in progress", and muting input does not stop generated speech. — [Managing GPT-Live sessions](https://developers.openai.com/api/docs/guides/live-conversations)
- **GPT-Live client events:**
  - Session lifecycle: `session.start` (WebSocket only), `session.update` (accepts only `session.delegation.responses` settings), `session.close`.
  - Audio: `session.input_audio.append` (WebSocket only), `session.input_audio.mute`, `session.input_audio.unmute`.
  - Context: `session.instructions.append`, `session.thinking.append`, `session.commentary.append`.
  - Responses delegation: `response.item.create`, `response.create`.
  - SIP sideband: `transport.dtmf.send`.
  - Sources: [Managing GPT-Live sessions](https://developers.openai.com/api/docs/guides/live-conversations); [Live delegation](https://developers.openai.com/api/docs/guides/live-delegation); [Voice SIP guide](https://developers.openai.com/api/docs/guides/voice-sip)
- **GPT-Live server events:**
  - Session lifecycle: `session.started`, `session.warmed`, `session.updated`, `session.closed` (with `usage.seconds`, `reason`, and a session snapshot).
  - Acknowledgements: `session.thinking.appended`, `session.instructions.appended`, `session.commentary.appended`, `session.input_audio.muted`, `session.input_audio.unmuted`.
  - Transcripts and audio: `session.input_transcript.delta` and `session.output_transcript.delta` (with `delta`, `start_ms`, `end_ms`); `session.output_audio.delta` (WebSocket only).
  - Delegation: `session.delegation.created`; `response.event`, which wraps nested Responses events.
  - Status: `session.usage.updated`, `session.paused`, `session.resumed`, `error`.
  - SIP: `transport.ringing`, `transport.answered`, `transport.failed`, `transport.dtmf.received`.
  - `session.closed.reason` is one of `close_requested`, `expired`, `content`, `remote_hangup`, `connection_lost`.
  - Sources: [Managing GPT-Live sessions](https://developers.openai.com/api/docs/guides/live-conversations); [Live delegation](https://developers.openai.com/api/docs/guides/live-delegation); [Voice SIP guide](https://developers.openai.com/api/docs/guides/voice-sip)

**Realtime API**
- Turn detection modes:
  - `server_vad`, the default for speech-to-speech, chunks audio on silence.
  - `semantic_vad` uses a classifier to judge whether the user has finished. Its `eagerness` is `auto` (the default, "equivalent to `medium`"), `low` or `high`.
  - Setting `turn_detection: null` disables VAD; the client then commits audio manually with `input_audio_buffer.commit`.
  - `server_vad` parameters include `threshold` (0–1), `prefix_padding_ms` and `silence_duration_ms`. `create_response` and `interrupt_response` apply only to conversations, not transcription sessions.
  - Sources: [Realtime VAD guide](https://developers.openai.com/api/docs/guides/realtime-vad); [Realtime conversations](https://developers.openai.com/api/docs/guides/realtime-conversations)
- `idle_timeout_ms` fires `input_audio_buffer.timeout_triggered`. — [Realtime API reference](https://developers.openai.com/api/reference/resources/realtime)
- **Interruption:**
  - "By default, VAD cancels the ongoing response when speech starts (`interrupt_response`)."
  - "In WebRTC and SIP, the server truncates unplayed audio automatically."
  - "In WebSocket, the client must stop playback and send `conversation.item.truncate` with `item_id`, `content_index`, and `audio_end_ms`."
  - A cancelled response ends with `response.done` and `status: "cancelled"`. Truncation removes both the unplayed audio and its transcript.
  - Source: [Realtime conversations](https://developers.openai.com/api/docs/guides/realtime-conversations)
- **Realtime client events:**
  - Session: `session.update`.
  - Responses: `response.create`, `response.cancel`.
  - Conversation items: `conversation.item.create`, `conversation.item.delete`, `conversation.item.retrieve`, `conversation.item.truncate`.
  - Input audio: `input_audio_buffer.append` (each chunk at most 15 MB), `input_audio_buffer.commit`, `input_audio_buffer.clear`.
  - Output audio: `output_audio_buffer.clear` (WebRTC and SIP only).
  - Sources: [Realtime API reference](https://developers.openai.com/api/reference/resources/realtime); [Realtime conversations](https://developers.openai.com/api/docs/guides/realtime-conversations)
- **Realtime server events:**
  - Session and limits: `session.created`, `session.updated`, `rate_limits.updated`, `error`.
  - Input buffer: `input_audio_buffer.speech_started`, `speech_stopped`, `committed`, `cleared`, `timeout_triggered`, `dtmf_event_received` (SIP only); `output_audio_buffer.cleared`.
  - Conversation items: `conversation.item.added`, `.created`, `.done`, `.deleted`, `.retrieved`, `.truncated`.
  - Input transcription: `conversation.item.input_audio_transcription.delta`, `.completed`, `.failed`, `.segment`.
  - Response lifecycle: `response.created`, `response.output_item.added`, `response.output_item.done`, `response.content_part.added`, `response.content_part.done`, `response.done`.
  - Response content: `response.output_text.delta` and `.done`; `response.output_audio.delta` and `.done`; `response.output_audio_transcript.delta` and `.done`; `response.function_call_arguments.delta` and `.done`.
  - MCP: `mcp_list_tools.*` and `response.mcp_call.*`.
  - Sources: [Realtime conversations](https://developers.openai.com/api/docs/guides/realtime-conversations); [Realtime API reference](https://developers.openai.com/api/reference/resources/realtime); [Realtime with tools](https://developers.openai.com/api/docs/guides/realtime-mcp)
- `output_modalities` is either `["audio"]` or `["text"]`, never both. — [Realtime conversations](https://developers.openai.com/api/docs/guides/realtime-conversations)
- Out-of-band responses: `response.create` with `conversation: "none"`, custom `input` (or `[]`) and `metadata` produces a response that is not added to the conversation. — [Realtime conversations](https://developers.openai.com/api/docs/guides/realtime-conversations)

### Inferences
- **Choosing an API for barge-in.** A desktop agent that needs reliable, immediately effective barge-in (stop the moment the user says "stop") gets deterministic client control only from the Realtime API, through `response.cancel`, `output_audio_buffer.clear` and truncation.
- **GPT-Live interruptions.** Interruptions are model-decided. The client can stop *playback* locally, but the model's context still holds the full turn, and a 1.5–2 s cancellation delay has been reported (Q11). A GPT-Live client therefore needs its own local "hard mute playback" control.
- **Realtime structured intents.** Out-of-band text responses (`conversation: "none"` with tools forced) can extract a structured intent from the conversation without speaking. This is an option for feeding the planner alongside the spoken reply.
- **Event names.** The GA Realtime names differ from the 2024–25 beta names. GA uses `response.output_audio.delta`; the beta, from memory, used `response.audio.delta`. Samples and gateways written for the beta will mis-handle GA events. The beta names are recalled from memory, not re-verified.

### Gaps
- Numeric defaults for `server_vad` (`threshold`, `silence_duration_ms`), the per-level timeouts for `semantic_vad` `eagerness`, and the `idle_timeout_ms` range were not found on the pages read.
- No documented way to get server-side "audio actually played" positions from GPT-Live. The docs say to track playback in the client.

---

## Q4. Audio formats and rates, input transcription options, voices, and language support (Mandarin and mixed Chinese/English)

### Takeaway
- **Realtime audio:** PCM16 at 24 kHz mono, or G.711 μ-law or A-law.
- **GPT-Live audio over WebSocket:** PCM16 at 24 kHz or 16 kHz, or G.711 at 8 kHz. The same format applies to input and output and is fixed at startup. WebRTC and SIP negotiate the format themselves.
- **Streaming transcription:** `gpt-live-transcribe` (recommended; streams deltas), `gpt-realtime-whisper` and `gpt-transcribe`. Language codes include `cmn`, `yue`, `zh-cn`, `zh-tw` and `zh-hk`.
- **Voices:** the Realtime API has 10 built-in voices (`marin` and `cedar` recommended). GPT-Live has about 40 voices, prompt-designed custom voices, and many new voices added Oct–Dec 2026.
- **Mandarin quality:** no quantitative benchmark was found. Chinese press testing (July 2026) was qualitative and rated Doubao better at colloquial Chinese.

### Cited Findings
**Audio formats**
- Realtime `audio.input.format` is one of `audio/pcm` at `rate` **24000** ("the only supported sample rate"), `audio/pcmu` or `audio/pcma`. — [Realtime API reference](https://developers.openai.com/api/reference/resources/realtime); [Realtime conversations](https://developers.openai.com/api/docs/guides/realtime-conversations)
- GPT-Live WebSocket formats are `{"type":"audio/pcm","rate":24000}` (the default; mono signed 16-bit little-endian), `{"type":"audio/pcm","rate":16000}`, `{"type":"audio/pcmu","rate":8000}` and `{"type":"audio/pcma","rate":8000}`. They are "shared by input and output, not changeable mid-session". Send raw bytes with no WAV header; PCM chunks must have an even byte length. The examples use 4800-byte chunks, about 100 ms. Over WebRTC, "Omit `audio.format`." — [Voice WebSockets guide](https://developers.openai.com/api/docs/guides/voice-websockets); [Voice WebRTC guide](https://developers.openai.com/api/docs/guides/voice-webrtc)
- Optional Realtime input noise reduction: `audio.input.noise_reduction.type` is `near_field` (headsets) or `far_field` (laptop or conference-room mics), with `strength` from 0 to 1 (default 1). It defaults to `null`. — [Realtime API reference](https://developers.openai.com/api/reference/resources/realtime)

**Input transcription**
- In a Realtime speech-to-speech session, `audio.input.transcription.model` is one of `gpt-live-transcribe`, `gpt-transcribe` or `gpt-realtime-whisper`; Whisper-1 and the GPT-4o transcribe models shut down 26 Feb 2027. Other options:
  - `languages`: an array of codes, for `gpt-transcribe` and `gpt-live-transcribe`. Do not also send `language`.
  - `prompt`: not supported by `gpt-realtime-whisper`.
  - `keywords`.
  - `delay`: `minimal`, `low`, `medium`, `high` or `xhigh`, for `gpt-realtime-whisper` only. Lower delay gives earlier partials; higher delay can lower word error rate.
  - Source: [Realtime API reference](https://developers.openai.com/api/reference/resources/realtime); [Realtime transcription guide](https://developers.openai.com/api/docs/guides/realtime-transcription)
- `gpt-live-transcribe` "streams deltas and a final transcript per committed turn." It does not return language detection, word timestamps, speaker labels or confidence scores. `gpt-transcribe` returns detected `languages`. Language codes accept ISO 639-1, selected ISO 639-3 codes (`cmn`, `yue`) and `zh-cn`, `zh-tw`, `zh-hk`. The live transcription models do not support `server_vad` or `semantic_vad`; turns must be committed manually. — [Realtime transcription guide](https://developers.openai.com/api/docs/guides/realtime-transcription); [Realtime VAD guide](https://developers.openai.com/api/docs/guides/realtime-vad)
- Transcription events: `conversation.item.input_audio_transcription.delta` (partials), `.completed` and `.failed`. Input transcription is billed separately at its own rate. — [Realtime transcription guide](https://developers.openai.com/api/docs/guides/realtime-transcription); [Voice latency & cost](https://developers.openai.com/api/docs/guides/voice-latency-cost)
- GPT-Live produces native ASR transcripts, `session.input_transcript.delta` and `session.output_transcript.delta`, with `start_ms` and `end_ms` measured from session start. They have no item id and no completion event. Input and output captions update independently, so overlapping speech is supported. The model also offers "strong alphanumeric understanding, and keyword biasing." — [Managing GPT-Live sessions](https://developers.openai.com/api/docs/guides/live-conversations); [OpenAI blog, 10 Sep 2026](https://openai.com/index/introducing-gpt-live-1-in-the-api/)

**Voices**
- Realtime built-in voices: `alloy`, `ash`, `ballad`, `coral`, `echo`, `sage`, `shimmer`, `verse`, `marin`, `cedar`. "For best quality, we recommend using `marin` or `cedar`." The voice cannot change once audio has been emitted. — [Realtime conversations](https://developers.openai.com/api/docs/guides/realtime-conversations)
- GPT-Live voices:
  - The default voice is `marin`, and about 40 voices are listed, for example `luciernaga` and `yaz`. — [Managing GPT-Live sessions](https://developers.openai.com/api/docs/guides/live-conversations)
  - The 10 Sep 2026 API launch named Quartz, Ripple, Vesper, Willow, Stone, Gleam, Meridian, Bossa, Tempo, Beacon, Delta and Cinder. — [OpenAI blog, 10 Sep 2026](https://openai.com/index/introducing-gpt-live-1-in-the-api/)
  - 16 Oct 2026 added Nuri, Juni, Flitz (German), Brise, Sillage (French), Nira (Hindi), Harema, Shida (Japanese) and Noeul (Korean). — [Changelog](https://developers.openai.com/api/docs/changelog)
  - 18 Dec 2026 added `tanyang`, `bailin`, `senda`, `lino`, `yaz`, `orkun`, `sandeul`, `aabha`, `yomna` and `nader`, set via `session.audio.output.voice`. — [Changelog](https://developers.openai.com/api/docs/changelog)
- Custom voices:
  - Prompt-to-voice: `POST /v1/audio/voices` with `type: "prompt"`, plus an optional `script_hint` of up to 2,000 characters. Creation is free, with up to 100 per organisation, and these voices work **in GPT-Live only**.
  - Voices from recordings: eligible customers only, 20 per organisation, and a consent recording is required. Consent phrases exist in 16 languages, including Chinese `zh`. These voices work in GPT-Live, TTS, Realtime and Chat Completions. In Realtime they are set as `session.audio.output.voice: { "id": … }`.
  - `gpt-live-1.1` supports custom voices with English accents.
  - Neither kind is compatible with Zero Data Retention.
  - Source: [Custom voices guide](https://developers.openai.com/api/docs/guides/custom-voices)

**Languages and Mandarin**
- GPT-Live-1.1 "improves pronunciation, accent consistency, and transcription in multilingual voice conversations." — [Changelog](https://developers.openai.com/api/docs/changelog)
- GPT-Live prompting guidance:
  - Set the language in the prompt, for example "Speak [language] unless the user asks to switch."
  - Bilingual voices need both languages in `script_hint`.
  - For code-switching, instruct the model to keep the same voice and pace across the switch.
  - The guide says nothing specific about Mandarin.
  - Source: [Prompting GPT-Live](https://developers.openai.com/api/docs/guides/live-prompting)
- In 2025, `gpt-realtime` was claimed to "switch languages mid-sentence" *(2025 vendor claim)*. — [OpenAI blog, 28 Aug 2025](https://openai.com/index/introducing-gpt-realtime/)
- `gpt-realtime-translate` handles more than 70 input languages and 13 output languages; the announcement does not name Chinese. — [OpenAI blog, 7 May 2026](https://openai.com/index/advancing-voice-intelligence-with-new-models-in-the-api/)
- Chinese hands-on reviews of GPT-Live in ChatGPT (36Kr and Tencent News, 9 Jul 2026) are qualitative:
  - The full-duplex experience "caught up with" Doubao and Gemini.
  - Doubao is "最懂中文用户怎么说话" (best at understanding how Chinese users talk), while GPT-Live's strength is background search and reasoning during the chat.
  - The reviews point out that full duplex is not new: Gemini 3.1 Flash Live and ByteDance's Seeduplex already had it.
  - Sources: [36Kr](https://www.36kr.com/p/3888424954100608); [Tencent News](https://news.qq.com/rain/a/20260709A0AVJE00) (both seen only through search summaries)

### Inferences
- For a Chinese-speaking desktop user, pin transcription with `languages: ["zh-cn","en"]`, or `cmn` plus `en`, for mixed Chinese and English. In GPT-Live, state the language-switch policy explicitly in the prompt.
- The 18 Dec voice names `tanyang` and `bailin` look like pinyin, but the docs read do not say which languages those voices target.
- Mandarin quality has to be tested in-house before committing.

### Gaps
- **No quantitative Mandarin or code-switching benchmark** (WER, MOS, latency) for any OpenAI realtime or live model was found from OpenAI or independent sources.
- Which GPT-Live voices are designed for Mandarin, Cantonese or Chinese accents is not stated on the pages read.
- Supported codecs for WebRTC and SIP (for example Opus, G.711) are not listed in the docs read.
- A forum report, seen only via a search snippet, says the Live API "does not transcribe user speech". The docs contradict it by documenting `session.input_transcript.delta`. Not verified.

---

## Q5. Function calling and tools: declaration, call and response flow, asynchronous calls, MCP, and delegating to another model

### Takeaway
- **Realtime.** Tools live on the voice model itself: function tools in `session.tools` or `response.tools`, plus **remote MCP** tools that OpenAI calls server-side. A tool call arrives as a `function_call` item. You reply with `function_call_output`, then `response.create`. Since 2025 the model can keep talking while a call is pending (asynchronous function calling), and `gpt-realtime-2` added preambles and parallel calls narrated aloud.
- **GPT-Live.** The voice model has **no custom tools**. All tool use is delegated, in one of two modes:
  - **Responses delegation:** an OpenAI-hosted backend such as `gpt-6-luna`, `gpt-6-sol` or `gpt-6.3-astra` runs hosted tools, MCP and your function tools; your app executes the functions.
  - **Client delegation:** your own agent or planner runs the work and sends results back as spoken or silent context.
- In GPT-Live, speech and delegated work run independently.

### Cited Findings
**Realtime API**
- Function tools are declared as `{type: "function", name, description, parameters (JSON Schema)}` in `session.tools` via `session.update`, or per turn in `response.tools`. `tool_choice` examples include `"auto"`, `"none"` and `"required"`, and `parallel_tool_calls: false` appears in the examples. — [Realtime with tools](https://developers.openai.com/api/docs/guides/realtime-mcp)
- Call flow:
  1. The model emits a `function_call` item carrying `name`, `arguments` (a JSON string) and `call_id`. Argument streaming events are `response.function_call_arguments.delta` and `.done`.
  2. Your code runs the function.
  3. Send `conversation.item.create` with `type: "function_call_output"`, the same `call_id` and an `output` string.
  4. Send `response.create`; the example sets `tool_choice: "none"`.
  - Source: [Realtime conversations](https://developers.openai.com/api/docs/guides/realtime-conversations)
- Asynchronous function calling: "Long-running function calls will no longer disrupt the flow of a session", and the model can "continue a fluid conversation while waiting on results", natively in `gpt-realtime` *(2025 source; later models were not separately documented on this point)*. — [OpenAI blog, 28 Aug 2025](https://openai.com/index/introducing-gpt-realtime/)
- `gpt-realtime-2` adds preambles (short phrases before the main response, such as "let me check that") and parallel tool calls that it can "make audible." — [OpenAI blog, 7 May 2026](https://openai.com/index/advancing-voice-intelligence-with-new-models-in-the-api/)
- **MCP tools:**
  - Shape: `type: "mcp"`, `server_label`, `server_url` or `connector_id`, plus optional `authorization`, `headers`, `allowed_tools`, `require_approval` and `server_description`.
  - The Realtime API calls the server itself, so there is no `function_call_output` to send.
  - Approval: an `mcp_approval_request` item appears, and you answer with an `mcp_approval_response` carrying `approve`.
  - Events: `mcp_list_tools.in_progress`, `.completed` and `.failed`; `response.mcp_call_arguments.delta` and `.done`; `response.mcp_call.in_progress` and `.failed`.
  - "`response.done` can arrive before MCP calls finish", and you must send `response.create` yourself once they do.
  - `connector_id` is deprecated for models released after 1 Sep 2026. Use `server_url` instead, or `tunnel_id` with Secure MCP Tunnel.
  - Source: [Realtime with tools](https://developers.openai.com/api/docs/guides/realtime-mcp)
- The Realtime docs read describe no native delegation to another model. — [Realtime with tools](https://developers.openai.com/api/docs/guides/realtime-mcp)

**GPT-Live**
- What GPT-Live does not support:
  - Custom tools on the voice model: "function names and schemas belong to the backend."
  - Direct image input to the voice model. — [Live migration guide](https://developers.openai.com/api/docs/guides/live-migration)
- **Responses delegation** (`delegation.type: "responses"`):
  - `delegation.responses.model` is required. The guide names `gpt-6-luna` (default starting point), `gpt-6-sol` (more complex tasks) and `gpt-6.3-astra` (audio input).
  - Other settings: `instructions`, `tools`, `tool_choice`, `parallel_tool_calls`, `max_output_tokens` (at least 16), `service_tier` (`auto`, `default`, `flex` or `priority`, where `priority` means "Fast mode"), `reasoning` and `text`.
  - `include_input_audio` defaults to `false`. When `true`, each delegated request carries the transcript plus up to 15 s of audio from the caller's latest turn.
  - Hosted tools such as web search, file search, Code Interpreter, hosted shell and image generation are run by Responses. MCP, functions, custom tools, computer use, local shell and apply patch need your application to return results.
  - Sources: [Live delegation](https://developers.openai.com/api/docs/guides/live-delegation); [Changelog](https://developers.openai.com/api/docs/changelog)
- Function calls in Responses mode:
  1. Read completed `function_call` items from `response.output_item.done`, which arrive wrapped in a `response.event` envelope with `delegation_id`.
  2. Run the authorised action.
  3. Send `response.item.create` with a `function_call_output` carrying the matching `call_id`.
  4. Send `response.create` to resume; "Appending the result alone doesn't resume the backend."
  - Errors: `tool_outputs_required`, `function_call_outputs_required`, `responses_validation_failed` (nonfatal), `immutable_field_update`.
  - Source: [Live delegation](https://developers.openai.com/api/docs/guides/live-delegation)
- **Client delegation** (`{"delegation": {"type": "client", "acknowledgement_delay_ms": 800}}`):
  - `session.delegation.created` reports `offset_ms` and `delegation.id`. "Client-mode events don't include the task text."
  - Your backend sends results tagged with the `delegation_id`, using `session.commentary.append` (for the model to say aloud) or `session.thinking.append` (silent context). Each append is limited to 500 tokens.
  - Thinking and commentary appends cancel all pending automatic acknowledgements.
  - Source: [Live delegation](https://developers.openai.com/api/docs/guides/live-delegation)
- Concurrency: "GPT-Live keeps speaking while the backend runs … 'Live speech and delegated work continue independently.'" A completed backend response does not mean the user heard the answer. Interrupting speech does not cancel backend work. — [Live delegation](https://developers.openai.com/api/docs/guides/live-delegation)
- Delegation is triggered by the prompt's `Delegation policy` ("Delegate to the backend when / Do not delegate when"). For `gpt-live-1` the policy uses the token `Generate <|SpawnThinking|>` instead. "A spoken promise to check does not prove that backend work started." — [Prompting GPT-Live](https://developers.openai.com/api/docs/guides/live-prompting)
- Delegation targets can be any model or harness in client mode. OpenAI's own example delegates to a Codex thread and returns the result with a `delegation_id`. — [OpenAI blog, 10 Sep 2026](https://openai.com/index/introducing-gpt-live-1-in-the-api/); [Voice agents guide](https://developers.openai.com/api/docs/guides/voice-agents)
- Native "Decisions" integration (15 Oct 2026): "Live can call Decisions directly through native delegation, or Decisions can be triggered as transcript deltas arrive." — [Changelog](https://developers.openai.com/api/docs/changelog)

### Inferences
Three ways to map the voice front end onto "hand structured intents to a separate action planner":
- **A. GPT-Live with client delegation.** Your planner is the backend. It watches `session.delegation.created` plus the input transcripts, builds the task itself (the event carries no task text), and reports progress through `session.commentary.append`. This gives full control but means re-deriving intent from transcripts.
- **B. GPT-Live with Responses delegation.** Use a cheap backend (`gpt-6-luna` at $0.10/$0.50 per 1M tokens) whose only tool is, say, `submit_intent(schema)`. Your app receives the structured call through `response.event` and runs the planner. This produces a clean structured hand-off, at the cost of one more model hop.
- **C. Realtime `gpt-realtime-2.1` or `2.1-mini`** with the function tool directly on the voice model. The interrupt and cancel semantics are deterministic, and a screenshot can be sent as image input, but the API is turn-based rather than full duplex.

### Gaps
- Exact Realtime limits on tool count, schema size and call timeouts were not found.
- Whether `gpt-realtime-2.1` still documents "asynchronous function calling" under that name: only the 2025 announcement and the 2026 preamble and parallel-call features were found.
- The complete list of allowed backend models for Responses delegation is not given ("It doesn't list a complete set"). LiveKit's plugin defaults the backend to `gpt-5.6-luna`, whereas OpenAI's guide names `gpt-6-luna` ([LiveKit docs](https://docs.livekit.io/agents/models/realtime/plugins/gpt-live)). The two sources may differ in date.

---

## Q6. Image, screenshot and video input: is it supported, in what form, and at what cost? Can a session see a screen?

### Takeaway
- **Realtime:** yes, still images. Add `input_image` content parts (base64 data URLs, PNG or JPEG) to a user message. Price is $5 per 1M image tokens on 2.1 and $0.80 per 1M on 2.1-mini.
- **GPT-Live:** the voice model takes no images. `gpt-live-1.2` takes a **live video track over WebRTC, which can be a camera or a screen-capture track**, for an extra $0.02/min. Up to 8 sampled frames per delegation are forwarded to an image-capable Responses backend. Client-delegation backends receive no video.

### Cited Findings
- Realtime image input: "Add an `input_image` content part to a user message", with `image_url` as a data URL `data:image/{format};base64,...`. The guide lists support for `gpt-realtime-2` and `gpt-realtime`, and the model pages for 2.1, 2.1-mini and 1.5 also list image input. — [Realtime conversations](https://developers.openai.com/api/docs/guides/realtime-conversations); [gpt-realtime-2.1](https://developers.openai.com/api/docs/models/gpt-realtime-2.1); [gpt-realtime-2.1-mini](https://developers.openai.com/api/docs/models/gpt-realtime-2.1-mini)
- Image pricing per 1M tokens: `gpt-realtime-2.1`, `-2`, `-1.5` and `gpt-realtime` charge $5.00 input and $0.50 cached; `gpt-realtime-2.1-mini` and `gpt-realtime-mini` charge $0.80 input and $0.08 cached. — [Pricing](https://developers.openai.com/api/docs/pricing)
- In 2025 the app controlled which images were shared and when; images could be added "alongside audio or text" *(2025 source)*. — [OpenAI blog, 28 Aug 2025](https://openai.com/index/introducing-gpt-realtime/)
- GPT-Live does not support "Direct image input to the voice model: a specific image goes to a vision-capable backend. Changing views use a video track." — [Live migration guide](https://developers.openai.com/api/docs/guides/live-migration)
- Setting up video for `gpt-live-1.2` over WebRTC:
  - Add `addTransceiver("video", { direction: "sendonly" })` before creating the offer, so the offer includes `m=video` and H.264.
  - "Attach a camera or screen track later with `sender.replaceTrack(track)`"; stop with `replaceTrack(null)`.
  - Video and microphone audio share one WebRTC connection.
  - Sources: [Voice WebRTC guide](https://developers.openai.com/api/docs/guides/voice-webrtc); [GPT-Live guide](https://developers.openai.com/api/docs/guides/live)
- How video reaches the backend:
  - Up to eight sampled camera frames per delegation go to a Responses model that supports images; "Client mode doesn't receive video."
  - Large image payloads are better sent over WebSocket or sideband, because WebRTC data channel limits can be smaller.
  - Delegation can be triggered by visual events even when the caller is silent.
  - Video frames are not preserved in context summaries. With video shared, only microphone speech wakes a session from standby.
  - Sources: [Live delegation](https://developers.openai.com/api/docs/guides/live-delegation); [Prompting GPT-Live](https://developers.openai.com/api/docs/guides/live-prompting); [Managing GPT-Live sessions](https://developers.openai.com/api/docs/guides/live-conversations)
- Video pricing: `gpt-live-1.2` costs $0.07/min with video ($0.05 audio + $0.02 video). OpenAI's example: a 2-minute call with 1 minute of video costs $0.12 before backend charges. — [Pricing](https://developers.openai.com/api/docs/pricing); [Voice latency & cost](https://developers.openai.com/api/docs/guides/voice-latency-cost)
- LiveKit's GPT-Live plugin "doesn't support video or image input, including to the backend model." — [LiveKit GPT-Live plugin docs](https://docs.livekit.io/agents/models/realtime/plugins/gpt-live)

### Inferences
- **Can a session see the screen?** Yes, two ways:
  - With `gpt-live-1.2` plus Responses delegation, send a macOS screen-capture stream as the WebRTC video track. The backend sees sampled frames (at most 8 per delegation) at $0.02/min plus backend image-token costs. This needs native WebRTC with H.264 send.
  - With Realtime 2.1, send screenshots as `input_image` items when needed. The voice model sees them directly, at image-token prices.
- For a computer-use agent whose own planner already captures screenshots, client delegation keeps the voice layer blind, which is cheaper and more private. In that case the planner should send the voice layer short textual screen summaries through `session.thinking.append`.

### Gaps
- The token count per image or per video frame, and the image resolution and detail settings for Realtime, were not found.
- The sampling rate of GPT-Live video frames and the maximum video resolution were not found.

---

## Q7. Session limits: duration, context window, audio token accounting, truncation and summarisation, rate limits

### Takeaway
- **Realtime:** sessions last at most **60 minutes**. Context is **128k** on 2.x (32k output) and 32k on 1.5 (4,096 output). User audio counts as **10 tokens/s** and assistant audio as **20 tokens/s**. When context is full, the oldest items are dropped, which `retention_ratio` and `token_limits` tune. RPM/TPM limits depend on the account tier.
- **GPT-Live:** context is **128k**, summarised automatically in the background. Above 90% use, a replacement voice engine is started inside the same session. No numeric maximum duration is documented, though a close reason `expired` exists. Rate limits are concurrent-session caps per tier.

### Cited Findings
**Realtime**
- "The maximum duration of a Realtime session is **60 minutes**." — [Realtime conversations](https://developers.openai.com/api/docs/guides/realtime-conversations)
- Context and output limits: 128,000 / 32,000 for `gpt-realtime-2.1`, `2.1-mini` and `2`; 32,000 / 4,096 for `gpt-realtime-1.5`. — [Model pages](https://developers.openai.com/api/docs/models/gpt-realtime-2.1); [gpt-realtime-1.5](https://developers.openai.com/api/docs/models/gpt-realtime-1.5)
- Audio tokens:
  - User audio is "1 token per 100 ms (10 tokens/s, 600 tokens/min)"; assistant audio is "1 token per 50 ms (20 tokens/s, 1,200 tokens/min)".
  - "VAD filters out empty input audio, so it isn't billed."
  - "The full conversation is sent on every Response, so later turns cost more."
  - Usage is reported in `response.done` under `response.usage`.
  - Source: [Voice latency & cost](https://developers.openai.com/api/docs/guides/voice-latency-cost)
- Truncation:
  - When context is exceeded, the oldest messages are dropped. For a 32k model with 4,096 output tokens, the docs' example leaves 28,224 tokens for context.
  - `retention_ratio` defaults to 1.0. At 0.8, each truncation drops an extra 20% to leave headroom and preserve caching for longer.
  - `token_limits.post_instructions` caps the input per response (example value 8000).
  - `"truncation": "disabled"` makes an over-long conversation return an error instead.
  - Items can also be pruned manually with `conversation.item.delete`.
  - Source: [Voice latency & cost](https://developers.openai.com/api/docs/guides/voice-latency-cost)
- Rate limits for `gpt-realtime-2.1`, `2.1-mini`, `2` and `1.5` (RPM / TPM):
  - Free tier: not supported.
  - Build: 400 / 200,000.
  - Launch: 10,000 / 4,000,000.
  - Grow: 20,000 / 15,000,000.
  - Source: [gpt-realtime-2.1](https://developers.openai.com/api/docs/models/gpt-realtime-2.1); [gpt-realtime-1.5](https://developers.openai.com/api/docs/models/gpt-realtime-1.5); [gpt-realtime-2.1-mini](https://developers.openai.com/api/docs/models/gpt-realtime-2.1-mini)

**GPT-Live**
- Context and history limits:
  - The context window is 128,000 tokens, covering instructions, conversation text, and audio tokens not shown in the transcript.
  - "GPT-Live summarizes older history in the background."
  - Above 90% context use, "a replacement voice engine starts within the same session". It receives the original instructions and up to 8,192 tokens of history (recent messages plus a summary).
  - `instructions` can be up to 16,384 tokens. Startup history (`input`) can hold up to 128 messages and 8,192 tokens. Each append can be up to 500 tokens.
  - `session.usage.updated` reports `usage.seconds` and `context_window.usage_ratio`.
  - Source: [Managing GPT-Live sessions](https://developers.openai.com/api/docs/guides/live-conversations)
- Duration: no numeric maximum is documented. A `session.closed` reason of `expired` means the session "reached its duration limit". Outbound SIP calls are capped at 2 h connected and 3 min ringing. — [Managing GPT-Live sessions](https://developers.openai.com/api/docs/guides/live-conversations); [Voice SIP guide](https://developers.openai.com/api/docs/guides/voice-sip)
- Resuming and forking:
  - Dropped sessions cannot be resumed.
  - With `store: true` (default `false`) and a completed recording, a session can be forked: `wss://…/v1/live/sessions/{id}/fork` over WebSocket or `POST /v1/live/sessions/{id}/fork` over WebRTC.
  - Recordings are kept for 30 days and can be downloaded as stereo WAV from `GET /v1/live/sessions/{id}/content`.
  - Zero Data Retention disables forking.
  - Source: [Managing GPT-Live sessions](https://developers.openai.com/api/docs/guides/live-conversations)
- Standby (WebRTC only):
  - Settings: `session.wake_policy.type: "speech"`, `session.idle_timeout_s` (5–60), `wake_policy.vad_threshold` (0–1, default 0.5).
  - Events: `session.paused` and `session.resumed`.
  - "The first response after standby may be slower."
  - Source: [Managing GPT-Live sessions](https://developers.openai.com/api/docs/guides/live-conversations)
- Concurrent-session limits for `gpt-live-1`: Free not supported, Build 50, Launch 300, Grow 500. `gpt-live-1.1` has separate concurrent-session limits that apply across inference regions; no numbers are given. — [gpt-live-1](https://developers.openai.com/api/docs/models/gpt-live-1); [gpt-live-1.1](https://developers.openai.com/api/docs/models/gpt-live-1.1)
- LiveKit's plugin exposes `max_session_duration`, which opens a new connection that "replays the full conversation." — [LiveKit GPT-Live plugin docs](https://docs.livekit.io/agents/models/realtime/plugins/gpt-live)

### Inferences
- **Realtime context growth.** If both sides talk about equally, audio accumulates at roughly 900 tokens per minute of conversation (300 user + 600 assistant). A 60-minute Realtime session therefore fits inside 128k without truncation on 2.x. On 1.5's 32k context, truncation starts after roughly 30 minutes of dense talk.
- **Long-lived desktop sessions.** For an assistant that stays open all day, plan to reconnect at the 60-minute Realtime cap, re-seeding a summary. On GPT-Live, close sessions when idle or use WebRTC standby, because the duration limit is undocumented and active time is billed.

### Gaps
- The numeric maximum duration of a GPT-Live session.
- Concurrent-session limits for `gpt-live-1.1` and `gpt-live-1.2`.
- Whether the Realtime API has a separate concurrent-session cap beyond RPM/TPM.

---

## Q8. Latency: published and independently measured time to first audio and turn latency

### Takeaway
OpenAI publishes **no absolute latency numbers** in its docs, only relative claims. Artificial Analysis's speech-to-speech leaderboard (accessed Dec 2026) measures **average time to first audio (TTFA) on Big Bench Audio** as follows:
- **0.81 s:** `gpt-realtime-1.5` and gpt-realtime-mini (Oct '25).
- **0.85–0.97 s:** 2.1-mini and 2.1 at minimal reasoning effort.
- **1.14–1.22 s:** `gpt-realtime-2` at high and medium effort, and 2.1 at high effort.
- **1.24–1.40 s:** GPT-Live with Sol or Astra backends.

The fastest models on the board (Raon SpeechChat at 0.04 s, Gemini 4 Live at about 0.4 s) are much faster than any OpenAI model. Secondary sources report GPT-Live-1 turn-taking latency of about 0.8 s versus about 1.4 s for gpt-realtime-2.1; these numbers are not confirmed against OpenAI's own text.

### Cited Findings
- Artificial Analysis leaderboard, TTFA in seconds, measured as "average time to first audio on the Big Bench Audio dataset", lower is better (no last-updated date shown on the page):

  | Model | TTFA (s) |
  |---|---|
  | GPT-Realtime-1.5 | 0.81 |
  | GPT Realtime Mini (Oct '25) | 0.81 |
  | GPT-Realtime-2.1 Mini Minimal | 0.85 |
  | GPT-Realtime-2.1 Minimal | 0.97 |
  | GPT Realtime (Aug '25) | 0.98 |
  | GPT-Realtime-2 (Minimal) | 1.12 |
  | GPT-Realtime-2 (High) | 1.14 |
  | GPT-Realtime-2.1 High | 1.21 |
  | GPT-Realtime-2 (Medium) | 1.22 |
  | GPT-Live-1 (Sol, low) | 1.24 |
  | GPT-Live-1 (Astra, medium) | 1.34 |
  | GPT-Live-1.2 (Astra, high) | 1.40 |
  | GPT-Realtime-2.1 Mini High | 4.28 |

  The fastest models listed are Raon SpeechChat (0.04 s), Gemini 4 Live (High) (about 0.39–0.41 s) and Deepslate Opal (0.44 s). By index score the leaders are Gemini Live Duplex 1 (91) and Phonic 1.1 (90), with GPT-Live-1.2 (Astra, high) at 88. — [Artificial Analysis S2S leaderboard](https://artificialanalysis.ai/speech-to-speech)
- On the same board, "Conversational Dynamics" (the Full Duplex Bench subset) scores 92–97% for all OpenAI rows; GPT-Live-1 (Sol, low) scores highest at 97.3%. — [Artificial Analysis S2S leaderboard](https://artificialanalysis.ai/speech-to-speech)
- OpenAI's own claim: GPT-Live-1 "improves by 30 percentage points over GPT-Realtime-2.1" on Full Duplex Bench, with "large gains" in turn-taking latency. The page's extracted text gives no seconds figure. — [OpenAI blog, 10 Sep 2026](https://openai.com/index/introducing-gpt-live-1-in-the-api/)
- Secondary coverage reports turn-taking latency of about 0.8 s (0.798 s) for GPT-Live-1 on Full Duplex Bench v1, against 1.41 s for GPT-Realtime-2.1 and 1.63 s for GPT-Realtime-2, with the 0.798 s run made "with no backend". — [byteiota](https://byteiota.com/gpt-live-1-api-is-live-full-duplex-voice-for-developers/); [coursiv.io](https://coursiv.io/blog/gpt-live-1-api) (seen only through search summaries; numbers not confirmed on OpenAI's page)
- Speak (a language-tutoring customer) reports that interruptions during thinking pauses fell "by almost 80%" versus previous turn-based systems *(vendor-reported)*. — [OpenAI blog, 10 Sep 2026](https://openai.com/index/introducing-gpt-live-1-in-the-api/)
- Secondary blogs put `gpt-realtime-2` TTFA at 1.12 s at minimal effort and 2.33 s at high, citing Artificial Analysis. This conflicts with the current leaderboard's 1.14 s for High. — [buildfastwithai](https://www.buildfastwithai.com/blogs/openai-gpt-realtime-2-voice-ai-models) (seen only through a search summary)
- OpenAI's latency guidance is methodological only: measure from the end of a question to the first spoken reply, and track the median and p95. Higher reasoning effort "can increase latency and output token usage." — [Voice latency & cost](https://developers.openai.com/api/docs/guides/voice-latency-cost); [Voice agents guide](https://developers.openai.com/api/docs/guides/voice-agents); [gpt-realtime-2](https://developers.openai.com/api/docs/models/gpt-realtime-2)
- Connection-setup aids: WARP gives "fewer network round trips" (no figures published), and Instant Connect pre-establishes the WebRTC connection before the user speaks. — [WARP guide](https://developers.openai.com/api/docs/guides/realtime-webrtc-warp); [Voice WebRTC guide](https://developers.openai.com/api/docs/guides/voice-webrtc)

### Inferences
- **The two benchmarks measure different things.** TTFA on Big Bench Audio is a question-to-first-audio measure, and for GPT-Live rows it includes delegation to a reasoning backend. The ~0.8 s duplex turn-taking figure measures conversational responsiveness. For a desktop agent, perceived snappiness will depend mostly on how quickly the system acknowledges ("Okay, opening Finder…"). Action completion depends on the planner, not the voice model.
- **Realtime model choice for latency.** `gpt-realtime-2.1` or `2.1-mini` at `minimal` or `low` effort, or `gpt-realtime-1.5`, are the lowest-latency OpenAI options. High effort on mini (4.28 s) looks unsuitable for voice.

### Gaps
- No independent measurement of OpenAI latency **from mainland China or Asia**, or over real-world networks and telephony, was found. All the figures above come from benchmark harnesses.
- No published WARP latency savings.

---

## Q9. Pricing: audio and text in and out and cached input for each model, and rough cost per hour

### Takeaway
- **Realtime 2.1 / 2 / 1.5 / gpt-realtime:** audio $32 in, $64 out and $0.40 cached per 1M tokens. Text is $4 in and $24 out on 2.x, or $16 out on 1.5 and gpt-realtime.
- **2.1-mini:** audio $10 in, $20 out and $0.30 cached; text $0.60 in and $2.40 out.
- **GPT-Live:** a flat **$0.05/min active** ($3.00/h), **$0.02/min standby**, and $0.07/min with video on 1.2, billed per second. The backend model is billed separately; `gpt-6-luna` is $0.10/$0.50 per 1M tokens.
- **Rough per-hour cost:** the raw audio floor on Realtime 2.1 is $1.15 per hour of user speech plus $4.61 per hour of assistant speech. Artificial Analysis's benchmark-normalised cost per hour is about $10.75–11.31 for 2.1, $3.45–4.60 for 2.1-mini, and $4.47–7.50 for GPT-Live with a backend.

### Cited Findings
- Realtime prices from OpenAI's pricing page, standard tier, per 1M tokens:

  | Model | Audio in | Audio out | Audio cached | Text in | Text out | Text cached | Image in | Image cached |
  |---|---|---|---|---|---|---|---|---|
  | gpt-realtime-2.1 | $32 | $64 | $0.40 | $4 | $24 | $0.40 | $5 | $0.50 |
  | gpt-realtime-2.1-mini | $10 | $20 | $0.30 | $0.60 | $2.40 | $0.06 | $0.80 | $0.08 |
  | gpt-realtime-2 | $32 | $64 | $0.40 | $4 | $24 | $0.40 | $5 | $0.50 |
  | gpt-realtime-1.5 | $32 | $64 | $0.40 | $4 | $16 | $0.40 | $5 | $0.50 |
  | gpt-realtime | $32 | $64 | $0.40 | $4 | $16 | $0.40 | $5 | $0.50 |
  | gpt-realtime-mini | $10 | $20 | $0.30 | $0.60 | $2.40 | $0.06 | $0.80 | $0.08 |

  Source: [Pricing](https://developers.openai.com/api/docs/pricing)
- GPT-Live per-minute prices are below. "Sessions are billed per second", and backend model and tool charges are separate. — [Pricing](https://developers.openai.com/api/docs/pricing); [gpt-live-1.2](https://developers.openai.com/api/docs/models/gpt-live-1.2)

  | Model | Active audio | Active audio + video | Standby |
  |---|---|---|---|
  | gpt-live-1.2 | $0.05 | $0.07 | $0.02 |
  | gpt-live-1.1 | $0.05 | n/a | $0.02 |
  | gpt-live-1 | $0.05 | n/a | $0.02 |
- GPT-Live billing rules:
  - Active time covers speech, silence before the idle timeout, and waiting for backend work. "Muting the mic keeps the session active."
  - Session creation bills 15 s up front, credited against later charges.
  - Delegated Responses usage is counted from `response.completed` inside `response.event`.
  - Source: [Voice latency & cost](https://developers.openai.com/api/docs/guides/voice-latency-cost)
- Backend models for delegation, per 1M tokens (input / output / cached input):
  - `gpt-6-luna`: $0.10 / $0.50 / $0.01.
  - `gpt-6-sol`: $2.00 / $10.00 / $0.20.
  - `gpt-6.3-astra`: $8.00 / $40.00 / $0.40. Its audio understanding costs $8 per 1M input tokens, at about 1,200 tokens per minute of audio.
  - Source: [Pricing](https://developers.openai.com/api/docs/pricing)
- Transcription and translation (estimated per minute):
  - `gpt-live-transcribe`: $0.017/min.
  - `gpt-realtime-whisper`: $0.017/min.
  - `gpt-transcribe`: $0.0045/min.
  - `gpt-realtime-translate`: $0.034/min.
  - Legacy: `gpt-4o-mini-transcribe` $0.003/min and `gpt-4o-transcribe` $0.006/min.
  - Source: [Pricing](https://developers.openai.com/api/docs/pricing)
- Other pricing notes:
  - "Priority processing was renamed Fast mode on July 30, 2026"; no Fast or Flex rates are listed for realtime models.
  - Regional processing (data residency) adds 10% for models released on or after 5 Mar 2026.
  - Source: [Pricing](https://developers.openai.com/api/docs/pricing)
- Prompt caching is automatic and "best-effort, not guaranteed". Changing instructions or tools mid-session lowers the cache hit rate. — [Voice latency & cost](https://developers.openai.com/api/docs/guides/voice-latency-cost)
- Artificial Analysis cost metrics:
  - Benchmark cost normalised per hour of input audio: GPT-Realtime-2.1 High $10.75, Minimal $11.31; 2.1 Mini High $3.45, Minimal $4.60; GPT-Realtime-1.5 $11.44; GPT-Live-1 (Sol, low) $4.47, (Astra, medium) $5.83; GPT-Live-1.2 (Astra, high) $7.50.
  - Price per hour of audio for the gpt-realtime family: input $1.15/h, output $4.61/h; mini (Oct '25) $0.36 / $1.44.
  - Source: [Artificial Analysis S2S leaderboard](https://artificialanalysis.ai/speech-to-speech)
- Secondary reports say a 5-minute GPT-Live call with frequent tool calls can cost "substantially more than $0.25", because backend charges come on top. — [ibl.ai](https://ibl.ai/blog/gpt-live-1-full-duplex-voice-api-enterprise) (seen only through a search summary)

### Inferences
The arithmetic below combines OpenAI's token rates with their prices; it is my calculation, not a published figure.
- **Realtime 2.1, raw audio:** one hour of user speech is 36,000 tokens, or $1.15. One hour of assistant speech is 72,000 tokens, or $4.61. On 2.1-mini the same figures are $0.36 and $1.44.
- **Context re-billing dominates.** Each response re-sends the whole context. In a light hour (15 min of user speech, 15 min of assistant speech, about 60 responses, near-perfect caching), the cost on 2.1 is roughly $0.86 for fresh audio input, $0.31 for cached context and $1.15 for audio output. That totals about $2.3/h, plus reasoning tokens and about $0.26 of transcription. With poor caching the cost can rise several-fold. Artificial Analysis's roughly $11/h is a dense benchmark case.
- **GPT-Live:** $3.00 per active hour, $4.20 with video on 1.2, and $1.20 per standby hour, plus backend. Backend cost is negligible on `gpt-6-luna` (60 delegations of about 8k input tokens each cost around $0.05) but significant on `gpt-6.3-astra` (around $4–5/h before caching). Billing is per minute whether or not anyone talks, so idle sessions should be closed or put into standby.

### Gaps
- No Fast-mode or Flex price for Realtime or Live.
- No published price for prompt-generated voices beyond "Creating a voice is free". Recording-based custom voices are available through sales.

---

## Q10. Compatibility: OpenAI Agents SDK and helpers, and whether third-party OpenAI-compatible gateways and reverse proxies support realtime

### Takeaway
- **Agents SDK.** The OpenAI Agents SDK wraps the **Realtime API** (`RealtimeAgent` and `RealtimeSession`, with WebRTC, WebSocket and SIP transports) and the chained STT→LLM→TTS pipeline. No Agents SDK support for **GPT-Live** was found.
- **GPT-Live integrations.** GPT-Live is supported by LiveKit Agents (`GPTLiveModel`) and by partners Twilio, Telnyx, Bandwidth and Daily/Pipecat.
- **Gateways.** LiteLLM proxies both `/v1/realtime` and `/v1/live/sessions`, with caveats. A generic "OpenAI-compatible" gateway must handle WebSocket upgrades and must not rewrite query strings or subprotocols. WebRTC media cannot be relayed through an HTTP proxy at all.

### Cited Findings
- OpenAI's voice-agents guide lists the Agents SDK `RealtimeAgent` and `RealtimeSession` as "a browser-first starting point" for the Realtime API. The chained pipeline uses `Agent`, `function_tool`, `AudioInput`, `SingleAgentVoiceWorkflow` and `VoicePipeline` (from `agents.voice`). **No SDK classes are named for GPT-Live.** — [Voice agents guide](https://developers.openai.com/api/docs/guides/voice-agents)
- The Agents JS reference lists the transports `OpenAIRealtimeWebRTC`, `OpenAIRealtimeWebSocket` and `OpenAIRealtimeSIP`, the interface `RealtimeTransportLayer`, and extensions "Voice Agents on Twilio" and "Voice Agents on Cloudflare". GPT-Live is not mentioned. Only the sidebar could be read. — [openai-agents-js transport docs](https://openai.github.io/openai-agents-js/guides/voice-agents/transport)
- GPT-Live partners and samples: LiveKit, Twilio, Telnyx, Bandwidth and Daily/Pipecat; the sample app `openai/openai-live-console`; and Switchboard's "OpenAI Live Toolkit", a third-party React Native SDK for iOS. — [GPT-Live guide](https://developers.openai.com/api/docs/guides/live)
- LiveKit Agents:
  - The GPT-Live classes are `openai.realtime.GPTLiveModel` (Python `livekit-agents[openai]~=1.8`; Node `@livekit/agents-plugin-openai@1.x`) or `inference.DuplexModel`.
  - Model ids are `openai/gpt-live-1` (has an EU endpoint) and `openai/gpt-live-1.1`. A paid OpenAI tier is required.
  - Limits: no text-only modality, append-only context, and voice and instructions fixed for the session.
  - Source: [LiveKit GPT-Live plugin docs](https://docs.livekit.io/agents/models/realtime/plugins/gpt-live)
- LiteLLM proxy, GPT-Live routes:
  - Supports `WS /v1/live/sessions`, WebRTC `POST /v1/live/sessions` (201 with the SDP answer) and `…/{session.id}/attach`.
  - Virtual keys are read from `Authorization: Bearer`, the `api-key` header, or the `openai-insecure-api-key.<key>` subprotocol.
  - LiteLLM takes the model from `session.start` and "ignores a `?model=` query parameter."
  - Live sessions support only the `openai` and `azure` providers; Azure needs LiteLLM v1.112.0 or later.
  - "Guardrails are not supported on OpenAI Live sessions."
  - LiteLLM "drops any path in `api_base`, so a base URL behind a path prefix does not work."
  - The `/openai/v1/live/sessions` pass-through "is not billed as a Live session."
  - "OpenAI rejects a Live model on `/v1/realtime` with `invalid_model`."
  - Source: [LiteLLM live sessions docs](https://docs.litellm.ai/docs/live_sessions)
- LiteLLM Realtime routes: `WS /v1/realtime`, WebRTC, `WS /v1/realtime?intent=transcription` and `WS /v1/realtime/translations`. — [LiteLLM live sessions docs](https://docs.litellm.ai/docs/live_sessions)
- Protocol constraints a proxy must respect:
  - "GPT-Live rejects query parameters", including `dcid`, which must go in the body.
  - Realtime browser WebSockets authenticate through the `openai-insecure-api-key.<ephemeral>` subprotocol.
  - Realtime ephemeral keys are minted at `/v1/realtime/client_secrets` and are bound to the safety identifier set when minting.
  - Sources: [WARP guide](https://developers.openai.com/api/docs/guides/realtime-webrtc-warp); [Voice WebSockets guide](https://developers.openai.com/api/docs/guides/voice-websockets); [Voice WebRTC guide](https://developers.openai.com/api/docs/guides/voice-webrtc)

### Inferences
- **What breaks in typical gateways:**
  - Gateways that only implement REST chat completions have no `/v1/realtime` or `/v1/live/sessions` at all.
  - Nginx-style proxies that lack the `Upgrade`/`Connection` headers, or have short idle timeouts, will drop long WebSocket sessions.
  - Proxies that add or rewrite query strings break GPT-Live.
  - Proxies that strip `Sec-WebSocket-Protocol` break browser-style ephemeral auth.
  - Ephemeral `ek_` keys minted by a gateway only work if the gateway also relays `/v1/realtime/calls`; otherwise the client talks to `api.openai.com` directly.
  - WebRTC (`/v1/realtime/calls`, `/v1/live/sessions`): only the SDP POST goes through the proxy. Media flows directly between client and OpenAI over UDP, so it fails wherever OpenAI's media endpoints are unreachable.
- **Desktop client with a reverse proxy.** The robust setup is the **WebSocket** transport through a WebSocket-capable relay that holds the key. Pick a gateway that implements the newer `/v1/live/sessions` protocol explicitly; LiteLLM is one documented example.

### Gaps
- Whether Azure OpenAI or other clouds host `gpt-realtime-2.1` or `gpt-live-1.x` is implied by LiteLLM's Azure note but was not checked on Microsoft's docs.
- Whether the OpenAI Agents SDK (JS or Python) added GPT-Live support after the pages read: none was found. The Python SDK's `agents.realtime` module existed in 2025 but was not re-verified for 2026.
- No information was found on OpenRouter, Cloudflare AI Gateway or other public gateways supporting `/v1/live/sessions`.

---

## Q11. Known limitations and common failure modes reported in 2026

### Takeaway
- **GPT-Live** (docs plus forum):
  - It sometimes says it will check but never actually delegates.
  - `instructions.append` interrupts speech and is not always obeyed.
  - The first greeting and voice consistency are unreliable.
  - Barge-in cancellation can lag by 1.5–2 s, and the model may talk over the user briefly.
  - Background sounds can trigger replies.
  - There is no end-of-response event and no client cancel or truncate.
- **gpt-realtime-2:** reasoning and preambles added seconds of latency per tool call and caused split turns with long silences; some teams rolled back to 1.5.
- **Model churn:** frequent deprecations are themselves a reported pain point.

### Cited Findings
- Failure modes OpenAI itself lists for GPT-Live:
  - Brief overlap with the caller even when instructed to stop.
  - Resuming an answer the caller replaced, and answering during pauses.
  - Repeating questions before the caller can respond.
  - "Responding to background sounds."
  - "Speaking a promise to check without actually starting backend work."
  - Wording and behavior that vary between attempts.
  - "Hallucination risk from large context updates."
  - Interruptions that leave backend work running.
  - Source: [Prompting GPT-Live](https://developers.openai.com/api/docs/guides/live-prompting)
- Forum feedback on `gpt-live-1` (30 Sep to 19 Oct 2026):
  - `session.instructions.append` "often ignores the instruction or only partly follows it."
  - Appending instructions "cuts the model off mid-speech", and developers asked for a non-interrupting mode.
  - The initial greeting is inconsistent, and the first utterance can sound distorted.
  - A configured female voice occasionally switched to a male voice mid-sentence.
  - `session.commentary.append` "works sometimes."
  - OpenAI support (19 Oct 2026) confirmed that appends can interrupt speech, that acknowledgements do not confirm the words were spoken, and that putting the greeting in `session.input` "doesn't guarantee spoken output."
  - Source: [OpenAI forum thread](https://community.openai.com/t/important-feedback-improvements-for-gpt-live-1-api/1402227)
- Related forum threads, by title and last-activity date, as listed on the thread above:
  - 27 Oct 2026: the voice model acknowledges verbally but never delegates.
  - 8 Nov 2026: SIP greetings are delayed or glitched.
  - 1 Oct 2026: trouble with customer names and digit sequences.
  - 7 Dec 2026: "A 1.5–2 second delay in cancelling speech during user interruptions."
  - Source: [OpenAI forum thread](https://community.openai.com/t/important-feedback-improvements-for-gpt-live-1-api/1402227)
- `gpt-live-transcribe` transcription sessions have been reported to return only partial deltas and no final events. — [OpenAI forum](https://community.openai.com/t/realtime-transcription-problem-gpt-live-transcribe-no-final-events-received/1397959) (seen only through a search summary)
- `gpt-realtime-2` reports:
  - It "splits acknowledgment + next-step into separate turns, causing 5–20s caller silence"; rolling back to `gpt-realtime-1.5` was confirmed as an A/B fix. — [OpenAI forum](https://community.openai.com/t/gpt-realtime-2-splits-acknowledgment-next-step-into-separate-turns-causing-5-20s-caller-silence-rollback-to-gpt-realtime-1-5-confirmed-as-a-b-fix/1381276) (title seen only through search)
  - A developer reported "0–20% success, up to 14s response time (preambles + reasoning tokens add ~6s of overhead per tool call, and the model frequently ignores conditional parameter constraints defined in the tool description)". — Forum post surfaced by a search summary, probably from the [gpt-realtime deprecation thread](https://community.openai.com/t/gpt-realtime-now-shows-deprecated-impact-on-deterministic-voice-agent-architectures-please-do-not-deprecate/1387746); not fetched directly, so treat it as anecdotal.
  - Bug report: "gpt-realtime-2 Produces Nonsense Spoken Responses That Are Not Captured in the Logged Transcript." — [OpenAI forum](https://community.openai.com/t/bug-report-gpt-realtime-2-produces-nonsense-spoken-responses-that-are-not-captured-in-the-logged-transcript/1382206/1) (title only)
- Developers objected to the deprecation of `gpt-realtime` because of its "impact on deterministic voice agent architectures." — [OpenAI forum](https://community.openai.com/t/gpt-realtime-now-shows-deprecated-impact-on-deterministic-voice-agent-architectures-please-do-not-deprecate/1387746) (title only)
- Structural limits of GPT-Live:
  - No text-only output.
  - Context is append-only: items can be added but not edited or deleted.
  - Voice and instructions cannot change mid-session; changing them raises a `RealtimeError` in LiveKit.
  - Over WebSocket, output audio has no timing fields and there is no audio-done event.
  - Sources: [LiveKit GPT-Live plugin docs](https://docs.livekit.io/agents/models/realtime/plugins/gpt-live); [Voice WebSockets guide](https://developers.openai.com/api/docs/guides/voice-websockets)
- Structural limits of the Realtime API:
  - Over WebSocket, the client must truncate unplayed audio itself; otherwise the model's context contains speech the user never heard.
  - Sessions are capped at 60 minutes.
  - The mini model "is significantly cheaper but weaker at instruction following and function calling."
  - Sources: [Realtime conversations](https://developers.openai.com/api/docs/guides/realtime-conversations); [Voice latency & cost](https://developers.openai.com/api/docs/guides/voice-latency-cost)

### Inferences
- **Confirm actions in the app, not in speech.** For a computer-use agent, never treat the voice model's spoken "OK, doing it" as proof that an action was dispatched. Gate on the actual delegation, function-call or planner event. Speak results only after the planner confirms; OpenAI's docs give the same advice.
- **Deterministic control and fixed wording.** Barge-in-to-stop and fixed confirmation phrases should be controlled by the app: local playback mute and app-played audio for fixed phrases. Neither GPT-Live nor Realtime with reasoning guarantees exact wording.
- **Hedge against model churn.** Abstract the model and protocol layer so the app can switch between GPT-Live, Realtime and non-OpenAI duplex models (Gemini Live and others lead the Artificial Analysis board).

### Gaps
- Forum threads were mostly seen by title or summary. Their resolution status, and any fixes in `gpt-live-1.1` or `1.2`, are unknown.
- No systematic 2026 independent reliability study of tool-call accuracy under barge-in was found.
