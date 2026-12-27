# Realtime full-duplex speech-to-speech ("live") voice APIs from vendors other than OpenAI and Google, outside China — state as of 21 December 2026

Scope: xAI, Anthropic, Microsoft, Amazon, Meta, Mistral, Cohere, Thinking Machines, plus voice-agent specialists (ElevenLabs, Hume, Deepgram, Cartesia, AssemblyAI, Kyutai/Gradium, Sesame, Ultravox/Inworld, Phonic, and others found during research). OpenAI and Google are excluded except where they appear as a component inside another vendor's product (for example Azure Voice Live hosts gpt-realtime). All web pages were accessed on 2026-12-21 unless another date is given. "AA" means Artificial Analysis. Their Speech to Speech Index launched 23 June 2026 and combines Big Bench Audio (speech reasoning), a Full Duplex Bench subset (conversational dynamics) and τ-Voice (agentic tasks). Their Speech Agent Arena launched 24 August 2026 and is a blind preference test that also reports task success.

---

## Q1. Which vendors offer a true realtime speech-to-speech API, and under what product names, model IDs, status and dates?

### Takeaway
Eight non-OpenAI, non-Google, non-Chinese vendors offer a usable hosted realtime voice API that is native, or close to native, speech-to-speech as of December 2026:
- xAI Grok Voice 3.0 (GA)
- ElevenLabs Eleven Realtime v1 (gradual rollout)
- Microsoft Voice Live: `azure-realtime`, plus the `microsoft-realtime-flash-1` preview, plus hosted gpt-realtime
- Amazon Nova 2 Sonic and Nova 2.5 Sonic (GA)
- Meta Muse Realtime Voice (launched 17 Dec 2026)
- Phonic 1.1
- Ultravox (now owned by Inworld). The input side is native audio; the output side is unclear.
- Thinking Machines Inkling Interaction (preview behind a waitlist)

The following do NOT offer a true speech-to-speech realtime API:
- Anthropic: none at all.
- Hume: EVI was shut down on 13 Nov 2026.
- Sesame: no public API for its production voice.
- Cohere: speech recognition only.
- Mistral: cascaded pipeline only.
- Deepgram, AssemblyAI, Cartesia, Inworld Realtime: cascaded pipelines sold as realtime APIs.
- Kyutai/Gradium: open-source Moshi plus hosted STT/TTS only.

### Cited Findings

