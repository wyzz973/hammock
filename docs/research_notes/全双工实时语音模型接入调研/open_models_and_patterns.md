# Open / local full-duplex speech models, realtime-voice frameworks, and "voice front-end + separate doer" patterns (state as of 2026-12-21)

Scope note: cloud realtime APIs are covered in sibling notes (`gemini_live.md`, `other_western_vendors.md`); they appear here only where they illustrate a pattern or serve as a benchmark baseline. Repo metadata (licence, stars, last push) was read from the GitHub API on 2026-12-21; model metadata (licence, languages, dates) from the Hugging Face API the same day; package versions from PyPI/npm the same day. "README claim" marks numbers that the authors report and nobody else has reproduced.

## (a1) Which open-weight full-duplex / speech-to-speech models are usable in December 2026, and which run in real time on a Mac?

### Takeaway
There are now many open full-duplex models. Few combine Mandarin, tool calling, a permissive licence and a working Apple Silicon runtime. As of Dec 2026, **AmphionLive-1.0** (Apache-2.0, 0.6B–9B, English and Mandarin, native tool calls plus a `delegate` tool, official MLX 4-bit bundles using 3.2–7.1 GiB on an M4) is the only one that has all four. MiniCPM-o 4.5 (via llama.cpp-omni) and Haru-4B run locally and speak Mandarin but advertise no tool calling. Fish Realtime1-Mini-Thinker has the strongest agent benchmarks and supports Mandarin, but it is a 35B-A3B speech-in/text-out model under a revenue-capped licence. NVIDIA's NemotronLabs VoiceChat and PersonaPlex, and Kyutai's Moshi, are English-only.

### Cited Findings

**Summary table (details and sources in the bullets below)**

| Model (date) | Licence (weights) | Languages | Duplex type | Tool calling | Size | Apple Silicon path |
|---|---|---|---|---|---|---|
| AmphionLive-1.0 (Dec 2026) | Apache-2.0 | EN + ZH (delegation data in 10 languages) | Full duplex, 80 ms frames | Yes, native `<tool_call>` + `delegate` | 0.6B / 1.7B / 4B / 9B | Official MLX 4-bit; 3.18 / 4.41 / 7.08 GiB peak on M4 24 GB |
| AmphionLive-VoiceControl-9B (16 Dec 2026) | Apache-2.0 (encoder OpenMDW-1.1) | not stated | Full duplex, text + tool output only (no Talker) | Tool-first XML calls, desktop tools | 9B | MLX 4-bit checkpoint exists, **but no Mac runtime yet** |
| NemotronLabs VoiceChat 11B (Jul 2026) | OpenMDW-1.1 | EN | Full duplex | Yes (separate tool channel) | 11B | Community MLX 4-bit port |
| PersonaPlex-7B-v1 (Jan 2026) | NVIDIA Open Model License; code MIT | EN | Full duplex (Moshi-based) | No | 7B | No official Mac path found |
| Moshi (2024; repo active 2026) | CC-BY-4.0 weights | EN | Full duplex | No | 7B | Official `moshi_mlx` (q4/q8/bf16) |
| MiniCPM-o 4.5 (Feb 2026) | Apache-2.0 (HF card) | EN + ZH | Full-duplex omni (audio+video) | Not advertised | 9B | llama.cpp-omni Metal: TTFT < 650 ms on M4 Max; Q4_K_M ≈ 8.5 GB |
| Haru-4B (Nov 2026) | Apache-2.0 | 9 languages incl. ZH | Native full duplex, 7.5 Hz | No (research base model) | 4B | mlx-audio port |
| Fish Realtime1-Mini-Thinker (+ATD) (Dec 2026) | Fish Audio Community Licence 1.1 | EN + ZH (ATD: 10 languages) | Speech-in/text-out thinker; full duplex when paired with ATD + TTS | Yes | 35B-A3B (ATD 4B base) | Listed in mlx-audio |
| RightNow Duplex v0 (Nov 2026) | Apache-2.0 | EN | Full-duplex wrapper around Step-Audio R1.1 | No | 33.5B base | GPU ("your own GPUs") |
| Qwen3-Omni-30B-A3B (Sep 2025) | Apache-2.0 | 19 speech-in / 10 speech-out languages incl. ZH | Turn-based streaming (Thinker–Talker) | Yes (audio function-call cookbook) | 30B-A3B | No official MLX path found |
| Step-Audio 2 mini (Aug 2025) | Apache-2.0 | EN + ZH | Turn-based | Yes (tool calling + RAG) | ~8B (unverified) | CUDA/vLLM only documented |
| GLM-4-Voice-9B (Oct 2024) | Code Apache-2.0; weights unverified | ZH + EN | Turn-based | Not advertised | 9.5B | none found |
| LLaMA-Omni2 (Apr 2025) | not stated on HF | "Bilingual" (EN/ZH) | Turn-based, streaming speech out | Not advertised | 1.5B–32B | none found |
| Ultravox v0.7 (Dec 2025) | MIT | 42 languages incl. ZH | Speech-in/text-out, turn-based | Via LLM backbone | GLM-4.6 backbone | not practical locally |
| Sesame CSM-1B; Nari Dia2 | Apache-2.0 | EN | **TTS only** (conversational speech generation) | – | 1B; 1B/2B | CSM in mlx-audio |