**xAI (Grok Voice / Voice Agent API)**
- Current models: `grok-voice-latest` is an alias for `grok-voice-3.0`, the flagship recommended for new integrations. `grok-voice-2.0` is deprecated. Moving to 3.0 keeps the same endpoint, session parameters, events and price — [docs.grok.com voice agent guide](https://docs.grok.com/developers/model-capabilities/audio/voice-agent)
- Grok Voice 3.0 launched 14 October 2026 at an unchanged price, and the alias was upgraded automatically. These are secondary reports — [usagepricing.com](https://www.usagepricing.com/blueprint/activity/xai-2026-10-14-grok-voice-3-launch); [techenclave](https://techenclave.com/news/items/xai-releases-grok-voice-3-and-upgrades-the-latest-api-alias)
- The original Grok Voice Agent API launch page (2025) listed a flat $0.05 per minute. That price is stale and is superseded by the 3.0 price in Q9 — [x.ai/news/grok-voice-agent-api](https://x.ai/news/grok-voice-agent-api), as summarised by search; I did not fetch it directly.
- Naming has shifted:
  - The x.ai documentation URLs now 301-redirect to docs.grok.com, and the endpoint shown is `wss://api.grok.com/v1/realtime` — [docs.grok.com](https://docs.grok.com/developers/model-capabilities/audio/voice-agent)
  - Third-party docs still show `wss://api.x.ai/v1/realtime` — [LiteLLM](https://docs.litellm.ai/docs/providers/xai_realtime)
  - LiveKit and AA now label the vendor "SpaceXAI" — [LiveKit SpaceXAI plugin page](https://docs.livekit.io/agents/models/realtime/plugins/spacexai.md); [AA](https://artificialanalysis.ai/speech-to-speech)

**ElevenLabs**
- Eleven Realtime is a speech-to-speech family with model IDs `eleven_realtime_v1_mini` (the default) and `eleven_realtime_v1_max`. The docs describe each Realtime model as "a complete voice agent". The models are "rolling out gradually and may not yet be available in your workspace" — [ElevenLabs models doc](https://elevenlabs.io/docs/overview/models)
- Launched 20 October 2026, per secondary press — [The Decoder](https://the-decoder.com/elevenlabs-releases-two-new-speech-to-speech-models-designed-for-real-time-ai-conversations/); [realsound.jp](https://realsound.jp/tech/2026/10/post-2559547.html)
- A press headline reports a data-residency (India) restriction on the Max model. I saw only the headline — [techenclave](https://techenclave.com/news/items/elevenlabs-launches-realtime-voice-models-with-an-india-residency-limit-on-max)
- The cascaded product is called ElevenAgents (formerly Conversational AI). AA lists its default cascaded system as of October 2026 as Scribe v3 Live (speech recognition) + DeepSeek V4.1 Flash (LLM) + Eleven v4 Turbo (TTS) — [AA speech-to-speech page](https://artificialanalysis.ai/speech-to-speech)

**Microsoft (Azure / Foundry)**
- The Voice Live API is a fully managed "speech-to-speech" interface (Foundry Tools). Its model table, updated 2026-12-21, includes:
  - `gpt-realtime-2.1` (global, data-zone and regional variants), `gpt-realtime-2.1-mini`, `gpt-realtime-1.5`, `gpt-realtime`, `gpt-realtime-mini`
  - Cascaded text models: `gpt-4o`, `gpt-4.1` (+mini/nano), `gpt-5` through `gpt-5.6-terra`/`-luna`, `gpt-6.1-sol`, `gpt-6-luna`
  - `phi4-mm-realtime` (preview), `microsoft-realtime-flash-1` (preview)
  - `azure-realtime`
  
  — [Voice Live overview](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/voice-live)
- `azure-realtime` is described as "a dedicated real-time model that uses a curated set of native voices". It requires API version `2026-01-01-preview` or later — [Voice Live how-to](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/voice-live-how-to)
- `microsoft-realtime-flash-1` (preview) is "a cost-efficient speech-to-speech model in the Voice Live Lite tier designed for conversational and tool-calling scenarios". It takes audio and text in, and produces output only through Azure TTS voices — [Voice Live how-to](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/voice-live-how-to)
- OpenRouter gives Realtime Flash 1 a release date of 11 December 2026 and serves it only via Azure — [OpenRouter](https://openrouter.ai/microsoft/realtime-flash-1)
- Voice agents in Foundry Agent Service are now generally available (Tech Community post title) — [Tech Community](https://techcommunity.microsoft.com/blog/azure-ai-foundry-blog/voice-agents-in-microsoft-foundry-agent-service-now-generally-available/4573013)
- The MAI models are speech components, not speech-to-speech models:
  - MAI-Voice-1 and MAI-Voice-2-Flash (preview) are TTS models
  - MAI-Transcribe-2, MAI-Transcribe-2.5 (preview) and MAI-Transcribe-2-streaming (preview) are transcription models that can be used inside Voice Live
  
  — [Voice Live how-to](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/voice-live-how-to); [MAI voices](https://learn.microsoft.com/azure/ai-services/speech-service/mai-voices)
- Azure OpenAI's own realtime endpoint is not covered separately here. Voice Live uses the same event model and hosts the gpt-realtime family — [Voice Live overview](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/voice-live)

**Amazon (Bedrock)**
- Nova 2 Sonic, `amazon.nova-2-sonic-v1:0`:
  - Launched 2 December 2025. "EOL no sooner than" 2 December 2026. Lifecycle is still Active.
  - Context window 1M tokens; max output 64K
  
  — [Bedrock model card](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-nova-2-sonic.md)
- Nova 2 Sonic refreshes were deployed in place, with no API change:
  - March 2026: p50 latency 150 ms lower, Polly-compatible voices, better turn-taking on 8 kHz telephony audio
  - May 2026: 88% fewer speech-generation hallucinations on an internal set
  
  — [Nova 2 release notes](https://docs.aws.amazon.com/nova/latest/nova2-userguide/release-notes.md)
- Nova 2.5 Sonic, `amazon.nova-2-5-sonic`:
  - Launched 5 October 2026. Billed as improved reasoning, instruction following and tool-calling accuracy, with lower latency.
  - Context 256K tokens; EOL no sooner than 5 October 2027
  
  — [Bedrock model card](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-nova-2-5-sonic.md)
- The original Nova Sonic (2025) still appears on AA's arena as "Nova Sonic" — [AA arena](https://artificialanalysis.ai/speech-to-speech/arena)

**Meta**
- Muse Realtime Voice, model ID `muse-realtime-voice-1.0`, is on the Meta Model API — [dev.meta.ai model page](https://dev.meta.ai/models/muse-realtime-voice/)
- Released to developers 17 December 2026, with LiveKit and Pipecat integrations from launch — [TestingCatalog](https://www.testingcatalog.com/meta-releases-muse-realtime-voice-for-developers/)
- Meta also offers a separate STT model, Muse Voice Transcribe — [Meta developer page](https://developer.meta.com/ai/models/muse-voice-transcribe/)

**Thinking Machines Lab**
- Inkling Interaction was announced 17 December 2026. It is a model from the Inkling 2 family with ~410B total and ~11.6B active parameters.
- The "Interaction API" is a preview for "a small group of design partners and enterprise customers", with a waitlist for everyone else and general opening planned "in the coming months". A free playground is open to US adults.

— [Thinking Machines launch post](https://thinkingmachines.ai/news/inkling-interaction/)

**Phonic**
- The latest model is Phonic-1.1, model ID `phonic-1.1`. The docs call it "the most advanced speech-to-speech model for agentic tasks" — [Phonic docs](https://docs.phonic.co)
- AA lists both "Phonic 1 (High)" and "Phonic 1.1 (High)" — [AA](https://artificialanalysis.ai/speech-to-speech)

**Ultravox → Inworld**
- Inworld acquired Ultravox (formerly Fixie, based in Seattle). Inworld's blog post is dated 30 September 2026. Built-in Inworld voices on Ultravox were moved to Realtime TTS-2 — [Inworld blog](https://inworld.ai/blog/inworld-acquires-ultravox); [GeekWire](https://www.geekwire.com/2026/seattle-voice-ai-startup-ultravox-formerly-known-as-fixie-acquired-by-inworld/)
- Ultravox v0.7 (4 December 2025) moved to a GLM 4.6 backbone. This is stale (2025), and GLM is a Chinese-developed open-weight model — [Ultravox blog](https://www.ultravox.ai/blog/introducing-ultravox-v0-7-the-world-s-smartest-speech-understanding-model)
- Inworld also runs its own "Realtime API", described as a research preview, which is a cascaded STT + LLM + TTS pipeline (see Q2) — [Inworld docs](https://docs.inworld.ai/realtime/overview.md); [Inworld docs (search snippet)](https://docs.inworld.ai/docs/realtime)

**Vendors without a true speech-to-speech API**
- **Anthropic:**
  - The Claude Platform docs (searched 2026-12-21 for voice/audio/realtime) contain no realtime, audio-input or audio-output endpoint.
  - The OpenAI-SDK compatibility page states: "Audio and file inputs are not supported. A request that includes an input_audio or file content part returns a 400 error."
  
  — [Claude docs: OpenAI SDK compatibility](https://platform.claude.com/docs/en/cli-sdks-libraries/libraries/openai-sdk)
- **Hume:**
  - Official developer docs (as quoted in search results) said: "Hume is sunsetting the TTS and EVI APIs. Access ends November 13, 2026 at 12:01 a.m. EST … Any data in your account is permanently deleted after November 13, 2026."
  - As of 2026-12-21, the former EVI overview URLs only document the "Audio Decisions API".
  
  — [dev.hume.ai EVI overview](https://dev.hume.ai/docs/empathic-voice-interface-evi/overview); [dev.hume.ai speech-to-speech overview](https://dev.hume.ai/docs/speech-to-speech-evi/overview); [stork.ai migration article](https://www.stork.ai/blog/hume-ai-alternatives-2026)
- **Sesame:** Secondary sources from late 2026 say the production voice still has "no API, no model ID". Only the open-weight CSM-1B is available to outsiders, for example via OpenRouter — [OrcaRouter](https://www.orcarouter.ai/blog/sesame-preview-android-launch); [OpenRouter Sesame](https://openrouter.ai/sesame)
- **Cohere:** Its only audio products are speech recognition:
  - cohere-transcribe-03-2026 (released 26 March 2026, 2B parameters, Apache 2.0)
  - Transcribe 2
  
  — [Cohere changelog](https://docs.cohere.com/changelog/cohere-transcribe-03-2026); [Cohere Transcribe docs](https://docs.cohere.com/docs/transcribe)
- **Mistral:** All of its voice products are speech recognition, TTS, or a cascaded agent:
  - Voxtral Realtime / Voxtral Mini Transcribe Realtime, a streaming speech recognition model released 4 February 2026
  - Voxtral TTS, released 23 March 2026
  - Voxtral 3, which adds a LiveKit-based "voice agent SDK"; its announcement says "Each stage is a separate model" (cascaded)
  
  — [Voxtral Transcribe 2](https://mistral.ai/news/voxtral-transcribe-2); [Voxtral TTS](https://mistral.ai/news/voxtral-tts/); [Voxtral 3](https://mistral.ai/news/voxtral-3/)
- **Kyutai / Gradium:**
  - Moshi is open-source and scores 4.4% on Big Bench Audio on AA.
  - Gradium (a Kyutai spin-off founded September 2025, $70M seed) sells streaming STT and TTS over WebSocket but no hosted speech-to-speech model.
  
  — [AA](https://artificialanalysis.ai/speech-to-speech); [TechCrunch](https://techcrunch.com/2025/12/02/paris-based-ai-voice-startup-gradium-nabs-70m-seed); [Gradium docs](https://docs.gradium.ai/guides/introduction)

**Other native speech-to-speech entries on AA from vendors not obviously Chinese (country of origin and API availability not verified; Fish Audio and LingX in particular are unclear)**
- Fish Audio "Realtime1-Mini" (index 85)
- Deepslate "Opal"
- Boson AI "Higgs Realtime"
- Salesforce "SOV-Omni-1-Mini"
- NVIDIA "PersonaPlex" and "Nemotron Voicechat"
- Krafton "Raon SpeechChat"
- LingX "LingX-Live-1"

— [AA](https://artificialanalysis.ai/speech-to-speech)

### Inferences
- The field changed sharply in October–December 2026. Grok Voice 3.0, Nova 2.5 Sonic, Eleven Realtime, Inworld's purchase of Ultravox, Hume's shutdown, Muse Realtime Voice and Inkling Interaction all fall in that window. Notes or blog posts from earlier in 2026 are likely to be wrong about this landscape.
- Hume EVI must be dropped from any shortlist. Integrating Hume now would be integrating a discontinued product.

### Gaps
- I could not open xAI's official 3.0 launch post. The 14 October 2026 date rests on secondary sources.
- I did not find a Microsoft launch post for `azure-realtime` with a date. Who built the model (Microsoft in-house or another vendor) is not stated.
- Whether Thinking Machines' API opened beyond design partners after 17 December 2026 is unknown.

---

## Q2. Architecture: native speech-to-speech or cascaded (STT → LLM → TTS)? Can the LLM be swapped?

### Takeaway
- **Native or bundled single model, LLM not swappable:** Grok Voice, Eleven Realtime, Nova Sonic, Phonic, and Microsoft's `azure-realtime` and `microsoft-realtime-flash-1`. Flash-1 uses native audio input but Azure TTS for output.
- **Native voice model in front of a reasoning backend you supply ("bring your own agent"):** Meta Muse Realtime Voice and Thinking Machines Inkling. This matches the "voice front-end + separate planner" pattern almost exactly.
- **Cascaded with free choice of LLM:** ElevenAgents, Deepgram, Inworld Realtime, Cartesia Managed Agents, AssemblyAI, Mistral, and the non-realtime models inside Azure Voice Live.

### Cited Findings
- **Grok:** The voice API exposes `reasoning.effort` "high" (default) or "none". No mechanism to supply a different LLM is documented — [docs.grok.com](https://docs.grok.com/developers/model-capabilities/audio/voice-agent)
- **Eleven Realtime:** The models "bundle speech recognition, turn-taking, an LLM, and voice into one tuned system". ElevenAgents (cascaded) bills the LLM separately "at cost", and the LLM is chosen in the agent's "Primary LLM selector" — [ElevenLabs models](https://elevenlabs.io/docs/overview/models); [ElevenLabs help center](https://elevenlabs.io/docs/help-center/product/eleven-agents/how-much-does-eleven-agents-cost)
- **Azure Voice Live:**
  - Non-realtime text models (gpt-4.1, gpt-5.x and others) are run as Azure speech-to-text → LLM → Azure TTS. The gpt-realtime models take native audio and can optionally output Azure TTS voices — [Voice Live overview](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/voice-live)
  - Some models (the snippet named gpt-5.5, gpt-5.4-mini and gpt-5.4-nano) are "supported and tested … but aren't pre-deployed" and can be used through Bring Your Own Model (BYOM). This comes from a search-result snippet of the overview page; the 2026-12-21 fetch of that page did not include this paragraph — [Voice Live overview](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/voice-live)
  - BYOM and Foundry Agent Service need a Foundry resource. Azure Speech resources don't support them — [Voice Live how-to](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/voice-live-how-to)
- **Nova 2.5 Sonic:** "Real-time bidirectional speech understanding and generation in a single model" — [Bedrock model card](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-nova-2-5-sonic.md)
- **Meta Muse:**
  - The voice model "handles the spoken conversation" while "your agent, or a Muse model" handles reasoning and actions — [dev.meta.ai](https://dev.meta.ai/models/muse-realtime-voice/)
  - When deeper work is needed it hands off to a text backend "and keeps talking while it runs". The backend can be client-side (your own agent) or server-side (a Muse model with tools) — [TestingCatalog](https://www.testingcatalog.com/meta-releases-muse-realtime-voice-for-developers/)
- **Inkling Interaction:** Interactivity is part of the model itself. It "can fork branches that call tools directly or start longer backend sessions, then merge results back", and API users "can connect their own backend model" — [Thinking Machines](https://thinkingmachines.ai/news/inkling-interaction/)
- **Phonic:** Models "hear the caller's audio directly and reply in speech, without a separate text step". Pricing has "no LLM pass-throughs" — [Phonic docs](https://docs.phonic.co)
- **Ultravox:** "understands speech directly without relying on traditional ASR pipelines". Its docs do not say whether output speech is native or generated by a separate TTS — [Ultravox docs](https://docs.ultravox.ai/gettingstarted)
- **Deepgram Voice Agent:**
  - Listen: Deepgram STT only.
  - Think: managed `open_ai`, `anthropic`, `google`, `groq`, `nvidia`, plus `aws_bedrock` or any custom endpoint.
  - Speak: Deepgram Aura-2/Flux TTS, ElevenLabs, Cartesia, OpenAI or AWS Polly.
  
  — [Deepgram configure guide](https://developers.deepgram.com/docs/configure-voice-agent)
- **Inworld Realtime:** "Connects STT, the LLM you choose, and TTS in one spoken conversation over a single WebSocket or WebRTC connection" — [Inworld docs](https://docs.inworld.ai/realtime/overview.md)
- **Cartesia Managed Agents** (successor to the Line SDK): Cartesia handles listening, turn-taking, interruptions and tool calls, while "an AI model you choose decides each reply". Cartesia stops hosting Line SDK agents on 1 December 2026. These details come from a search summary of Cartesia's post — [Cartesia blog](https://cartesia.ai/blog/introducing-line-for-voice-agents)
- **AssemblyAI:**
  - The cascade is AssemblyAI-STT-3.7-Realtime-Agent + an OpenAI-compatible "LLM Gateway" + its TTS. The example code uses `claude-haiku-4-5-20251001`.
  - AssemblyAI's own blog argues that cascaded is "the production answer today".
  
  — [AssemblyAI migration blog, 14 Dec 2026](https://assemblyai.com/blog/migrating-from-openai-realtime-api-to-assemblyai-voice-agent-api); [AssemblyAI architectures blog](https://assemblyai.com/blog/best-speech-to-speech-voice-agent-api)
- **Mistral Voxtral 3:** Cascaded. "Each stage is a separate model": transcription → a general LLM such as Mistral Small → TTS — [Voxtral 3](https://mistral.ai/news/voxtral-3/)
- **Anthropic:** Claude can sit inside a cascade as the "think" model:
  - Deepgram lists `anthropic` as a managed provider — [Deepgram](https://developers.deepgram.com/docs/configure-voice-agent)
  - AssemblyAI's sample uses Claude Haiku 4.5 — [AssemblyAI](https://assemblyai.com/blog/migrating-from-openai-realtime-api-to-assemblyai-voice-agent-api)
  - Meta Muse and Inkling accept your own agent or backend model — [Meta](https://dev.meta.ai/models/muse-realtime-voice/); [Thinking Machines](https://thinkingmachines.ai/news/inkling-interaction/)

### Inferences
- For an architecture where the voice layer only converses and hands structured intents to a separate planner, Meta Muse ("voice model + your agent, keeps talking while the backend runs") and Inkling ("fork branches → merge results") are designed for exactly that split.
- With Grok, Eleven Realtime, Nova or Phonic you get the same effect only by defining a function such as `submit_intent(...)` and running the planner behind it.
- Anthropic offers no voice API. The realistic pattern is to keep Claude as the planner or "think" model behind one of the voice layers above. I found no Anthropic document recommending a specific voice stack.

### Gaps
- Muse's exact delegation protocol is undocumented in what I could read: event names, whether transcripts or structured requests are sent to your agent, and in what format.
- Phonic's model internals and whether its LLM is fixed are not documented beyond "no separate text step".
- Ultravox output path: native speech output or TTS (I believe TTS but could not verify).

---

## Q3. Transport and protocol: WebSocket / WebRTC / gRPC or HTTP/2; is the protocol compatible with the OpenAI Realtime API?

### Takeaway
Five offerings are OpenAI-Realtime-compatible (with documented deviations):
- xAI Grok Voice
- ElevenLabs Realtime API
- Azure Voice Live
- Inworld Realtime
- Azure-hosted gpt-realtime

Amazon Nova Sonic uses its own Bedrock bidirectional event stream over HTTP/2. Deepgram, AssemblyAI and Phonic use their own protocols. Meta Muse uses WebSocket with an unstated schema, and Mistral is LiveKit/WebRTC-based.

### Cited Findings
- **Grok:**
  - Endpoint and auth: `wss://api.grok.com/v1/realtime?model=<model>`. Authentication is a server-side API key, or an ephemeral token passed in a `xai-client-secret.` WebSocket subprotocol for browsers and mobile.
  - Telephony via SIP, WebSocket or LiveKit. WebRTC appears only as a cookbook sample.
  - Compatibility: "Most OpenAI clients work by changing the base URL to `https://api.grok.com/v1`".
  - Deviations:
    - Unsupported client events `conversation.item.retrieve` and `output_audio_buffer.clear`.
    - Unsupported server events, including `conversation.item.done` and `rate_limits.updated`.
    - The input-transcription delta is renamed `...updated` and carries the cumulative transcript.
    - xAI extensions: `force_message`, `resumption`, `replace`.
  - Audio formats: PCM16 at 8–48 kHz (default 24 kHz), G.711 μ-law/A-law, and Opus at 24 kHz. JSON-base64 or raw binary framing.
  
  — [docs.grok.com](https://docs.grok.com/developers/model-capabilities/audio/voice-agent)
- **ElevenLabs Realtime:** "Designed to work with OpenAI's Realtime API over WebSocket", with a migration guide. The session model is set when minting a client secret — [ElevenLabs models](https://elevenlabs.io/docs/overview/models)
- Secondary press says developers can switch "by changing the API endpoint and model name" — [fourweekmba](https://fourweekmba.com/ai-elevenlabs-ships-an-openai-compatible-voice-model-at-0-57s/)
- **Azure Voice Live:**
  - Events "mostly match the Azure OpenAI Realtime API events", with additive extensions — [Voice Live overview](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/voice-live)
  - WebSocket endpoint: `wss://<resource>.services.ai.azure.com/voice-live/realtime?api-version=2026-04-10&model=...`
  - Microsoft recommends "in most cases" using Voice Live with WebRTC for client-side apps.
  - Auth is Entra ID bearer token or API key, with the key passed as a header or query string.
  
  — [Voice Live how-to](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/voice-live-how-to); [Tech Community: Voice Live supports WebRTC](https://techcommunity.microsoft.com/blog/azure-ai-foundry-blog/voice-live-api-now-supports-webrtc/4516002)
- **Amazon Nova 2 / 2.5 Sonic:** Only the Bedrock `InvokeModelWithBidirectionalStream` API is supported. Converse, Chat Completions and Responses are not. Endpoint is `bedrock-runtime` — [Nova 2 Sonic card](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-nova-2-sonic.md); [Nova 2.5 Sonic card](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-nova-2-5-sonic.md)
- **Meta Muse:** Sessions run over WebSocket and authenticate with a Model API key. The key must stay on a server, so audio is relayed through it — [TestingCatalog](https://www.testingcatalog.com/meta-releases-muse-realtime-voice-for-developers/); [unite.ai](https://unite.ai/meta-opens-muse-realtime-voice-to-developers-through-model-api)
- Meta's model page states neither the transport nor any OpenAI compatibility — [dev.meta.ai](https://dev.meta.ai/models/muse-realtime-voice/)
- **Inworld Realtime:**
  - "It follows the OpenAI Realtime protocol." Transports are WebSocket and WebRTC — [Inworld docs](https://docs.inworld.ai/realtime/overview.md)
  - Endpoints: WebSocket `wss://api.inworld.ai/api/v1/realtime/session?...&protocol=realtime` and WebRTC SDP `POST https://api.inworld.ai/v1/realtime/calls`.
  - Inworld-specific features go in a `providerData` field.
  
  — [Inworld migration guide (search snippet)](https://docs.inworld.ai/realtime/openai-migration.md)
- **Deepgram Voice Agent:** WebSocket with its own schema. A `Settings` message (`audio`, `agent.listen/think/speak`, `greeting`) is sent first, and `UpdateListen` changes settings mid-session. It is not OpenAI-compatible — [Deepgram configure guide](https://developers.deepgram.com/docs/configure-voice-agent)
- **AssemblyAI:** "Not drop-in". It uses two WebSockets — STT at `wss://streaming.assemblyai.com/v3/ws` and TTS at `wss://tts.us.assemblyai.com/v1/ws` — plus HTTPS calls to the LLM. Each OpenAI Realtime event maps to a counterpart — [AssemblyAI migration blog](https://assemblyai.com/blog/migrating-from-openai-realtime-api-to-assemblyai-voice-agent-api)
- Conflicting source: AssemblyAI product pages describe a single-WebSocket "Voice Agent API" that reached GA in April 2026 (renamed from its Speech-to-Speech API) — [AssemblyAI (search summary)](https://www.assemblyai.com/blog/introducing-our-voice-agent-api)
- **Phonic:** WebSocket and webhook conversations. Protocol details are not public on the overview page. A LiveKit plugin is available for Python and Node — [Phonic docs](https://docs.phonic.co); [LiveKit Phonic plugin](https://docs.livekit.io/agents/models/realtime/plugins/phonic.md)
- **Ultravox:** SDKs, telephony bridges and WebSockets plus "our native protocol". SIP trunking and Twilio are supported. The page does not mention OpenAI compatibility — [Ultravox docs](https://docs.ultravox.ai/gettingstarted)
- **Mistral voice agent:** Built on LiveKit, using WebRTC for apps and SIP for phones — [Voxtral 3](https://mistral.ai/news/voxtral-3/)

### Inferences
- If an OpenAI-Realtime client already exists, the cheapest additions are Grok Voice, Eleven Realtime, Azure Voice Live and Inworld. Each needs a base URL change plus small event-handling patches. For Grok, for example: no `output_audio_buffer.clear`, and cumulative transcripts.
- Nova Sonic, Deepgram, AssemblyAI, Phonic and Muse each need a separate adapter.

### Gaps
- Meta Muse event schema not found.
- Phonic wire protocol not found.
- Thinking Machines Interaction API protocol not published.
- Whether `api.x.ai` still works alongside `api.grok.com` was not verified.

---

## Q4. Full-duplex behaviour: turn detection, barge-in or interruption, backchannels

### Takeaway
- **True full duplex (always listening, the model decides when to speak):** Inkling Interaction is the clearest non-Google example. Meta Muse and Grok score high on AA's conversational-dynamics metric.
- **Most configurable desktop-friendly controls:** Azure Voice Live has semantic and multilingual (incl. Chinese) VAD, a filler-word filter to avoid false barge-in, server-side echo cancellation and noise suppression.
- **Others:** most use VAD or semantic end-of-turn detection with standard barge-in.

### Cited Findings
- **Grok:**
  - `turn_detection.type` is `"server_vad"`, which gives "automatic, natural barge-in", or `null` for manual or push-to-talk turns.
  - `idle_timeout_ms` re-engages a silent user.
  - Backchannels are not mentioned.
  
  — [docs.grok.com](https://docs.grok.com/developers/model-capabilities/audio/voice-agent)
- **Azure Voice Live:**
  - VAD types: `server_vad`; `semantic_vad` (gpt-realtime models only); `azure_semantic_vad` and `azure_semantic_vad_multilingual`, which work with all models. The multilingual variant covers English, Spanish, French, Italian, German, Japanese, Portuguese, Chinese, Korean and Hindi.
  - Barge-in controls: `remove_filler_words` (filters "uh/umm/yeah…" to cut false barge-ins; the filler list is English), `interrupt_response` and `auto_truncate`.
  - Echo cancellation: server echo cancellation, plus "Live-Reference AEC" from API version `2026-07-15`, where the client sends a stereo stream of microphone + playback reference.
  - Noise suppression modes: `azure_deep_noise_suppression`, `…_headset` and `azure_personal_noise_suppression`.
  
  — [Voice Live how-to](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/voice-live-how-to)
- **Nova 2 Sonic:** "Intelligent turn-taking", "graceful handling of user interruptions without dropping conversational context", robustness to background noise — [Nova 2 user guide](https://docs.aws.amazon.com/nova/latest/nova2-userguide/using-conversational-speech.html)
- Nova 2.5 Sonic adds "configurable turn detection" and code-switching between languages — [Nova 2.5 card](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-nova-2-5-sonic.md)
- **Inkling Interaction:**
  - The model is "always on" and decides when to "jump in, interject, or stay quiet". It is "full-duplex audio and video".
  - Audio runs at 10 Hz with 200 ms frames.
  - Explicit interruption and backchannel behaviour is not described.
  
  — [Thinking Machines](https://thinkingmachines.ai/news/inkling-interaction/)
- **Meta Muse:** "Endpoint settings control how quickly the model replies after the user stops speaking" — [TestingCatalog](https://www.testingcatalog.com/meta-releases-muse-realtime-voice-for-developers/)
- **Phonic:** "Handles interruptions and turn-taking, picks up on tone and hesitation" — [Phonic docs](https://docs.phonic.co). The LiveKit plugin exposes `min_words_to_interrupt`, so single words like "uh" don't interrupt — [LiveKit Phonic](https://docs.livekit.io/agents/models/realtime/plugins/phonic.md)
- **Deepgram (Flux turn detection):** `eot_threshold` (0.5–1.0, default 0.8), `eager_eot_threshold` (0.3–0.9, starts replies early) and `eot_timeout_ms` (default 5000). All three can be changed mid-conversation — [Deepgram](https://developers.deepgram.com/docs/configure-voice-agent)
- **Inworld:** Turn detection is configurable. Inworld extensions add "back-channel responses and fillers" — [Inworld docs](https://docs.inworld.ai/realtime/overview.md)
- **AssemblyAI:** The STT model emits a `Turn` message with `end_of_turn: true`. Barge-in triggers only once the transcript contains real words, so "mhm" doesn't interrupt — [AssemblyAI](https://assemblyai.com/blog/migrating-from-openai-realtime-api-to-assemblyai-voice-agent-api)
- **AA "Conversational Dynamics" (Full Duplex Bench subset) scores:**

  | Model | Score |
  |---|---|
  | Grok Voice 3.0 | 97.0% |
  | Eleven Realtime v1 Mini | 95.8% |
  | Meta Muse | 94.3% |
  | Eleven Realtime v1 Max | 94.1% |
  | Boson Higgs Realtime | 92.8% |
  | NVIDIA PersonaPlex | 91.0% |
  | Deepslate Opal | 85.7% |
  | Kyutai Moshi | 61.0% |

  — [AA](https://artificialanalysis.ai/speech-to-speech)

### Inferences
- A desktop agent plays audio through laptop speakers, so echo and false barge-in are the main practical risks. Azure Voice Live is the only vendor here that documents server-side AEC with a client playback reference, noise suppression modes and a filler-word filter.
- With other vendors, plan on macOS client-side voice processing (AEC) or headphones.

### Gaps
- Backchannel generation (the agent saying "mm-hm" while the user talks) is documented only by Inworld (as an extension) and implied by Inkling.
- I found no independent measurement of barge-in reaction time for any vendor.

---

## Q5. Function calling inside a live session, and whether calls run asynchronously while the conversation continues

### Takeaway
All candidates support tool calling except Meta Muse, which delegates instead of calling tools directly. Asynchronous or non-blocking tool use is explicitly documented for:
- Nova 2 / 2.5 Sonic
- Inkling Interaction
- Phonic
- Meta Muse (the voice keeps talking while the backend runs)

Grok, Eleven Realtime and Azure Voice Live document standard OpenAI-style synchronous `function_call_output` → `response.create` flows. Grok also has server-side tools.

### Cited Findings
- **Grok:**
  - Custom functions: the client executes them and returns `function_call_output`, then `response.create`. With parallel calls, all outputs must be sent first.
  - Server-executed tools: `web_search`, `x_search`, `file_search` (collections) and `mcp` (Streamable HTTP or SSE).
  - The docs recommend waiting for audio playback to finish before sending `response.create` after a tool result. Async behaviour is not stated.
  
  — [docs.grok.com](https://docs.grok.com/developers/model-capabilities/audio/voice-agent)
- The Grok models page lists function calling, web search, X search, collections search and remote MCP tools as supported — [docs.grok.com voice-agent-api](https://docs.grok.com/developers/models/voice-agent-api)
- **Eleven Realtime:** Tool calling is supported. Tool-use completion is 60.3% (Mini) vs 87.1% (Max), and Max is recommended "for lookups and actions during a call" — [ElevenLabs models](https://elevenlabs.io/docs/overview/models)
- **Azure Voice Live:** "Function calling: Enables external actions, use of tools, and grounded responses" (the same events as Azure OpenAI Realtime) — [Voice Live overview](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/voice-live)
- **Microsoft Realtime Flash 1:** Microsoft describes it as designed for "tool-calling scenarios" — [Voice Live how-to](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/voice-live-how-to). Conflicting source: OpenRouter's listing says it does not accept tools — [OpenRouter](https://openrouter.ai/microsoft/realtime-flash-1)
- **Nova 2 Sonic:** "Asynchronous tool handling that executes tool calls while maintaining conversation flow, allowing the assistant to continue speaking while tools process in the background" — [Nova 2 user guide](https://docs.aws.amazon.com/nova/latest/nova2-userguide/using-conversational-speech.html)
- Nova 2.5 Sonic lists "Tool use (function calling) — Yes" and "Asynchronous tool calling — Yes" — [Nova 2.5 card](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-nova-2-5-sonic.md)
- An AWS Builder Center example claims Nova 2.5 Sonic raised tool calling from 73% to over 90% compared with 2.0. This is a single vendor example — [AWS Builder Center](https://builder.aws.com/content/3KJAQYY0FWlxLkdJxeA6wp7VOaD/getting-started-with-nova-sonic)
- **Inkling Interaction:**
  - "Tool calls are asynchronous and can happen while the conversation continues", via forked branches. MCP is available in the API only.
  - Stated limitation: it "often waits until you finish speaking".
  
  — [Thinking Machines](https://thinkingmachines.ai/news/inkling-interaction/)
- **Phonic:** Tool calls run "while the caller is still talking", so answers are ready when the caller stops — [Phonic docs](https://docs.phonic.co)
- **Meta Muse:**
  - No direct tool calling. It hands work to a text backend and "keeps talking while it runs". Results return between turns — [TestingCatalog](https://www.testingcatalog.com/meta-releases-muse-realtime-voice-for-developers/)
  - "Your tools, policies and workflow stay as they are" — [dev.meta.ai](https://dev.meta.ai/models/muse-realtime-voice/)
- **Deepgram:** Functions are declared in `agent.think.functions`. They run client-side (your app receives a Function Call Request) or server-side (with an `endpoint`). `defer_until_eot` delays a call until the end of the turn is confirmed, which Deepgram recommends for irreversible actions — [Deepgram](https://developers.deepgram.com/docs/configure-voice-agent)
- **Ultravox:** Built-in and custom tools ("AKA function calling") — [Ultravox docs](https://docs.ultravox.ai/gettingstarted)
- **Inworld:** "Lets the agent call your functions mid-conversation" — [Inworld docs](https://docs.inworld.ai/realtime/overview.md)
- **AA agentic benchmark (τ-Voice 2.0) scores:**

  | Model | τ-Voice 2.0 |
  |---|---|
  | Phonic 1.1 (High) | 82.8% |
  | Phonic 1 (High) | 79.9% |
  | Grok Voice 3.0 | 71.6% |
  | Salesforce SOV-Omni-1-Mini | 47.1% |
  | Eleven Realtime v1 Max | 47.6% |
  | Eleven Realtime v1 Mini | 46.8% |

  — [AA](https://artificialanalysis.ai/speech-to-speech)
- **AA Speech Agent Arena task success:**

  | System | Task success |
  |---|---|
  | Grok Voice 3.0 | 94.8% |
  | Phonic 1 (High) | 94.4% |
  | Phonic 1.1 (High) | 93.2% |
  | Cartesia Managed Agents (cascaded) | 93.1% |
  | Inkling Interaction | 90.4% |
  | ElevenLabs Agents, Oct 2026 (cascaded) | 89.7% |
  | Nova 2.5 Sonic | 89.1% |
  | Eleven Realtime v1 Max | 89.1% |
  | Meta Muse | 82.7% |
  | Inworld Realtime (cascaded) | 79.9% |
  | Deepgram Voice Agent (cascaded) | 79.7% |
  | Nova 2.0 Sonic (Mar 2026) | 64.7% |
  | Eleven Realtime v1 Mini | 59.9% |

  — [AA arena](https://artificialanalysis.ai/speech-to-speech/arena)

### Inferences
- For "talk while the planner works", Nova 2.5 Sonic, Inkling, Phonic and Muse have the right primitives built in.
- With Grok, Eleven Realtime or Azure you get the same effect by returning an immediate "accepted" `function_call_output` and pushing the planner's result later as a new conversation item. That is an engineering pattern, not a documented vendor feature.
- On agentic reliability among the generally available, OpenAI-compatible options, Grok Voice 3.0 leads (τ-Voice 71.6%, arena task success 94.8%). Eleven Realtime Max is far behind on τ-Voice (47.6%).

### Gaps
- Async tool semantics for Grok, Eleven Realtime and Azure Voice Live are not documented: whether the model can keep talking while a call is pending.
- No public benchmark of tool-calling accuracy in Mandarin was found.

---

## Q6. Vision: can the session take images or screen video?

### Takeaway
Thinking Machines Inkling Interaction is the only non-Google, non-OpenAI live model with documented camera and screen-share video input, and its API is behind a waitlist. Azure Voice Live bills image input for some Pro-tier models. Grok, Nova Sonic, Meta Muse and Microsoft Realtime Flash 1 do not take images directly. Eleven Realtime, Phonic, Ultravox and Deepgram document no vision input.

### Cited Findings
- **Inkling:** Accepts camera and screen-share input. The playground samples at 1 FPS, and "the model and API support higher frame rates" — [Thinking Machines](https://thinkingmachines.ai/news/inkling-interaction/)
- **Grok:** The only image support is `enable_image_understanding` on web and X search results. Direct image input is not described — [docs.grok.com](https://docs.grok.com/developers/model-capabilities/audio/voice-agent)
- **Nova 2 / 2.5 Sonic:** Image and video input are both "No" — [Nova 2 card](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-nova-2-sonic.md); [Nova 2.5 card](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-nova-2-5-sonic.md)
- **Meta Muse:** Image input is "not supported by the voice model directly". A cookbook pairs it with Muse Ember for camera description, and another Meta cookbook is "a Mac app for voice-driven computer use" — [dev.meta.ai](https://dev.meta.ai/models/muse-realtime-voice/); [TestingCatalog](https://www.testingcatalog.com/meta-releases-muse-realtime-voice-for-developers/)
- **Azure Voice Live:** The pricing page lists "image input and cached input" rows under the Voice Live Pro tier — [Azure Speech pricing](https://azure.microsoft.com/en-us/pricing/details/cognitive-services/speech-services/). "Image input isn't supported with `microsoft-realtime-flash-1`" — [Voice Live how-to](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/voice-live-how-to)
- **ElevenLabs:** Vision is not mentioned for Eleven Realtime — [ElevenLabs models](https://elevenlabs.io/docs/overview/models)

### Inferences
- For a computer-use agent, screen understanding will in practice stay in the separate planner (screenshots or the accessibility tree). The voice layer does not need vision unless the plan is to let the voice model itself comment on the screen. If that is wanted, Inkling is the only non-Google, non-OpenAI candidate.

### Gaps
- Which Azure Voice Live models accept images (presumably the gpt-realtime family) is not listed on the overview page.

---

## Q7. Languages: Mandarin Chinese support and quality; mixed Chinese/English

### Takeaway
Documented Mandarin support:
- xAI Grok (`zh` Simplified)
- Azure Voice Live: Azure STT/TTS zh-CN, `azure-realtime` native Mandarin voices `xiaoxiao` and `yunxi`, and multilingual semantic VAD that includes Chinese
- Meta Muse: Mandarin is one of 11 "extensively verified" languages
- ElevenLabs: by reference to the Eleven v4 language list
- Deepgram: Nova-3 streaming zh; `flux-general-multi-v1.5`
- Ultravox: since v0.4.1 (2025, stale)
- AssemblyAI TTS
- Mistral TTS

No Chinese support:
- Amazon Nova 2 Sonic. Its seven languages exclude Chinese. Nova 2.5 lists none.
- Gradium TTS (en/fr/de/es/pt)

Unconfirmed: Phonic, Inkling, Inworld (depends on component), Cartesia, Microsoft Realtime Flash 1.

I found no independent benchmark of Mandarin quality or Chinese–English code-switching for any of these vendors.

### Cited Findings
- **Grok:** "20+ languages" with automatic input-language detection. "Chinese (Simplified), code `zh`" is listed, and `language_hint` can be changed mid-session — [docs.grok.com](https://docs.grok.com/developers/model-capabilities/audio/voice-agent)
- **Azure Voice Live:**
  - "Over 140 locales for speech to text and over 600 standard voices across 150+ locales" — [Voice Live overview](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/voice-live)
  - `azure-realtime` native voices include `xiaoxiao` (zh-CN, female) and `yunxi` (zh-CN, male).
  - `azure_semantic_vad_multilingual` covers Chinese. The filler-word removal list is English.
  
  — [Voice Live how-to](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/voice-live-how-to)
- **Meta Muse:** Trained on 70+ languages, with 11 recommended: English, Spanish, French, German, Italian, Portuguese, Mandarin, Japanese, Korean, Hindi and Malay — [TestingCatalog](https://www.testingcatalog.com/meta-releases-muse-realtime-voice-for-developers/)
- **Eleven Realtime:** "90+ languages, referenced to the Eleven v4 list, which includes Mandarin Chinese (`zh`) and Cantonese (`yue`)". The page does not separately confirm Chinese for Realtime — [ElevenLabs models](https://elevenlabs.io/docs/overview/models)
- **Nova 2 Sonic:** English (US/UK/India/Australia), French, Italian, German, Spanish, Portuguese and Hindi. Polyglot voices allow language switching within a session — [Nova 2 user guide](https://docs.aws.amazon.com/nova/latest/nova2-userguide/using-conversational-speech.html)
- **Deepgram:**
  - Nova-3 supports `zh`/`zh-CN`/`zh-Hans`, `zh-TW`/`zh-Hant` and `zh-HK` (batch or streaming).
  - The `flux-general-multi` alias (v1.0) lacks Chinese. Only `flux-general-multi-v1.5` includes zh-CN and zh-HK.
  - Aura-2 Chinese TTS is not confirmed.
  
  — [Deepgram languages](https://developers.deepgram.com/docs/models-languages-overview)
- Deepgram voice agents can use ElevenLabs, OpenAI or Cartesia TTS with `multi` — [Deepgram configure](https://developers.deepgram.com/docs/configure-voice-agent)
- **Phonic:** "50+ languages, with mid-conversation switching in the same voice". Chinese is not mentioned — [Phonic docs](https://docs.phonic.co)
- **Inkling:** No language list. The page mentions multilingual training and live translation into English — [Thinking Machines](https://thinkingmachines.ai/news/inkling-interaction/)
- **Ultravox:**
  - v0.4.1 added Chinese (15 languages total) — [Ultravox changelog](https://docs.ultravox.ai/changelog/news)
  - v0.5 (February 2025) expanded to 42 languages including Chinese — [Ultravox blog](https://www.ultravox.ai/blog/ultravox-v0-5-taking-the-lead-in-speech-understanding)
  - v0.7 language list not found (stale).
- **AssemblyAI:** STT covers 32 languages and TTS 25, including "Mandarin Chinese". Chinese for STT is not explicitly confirmed — [AssemblyAI](https://assemblyai.com/blog/migrating-from-openai-realtime-api-to-assemblyai-voice-agent-api)
- **Mistral Voxtral 3:** TTS has a Mandarin preset plus Beijing and Sichuan dialects. The realtime ASR list of 35 languages omits Chinese except in a chart footnote, so it is unclear — [Voxtral 3](https://mistral.ai/news/voxtral-3/)
- **Inworld:** Languages depend on the selected components. Realtime TTS-2 is said to cover 100+ languages, and the 1.5 models 15. This is a search summary of Inworld pages — [Inworld realtime page](https://inworld.ai/realtime-api)
- **Gradium:** TTS in English, French, German, Spanish and Portuguese — [Gradium docs (search summary)](https://docs.gradium.ai/guides/introduction)

### Inferences
- For Mandarin users, the strongest documented options outside OpenAI and Google are:
  - Azure Voice Live: mature Azure zh-CN STT/TTS, Mandarin native voices and Chinese-aware semantic VAD.
  - Grok Voice 3.0 and Meta Muse: native models that list Mandarin.
- Amazon Nova Sonic is unsuitable for Mandarin users.
- Real quality and Chinese–English code-switching (for example English app names inside Chinese sentences, which is common for desktop commands) must be tested in-house. No vendor publishes Mandarin-specific speech-to-speech scores.

### Gaps
- No independent Mandarin speech-to-speech benchmark found. AA's indexes are English-centric as far as I could tell.
- Language support was not verified for: Phonic, Inkling, Cartesia Managed Agents, Microsoft Realtime Flash 1 (input side), Nova 2.5 Sonic, and Ultravox v0.7.

---

## Q8. Latency (time-to-first-audio) and session limits

### Takeaway
Measured time-to-first-audio (TTFA) on AA spans 0.57–1.14 s for the main candidates: Eleven Realtime Max is fastest, then Phonic, Inkling, Grok, Muse and Nova. Session limits are 120 min for Grok, 60 min for Muse, and 8-minute connections (with renewal) for Nova Sonic. Most others are unpublished.

### Cited Findings
- **AA TTFA, non-OpenAI/Google:**

  | Model | TTFA |
  |---|---|
  | Deepslate Opal | 0.44 s |
  | Eleven Realtime v1 Max | 0.57 s |
  | Phonic 1 (High) | 0.61 s |
  | Eleven Realtime v1 Mini | 0.62 s |
  | Inkling Interaction | 0.63 s |
  | Inkling Interaction (Inkling 2) | 0.79 s |
  | Phonic 1.1 (High) | 0.80 s |
  | Grok Voice 3.0 | 0.81 s |
  | Meta Muse Realtime Voice | 0.88 s |
  | Nova 2.0 Sonic (Mar 2026) | 1.14 s |
  | Fish Audio Realtime1-Mini | 1.45 s |
  | Boson Higgs Realtime | 1.47 s |

  — [AA](https://artificialanalysis.ai/speech-to-speech)
- **Vendor claims:**
  - Thinking Machines: ~0.55 s TTFA in standalone mode — [Thinking Machines](https://thinkingmachines.ai/news/inkling-interaction/)
  - Phonic: "sub-600ms from speech-in to speech-out" — [Phonic docs](https://docs.phonic.co)
  - Meta: "a few hundred milliseconds" — [TestingCatalog](https://www.testingcatalog.com/meta-releases-muse-realtime-voice-for-developers/)
  - Microsoft Realtime Flash 1: approximate latency 1,100 ms, per a Foundry agent playground doc as summarised by search — [Foundry configure voice agent](https://learn.microsoft.com/en-us/azure/foundry/agents/how-to/configure-voice-agent)
  - Mistral: voice agent turn "in under one second"; realtime ASR sub-500 ms — [Voxtral 3](https://mistral.ai/news/voxtral-3/)
- **Session limits:**
  - Grok: max session duration 120 minutes, region us-east-1. Resumable history is dropped after 30 minutes of inactivity — [docs.grok.com voice-agent-api](https://docs.grok.com/developers/models/voice-agent-api); [docs.grok.com guide](https://docs.grok.com/developers/model-capabilities/audio/voice-agent)
  - Nova 2 Sonic: "Connection limit of 8 minutes, with connection renewal and session continuation pattern available in code samples". 20 concurrent sessions per account per region, not adjustable — [Nova 2 user guide](https://docs.aws.amazon.com/nova/latest/nova2-userguide/using-conversational-speech.html); [Nova 2 card](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-nova-2-sonic.md)
  - Nova 2.5 Sonic: 20 concurrent, raisable through the AWS account team — [Nova 2.5 card](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-nova-2-5-sonic.md)
  - Meta Muse: sessions capped at 60 minutes — [TestingCatalog](https://www.testingcatalog.com/meta-releases-muse-realtime-voice-for-developers/); [AIWeekly](https://aiweekly.co/alerts/meta-opens-muse-realtime-voice-api-to-devs-at-002minute)
  - Inkling playground: 15 sessions per day, each up to 6 minutes. The API offers "longer sessions", length unstated — [Thinking Machines](https://thinkingmachines.ai/news/inkling-interaction/)
- **Concurrency:**
  - ElevenLabs Realtime API: concurrency limits of 4, 6, 10, 20, 30 and 40 calls by plan, with burst above the limit — [ElevenLabs API pricing](https://elevenlabs.io/pricing/api)
  - Deepgram Growth plan: up to 60 Voice Agent connections in North America and 45 elsewhere — [Deepgram pricing](https://deepgram.com/pricing.md)

### Inferences
- An always-listening desktop agent will run sessions far longer than Nova's 8-minute connection limit. A reconnect and state-carryover layer is needed for Nova, and probably for others whose limits are unpublished.

### Gaps
- Session limits not found for: Eleven Realtime, ElevenAgents, Azure Voice Live, Phonic, Ultravox and Deepgram.
- TTFA was not independently measured for: Azure `azure-realtime`, Microsoft Realtime Flash 1, Ultravox, Inworld, Cartesia and Nova 2.5 Sonic.

---

## Q9. Pricing (per minute or per token) and rough cost per hour

### Takeaway
List prices per hour of connected session:

| Offering | Approx. cost per hour |
|---|---|
| Meta Muse | ~$1.20 (+ backend tokens if using a Muse model) |
| Cartesia Managed Agents (launch price to 31 Dec 2026) | ~$1.80 + LLM |
| Mistral voice agent (Mistral Small 4) | ~$2.40 |
| Ultravox | ~$3.00 |
| Phonic | ~$4.20 all-in |
| Deepgram Voice Agent Standard | ~$4.50 |
| Grok Voice 3.0 | ~$4.80 |
| ElevenAgents | ~$4.80 + LLM |
| Eleven Realtime | ~$4.80 + tokens |
| Nova 2 Sonic (per token) | <$1.50 of audio at list token rates; AA benchmark cost ~$4.89 |
| Azure Voice Live | Token-based; current figures not retrievable |

### Cited Findings
- **Grok Voice 3.0:**
  - "$0.08 / min ($4.80 / hr)" plus "$0.004 / text input". grok-voice-2.0 is the same price and deprecated — [docs.grok.com models](https://docs.grok.com/developers/models)
  - Billing: server-VAD sessions are billed for session duration, push-to-talk sessions only for audio sent and received. Each client `conversation.item.create` counts as a text input, except `function_call_output` and audio items — [docs.grok.com voice-agent-api](https://docs.grok.com/developers/models/voice-agent-api)
  - Related xAI audio prices: STT $0.10/hr (REST) and $0.20/hr (streaming); TTS $15 per 1M characters — [docs.grok.com models](https://docs.grok.com/developers/models)
- **ElevenLabs:**
  - Realtime API: $0.080 per minute of connected audio, plus Mini at $0.20/M input and $6.00/M output tokens, or Max at $1.80/M input and $9.00/M output tokens. Burst is $0.160/min — [ElevenLabs API pricing](https://elevenlabs.io/pricing/api)
  - ElevenAgents: "$0.08 per platform minute" on every paid tier, with LLM billed at cost and burst at $0.16/min. This is secondary, but consistent with ElevenLabs' "Speech Engine $0.08/min" — [stork.ai](https://www.stork.ai/blog/elevenlabs-agents-pricing-2026); [ElevenLabs API pricing](https://elevenlabs.io/pricing/api)
  - "95% discount for periods of silence longer than 10 seconds" — [ElevenLabs help](https://elevenlabs.io/docs/help-center/product/eleven-agents/how-much-does-eleven-agents-cost)
- **Meta Muse:**
  - $0.02/min — [dev.meta.ai](https://dev.meta.ai/models/muse-realtime-voice/)
  - Metered per second for full connected time including silence. AA cites $1.41/hr, made up of $1.20 for voice plus $0.21 for Muse Ember backend tokens — [TestingCatalog](https://www.testingcatalog.com/meta-releases-muse-realtime-voice-for-developers/)
- **Phonic:** "One price per minute, starting at $0.07, with no LLM pass-throughs or per-token charges" — [Phonic docs](https://docs.phonic.co)
- **Deepgram Voice Agent, per minute of WebSocket time:**

  | Tier | Pay-as-you-go | Growth |
  |---|---|---|
  | Standard ($4.50/hr PAYG) | $0.075 | $0.068 |
  | BYO TTS | $0.056 | $0.051 |
  | BYO LLM | $0.065 | $0.059 |
  | BYO LLM + TTS | $0.050 | $0.040 |
  | Advanced | $0.163 | $0.146 |

  — [Deepgram pricing](https://deepgram.com/pricing.md)
- **Ultravox:** $0.05/min pay-as-you-go. Paid plans remove concurrency caps; Pro is $100/month — [Ultravox docs](https://docs.ultravox.ai/gettingstarted); [frontdeskreview (Sept 2026)](https://frontdeskreview.com/software/ai-voice-agents/ultravox/)
- **Cartesia Managed Agents:** Launch price of $0.03/min through 31 December 2026, which Cartesia says is 50% off. This is a search summary of Cartesia's post — [Cartesia blog](https://cartesia.ai/blog/introducing-line-for-voice-agents)
- **Mistral voice agent API:** $0.04/min with Mistral Small 4, or $0.08/min with a larger model — [Voxtral 3](https://mistral.ai/news/voxtral-3/)
- Other Mistral prices: Voxtral Realtime ASR $0.006/min; Voxtral TTS $0.016 per 1k characters — [Voxtral Transcribe 2](https://mistral.ai/news/voxtral-transcribe-2); [Voxtral TTS](https://mistral.ai/news/voxtral-tts/)
- **AssemblyAI DIY cascade:** STT $0.45/hr; TTS $15 per 1M characters; LLM extra — [AssemblyAI](https://assemblyai.com/blog/migrating-from-openai-realtime-api-to-assemblyai-voice-agent-api)
- **Inworld Realtime:** Marketing says "From $0.015/min". Billing is by underlying STT, LLM and TTS usage. This is a search summary, unverified — [Inworld realtime page](https://inworld.ai/realtime-api)
- **Amazon Nova 2 Sonic:**
  - $3 per million input speech tokens and $12 per million output speech tokens; text $0.33/$2.75 per million. Secondary source, December 2025 — [DeepLearning.AI](https://www.deeplearning.ai/the-batch/nova-2-family-boosts-cost-effective-performance-adds-new-agentic-features)
  - AA lists Nova 2.0 Sonic at $0.27/hr input and $1.08/hr output list price, which is consistent with those rates, but a "benchmark cost" of $4.89/hr — [AA](https://artificialanalysis.ai/speech-to-speech)
  - AWS's model card defers to the Bedrock pricing page, which I could not read — [Nova 2 card](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-nova-2-sonic.md)
- **Azure Voice Live:**
  - Pricing is tiered Pro / Standard / Lite by the model chosen; pricing "takes effect on July 1, 2025".
  - Audio token rates: ~10 input and ~20 output audio tokens per second for Azure OpenAI models; ~12.5 in / ~20 out for Microsoft Realtime Flash and Phi.
  
  — [Voice Live overview](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/voice-live)
  - The public pricing page rendered every Voice Live figure as "$-" when fetched. It shows rows for native speech-to-speech audio, Azure Speech audio, text, image (Pro), and a BYO tier — [Azure Speech pricing](https://azure.microsoft.com/en-us/pricing/details/cognitive-services/speech-services/)
- **AA benchmark cost per hour of input audio** (AA's own normalisation, not list price):

  | Model | AA benchmark cost/hr |
  |---|---|
  | Grok Voice 3.0 | $4.80 |
  | Eleven Realtime v1 Max / Mini | $4.80 |
  | Phonic 1.1 | $4.20 |
  | Meta Muse | $1.41 |
  | Fish Audio Realtime1-Mini | $1.20 |
  | Deepslate Opal | $1.32 |
  | Nova 2.0 Sonic | $4.89 |

  — [AA](https://artificialanalysis.ai/speech-to-speech)
- **Hume (moot after 13 November 2026):** June 2026 rates were EVI 3 at $0.07/min and EVI 4-mini at $0.035/min (Starter/Creator) — [usagepricing.com](https://usagepricing.com/blueprint/hume-ai)

### Inferences
- For an always-on desktop assistant, duration-based billing (Grok with server VAD, Meta Muse, Deepgram) charges for idle open sessions. Ways to keep costs bounded:
  - Push-to-talk, a wake word, or closing the session after inactivity.
  - Grok's push-to-talk billing, which charges only for audio actually sent or received.
  - ElevenLabs' silence discount.
- Meta Muse is about 4× cheaper per connected hour than Grok, ElevenLabs or Phonic.

### Gaps
- Official current Azure Voice Live per-token prices: the page did not render numbers.
- Phonic volume tiers: a third-party directory reportedly lists a Pro tier at $0.065/min with a $200 monthly minimum. I could not tie this to a specific source page or to Phonic itself.
- Official Bedrock prices for Nova 2 and Nova 2.5 Sonic: not fetched. Nova 2.5 price unknown.
- Official Inkling API price: not published. An aggregator figure of $0.09/min audio and $0.105/min with video is unverified.
- Cartesia's post-launch list price is unknown.

---

## Q10. Availability constraints (regions, waitlists, enterprise-only, lifecycle)

### Takeaway
- Generally available and self-serve: Grok (us-east-1), ElevenLabs, Deepgram, Ultravox, Phonic, Meta Muse (Model API login; regions unstated), Azure Voice Live (Azure subscription and region-dependent model availability), Nova Sonic (four Bedrock regions).
- Gated: Eleven Realtime (gradual rollout), Inkling (design-partner preview plus waitlist), Inworld Realtime (research preview), Microsoft Realtime Flash 1 (preview).
- Discontinued: Hume EVI (13 November 2026) and Cartesia Line SDK hosting (1 December 2026).

### Cited Findings
- **Grok:** Region us-east-1 — [docs.grok.com voice-agent-api](https://docs.grok.com/developers/models/voice-agent-api)
- **Nova 2 Sonic:**
  - Bedrock regions: us-east-1, us-west-2, eu-north-1, ap-northeast-1. Also available via Amazon Connect in Singapore, London, Seoul and Frankfurt — [Nova 2 release notes](https://docs.aws.amazon.com/nova/latest/nova2-userguide/release-notes.md)
  - In-region only, with no geo or global cross-region inference — [Nova 2 card](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-nova-2-sonic.md)
- **Nova 2.5 Sonic:** The same four Bedrock regions — [Nova 2.5 card](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-nova-2-5-sonic.md)
- **Azure Voice Live:**
  - Model availability depends on the resource region. Some models have data-zone or regional processing variants.
  - HD voices are only in specific regions.
  - BYOM and Agent Service require a Foundry resource.
  - Custom voice and custom avatar are "limited access".
  
  — [Voice Live overview](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/voice-live); [Voice Live how-to](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/voice-live-how-to)
- **Eleven Realtime:** "Rolling out gradually and may not yet be available in your workspace" — [ElevenLabs models](https://elevenlabs.io/docs/overview/models)
- **Inkling Interaction API:** Preview for design partners and enterprise customers, plus a waitlist. The playground is US-only for adults (18+) with a verified payment method — [Thinking Machines](https://thinkingmachines.ai/news/inkling-interaction/)
- **Inworld Realtime API:** Research preview. One source says WebSocket is GA while WebRTC and SIP are early access. Search summary — [Inworld docs](https://docs.inworld.ai/docs/realtime)
- **Phonic:** SOC 2 Type II, HIPAA BAA, zero data retention, 99.9% SLA, and a self-hosted option — [Phonic docs](https://docs.phonic.co)
- **Hume:** EVI and TTS access ended 13 November 2026 — [dev.hume.ai (search quote)](https://dev.hume.ai/docs/empathic-voice-interface-evi/overview)
- **Cartesia:** Line SDK agents are no longer hosted after 1 December 2026; customers must migrate to Managed Agents. Search summary — [Cartesia blog](https://cartesia.ai/blog/introducing-line-for-voice-agents)
- **Nova 2 Sonic lifecycle:** "EOL no sooner than: Dec 2, 2026". It was still "Active" on 21 December 2026 — [Nova 2 card](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-nova-2-sonic.md)

### Inferences
- Nova 2 Sonic has passed its "EOL no sooner than" date. A new integration should target Nova 2.5 Sonic (`amazon.nova-2-5-sonic`) instead, if Amazon is used at all.
- Access from mainland China is a separate practical constraint (network, compliance) that none of these vendors' docs address. It needs separate checking if end users are in China.

### Gaps
- Regions and data residency for Meta Muse and Phonic are unstated.
- I did not check whether any of these services block or restrict access from China.

---

## Q11. Summary comparison and integration shortlist

### Takeaway
Best candidates to add alongside OpenAI and Google for a Mandarin-capable desktop voice front-end with function calling:
1. **xAI Grok Voice 3.0:** OpenAI-compatible, strong agentic scores, zh listed, $4.80/hr.
2. **Azure Voice Live:** OpenAI-compatible, best Mandarin and echo-cancellation story, many models, requires Azure.
3. **Meta Muse Realtime Voice:** Cheapest at $1.20/hr, Mandarin verified, built-in "voice + your agent" delegation. Brand new, with an undocumented protocol.
4. **ElevenLabs Eleven Realtime Max:** OpenAI-compatible, fastest TTFA, gradual rollout, weaker agentic score.

Watch-list: Thinking Machines Inkling (screen video + async tools, waitlist) and Phonic (top agentic scores, Chinese unconfirmed). Skip for this use case:
- Amazon Nova Sonic: no Chinese.
- Hume: discontinued.
- Sesame, Cohere, Anthropic: no speech-to-speech API.
- Mistral, Deepgram, AssemblyAI, Inworld, Cartesia: cascaded, so only if a swappable LLM is wanted.

### Cited Findings (compact comparison table; sources as cited in Q1–Q10)

| Vendor / product | Model ID(s) | Native S2S or cascaded | Transport | OpenAI-Realtime-compatible? | Tool calling | Vision | Mandarin | Latency (AA TTFA unless noted) | Price |
|---|---|---|---|---|---|---|---|---|---|
| xAI Grok Voice (GA; 3.0 since 14 Oct 2026) | `grok-voice-3.0` (`grok-voice-latest`) | Native, single model; LLM not swappable | WebSocket (`api.grok.com`); SIP/LiveKit; WebRTC sample only | Yes, with listed deviations | Yes: custom functions + server-side web/X/collections search + MCP; async not documented | No (only images in search results) | Yes (`zh` Simplified) | 0.81 s; 120-min max session | $0.08/min ($4.80/hr) + $0.004 per text item |
| ElevenLabs Eleven Realtime (Oct 2026, gradual rollout) | `eleven_realtime_v1_mini` / `_max` | Native or bundled single system | WebSocket | Yes ("designed to work with OpenAI's Realtime API") | Yes (Max 87.1% vs Mini 60.3% tool use) | Not mentioned | Listed via v4 list (zh, yue); not separately confirmed | Max 0.57 s; Mini 0.62 s | $0.08/min + tokens (Mini $0.20/$6 per M; Max $1.80/$9 per M) |
| ElevenAgents (cascaded) | Scribe v3 Live + chosen LLM + Eleven v4 Turbo (AA default) | Cascaded; LLM swappable | WebSocket (WebRTC not verified here) | No (own agent protocol; not verified) | Yes | — | Via multilingual ASR/TTS | n/a (arena Elo 1069, #3) | $0.08/min + LLM at cost |
| Microsoft Azure Voice Live (GA; preview models flagged) | `azure-realtime`, `microsoft-realtime-flash-1` (preview), gpt-realtime-2.1/1.5/mini, gpt-4.1/5.x/6.x, phi4-mm-realtime | Mixed: native (`azure-realtime`, gpt-realtime), native-in + TTS-out (flash-1, phi4-mm), cascaded (text LLMs); LLM choice + BYOM | WebSocket + WebRTC | Yes ("mostly match" Azure OpenAI Realtime events, plus Azure extensions) | Yes (flash-1 targets tool calling; OpenRouter disagrees) | Image input billed for Pro; not on flash-1 | Strong: zh-CN STT/TTS, `xiaoxiao`/`yunxi` native voices, multilingual semantic VAD incl. Chinese | flash-1 ≈1.1 s (MS doc, via search); others not measured | Token-based Pro / Standard / Lite; figures not retrievable |
| Amazon Nova 2 / 2.5 Sonic (GA) | `amazon.nova-2-sonic-v1:0`; `amazon.nova-2-5-sonic` (5 Oct 2026) | Native, single model | Bedrock `InvokeModelWithBidirectionalStream` (HTTP/2 event stream) | No | Yes, asynchronous | No | No (7 languages, no Chinese; 2.5 not listed) | Nova 2.0 (Mar 2026) 1.14 s; 8-min connection limit | Nova 2: $3/$12 per M speech tokens (secondary) ≈ <$1.50/hr list; 2.5 unknown |
| Meta Muse Realtime Voice (17 Dec 2026) | `muse-realtime-voice-1.0` | Native voice model + your agent or a Muse model as backend | WebSocket (server relay) | Not stated | Delegates to backend while it keeps talking; no direct tool calls | No (pair with Muse Ember) | Yes (one of 11 verified) | 0.88 s; 60-min session cap | $0.02/min ($1.20/hr), per-second incl. silence |
| Thinking Machines Inkling Interaction (17 Dec 2026, API preview + waitlist) | Inkling 2 family (~410B total, 11.6B active) | Native full-duplex audio + video; backend model swappable | Not published | Not stated | Yes, async forked branches; MCP (API only) | Yes: camera + screen share | Not stated | 0.63 s (AA); ~0.55 s (vendor) | Not published |
| Phonic | `phonic-1.1` | Native | WebSocket (+ webhooks); LiveKit plugin | Not stated | Yes, runs while the caller talks | Not mentioned | 50+ languages; Chinese not confirmed | 0.80 s (1.1), 0.61 s (1.0) | From $0.07/min ($4.20/hr), no LLM pass-through |
| Ultravox (Inworld since ~30 Sep 2026) | Ultravox v0.7 (GLM 4.6 backbone, Dec 2025) | Native audio input; output path unclear | WebSocket, SIP, native protocol | Not mentioned | Yes | Not mentioned | Chinese since v0.4.1/v0.5 (stale) | Not measured | $0.05/min ($3/hr) |
| Inworld Realtime (research preview) | STT + any LLM + Inworld TTS | Cascaded; LLM swappable | WebSocket + WebRTC | Yes (OpenAI Realtime protocol + `providerData` extensions) | Yes | Not stated | Depends on components | n/a (arena Elo 917) | "From $0.015/min" (marketing); component-based billing |
| Deepgram Voice Agent (GA) | Flux / Nova-3 + chosen LLM + Aura-2 or third-party TTS | Cascaded; LLM swappable (OpenAI, Anthropic, Google, Groq, NVIDIA, Bedrock, BYO) | WebSocket, own `Settings` schema | No | Yes, client- or server-side; `defer_until_eot` | No | STT yes (Nova-3, Flux multi v1.5); TTS via third parties | n/a (arena Elo 886) | $0.075/min ($4.50/hr) standard; $0.050 with BYO LLM + TTS |
| Cartesia Managed Agents | Sonic 3.6 TTS + chosen LLM | Cascaded | Telephony (details not verified) | Not verified | Yes | — | Not verified | n/a (arena Elo 1104, #2) | $0.03/min launch price to 31 Dec 2026 |
| AssemblyAI Voice Agent API | STT-3.7-Realtime-Agent + LLM Gateway + TTS-1 | Cascaded; LLM swappable (incl. Claude) | Two WebSockets + HTTPS (per migration guide) | No ("not drop-in") | Yes (chat-completions tools) | No | TTS incl. Mandarin; STT unclear | 86 ms final transcript (vendor) | STT $0.45/hr + TTS $15/M chars + LLM |
| Mistral Voxtral 3 voice agent | Voxtral Realtime 3 + Mistral Small 4 + Voxtral TTS 3 | Cascaded | LiveKit (WebRTC / SIP) | No | Yes | — | TTS yes; realtime ASR unclear | Turn <1 s (vendor) | $0.04/min (Small 4), $0.08/min (larger model) |
| Anthropic Claude | — | No voice API (text/image only; `input_audio` → 400) | — | — | — | — | — | — | Use Claude as the planner behind a voice layer |
| Hume EVI | — | Discontinued 13 Nov 2026 | — | — | — | — | — | — | — |
| Sesame | CSM-1B (open weights only) | No API for production voice | — | — | — | — | — | — | — |
| Cohere | cohere-transcribe-03-2026, Transcribe 2 | ASR only | — | — | — | — | — | — | — |
| Kyutai / Gradium | Moshi (open source); Gradium STT/TTS | No hosted S2S | WebSocket (STT/TTS) | No | — | — | No (TTS en/fr/de/es/pt) | — | — |

- AA Speech-to-Speech Index (non-OpenAI/Google, December 2026 snapshot):

  | Model | Index |
  |---|---|
  | Phonic 1.1 (High) | 90 |
  | Phonic 1 (High) | 89 |
  | Meta Muse | 87 |
  | Inkling Interaction | 87 |
  | Grok Voice 3.0 | 86 |
  | Fish Audio Realtime1-Mini | 85 |
  | Eleven Realtime v1 Max | 80 |
  | Eleven Realtime v1 Mini | 66 |

  Nova 2.0 Sonic has no index score; its Big Bench Audio score is 88.1%. AA also lists Chinese-vendor entries such as Qwen and StepFun, which are out of scope here — [AA](https://artificialanalysis.ai/speech-to-speech)
- AA Speech Agent Arena Elo (non-OpenAI/Google; the cascaded-system table is labelled "As of November 2026"; GPT-Realtime-1.5 = 1000 anchor):

  | System | Elo |
  |---|---|
  | Cartesia Managed Agents (cascaded) | 1104 |
  | ElevenLabs Agents, Oct 2026 (cascaded) | 1069 |
  | Grok Voice 3.0 | 1059 |
  | Muse Realtime Voice | 1052 |
  | Nova 2.5 Sonic | 1044 |
  | Inkling Interaction | 1038 |
  | Phonic 1.1 | 1038 |
  | Phonic 1 | 1021 |
  | Fish Audio Realtime1-Mini | 999 |
  | Eleven Realtime v1 Max | 983 |
  | Eleven Realtime v1 Mini | 972 |
  | Nova 2.0 Sonic | 970 |
  | Inworld Realtime (cascaded) | 917 |
  | Nova Sonic v1 | 907 |
  | Deepgram Voice Agent (cascaded) | 886 |

  — [AA arena](https://artificialanalysis.ai/speech-to-speech/arena)

### Inferences
- **Grok Voice 3.0** is the lowest-risk addition. It is generally available, OpenAI-Realtime-compatible (adapter reuse), has high conversational-dynamics (97.0%) and agentic scores (τ-Voice 71.6%, arena task success 94.8%), lists Mandarin, allows 120-minute sessions, and has a push-to-talk billing mode. It lacks vision and documented async tools.
- **Azure Voice Live** is the best fit if Mandarin robustness and desktop acoustics matter most:
  - Mandarin: Azure STT/TTS, native zh voices and Chinese semantic VAD.
  - Acoustics: server-side AEC with client reference, plus noise suppression.
  - It also gives a single OpenAI-compatible endpoint for many models.
  - Cost is opaque and it requires an Azure tenant.
- **Meta Muse Realtime Voice** matches the target architecture most closely: a voice layer that delegates to an external planner and keeps talking. Meta itself ships a Mac computer-use voice cookbook. It is also the cheapest. However, it is four days old, its protocol is not OpenAI-compatible as far as documented, and it has no direct function calling. Prototype it, but don't make it the default yet.
- **Eleven Realtime Max** is worth adding only if lowest latency matters. Its τ-Voice score (47.6%) is weak for an agent that must hand off structured intents reliably.
- **Inkling Interaction** is the most interesting model for computer use (screen-share video, async tool branches), but it cannot be integrated until waitlist access is granted.
- **Phonic** has the best agentic numbers among native models, but its Chinese support is unconfirmed and its positioning is phone-centric.

### Gaps
- No Mandarin-specific or Chinese–English code-switching evaluation exists for any vendor; this needs in-house testing.
- Azure Voice Live and Nova 2.5 Sonic current prices were not retrievable from official pages.
- Meta Muse and Inkling protocols are not documented publicly in what I could access.
- Vendors not researched in depth: Speechmatics (Flow), Soniox, Gladia, Rime, Fish Audio (corporate base not checked), Deepslate, Boson AI, Salesforce SOV-Omni, NVIDIA PersonaPlex / Nemotron Voicechat, Krafton Raon, LingX, and orchestrators (Vapi, Retell, Pipecat, LiveKit Inference).