**AmphionLive (most relevant new entrant)**
- Open full-duplex voice agent released with models, data and harness. The README says it "listens while it speaks, so you can interrupt, steer, or type mid-sentence while it chats, calls tools, controls the GUI ... or delegates tasks to DeepSeek Harness, Claude Code, Pi, and Codex CLI." Code and weights are Apache-2.0 — [AmphionLive README](https://github.com/AmphionTeam/AmphionLive)
- Models: 9B (base MiMo-V2.6-Distill-Qwen-9B), 4B / 1.7B / 0.6B (base Qwen3). Training is three light stages: projector alignment, ASR training and LoRA. The EmiliaDuplex dataset has 55.8k hours of two-channel dialogue in ten languages — [AmphionLive README](https://github.com/AmphionTeam/AmphionLive); paper submitted 8 Dec 2026 — [arXiv 2612.13684](https://arxiv.org/abs/2612.13684)
- Mandarin: "English and Mandarin Chinese make up most EmiliaDuplex sessions." The paper also notes the model "mishears more often in Chinese than in English" — [AmphionLive paper HTML](https://arxiv.org/html/2612.13684)
- Mac (MLX) runtime has four stages:
  - Stage 0: pure-MLX Nemotron-3.5-ASR-Streaming-0.6B, ~9–10 ms per 80 ms frame in 8-bit.
  - Stage 1: Qwen3/Qwen3.5 Thinker with DuplexHeads (barge-in replay and `<tool_call>` support).
  - Stage 2: Kokoro-82M for English and Mandarin.
  - Glue: CPU Silero VAD, built-in WebRTC AEC3, and local WebSocket endpoints `/ws/amphionlive` and `/v1/realtime`.
  - Requirements: 16 GB minimum, 32 GB recommended for 9B — [AmphionLive mac/README](https://github.com/AmphionTeam/AmphionLive/blob/main/mac/README.md)
- Mac benchmarks (Apple M4, 24 GB), README claim: peak MLX memory 7.08 GiB (9B), 4.41 GiB (4B), 3.18 GiB (1.7B). Kokoro synthesis RTF is 0.11–0.19 for English and Mandarin. A 9B `--pair-listening` session peaked at ~8.0 GiB MLX (~11.1 GiB for the whole process). Only one call at a time is served — [mac/README](https://github.com/AmphionTeam/AmphionLive/blob/main/mac/README.md)
- AmphionLive-VoiceControl-9B is for desktop control. It "takes microphone audio directly. It writes a reply, requests a named tool, or delegates a task that needs the screen. There is no external speech recognizer." The model puts the tool call before the reply text. In one replay the complete call arrived about **0.7 s** after speech ended — [desktop architecture doc](https://github.com/AmphionTeam/AmphionLive/blob/main/docs/architecture/desktop.md)
- The VoiceControl MLX 4-bit checkpoint "requires a compatible VoiceControl runtime." It does not run on `mac/live.py` and includes no desktop executor. "For live desktop sessions today, use the VoiceControl GPU server or hosted adapter" — [mac/README](https://github.com/AmphionTeam/AmphionLive/blob/main/mac/README.md)

**Benchmark numbers in the AmphionLive paper, comparing open and closed systems** (extracted from the paper HTML by a fetch tool; check the tables before quoting)
- Full-Duplex-Bench v1.0 turn latency:
  - Moshi 0.44 s, but 84.9% early cut-in.
  - PersonaPlex-7B 0.68 s; VoiceChat-11B 0.85 s.
  - GPT-Live-1 1.20 s; AmphionLive-1.0-9B 1.00 s (97.5% timely take).
  - MiniCPM-o 4.5 2.58 s; Fun-Audio-Chat-8B 2.23 s.
  - Source: [arXiv HTML 2612.13684](https://arxiv.org/html/2612.13684)
  - Extraction caveat: the extracted PersonaPlex and VoiceChat rows show identical take and cut-in values (83.2/17.6), possibly an extraction artefact.
- τ-Voice standalone pass@1 (278 tasks):
  - AmphionLive-9B 23.4, Fun-Audio-Chat-8B 19.1, PersonaPlex-7B 11.2, MiniCPM-o 4.5 10.1, VoiceChat-11B 4.0.
  - The closed Qwen-Audio-3.1-RT Plus scored 70.0 on a 100-task subset.
  - τ-Voice 2.0: GPT-Live-1 67.8 vs AmphionLive-9B 51.6 vs VoiceChat-11B 15.8.
  - Source: [arXiv HTML 2612.13684](https://arxiv.org/html/2612.13684)

**NVIDIA**
- **NemotronLabs VoiceChat 11B** (HF created 2026-07-29):
  - "11B end-to-end, real-time speech full duplex" model, and "the first open full-duplex model to support tool calling."
  - Architecture: fast-conformer encoder feeding a Nemotron Nano V2 9B hybrid Mamba/Transformer backbone, a TTS decoder, and "a separate output channel ... to predict tool calling scripts."
  - Each tool can define an "on-hold" message, spoken as soon as the trigger text is generated.
  - Measured: ~450 ms turn-taking; FDB 1.0 smooth turn-taking latency 448 ms and interruption latency 480 ms; FDB-v3 tool selection 82.5%.
  - Licence OpenMDW-1.1; language EN; "Requires an NVIDIA GPU" for the reference inference.
  - Source: [HF model card](https://huggingface.co/nvidia/NVIDIA-NemotronLabs-VoiceChat-11B); paper [arXiv 2609.21967](https://arxiv.org/abs/2609.21967) (submitted 18 Sep 2026)
- A community MLX port exists: `mlx-community/NemotronLabs-VoiceChat-11B-4bit` (created 2026-08-08, OpenMDW-1.1) — [HF](https://huggingface.co/mlx-community/NemotronLabs-VoiceChat-11B-4bit); listed as STS in [mlx-audio](https://github.com/Neywa-Labs/mlx-audio)
- Latency conflict: the model card's ~450 ms differs from the 0.85 s that AmphionLive measured on FDB v1.0 — [HF card](https://huggingface.co/nvidia/NVIDIA-NemotronLabs-VoiceChat-11B) vs [AmphionLive paper](https://arxiv.org/html/2612.13684)
- **PersonaPlex-7B-v1**:
  - "real-time, full-duplex speech-to-speech conversational model" with text role prompts and voice conditioning, "based on the Moshi architecture and weights."
  - Code MIT; weights under the NVIDIA Open Model licence (gated on HF).
  - Memory is a sliding window of ~2.5 min, with the system prompt pinned.
  - Setup documents CUDA/CPU-offload, with no Mac instructions.
  - Source: [NVIDIA/personaplex README](https://github.com/NVIDIA/personaplex)
  - HF metadata: language `en`, base `kyutai/moshiko-pytorch-bf16`, licence `nvidia-open-model-license`, ~297k downloads — [HF](https://huggingface.co/nvidia/personaplex-7b-v1)

**Kyutai**
- Moshi: 7B Temporal Transformer plus Mimi codec. Theoretical latency 160 ms; "practical overall latency as low as 200ms on an L4 GPU."
  - MLX implementation "for on-device inference on iPhone and Mac," with q4/q8/bf16 weights, "tested ... on a MacBook Pro M3."
  - Weights CC-BY 4.0; repo last pushed 2026-09-09.
  - Source: [kyutai-labs/moshi](https://github.com/kyutai-labs/moshi)
  - `moshi-mlx` latest PyPI release is 0.3.0 (2025-08-04) — [PyPI](https://pypi.org/project/moshi-mlx/)
- No Moshi successor was found. Kyutai's newest Hugging Face uploads (Nov–Dec 2026) are "mirage-*" vision-language models and world models, not speech models — [HF kyutai](https://huggingface.co/kyutai). Kyutai Pocket TTS (100M, CPU real time; Jan 2026; CC-BY-4.0; EN/FR/DE/PT/IT/ES, no Chinese) is the newest speech release — [kyutai.org/tts](https://kyutai.org/tts/), [HF pocket-tts](https://huggingface.co/kyutai/pocket-tts)
- **Unmute** is cascaded, not full duplex: Kyutai STT + any text LLM + Kyutai TTS.
  - It needs a CUDA GPU with 16 GB VRAM on x86_64. "Neither is running on Mac" supported (issue #74).
  - TTS latency drops from ~750 ms on a single L40S to ~450 ms with separate GPUs.
  - Source: [kyutai-labs/unmute](https://github.com/kyutai-labs/unmute)
- Kyutai STT: `stt-1b-en_fr` (0.5 s delay, semantic VAD) and `stt-2.6b-en` (2.5 s delay). Both have MLX ports; the 1B model runs on an iPhone 16 Pro via moshi-swift. There is no Mandarin model — [delayed-streams-modeling](https://github.com/kyutai-labs/delayed-streams-modeling)

**OpenBMB MiniCPM-o 4.5**
- 9B model built end to end on SigLip2, Whisper-medium, CosyVoice2 and Qwen3-8B. "Bilingual real-time speech conversation ... in English and Chinese."
- New "Full-Duplex and Proactive Multimodal Live Streaming": it decides at 1 Hz whether to speak. HF licence metadata apache-2.0. A realtime web demo deployable "on your own devices like Mac or GPU" was released 2026-02-06.
- Source: [HF card](https://huggingface.co/openbmb/MiniCPM-o-4_5)
- No function calling is advertised in the card (searched for "function call" and "tool"; inference).
- **llama.cpp-omni** (MIT, pushed 2026-12-21) is described as the "first open-source C++ inference framework supporting full-duplex, omni-modal streaming video calls" — [tc-mb/llama.cpp-omni](https://github.com/tc-mb/llama.cpp-omni)
  - On an Apple M4 Max (Metal): TTFT < 650 ms; decode ~12 ms/token; Token2Wav RTF ~0.47×.
  - Unified memory: ≈ 8.5 GB (Q4_K_M), ≈ 12 GB (Q8_0), ≈ 19 GB (F16). README claim.
- MiniCPM-o 4.5 is still OpenBMB's newest omni model. OpenBMB's Nov 2026 releases are MiniCPM5-15B-A2.5B text models — [HF API search](https://huggingface.co/openbmb)

**Fish Audio Realtime1-Mini (11 Dec 2026)**
- **Thinker**: open-weight 35B-A3B speech-in/text-out model with a causal audio encoder converted from Qwen3-Omni-Captioner and a Qwen3.5-35B-A3B backbone. "No intermediate ASR transcript." It reasons in `<think>` and then outputs "either a speakable reply or a structured tool call."
  - The production stack scores 84.9 on the Artificial Analysis S2S Index v2.1 and 80.7 on τ-Voice 2.0.
  - Arena Task Success 82.6 "remains a primary area for improvement."
  - TTFT 77–85 ms with persistent KV sessions on a B200.
  - Languages EN/ZH. FACL v1.1 allows free research, non-commercial and limited commercial use (annual revenue < USD 500k); hosted services need a separate licence.
  - Source: [HF fishaudio/realtime1-mini-thinker](https://huggingface.co/fishaudio/realtime1-mini-thinker)
- **ATD** emits a turn token every 320 ms: backchannel, eager end-of-turn (start drafting), resumed (cancel draft), end (commit). 10 languages including zh; base Qwen3.5-4B — [HF realtime1-mini-atd](https://huggingface.co/fishaudio/realtime1-mini-atd)
- mlx-audio lists "Fish Realtime1-Mini-Thinker: Streaming speech input, text replies and tool calls, EN, ZH" and the ATD model — [mlx-audio](https://github.com/Neywa-Labs/mlx-audio)

**Other 2026 open full-duplex models**
- **Haru-4B** (2026-11-12): native full duplex at 7.5 Hz (133 ms frames), with continuous audio latents and one-step MeanFlow sampling. Nine languages including Chinese; Apache-2.0; "a pretrained base model, released for research" — [HF Haru-4B](https://huggingface.co/higurashi-ai/Haru-4B). An MLX port is listed in [mlx-audio](https://github.com/Neywa-Labs/mlx-audio)
- **RightNow Duplex v0** (2026-11-30): Apache-2.0, English. It "runs on the open model Step-Audio R1.1."
  - After 240 ms of quiet the speech model itself answers yes or no to "finished?" A reply starts silently and is withdrawn if the user continues.
  - It speaks a lead-in sentence while reasoning, and 240 ms of user speech stops a reply.
  - Measured: 1.0 s median to first audio, 96/100 answers correct, 2/100 false starts.
  - Source: [HF RightNowAI/duplex-v0](https://huggingface.co/RightNowAI/duplex-v0)
- Duopra (19 Nov 2026) is a frontend-backend full-duplex model trained with RL for "full-duplex agency" (details in c1) — [arXiv 2611.25773](https://arxiv.org/abs/2611.25773)

**Turn-based omni models (not full duplex) that are open and have Mandarin**
- Qwen3-Omni-30B-A3B: "119 text languages, 19 speech input languages, and 10 speech output languages." MoE Thinker–Talker; an "Audio Function Call" cookbook; Apache-2.0 — [QwenLM/Qwen3-Omni](https://github.com/QwenLM/Qwen3-Omni)
  - No newer open Qwen omni weights exist on HF as of 2026-12-21; the latest is Qwen3-Omni from Sep 2025 — [HF API search](https://huggingface.co/Qwen). "Qwen-Audio-3.1-RT Plus" and "Qwen Audio 3.0 Realtime" appear only as API systems in benchmarks — [AmphionLive paper](https://arxiv.org/html/2612.13684)
- Step-Audio 2 mini: Apache-2.0, EN/ZH. "Tool Calling and Multimodal RAG"; vLLM serving with `--enable-auto-tool-choice`; CUDA instructions only — [stepfun-ai/Step-Audio2](https://github.com/stepfun-ai/Step-Audio2), [HF](https://huggingface.co/stepfun-ai/Step-Audio-2-mini)
  - Step-Audio R1.1 (2026-01-14; 33.5B; Apache-2.0) is an audio reasoning model — [HF](https://huggingface.co/stepfun-ai/Step-Audio-R1.1)
- Further EN/ZH audio LLMs on HF (all turn-based):
  - Kimi-Audio-7B-Instruct (MIT) — [HF](https://huggingface.co/moonshotai/Kimi-Audio-7B-Instruct)
  - Fun-Audio-Chat-8B (Apache-2.0, Dec 2025) — [HF](https://huggingface.co/FunAudioLLM/Fun-Audio-Chat-8B)
  - Ming-3.0-audio-tiny (MIT, ~8.9B, Sep 2026; MLX 4/8-bit ports) — [HF](https://huggingface.co/inclusionAI/Ming-3.0-audio-tiny)
  - MiMo-Audio-7B-Instruct (MIT) — [HF](https://huggingface.co/XiaomiMiMo/MiMo-Audio-7B-Instruct)
  - LFM3-Audio-2B (LFM1.0 licence; 18 languages incl. zh; official MLX 8-bit) — [HF](https://huggingface.co/LiquidAI/LFM3-Audio-2B), MLX listed in [mlx-audio](https://github.com/Neywa-Labs/mlx-audio)
- GLM-4-Voice-9B is a ZH/EN end-to-end model. The repo was last pushed 2024-12-05 and HF weights date from Oct 2024, with no licence field set on HF — [zai-org/GLM-4-Voice](https://github.com/zai-org/GLM-4-Voice), [HF](https://huggingface.co/zai-org/glm-4-voice-9b)
- LLaMA-Omni2 (1.5B–32B "Bilingual") dates from Apr 2025. The GitHub repo has no licence file per the GitHub API and was last pushed May 2025 — [ictnlp/LLaMA-Omni2](https://github.com/ictnlp/LLaMA-Omni2), [HF](https://huggingface.co/ICTNLP/LLaMA-Omni2-7B-Bilingual)
- Ultravox v0.7 (GLM-4.6 backbone; MIT; 42 languages incl. zh) is speech-in/text-out. The repo was last pushed 2025-12-12. It is also a hosted realtime API with Pipecat and LiveKit plugins — [HF](https://huggingface.co/fixie-ai/ultravox-v0_7-glm-4_6), [fixie-ai/ultravox](https://github.com/fixie-ai/ultravox)
- Sesame CSM-1B (Apache-2.0, EN) is a "Conversational Speech Generation Model" (TTS). The repo was last pushed 2025-05-27, and HF author `sesame` has only `csm-1b` — [SesameAILabs/csm](https://github.com/SesameAILabs/csm), [HF](https://huggingface.co/sesame/csm-1b)
- Nari Dia/Dia2 (1B/2B, Apache-2.0, EN) is a dialogue TTS — [nari-labs/dia](https://github.com/nari-labs/dia), [HF Dia2-2B](https://huggingface.co/nari-labs/Dia2-2B)

### Inferences
- For a voice front-end that "only produces intent and speaks short acknowledgements," the most useful shape is a **speech-in, text/tool-call-out "thinker"** with a separate small TTS (or on-screen text). Three systems built this way are AmphionLive-VoiceControl-9B (no Talker), Fish Realtime1-Mini-Thinker, and NVIDIA's duplex STT frontend (c1). End-to-end speech-out models such as Moshi and PersonaPlex add voice quality but cannot emit tool calls.
- Among *full-duplex* models, the only local Mac option today that is permissively licensed, has Mandarin and is tool-capable is AmphionLive-1.0 MLX (the `delegate` tool already exists). Fish's thinker is tool-capable and has Mandarin, but its licence is revenue-capped. Qwen3-Omni and Step-Audio 2 are tool-capable and permissive, but turn-based, with no documented Mac runtime (no MLX ports of them were checked). Its desktop-control variant still needs a CUDA server. Any Mac-local plan must either port the VoiceControl runtime to MLX or use the 1.0 bundle's `delegate` path.
- Unified-memory budget: a 4-bit 9B voice model (~7–11 GiB) plus a separate planner model is feasible on 32 GB+ Macs but tight on 16 GB. Two large local models will compete for GPU and ANE time; this is inferred from the memory numbers above, not measured.

### Gaps
- No measured end-to-end latency on Apple Silicon was found for Moshi-MLX, PersonaPlex, Haru-4B (MLX), NemotronLabs VoiceChat 4-bit MLX, or Fish Thinker on MLX. Only llama.cpp-omni (MiniCPM-o) and AmphionLive publish Mac numbers, and both are self-reported.
- Mandarin quality on actual Mac hardware (ASR error rates inside these duplex models) is not benchmarked publicly. AmphionLive only states it mishears Chinese more than English.
- Search results also named "Sophon-Realtime v1" (32B) and "Higgs Realtime Duplex" (Boson AI, 45B, 160 ms chunks) as full-duplex models. Their weights and licences could not be verified.
- Licence fine print was not read in full: NVIDIA Open Model License, OpenMDW-1.1, FACL v1.1, LFM1.0, and SenseVoice's "model-license".
- PersonaPlex has a reported HF-card discrepancy (CC-BY-4.0 mention vs the NVIDIA licence) that was not verified.

## (a2) What are the best fully local cascaded stacks on a Mac (streaming ASR, TTS, VAD/AEC), and how do they do on latency and Mandarin?

### Takeaway
A fully local Mandarin-capable cascade on Apple Silicon is practical in Dec 2026:
- ASR: Apple SpeechAnalyzer/SpeechTranscriber (macOS 26+, on-device), or NVIDIA's multilingual Nemotron-3.5-ASR-Streaming-0.6B (zh included; ~10 ms per 80 ms frame in MLX), with SenseVoice/Paraformer (CoreML via FluidAudio) for short utterances.
- VAD: Silero.
- TTS: Kokoro-82M (Chinese voices; RTF ~0.1–0.2 on M4) or Qwen3-TTS (MLX / CoreML TTSKit) for higher quality.
- AEC: WebRTC AEC3 or FluidAudio's LocalVQE.

The fastest English-only components (Parakeet EOU, Kyutai STT, Pocket TTS) have no Mandarin.

### Cited Findings
**ASR**
- Apple SpeechAnalyzer ships in iOS/iPadOS/macOS/tvOS/visionOS 26. It runs on device and replaces the SFSpeechRecognizer path for long-form and distant speech. Developers check `SpeechTranscriber.supportedLocales` and download models as needed — [WWDC25 session 277](https://developer.apple.com/videos/play/wwdc2025/277/), [Apple docs](https://developer.apple.com/documentation/speech/speechtranscriber)
- Launch languages included Chinese and Cantonese (third-party list). One June 2025 test found it 2.2× faster than Whisper Large V3 (English-focused) — [addpipe blog](https://blog.addpipe.com/apple-speechanalyzer-api/)
- NVIDIA `nemotron-3.5-asr-streaming-0.6b` (HF created 2026-05-15; OpenMDW-1.1) covers 35 languages including zh — [HF](https://huggingface.co/nvidia/nemotron-3.5-asr-streaming-0.6b). AmphionLive ports it to pure MLX at "~9–10 ms per 80 ms frame" (8-bit, cos 0.999989 vs fp32) — [AmphionLive mac/README](https://github.com/AmphionTeam/AmphionLive/blob/main/mac/README.md)
- FluidAudio (Apache-2.0, Swift, runs on the ANE and avoids the GPU) — [FluidInference/FluidAudio](https://github.com/FluidInference/FluidAudio):
  - Parakeet TDT v3 covers 25 European languages plus Japanese, with "SenseVoice and Paraformer for Mandarin Chinese."
  - Parakeet EOU 120m does streaming ASR with end-of-utterance detection, **English only**.
  - Kokoro 82M TTS covers 9 languages including ZH.
  - LocalVQE (4.8M) is an AEC and noise suppressor with 16 ms latency (beta).
- Apps built on FluidAudio claim fast local dictation: Muesli "~0.13s latency"; Presspeech pastes "in about 100 ms" with Parakeet TDT v3 on the ANE (app claims) — [FluidAudio README showcase](https://github.com/FluidInference/FluidAudio)
- WhisperKit now lives in **argmax-oss-swift** (MIT; renamed from argmaxinc/WhisperKit), alongside TTSKit (Qwen3-TTS on Core ML with "real-time streaming playback") and SpeakerKit. It supports CLI `--stream` mic transcription and an OpenAI-API-compatible local server. The real-time WebSocket streaming server is in the commercial "Argmax Pro Local Server" — [argmaxinc/argmax-oss-swift](https://github.com/argmaxinc/argmax-oss-swift)
- SenseVoiceSmall covers zh/en/ja/ko/yue, under a custom "model-license" on HF. The repo moved to QwenAudio/SenseVoice (MIT code) — [HF](https://huggingface.co/FunAudioLLM/SenseVoiceSmall), [GitHub](https://github.com/QwenAudio/SenseVoice)
- Qwen3-ASR-0.6B and 1.7B (Apache-2.0, Jan 2026) exist — [HF Qwen3-ASR-1.7B](https://huggingface.co/Qwen/Qwen3-ASR-1.7B)
- mlx-audio (MIT, v0.6.12 on 2026-12-15; repo moved from Blaizzy to Neywa-Labs) — [Neywa-Labs/mlx-audio](https://github.com/Neywa-Labs/mlx-audio), [PyPI](https://pypi.org/project/mlx-audio/):
  - STT models: Whisper, Parakeet, Nemotron Speech Streaming (80/160/560/1120 ms modes, EN), Voxtral Realtime 4B, VibeVoice-ASR streaming, Qwen2-Audio, and others.
  - Also Silero VAD and Sortformer diarization.
- sherpa-onnx (Apache-2.0, active Dec 2026) is a cross-platform ONNX option for STT, TTS and VAD — [k2-fsa/sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx)

**TTS**
- Kokoro-82M (Apache-2.0) has Chinese voices `zf_xiaobei` and `zm_yunxi`, among others, and MLX bf16/8/6/4-bit builds — [mlx-audio](https://github.com/Neywa-Labs/mlx-audio), [HF Kokoro](https://huggingface.co/hexgrad/Kokoro-82M)
- AmphionLive's Mac stack uses Kokoro for English and Mandarin with synthesis RTF 0.11–0.19 on an M4. It holds later clauses as text while ≥ 1.28 s of audio is queued, limiting wasted synthesis on barge-in — [AmphionLive mac/README](https://github.com/AmphionTeam/AmphionLive/blob/main/mac/README.md)
- Qwen3-TTS-12Hz (0.6B/1.7B; Apache-2.0; 10 languages incl. zh; Jan 2026) — [HF](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-0.6B-CustomVoice). It streams in mlx-audio (`--stream`) — [mlx-audio](https://github.com/Neywa-Labs/mlx-audio) — and on Core ML via argmax TTSKit — [argmax-oss-swift](https://github.com/argmaxinc/argmax-oss-swift)
- Fun-CosyVoice3-0.5B-2512 (Apache-2.0; zh/en + 7 others) — [HF](https://huggingface.co/FunAudioLLM/Fun-CosyVoice3-0.5B-2512); repo now QwenAudio/CosyVoice — [GitHub](https://github.com/QwenAudio/CosyVoice)
- Kyutai Pocket TTS (100M, CPU real time) has no Chinese — [HF](https://huggingface.co/kyutai/pocket-tts). FluidAudio runs it on the ANE — [FluidAudio](https://github.com/FluidInference/FluidAudio)

### Inferences
- A concrete local stack for a Mandarin/English desktop front-end:
  1. Echo cancellation: macOS voice processing or WebRTC AEC3 / LocalVQE.
  2. Silero VAD.
  3. Smart Turn v3.2 for end-of-utterance (see b2).
  4. Streaming ASR: Nemotron-3.5-ASR-Streaming (MLX) or SpeechTranscriber, with SenseVoice as a fallback for short commands.
  5. A small local intent/tool LLM.
  6. Kokoro, used only for the short acknowledgement lines.

  Everything except the LLM fits in well under 2 GB (inferred from the model sizes above).
- Because acknowledgements are short, TTS latency is dominated by first-chunk time, not RTF. Kokoro's RTF ~0.14 implies roughly 140 ms to synthesize one second of speech on an M4 (inferred).

### Gaps
- I found no rigorous public end-to-end latency benchmark (end of speech to first audio) for a fully local Mandarin cascade on Apple Silicon.
- SpeechAnalyzer's official locale list, any WWDC26/macOS 27 changes, and Mandarin streaming latency could not be confirmed from Apple pages in this session.
- Whether Qwen3-ASR, Voxtral Realtime or VibeVoice streaming handle Mandarin well on MLX was not verified. Apple's built-in voices (AVSpeechSynthesizer) were not evaluated.

## (b1) Which realtime voice-agent frameworks save work (LiveKit Agents, Pipecat, OpenAI Agents SDK, TEN, FastRTC, Vocode), and can they be embedded in a local desktop app without a cloud media server?

### Takeaway
**Pipecat** (Python, BSD-2-Clause) embeds most easily in a desktop app. It has a `Local` audio transport and a peer-to-peer `SmallWebRTCTransport` (aiortc, no media server), a Swift client SDK, local Smart Turn, and since late 2026 a first-class **`LLMWithBackend`** "fast voice frontend + tool-running backend" primitive.

**LiveKit Agents** (Python/Node, Apache-2.0) is the most popular framework, but it is built around a LiveKit WebRTC server. Its turn-detector weights may only be used inside LiveKit Agents. A console mode allows local runs.

The **OpenAI Agents SDK** (TS/Python) is a thin, well-documented layer over OpenAI Realtime with delegation-through-tools, approvals and background results.

**TEN Framework's licence forbids hosting on end-user devices**, so it is unsuitable for a shipped desktop app. **Vocode** is unmaintained, and **FastRTC** releases are slow.

### Cited Findings
**Versions and activity (checked 2026-12-21)**
- pipecat-ai 1.19.0 (2026-12-18) — [PyPI](https://pypi.org/project/pipecat-ai/)
- livekit-agents 1.9.6 (2026-12-18) and @livekit/agents 1.12.1 — [PyPI](https://pypi.org/project/livekit-agents/)
- openai-agents (Python) 0.28.0 (2026-12-18) and @openai/agents 0.24.0 — [PyPI](https://pypi.org/project/openai-agents/)
- fastrtc 0.0.34 (2025-11-24) — [PyPI](https://pypi.org/project/fastrtc/)
- GitHub: pipecat 18.0k stars, livekit/agents 15.9k, both pushed 2026-12-21. vocode-core last pushed 2024-11-15 — [pipecat](https://github.com/pipecat-ai/pipecat), [livekit/agents](https://github.com/livekit/agents), [vocode-core](https://github.com/vocodedev/vocode-core)

**Pipecat**
- An "open-source Python framework for building real-time voice and multimodal conversational agents"; Python 3.11–3.14.
- Transports: Daily, FastAPI WebSocket, LiveKit, SmallWebRTCTransport, Vonage, WebSocket Server, WhatsApp, Local.
- S2S services: AWS Nova Sonic, Azure Voice Live, Gemini Multimodal Live, Grok Voice Agent, Meta Muse Realtime Voice, OpenAI Realtime, Rime Prism, Soniox Omnio, Ultravox, Zoom AI Voice Agent.
- Client SDKs: JS, React, React Native, Swift, Kotlin, C++. Built-in Pipecat Flows.
- Examples include "Voice LLM with a tool-calling backend" and "Multi-agent UI control (a `UIWorker` lets voice commands read and act on a web page)."
- Source: [pipecat README](https://github.com/pipecat-ai/pipecat)
- SmallWebRTCTransport is "a WebRTC transport implementation using aiortc" — [source](https://github.com/pipecat-ai/pipecat/tree/main/src/pipecat/transports/smallwebrtc); local transport directory `transports/local` — [source tree](https://github.com/pipecat-ai/pipecat/tree/main/src/pipecat/transports)
- `LocalSmartTurnAnalyzerV3` (since v0.0.85) runs Smart Turn locally, ~65 ms on a Pipecat Cloud 1× instance — [smart-turn README](https://github.com/pipecat-ai/smart-turn)

**LiveKit Agents**
- "designed for building realtime, programmable participants that run on servers." Features:
  - Semantic turn detection ("a transformer model"), MCP support, telephony and multi-agent handoff.
  - Any mix of STT/LLM/TTS or a Realtime API.
  - Fully self-hostable "including LiveKit server."
- Source: [livekit/agents README](https://github.com/livekit/agents)
- ~100 plugins, including openai, google, anthropic, nvidia, ultravox, fishaudio, stepfun, boson-ai, silero, turn-detector, minimax and xai — [plugin directory](https://github.com/livekit/agents/tree/main/livekit-plugins)
- Console mode exists in code: `console_mode` and `server.simulate_job("console-room", ... fake_job=True)` — [cli.py](https://github.com/livekit/agents/blob/main/livekit-agents/livekit/agents/cli/cli.py)
- Tools "can run synchronously or in the background, letting the agent keep talking while long-running work completes." `session.say()` and `generate_reply()` can be called inside tools — [LiveKit tools docs](https://docs.livekit.io/agents/build/tools.md)
- The turn-detector licence: "you may use these LiveKit models freely but can only use them together with the LiveKit Agents framework. You cannot use the LiveKit models on a standalone basis or with any other frameworks" — [LiveKit Model License](https://huggingface.co/livekit/turn-detector/blob/main/LICENSE)

**OpenAI Agents SDK (realtime / voice agents)**
- `RealtimeAgent` and `RealtimeSession`, with WebRTC, WebSocket and SIP transports — [voice-agents build guide (source)](https://github.com/openai/openai-agents-js/blob/main/docs/src/content/docs/guides/voice-agents/build.mdx)
- On handoffs vs delegation: "Realtime handoffs keep the same live session model ... If you need a different backend model, delegate through a tool instead of a handoff."
- Tools support `needsApproval`, timeouts, and `backgroundResult(output)`, which returns tool output without triggering a new response.
- "**Interrupting a response does not cancel a running function tool or undo its effects.**"
- Same source: [build.mdx](https://github.com/openai/openai-agents-js/blob/main/docs/src/content/docs/guides/voice-agents/build.mdx)

**TEN Framework**
- The licence is Apache-2.0 "with the following additional conditions": "You may not (i) host the TEN Framework or the Derivative Works on any End User devices, including but not limited to any mobile terminal devices or (ii) Deploy the TEN Framework in a way that competes with Agora's offerings" — [TEN LICENSE](https://github.com/TEN-framework/ten-framework/blob/main/LICENSE)
- TEN Turn Detection carries the same end-user-device clause — [LICENSE](https://github.com/TEN-framework/ten-turn-detection/blob/main/LICENSE). TEN VAD has the anti-competition clause — [LICENSE](https://github.com/TEN-framework/ten-vad/blob/main/LICENSE)

**FastRTC and Vocode**
- FastRTC: "The python library for real-time communication" (Gradio team; MIT); last PyPI release Nov 2025 — [gradio-app/fastrtc](https://github.com/gradio-app/fastrtc), [PyPI](https://pypi.org/project/fastrtc/)
- Vocode-core: MIT, last push Nov 2024 — [vocode-core](https://github.com/vocodedev/vocode-core)

**What teams say in 2026 (mostly vendor-authored)**
- LiveKit's own guide describes LiveKit as "event-driven, auto state management" and Pipecat as "static pipeline, manual state." It claims ~4× Pipecat's weekly downloads (Jan 2026) — [LiveKit field guide](https://livekit.com/field-guides/guide/livekit-vs-pipecat)
- Forasoft cites ~1.07M weekly PyPI downloads for livekit-agents (Oct 2026) and ~$0.01/min managed hosting for both — [Forasoft](https://www.forasoft.com/blog/article/pipecat-vs-livekit-agents)
- "Pipecat works on top of any transport layer"; LiveKit can host Pipecat — [Cekura](https://www.cekura.ai/blogs/pipecat-vs-livekit-the-real-difference)
- Stars as of Nov 2026: Pipecat 17,201 vs LiveKit 15,180 — [agentpedia](https://agentpedia.codes/blog/livekit-agents-vs-pipecat)

**AmphionLive harness**
- AmphionLive also ships a reusable harness (Apache-2.0), consisting of:
  - A TypeScript core `Orchestrator`.
  - A Rust audio sidecar for devices, echo cancellation, codecs, WebRTC and raw PCM.
  - Frontends for OpenAI Realtime, Azure OpenAI Realtime, Qwen Audio Realtime (DashScope), the ChatGPT voice login `gpt-live-1-codex`, and AmphionLive-1.0.
  - Host plugins for Pi, Claude Code, Codex CLI and **DSH (DeepSeek Harness)**, plus a Swift macOS Desktop host.
- Its stated principle: "The hard part is the interaction state machine (delegation, steering, cancelling, approvals, pacing what gets spoken); it lives in core."
- Sources: [architecture overview](https://github.com/AmphionTeam/AmphionLive/blob/main/docs/architecture/overview.md), [voice frontends](https://github.com/AmphionTeam/AmphionLive/blob/main/docs/user-guide/voice-frontends.md)

### Inferences
- For a macOS app with a Swift shell, the realistic choices are:
  - Run Pipecat as a local Python sidecar using Local or SmallWebRTC transport.
  - Run LiveKit Agents in console mode or with a local livekit-server; this is heavier and ties the turn detector to LiveKit.
  - Write a thin native orchestrator, as AmphionLive Desktop and Freefall do in Swift. AmphionLive's core is Apache-2.0 TypeScript with no runtime dependencies, and it already has a DSH adapter, which makes it directly reusable for a DSH-based project.
- TEN should be excluded on licence grounds for anything shipped to end users' Macs.

### Gaps
- No independent production postmortems comparing LiveKit and Pipecat were found; the comparisons above are vendor or content sites.
- One source said Daily (Pipecat's maintainer) is being acquired by Deepgram; this is unconfirmed.
- Python realtime-agent parity in the OpenAI Agents SDK was not re-verified.
- Whether LiveKit's adaptive interruption model runs self-hosted, or only on LiveKit Cloud and in dev mode, was not confirmed (see b2).

## (b2) Turn-detection / end-of-utterance models and their Mandarin support

### Takeaway
For on-device Mandarin, **Smart Turn v3.2** is the strongest freely licensed option: BSD-2, ~8M parameters, 23 languages including Chinese, ~10 ms on CPU, audio-only. It sits on top of **Silero VAD** (MIT, v6.3, Nov 2026).

LiveKit's multilingual turn detector supports Chinese but is text-based and licence-locked to LiveKit Agents. TEN Turn Detection reports the best Chinese accuracy, but it is a 7B LLM whose licence bars end-user devices. Fish ATD (320 ms streaming; backchannel, eager end, resume) is the most expressive model but carries the FACL licence and a 4B base.

### Cited Findings
- **Smart Turn v3.2** (pipecat-ai) — [smart-turn README](https://github.com/pipecat-ai/smart-turn), [HF](https://huggingface.co/pipecat-ai/smart-turn-v3):
  - "Support for 23 languages" including Chinese.
  - Speed: "Runs in as little as 10ms on some CPUs, and under 100ms on most cloud instances."
  - Size: 8 MB int8 CPU / 32 MB fp32 GPU builds; Whisper Tiny backbone + linear classifier, "approximately 8M parameters." BSD-2-Clause.
- **Silero VAD**: MIT, language-agnostic; latest release v6.3 on 2026-11-23 — [releases](https://github.com/snakers4/silero-vad/releases). Ports: MLX — [mlx-audio](https://github.com/Neywa-Labs/mlx-audio); CoreML — [FluidAudio](https://github.com/FluidInference/FluidAudio)
- **LiveKit turn detector**:
  - Base Qwen2.5-0.5B-Instruct. HF languages: en, es, fr, de, it, pt, nl, zh, ja, ko, id, tr, ru, hi. Licence `livekit-model-license`, last modified 2026-02-11 — [HF](https://huggingface.co/livekit/turn-detector)
  - Docs: `MultilingualModel` supports English plus 13 languages including Chinese and needs an STT model in the `AgentSession` — [LiveKit turn detector docs](https://docs.livekit.io/agents/logic/turns/turn-detector/)
  - Adaptive interruption handling separates backchannels from real interruptions. It requires Python ≥1.5.0 or Node ≥1.2.0 and is documented as available in LiveKit Cloud and dev mode — [docs](https://docs.livekit.io/agents/logic/turns/adaptive-interruption-handling.md)
- **TEN Turn Detection** — [README](https://github.com/TEN-framework/ten-turn-detection):
  - "transformer-based language model (Qwen2.5-7B)." Classes: finished / unfinished / **wait** (user tells the AI not to speak).
  - Chinese accuracy: finished 98.90%, unfinished 92.74%, wait 92%. English: 90.64% / 98.44% / 91%.
  - Licence forbids hosting on end-user devices — [LICENSE](https://github.com/TEN-framework/ten-turn-detection/blob/main/LICENSE)
- **Fish Realtime1-Mini-ATD** — [HF](https://huggingface.co/fishaudio/realtime1-mini-atd); technical report linked as arXiv 2612.21921:
  - Emits one token every 320 ms from raw 16 kHz audio plus an assistant-state token.
  - Events: `user_turn_taken`, `user_backchannel` (ignored while the assistant plays), `user_turn_end_eager` (start drafting, hold playback), `user_turn_resumed` (cancel draft), `user_turn_end` (commit).
  - 10 languages incl. zh; FACL licence.
- **Kyutai STT 1B** has a built-in semantic VAD (EN/FR only) — [delayed-streams-modeling](https://github.com/kyutai-labs/delayed-streams-modeling). **Parakeet EOU 120m** does streaming ASR with EOU detection, English only — [FluidAudio](https://github.com/FluidInference/FluidAudio)
- **Model-native turn heads**:
  - AmphionLive decides yield every 80 ms. Its speech gate requires Silero probability ≥ 0.5 and RMS ≥ 0.01 while listening (≥ 0.02 during playback) for 3 qualifying blocks. It protects the last ~3 s of a reply ("~15 Chinese chars") from cut-in — [mac/README](https://github.com/AmphionTeam/AmphionLive/blob/main/mac/README.md)
  - RightNow Duplex asks the speech model a yes/no end-of-turn question after 240 ms of silence — [HF](https://huggingface.co/RightNowAI/duplex-v0)

### Inferences
- A command-oriented desktop front-end benefits from the TEN-style "wait" and Fish-style "eager end → draft → cancel on resume" semantics. These can be reproduced on top of Silero + Smart Turn with a small state machine, without the licence-restricted models.
- Echo from the Mac's own speakers is the main false-interrupt risk. AmphionLive lists this as a top risk, mitigated by AEC with a measured delay or a headset — [overview Risks](https://github.com/AmphionTeam/AmphionLive/blob/main/docs/architecture/overview.md)

### Gaps
- No published Mandarin-specific accuracy for Smart Turn v3.2 or the LiveKit multilingual model was found (only language lists).
- Whether LiveKit's adaptive interruption model can run fully offline was not confirmed.

## (c1) Architecture patterns for "realtime voice front-end + slower, more capable doer"

### Takeaway
By late 2026 the industry has converged on a common pattern: **the voice model is a router and narrator, not an actor.**
- It calls one `delegate`/`task` tool with the user's own words, which returns immediately.
- It speaks a short acknowledgement, keeps listening, relays paced progress and the final result from a tagged backend channel, and supports steer / interrupt / cancel.
- Only complete, validated tool calls reach an executor, and the executor checks targets locally.

The pattern appears in OpenAI's chat-supervisor demo and Agents SDK ("delegate through a tool"), Pipecat's `LLMWithBackend`, AmphionLive's Orchestrator, Gemini Live's non-blocking calls, and research frontend-backend duplex models (NVIDIA arXiv 2609.19334; Duopra arXiv 2611.25773).

### Cited Findings
**Chat-supervisor (OpenAI)**
- "A realtime-based chat agent interacts with the user and handles basic tasks, while a more intelligent, text-based supervisor model (e.g., `gpt-4.1`) is used extensively for tool calls and more complex responses."
- In the demo there is "~2s between the end of 'give me a moment to check on that.' being spoken aloud and the start of" the answer. The README argues that stitched architectures often have latency "1.5s or longer."
- Source: [openai-realtime-agents README](https://github.com/openai/openai-realtime-agents) (MIT, updated 2026-12-19)

**Delegation through tools (OpenAI Agents SDK)**
- A realtime tool (`escalateToRefundSupervisor`) passes `details.context.history` to a server-side agent.
- `backgroundResult()` returns output without forcing a reply.
- Tool history snapshots may lack the latest user transcript, "Input audio transcription is asynchronous."
- Source: [build.mdx](https://github.com/openai/openai-agents-js/blob/main/docs/src/content/docs/guides/voice-agents/build.mdx), [delegationAgent.ts](https://github.com/openai/openai-agents-js/blob/main/examples/docs/voice-agents/delegationAgent.ts)

**Pipecat `LLMWithBackend`** — all points from the [example README](https://github.com/pipecat-ai/pipecat/tree/main/examples/multi-worker/llm-with-backend):
- The frontend has no tools of its own. Its "`delegate` tool puts a message to the backend and returns at once."
- The backend chooses what the user hears: lines it starts with `>>` are relayed. Everything else arrives silently as `Backend (note)`, `Backend (working)` or `Backend (thinking)`.
- "a correction changes or stops it: the backend reads each message against the work it has under way and cancels the tools whose results are no longer wanted."
- A speech-to-speech frontend uses `ExplicitBackendRequestStrategy` and "words the request itself, since its context lags the audio."
- `WaitReassuranceLLMExtension`: after 10 s of silence with work in flight, it asks the frontend whether to say a brief word.
- Optional "predictive delegation": a fast yes/no classifier triggers an early backend call.
- The backend can run in another process over a Redis bus.

**AmphionLive Orchestrator** (code-level spec)
- "The two models never talk directly: the `Orchestrator` sits between them." The voice model must "Delegate every request that needs the workspace before acknowledging it: in the user's own words, unnarrowed, only what the user just said, never because of a `[BACKEND]` message" — [voice-interaction.md](https://github.com/AmphionTeam/AmphionLive/blob/main/docs/architecture/voice-interaction.md)
- Delegation modes are `new`, `steer`, `interrupt:` and `cancel`. A repeated identical steer is dropped with a commentary receipt. One task slot `{taskId, delegationId, instructions}`; events whose `taskId` is stale are dropped — [voice-interaction.md](https://github.com/AmphionTeam/AmphionLive/blob/main/docs/architecture/voice-interaction.md)
- Two channels — [same doc](https://github.com/AmphionTeam/AmphionLive/blob/main/docs/architecture/voice-interaction.md):
  - `speakable` (meant to be heard).
  - `commentary` ("awareness only ... `INSTRUCTIONS` forbids narrating it").
- Pacing rules — [same doc](https://github.com/AmphionTeam/AmphionLive/blob/main/docs/architecture/voice-interaction.md):
  - Progress updates wait until the user is not speaking, with ≥ 8 s between updates, cut to 600 characters.
  - An activity heartbeat follows 12 s of silence on a step, then every 30 s.
  - Results are cut to 4000 characters, head and tail kept.
  - A note prevents repeating an already-spoken opening.
- Cloud models "often only acknowledge a correction or stop," so core recovers both from the transcript. It waits 800 ms and then submits `interrupt:` or `cancel` itself — [same doc](https://github.com/AmphionTeam/AmphionLive/blob/main/docs/architecture/voice-interaction.md)
- Context sharing — [same doc](https://github.com/AmphionTeam/AmphionLive/blob/main/docs/architecture/voice-interaction.md):
  - At session start, the newest backend messages that fit ~5000 tokens are injected as one developer message: "background for continuity, not a request."
  - Each submission carries at most the last 12 voice turns not already delegated.
  - While voice is active, the backend agent is told to write one short sentence between tool calls.
- In the paper: progress reports come between steps, with heartbeats after ≥ 12 s gaps, spoken at ≥ 8 s intervals. The frontend "never claims completion before a terminal result arrives" — [arXiv HTML 2612.13684](https://arxiv.org/html/2612.13684)

**Frontend-backend inside a duplex model (NVIDIA, 16–18 Sep 2026)** — [arXiv 2609.19334](https://arxiv.org/abs/2609.19334), [HTML v2](https://arxiv.org/html/2609.19334v2)
- The duplex STT frontend (600M Parakeet encoder + Nemotron-Nano-9B-v2) emits `<tc_bos>`, speaks a filler ("Let me pull that up."), then `<tc_eos>`.
- The backend (a LangGraph ReAct agent with a thread checkpointer, so "each turn only takes the current user ASR transcript") runs tools.
- The result is prefilled as `<pf_bos>…<pf_eos>` and the frontend repeats it ("prefill-and-repeat").
- Results:
  - 92–97% tool-call recall; 81.2% correct rejection of irrelevant calls.
  - Filler latency 0.72–0.8 s.
  - Median end of speech → non-filler answer 2.80 s (30B backend) / 3.14 s (235B backend), "partly because the system waits for the full backend result."
- Interruption and cancellation of in-flight calls are not described.

**Duopra (19 Nov 2026)** — [arXiv 2611.25773](https://arxiv.org/abs/2611.25773)
- "the frontend decides whether and what to request, and the backend decides how."
- The backend is "a tool that accepts a self-contained natural-language request."
- Most failures happened "before a domain tool ran": unsent or incomplete requests.
- RL raised Pass@1 from 4.7% to 44.7% with the same backend (49.3% with a DeepSeek backend).

**Native-model variants**
- NemotronLabs VoiceChat speaks a per-tool "on-hold" message the moment it emits the tool trigger, using a separate tool channel — [HF card](https://huggingface.co/nvidia/NVIDIA-NemotronLabs-VoiceChat-11B)
- Gemini Live (cloud, for comparison) — [Gemini Live tools](https://aistudio.google.com/docs/live-api/tools):
  - Function calls are `NON_BLOCKING` by default on current Live models.
  - Responses carry `scheduling` = `INTERRUPT` / `WHEN_IDLE` / `SILENT`.
  - `tool_call_cancellation` is emitted only for `BLOCKING` functions on interruption.
  - "on `gemini-live-duplex-1`, tools that take longer than about 20 seconds can cause filler speech or made-up answers."

**Interruptions and cancellation semantics** (all say interruption ≠ undo)
- OpenAI SDK: interruption "does not cancel a running function tool or undo its effects" — [build.mdx](https://github.com/openai/openai-agents-js/blob/main/docs/src/content/docs/guides/voice-agents/build.mdx)
- AmphionLive Desktop: "Stop cancels pending work, including queued site opens. It cannot reverse an action already sent to an app" — [desktop.md](https://github.com/AmphionTeam/AmphionLive/blob/main/docs/architecture/desktop.md)
- Pipecat: the backend cancels tools whose results are no longer wanted — [LLMWithBackend](https://github.com/pipecat-ai/pipecat/tree/main/examples/multi-worker/llm-with-backend)

**Guarding against invented actions** (AmphionLive Desktop) — all from [desktop.md](https://github.com/AmphionTeam/AmphionLive/blob/main/docs/architecture/desktop.md):
- "Only a complete, validated `tool_call` can enter the local action provider ... The progress event alone never runs a tool."
- "Desktop independently drops remote tool requests if four seconds have passed without local input."
- The Mac sends a per-app subset of tools (`context_tools`). When the user switches apps, "stale calls, reviews and replies expire."
- Target IDs, tab titles and paths stay local.
- The vision planner's screenshot and answer never go to the voice model: "The voice model gets a status receipt. It receives neither the screenshot nor the visual answer."

### Inferences
- The project's split ("voice model only produces intent; planner looks at the screen and acts") matches the consensus pattern almost exactly. Concrete design rules follow from the sources:
  1. A single `delegate(text)` tool with the user's words verbatim, plus explicit `cancel` / `interrupt:` forms.
  2. A local orchestrator owning one task slot and dropping stale events.
  3. A two-channel backend→voice feed: speakable (short, paced) and silent commentary.
  4. Local validation of every action, with time-boxing and expiry on context switch.
  5. Never feed screenshots or raw planner reasoning to the voice model.
  6. Recover stops and corrections from the transcript when the voice model only acknowledges them.
- Expect the end-to-end "speech end → first real action" time to be dominated by the planner. Voice-side delegation latency can be ~0.7 s (AmphionLive VoiceControl), but NVIDIA measured 2.8–3.1 s when the voice side waits for the backend's answer. Speak an acknowledgement immediately and never block on the planner.

### Gaps
- None of the papers report how often the voice front-end fires a delegation that should not exist ("invented intent") in open-mic desktop use. AmphionLive only notes the model "may mishear you" and recommends manual approval for side-effecting actions.
- Duopra's code was not linked, and NVIDIA's frontend-backend checkpoint was not released.

## (c2) How do existing computer-use / desktop agents with voice (2025–2026) implement the voice loop?

### Takeaway
Two architectures dominate:
1. **Voice/decision model → planner → safety gate → executor** (Freefall; AmphionLive Desktop; Jarvey). The realtime model never clicks directly, and a separate planner or vision model proposes actions that a native app validates.
2. **One realtime multimodal model that sees the screen and acts through coarse tools** (Freefall "Live mode" with Gemini Live / OpenAI Realtime; OpenAI's commercial Skydive, where voice goes "straight into the model as a stream of audio tokens"). Even here, a `task` tool hands multi-step work to a planner.

### Cited Findings
**OpenAI Skydive** (commercial, launched 14 Dec 2026) — [OpenAI](https://openai.com/index/meet-skydive/)
- A computer-control interface in the ChatGPT desktop app, macOS first; Windows added in an 18 Dec 2026 update.
- "When talking out loud to Skydive, your voice goes straight into the model as a stream of audio tokens."
- Response time is "17× faster on our Default tier, or 26× faster on our Fastest tier" than the earlier ChatGPT computer use. On OSWorld 2.1, tasks take ~2 min vs 11 min.
- The page does not say whether separate models talk and act.

**AmphionLive Desktop for macOS** (research preview, 16 Dec 2026) — [desktop.md](https://github.com/AmphionTeam/AmphionLive/blob/main/docs/architecture/desktop.md)
- VoiceControl-9B takes mic audio and emits a reply, a named tool call (`open_website`, `switch_to_tab`, `open_link`, `video_playback`, `open_folder`, …) or `delegate`.
- Optional Qwen3-VL-4B-Instruct acts as the vision planner, only after consent. The Swift app validates targets and approvals and executes.
- Session settings: the planner loop has a 16-step limit and a 120 s deadline. Audio is 20 ms packets of 16 kHz PCM over a loopback WebSocket, typically SSH-tunnelled to a CUDA host. Only Chrome is tested end to end.
- A submodule named `desktop-OpenSkydive` points to `github.com/obangw/Moss-glide`, which supplies the macOS driver, semantic targeting, screen fingerprinting and input resampler — [.gitmodules](https://github.com/AmphionTeam/AmphionLive/blob/main/.gitmodules), [Moss-glide](https://github.com/obangw/Moss-glide)
- Freefall MCP is an optional executor — [desktop.md](https://github.com/AmphionTeam/AmphionLive/blob/main/docs/architecture/desktop.md)
- AmphionLive also integrates as voice for **DSH (DeepSeek Harness)** ("click the pet, the microphone button, or `/live`"), with its own DSH controller and a pet API — [README](https://github.com/AmphionTeam/AmphionLive), [overview](https://github.com/AmphionTeam/AmphionLive/blob/main/docs/architecture/overview.md)

**Freefall** (MIT, ~37.9k stars, pushed 2026-12-21; "The #1 open-source alternative to OpenAI Skydive") — all from the [README](https://github.com/walidboulanouar/freefall):
- Pipeline: voice partial transcripts go to a decision model ("for me? done? risky?"). A planner model writes one command per line, and each line runs as soon as it is complete. A safety gate and executor follow, and fresh frames are fed back.
- Any provider string works (OpenAI, Anthropic, Gemini, OpenRouter, Ollama, LM Studio, vLLM). The local STT option uses a whisper.cpp server on 127.0.0.1.
- "Live mode" keeps "one realtime multimodal model connected." Its tools: `act`, `find` (accessibility tree first, then a grounding model), `check`, `say`, and `task`, which "hands longer multi-step work to the regular planner."
- Full-duplex `gemini-live-duplex-1`: "talk over it and its voice and running actions stop; say 'stop' and the work stops."
- Background mode is the default. It asks before sending, deleting, paying or entering a password; Esc twice stops everything; touching the mouse pauses the agent.
- It logs "six clocks" per action. Live mode "is a preview"; the OpenAI Realtime backend "has not been run against the live API yet."

**Others (lighter verification)**
- Jarvey (Show HN, March 2026): "a native Swift overlay app, a local Node sidecar, a hidden WKWebView voice runtime, the OpenAI Realtime voice channel, and a GPT-5.4 planning/tool-use module." Secondary summary; repo not verified — [recoleta digest](https://neapolitanicecream.github.io/recoleta/en/artifacts/items/software-intelligence--2026-03-07--show-hn-jarvey-a-local-jarvis-for-macos.md)
- Brah (MIT, small): a realtime desktop voice assistant on the OpenAI Realtime API that sees the screen and controls the computer — [KenKaiii/brah](https://github.com/KenKaiii/brah)
- VoiceUse can replace its STT/LLM/TTS pipeline with the xAI Realtime API, and clicks via Codex CLI or Anthropic Computer Use (PyPI snippet only) — [PyPI](https://pypi.org/project/voice-computer-use-agent/)
- Opensky (MIT; ChatGPT, Gemini Live or local models; secondary) — [alphasignal](https://alphasignal.ai/repo/opensky-challenges-openai-s-skydive-with-open-source-desktop-agent-on-any-os)
- openclicky (MIT, 606 stars) — [jasonkneen/openclicky](https://github.com/jasonkneen/openclicky)
- Pipecat's `UIWorker` example lets voice commands read and act on a web page with parallel reviewer agents — [pipecat README](https://github.com/pipecat-ai/pipecat)

### Inferences
- The open projects closest to the target design are AmphionLive Desktop (Swift executor + local tool validation + optional VLM planner + full-duplex voice model) and Freefall (decision model + streaming planner + safety gate, with an optional realtime "Live" mode that still offloads multi-step work via `task`). Both put the safety gate and target validation in the native app, not in the voice model.
- OpenAI's Skydive is the commercial reference. Its public page does not disclose a voice/doer split, so its architecture cannot be cited as evidence either way.

### Gaps
- Jarvey, Opensky and VoiceUse internals were not read from code.
- No latency or task-success numbers exist for Freefall Live mode ("still being measured").
- AmphionLive Desktop reports one replay latency (0.7 s to a complete tool call), not a benchmark.

## (c3) Cascaded (ASR → LLM → TTS) vs native speech-to-speech in late 2026: latency, tool-calling accuracy, cost, and when each is chosen

### Takeaway
2026 benchmarks show native and full-duplex models winning on turn-taking feel and latency. Tool use and task completion are roughly at parity or slightly favour cascades and large backends, and **every architecture is still far below text-agent reliability under realistic audio**.
- Open full-duplex models score much lower on agentic tasks (τ-Voice standalone 4–23%) than closed realtime APIs.
- "Front-end + text backend" hybrids recover tool accuracy at the cost of 2–3 s answer latency.
- Teams choose a cascade or hybrid when tool correctness, debuggability or model choice matter, and native S2S when conversational naturalness dominates.

### Cited Findings
- **Full-Duplex-Bench v3** (6 Apr 2026; real human disfluent audio; multi-step tool chains) — [arXiv 2604.04847](https://arxiv.org/abs/2604.04847):
  - GPT-Realtime leads Pass@1 at 0.600. Gemini Live 3.1 is fastest at 4.25 s; the Whisper→GPT-4o→TTS cascade is slowest at 10.12 s but has a perfect turn-take rate.
  - "self-correction handling and multi-step reasoning under hard scenarios are the most consistent failure modes."
- AmphionLive's FDB-v3 strict Pass@1 table, which differs from the FDB-v3 paper's numbers (different protocol or versions) — [AmphionLive paper](https://arxiv.org/html/2612.13684):
  - cascade 45, AmphionLive-9B 52, Gemini Live 3.1 54, VoiceChat-11B 35.
  - Cited in the text: StepAudio 3 Realtime 62, SeedDuplex 3.0 60.
- **EVA-Bench** (ServiceNow; v3 9 Sep 2026; EMNLP 2026 Findings; 213 scenarios, 121 tools; cascade, S2S and audio-LLM→TTS architectures) — [arXiv 2605.13841](https://arxiv.org/abs/2605.13841), [EVA-Bench data](https://huggingface.co/blog/ServiceNow-AI/eva-bench-data):
  - "no system simultaneously exceeds 0.5 on both EVA-A pass@1 and EVA-X pass@1."
  - Median pass@k–pass^k gap 0.44. Accent and noise robustness drop "mean Δ of up to 0.314."
  - A secondary summary claims the best cascade scored 0.504 vs the best S2S 0.467 on accuracy, while all S2S systems beat every cascade on experience (0.406–0.589 vs ≤ 0.273). This is not verified against the paper tables.
- **Hybrid cost of correctness** (NVIDIA frontend-backend):
  - Tool-call recall 92–97% and irrelevant-call rejection 81.2%.
  - Answer latency 2.80–3.14 s; the paper says this is higher than GPT-realtime models because it waits for the backend.
  - Source: [arXiv HTML 2609.19334v2](https://arxiv.org/html/2609.19334v2)
- **Open vs closed agentic gap** (AmphionLive paper) — [arXiv HTML 2612.13684](https://arxiv.org/html/2612.13684):
  - τ-Voice standalone pass@1: VoiceChat-11B 4.0, MiniCPM-o 4.5 10.1, PersonaPlex 11.2, AmphionLive-9B 23.4.
  - Closed Qwen-Audio-3.1-RT Plus 70.0 (100-task subset).
  - Published Artificial Analysis τ-Voice 2.0 board: Grok Voice 3.0 71.6, GPT-Live-1 59.3, Gemini 3.8 Live 30.1.
- Fish's open thinker reaches 80.7 on τ-Voice 2.0 and an 84.9 S2S Index with its production stack (Thinker + ATD + TTS), which is itself a "thinker + separate turn detector + separate TTS" composition — [HF](https://huggingface.co/fishaudio/realtime1-mini-thinker)
- **Cost**: the OpenAI demo claims a realtime-mini chat agent plus a gpt-4.1 supervisor "should be cheaper than using the full 4o-realtime model" — [openai-realtime-agents](https://github.com/openai/openai-realtime-agents). Forasoft notes managed hosting ≈ $0.01/min for LiveKit/Pipecat Cloud and that "model costs dominate the bill" — [Forasoft](https://www.forasoft.com/blog/article/pipecat-vs-livekit-agents)
- **Industry blogs** (secondary, vendor-authored; numbers not verified):
  - Coval's Oct 2026 S2S board: voice-to-voice latency ~825–1,780 ms.
  - Typical production cascades: 1.5–3 s from end of speech.
  - "cascade remains the dominant production architecture in 2026" because tool use and structured output are solved in the text layer.
  - Sources: [Coval](https://www.coval.ai/blog/speech-to-speech-vs-cascaded-voice-ai-which-architecture-should-you-deploy/), [FutureAGI](https://futureagi.com/blog/cascaded-voice-ai-vs-speech-to-speech-2026/), [Gradium](https://gradium.ai/content/cascaded-voice-agent-vs-speech-to-speech-2026)
- The DuplexWorld paper cites τ-Voice as showing voice agents "retain only 30–45% of text-agent capability on identical grounded tasks under realistic audio" (via search snippet) — [arXiv 2608.10716](https://arxiv.org/pdf/2608.10716)

### Inferences
- For the stated design (the voice model only routes intent; a planner acts), the accuracy-critical work already lives in the text/vision planner. The voice front-end therefore needs good turn-taking, Mandarin ASR robustness and reliable "delegate vs chat" classification, not deep tool use. This favours a full-duplex or semi-cascaded front-end (fast, natural) feeding a cascade-style text planner (accurate, debuggable): the hybrid that the benchmarks reward.
- Because open full-duplex models are weak at multi-step tool use (τ-Voice 4–23%), they should not be trusted to emit UI actions directly. Restrict them to one `delegate` tool, plus at most a few trivially verifiable local commands such as "stop" or "switch tab", as AmphionLive VoiceControl does.

### Gaps
- No head-to-head tool-calling accuracy on Mandarin speech, and no measured cost per minute, were found for local cascades vs local S2S on Apple Silicon.
- The EVA-Bench per-architecture table and the Coval latency board were not read directly.
- The March 2026 "278 simulated calls: S2S 26–38% vs text 85%" claim surfaced in a search summary without a verifiable primary source, so it is omitted from the findings.
