# Chinese vendors' realtime / full-duplex speech-to-speech ("live" / 实时语音 / 端到端 / 全双工) APIs — state as of 2026-12-21

Scope note: research done 2026-12-21. Primary sources are vendor docs and pricing pages (dates noted inline as "updated YYYY-MM-DD" when the page shows one). Several Volcengine and MiniMax pages are JS-rendered and were read in a browser. "(search snippet)" means only a search-result summary was seen, not the full page; treat those as weaker. Anything from 2025 or earlier is flagged as possibly stale.

---

## 1. Products, model ids, status (GA / 公测 / 邀测), release dates, 2026 updates

### Takeaway
Three vendors ship serious, documented 2026 live-voice APIs: **ByteDance/Volcengine** (Seeduplex full-duplex S2S; Doubao-Seed-Realtime-1.0 audio+video, GA 2026-11-19), **Alibaba Bailian** (Qwen-Omni-Realtime 3.8/3.5, Qwen-Audio-Realtime 3.1/3.0, and the new Qwen-Audio-3.1-Live front-end that hands work to a backend agent), and **StepFun** (StepAudio 3 Realtime, GA 2026-12-18). Baidu (public-beta Flex model), Zhipu (GLM-Realtime, a 2025 product), and iFlytek (超拟人交互, 2025) are second tier. Tencent announced Hy Realtime (2026-11-13), but no public API docs turned up. MiniMax no longer lists a realtime API. Kimi, 01.AI and DeepSeek offer no live S2S API (DeepSeek has separate ASR and TTS APIs only).

### Cited Findings

**ByteDance / 火山引擎 (豆包语音)**
- **豆包实时语音模型 3.0 (Seeduplex):** a "全双工端到端语音大模型" with "语音到语音（S2S）" realtime dialogue. `session.model` is fixed at `1.2.6.1`. Endpoint: `wss://openspeech.bytedance.com/api/v3/duplex/realtime/dialogue`. Page updated 2026-12-17 — [Volcengine Seeduplex doc](https://docs.volcengine.com/docs/DoubaoVoice/endtoend-realtime-voice-full-duplex-version); [接入必读, updated 2026-12-04](https://docs.volcengine.com/docs/doubao-voice/access-must-read?lang=zh)
- Seeduplex went fully live in the Doubao app on 2026-04-09. ByteDance's claims against half-duplex: misreply and false-interruption rates down 50%, interruption-grabbing down 40%, end-of-turn detection up 8% — [163.com AI weekly, 2026-04-10](https://www.163.com/dy/article/KQ5C3PDL05118I96.html)
- Seeduplex API opened on Volcengine as **邀测 (invite test)** on 2026-06-18 — [财闻网 2026-06-18 (search snippet)](https://www.caiwennews.com/article/1487838.shtml). I found no later explicit GA notice for Seeduplex, although its doc is now public and uses self-serve `X-Api-Key` auth.
- **Doubao-Seed-Realtime-1.0 (豆包实时音视频通话模型 1.0):** builds on Seeduplex and adds video-frame / image input plus 火山搜图 (visual search). `session.model` is fixed at `1.3.0.0`. Endpoint: `wss://openspeech.bytedance.com/api/v3/realtime`. Page updated 2026-12-21 — [Volcengine Seed-Realtime doc](https://docs.volcengine.com/docs/doubao-voice/seedrealtime?lang=zh)
- The SeedRealtime API was "全量上线" (fully available) on 2026-11-19 — [凤凰网科技](https://tech.ifeng.com/c/8yBFqL4cEQv); [51allai (search snippet)](https://51allai.com/posts/2026/11/doubao-seedrealtime-api/). The SeedRealtime model itself was announced 2026-08-05 as a closed native audio-video full-duplex model — [third-party survey, 2026-09-10](https://alwayszhang.cn/posts/2026-09-10-%E5%85%A8%E5%8F%8C%E5%B7%A5%E8%AF%AD%E9%9F%B3%E5%A4%A7%E6%A8%A1%E5%9E%8B%E5%85%A8%E6%99%AF%E8%B0%83%E7%A0%94-13%E4%B8%AA%E7%BB%B4%E5%BA%A6%E7%9C%8B%E6%87%82Moshi-GPT-Live-Gemini-Live-SeedRealtime-Gander%E6%8A%80%E6%9C%AF%E8%B7%AF%E7%BA%BF/)
- **Legacy 端到端实时语音大模型 RealtimeAPI**, now filed under "历史文档". Endpoint: `wss://openspeech.bytedance.com/api/v3/realtime/dialogue`. Model values: `1.2.1.1` = O2.0, `2.2.0.0` = SC2.0. "O（Omni）与 SC（Strong Character）已停止独立迭代，能力逐步收敛至 2.0". Changelog: 25.12.17 O/SC upgraded to 2.0 and Opus input added; 26.01.05 mid-call system-prompt update; 26.01.15 ASR hotwords; 26.02.26 context aligned to actual playback progress; 26.03.07 O2.0 cloned voices and user-exit intent; 26.04.29 doc refresh. Page dated 2026-09-28 — [Volcengine RealtimeAPI doc](https://docs.volcengine.com/docs/6561/1594356)
- Volcengine's 边缘大模型网关 "Realtime API" (`wss://ai-gateway.vei.volces.com/v1/realtime`) is **TTS only** (`doubao-tts`). The page says it is "兼容 OpenAI 的 Realtime 接口" and "仍处于测试阶段". Updated 2026-05-29 — [Volcengine edge gateway doc](https://docs.volcengine.com/docs/6893/1527770)

**Alibaba / 阿里云百炼 (DashScope / Model Studio)**
- Release log with dates — [百炼 新发布模型](https://help.aliyun.com/zh/model-studio/newly-released-models):
  - 2026-03-30 `qwen3.5-omni-plus-realtime` / `qwen3.5-omni-flash-realtime` (snapshots dated 2026-03-15)
  - 2026-07-14 `qwen-audio-3.0-realtime-plus/flash` (Beijing; Singapore 2026-08-10)
  - 2026-09-20 `qwen-audio-3.1-realtime-plus` ("全双工… 8 个新系统音色")
  - 2026-09-21 `qwen3.8-omni-flash-realtime`
  - 2026-10-27 `qwen-audio-3.1-realtime-flash` ("全双工… 工具调用")
  - 2026-11-23 `qwen-audio-3.1-live` (Beijing)
  - 2026-12-07/08 `qwen3.8-omni-flash` (Singapore, non-realtime) and `qwen-audio-3.1-understanding`
- Alibaba's speech-to-speech overview lists: Qwen-Audio (`qwen-audio-3.1-live`, `qwen-audio-3.1-realtime-plus/flash`, `qwen-audio-3.0-realtime-plus/flash`), `qwen3.8-omni-flash-realtime`, `qwen3.5-omni-plus/flash-realtime`, the legacy `qwen3-omni-flash-realtime-2025-09-15`, and the livetranslate models. Updated 2026-11-23 — [Alibaba S2S model overview](https://www.alibabacloud.com/help/zh/model-studio/s2s-model/)
- The Realtime guide recommends `qwen3.8-omni-flash-realtime` and calls `qwen3.5-omni-plus-realtime` "旧型号" — [百炼 Qwen-Omni 实时模型](https://help.aliyun.com/zh/model-studio/realtime)
- **Qwen-Audio-3.1-Live** is a full-duplex model announced 2026-11-30 ("边听、边说、边办事"). It is "现已上线千问 AI 平台并提供 API 服务" — [IT之家 via 腾讯新闻, 2026-11-30](https://news.qq.com/rain/a/20261130A0ATCT00). Its doc uses foreground `session.model` = `qwen-audio-4.0-realtime-preview` — [百炼 Qwen-Audio-Live guide](https://help.aliyun.com/zh/model-studio/qwen-audio-live). One report calls the service "Preview" — [search summary of zerohour/mlq.ai (search snippet)](https://zerohour.day/item/d3d27223964cefe9f0445edf70c032053a5bcde0). Alibaba's own pages do not state a status.
- The Qwen-Audio-3.1 series (ASR, ASR-Next, TTS, TTS-Next, Realtime) launched 2026-09-23 with price cuts: "Realtime 降价约 85%", TTS about 70%, ASR 95% — [凤凰网/IT之家 2026-09-23](https://tech.ifeng.com/c/8wegQx1HOGp). A December commentary says Alibaba cut realtime-voice prices "最高 95%" — [21经济网 2026-12-09](https://www.21jingji.com/article/20261209/herald/f5c0ca64e9c776fb45e47eefaa10c347.html)
- An official-looking GitHub org (`QwenAudio`) publishes `qwen-audio-agent`: a gateway with a voice front end (Qwen Audio Realtime by default; also Qwen Omni Realtime, OpenAI Realtime, Gemini Live) that delegates to a background agent. Officialness is not stated on the page — [qwen-audio-agent docs](https://github.com/QwenAudio/qwen-audio-agent/blob/main/docs/voice-frontends/qwen-omni-realtime.zh.md)

**StepFun / 阶跃星辰**
- The StepAudio 3 series (Realtime, ASR, TTS, Gen, Music) launched 2026-09-15 — [凤凰网科技](https://tech.ifeng.com/c/8wRQDJ8y964)
- `stepaudio-3-realtime` and `stepaudio-3-chat` are now formal (GA) versions. The preview ids `stepaudio-3-realtime-preview` / `-chat-preview` stop working on 2026-12-31 — [StepFun StepAudio 3 Realtime page](https://platform.stepfun.com/docs/zh/guides/models/stepaudio-3-realtime). The pricing page references a "StepAudio 3 系列正式版已上线" notice dated 2026-12-18 — [StepFun pricing](https://platform.stepfun.com/docs/zh/guides/pricing/details.md)
- `stepaudio-2.5-realtime` was announced around 2026-05-09 — [掘金 launch post](https://juejin.cn/post/7637482825114501154). Older realtime-capable ids remain priced: `step-audio-2`, `step-1o-audio`, `step-audio-r1.5` — [StepFun pricing](https://platform.stepfun.com/docs/zh/guides/pricing/details.md)

**Zhipu / 智谱**
- GLM-Realtime ids: `glm-realtime` (default), `glm-realtime-flash` (9B), `glm-realtime-air` (32B) — [智谱 GLM-Realtime doc](https://docs.bigmodel.cn/cn/guide/models/sound-and-video/glm-realtime). Launched January 2025 as free-to-call (stale) — [知乎 2025-01](https://zhuanlan.zhihu.com/p/18639157540)
- The current model overview lists GLM-ASR-2512, GLM-TTS, GLM-TTS-Clone, GLM-Realtime and GLM-4-Voice. No new 2026 realtime voice model — [智谱 model overview](https://docs.bigmodel.cn/cn/guide/start/model-overview)

**Baidu / 百度智能云**
- 端到端语音语言大模型 Pro/Lite: models `audio-realtime-near/far` (Pro) and `audio-mini-realtime-near/far` (Lite). Updated 2026-09-04 — [Baidu Pro/Lite doc](https://cloud.baidu.com/doc/SPEECH/s/nmcytnwei). A search snippet of the same page said it is 邀测, requiring a company name, Cloud ID and use case. The fetched page itself did not state a status.
- Flex: `qianfan-realtime-flex-v1`. "本接口处于公测阶段". Updated 2026-11-30 — [Baidu Flex doc](https://cloud.baidu.com/doc/SPEECH/s/Wmtlcgi7c)

**iFlytek / 科大讯飞**
- 超拟人交互 API first opened 2025-07-07 — [同花顺 2025-07-07 (search snippet)](http://news.10jqka.com.cn/field/20250707/669459774.shtml). Endpoint: `wss://sparkos.xfyun.cn/v1/openapi/chat` — [讯飞 doc](https://www.xfyun.cn/doc/spark/sparkos_interactive.html). The doc has no dated changelog, so treat it as possibly stale.
- A third-party survey claims an iFlytek "Spark X2" full-duplex voice launch in July 2026 — [survey](https://alwayszhang.cn/posts/2026-09-10-%E5%85%A8%E5%8F%8C%E5%B7%A5%E8%AF%AD%E9%9F%B3%E5%A4%A7%E6%A8%A1%E5%9E%8B%E5%85%A8%E6%99%AF%E8%B0%83%E7%A0%94-13%E4%B8%AA%E7%BB%B4%E5%BA%A6%E7%9C%8B%E6%87%82Moshi-GPT-Live-Gemini-Live-SeedRealtime-Gander%E6%8A%80%E6%9C%AF%E8%B7%AF%E7%BA%BF/). A search found only Spark X2 (2026-02-11), X2.5 (2026-09-07) and X2.6 (2026-10-22) LLM releases, none mentioning full-duplex voice — [新浪 2026-02-11 (search snippet)](https://finance.sina.cn/stock/jdts/2026-02-11/detail-inhmmmmm7728955.d.html); [同花顺 2026-09-07 (search snippet)](https://stock.10jqka.com.cn/20260907/c679649499.shtml)

**Tencent / 腾讯**
- Hy Realtime (混元实时语音模型) launched 2026-11-13. It is live in 元宝 voice calls and 腾讯客服, adds tool calling, singing and self-triggered web search, and is "近期将上线腾讯云，对外提供 API". Next stage: duplex interaction, long-term memory, foreground/background agents — [界面新闻](https://www.jiemian.com/article/15331364.html); [每日经济新闻 2026-11-13](https://www.nbd.com.cn/articles/2026-11-13/4647109.html)
- Tencent Cloud 媒体处理 (MPS) has a "WebSocket 音频端到端接入" S2S gateway with models `audio-og-realtime-2.1`, `audio-og-realtime-2.1mini`, `audio-og-live-1`, `audio-s-realtime-3.0` and `audio-gg-3.8-live`. The page does not name the underlying vendors, and Hy Realtime is not among them. Updated 2026-11-11 — [Tencent MPS doc](https://cloud.tencent.com/document/product/862/137503)
- Gander is an open-source Tencent Hunyuan research agent: a "Cerebellum" front end for realtime dialogue plus a swappable "Brain" for reasoning and tools. Its data drew on Hy-Realtime production data — [survey (cites arXiv 2609.08977)](https://alwayszhang.cn/posts/2026-09-10-%E5%85%A8%E5%8F%8C%E5%B7%A5%E8%AF%AD%E9%9F%B3%E5%A4%A7%E6%A8%A1%E5%9E%8B%E5%85%A8%E6%99%AF%E8%B0%83%E7%A0%94-13%E4%B8%AA%E7%BB%B4%E5%BA%A6%E7%9C%8B%E6%87%82Moshi-GPT-Live-Gemini-Live-SeedRealtime-Gander%E6%8A%80%E6%9C%AF%E8%B7%AF%E7%BA%BF/)

**MiniMax**
- The MiniMax Realtime API was announced 2024-10-24 (HTTP + WebSocket, "end-to-end real-time multimodal") — [MiniMax news 2024-10-24](https://www.minimax.io/news/realtime-api). Its old doc used `wss://api.minimax.chat/ws/v1/realtime` with `abab6.5s-chat` (search snippet), and that URL now redirects to the docs overview.
- As of December 2026 the API overview lists **no realtime / speech-to-speech and no ASR API**. The only WebSocket API is streaming TTS. Speech models: speech-2.8-hd/turbo (40 languages, 8 emotions) — [MiniMax API overview](https://platform.minimax.cn/docs/api-reference/api-overview); [MiniMax models overview](https://platform.minimax.cn/docs/guides/models-intro)

**Others**
- **SenseTime:** SenseNova Realita (2026-12-11) is an open-source realtime interactive digital-human model with an enterprise API. The "Agent 版" chains ASR + LLM + streaming AV generation, and SenseTime plans to add its own voice interaction later — [同花顺 2026-12-14 (search snippet)](https://stock.10jqka.com.cn/20261214/c682855382.shtml); [凤凰网财经 (search snippet)](https://finance.ifeng.com/c/8ylwHIjjZ1J)
- **Kimi / Moonshot:** the API overview describes text generation, chat, file parsing and web search (OpenAI-compatible). No voice or realtime API — [Kimi API overview (search snippet)](https://www.kimi.com/zh-cn/help/kimi-api/api-overview)
- **DeepSeek:** ASR (`POST /v1/tools/asr`, not streaming, ≤120 s, 21 languages, list price 0.78 元/h, promo 0.39 元/h) and TTS (HTTP plus WebSocket streaming; voices `stella`, `tide`) — [DeepSeek ASR guide](https://api-docs.deepseek.com/zh-cn/guides/asr); [DeepSeek TTS guide](https://api-docs.deepseek.com/zh-cn/guides/tts). These were reported as DeepSeek's first voice APIs around the time of Hy Realtime (mid-Nov 2026) — [RTE 日报 on CSDN (search snippet)](https://blog.csdn.net/agora_cloud/article/details/170914641)
- **01.AI (零一万物):** no realtime voice API found (search returned nothing relevant).
- **Ant Group (蚂蚁百灵):** the Ming-3.0 speech series, including Ming-3.0-audio-flash for long-audio understanding, was open-sourced on 2026-10-20 with API access via Ling Studio. It is not described as a full-duplex realtime API — [凤凰网 (search snippet)](https://tech.ifeng.com/c/8xN4yAb5Cz3)
- **Industry context:** the fullduplex.ai database counts 23 full-duplex voice models released worldwide since Q4 2026, versus 21 in all of 2025 — [21经济网 2026-12-09](https://www.21jingji.com/article/20261209/herald/f5c0ca64e9c776fb45e47eefaa10c347.html)

### Inferences
- The two most current, documented Mandarin-first full-duplex options are ByteDance Seeduplex/SeedRealtime and Alibaba Qwen-Audio-3.1 (Realtime and Live). StepAudio 3 Realtime is the third, newly GA.
- The legacy ByteDance binary RealtimeAPI and Zhipu GLM-Realtime are 2025-era designs. Use them only as fallbacks.

### Gaps
- Seeduplex's current status (still 邀测 or GA) is not stated anywhere I could read.
- Qwen-Audio-3.1-Live's status: Alibaba's pages are silent; press calls it Preview.
- Hy Realtime's API launch date. No Tencent Cloud doc was found as of 2026-12-21.
- I found no official evidence of a separate iFlytek 2026 full-duplex voice API.

---

## 2. Architecture: native end-to-end S2S vs cascaded (ASR → LLM → TTS)

### Takeaway
Native or claimed-native S2S: ByteDance (Seeduplex, SeedRealtime, legacy O2.0/SC2.0), Alibaba (Qwen-Omni-Realtime, Qwen-Audio-Realtime 3.x), StepFun (StepAudio 2.5/3 Realtime), Baidu (Pro/Lite/Flex), Zhipu (GLM-Realtime, claimed). Hybrids: Alibaba Qwen-Audio-3.1-Live (native full-duplex voice front end plus delegated backend LLM) and probably iFlytek 超拟人交互 (marketed as end-to-end, but the doc exposes a selectable LLM `bot_id`). Cascaded: Tencent TRTC AI 对话, SenseTime Realita Agent, and any build from DeepSeek / MiniMax / DashScope ASR and TTS parts.

### Cited Findings
- **Seeduplex:** "全双工端到端语音大模型… 语音到语音（S2S）" — [接入必读](https://docs.volcengine.com/docs/doubao-voice/access-must-read?lang=zh). Large-scale speech pretraining plus RL for turn-taking — [survey](https://alwayszhang.cn/posts/2026-09-10-%E5%85%A8%E5%8F%8C%E5%B7%A5%E8%AF%AD%E9%9F%B3%E5%A4%A7%E6%A8%A1%E5%9E%8B%E5%85%A8%E6%99%AF%E8%B0%83%E7%A0%94-13%E4%B8%AA%E7%BB%B4%E5%BA%A6%E7%9C%8B%E6%87%82Moshi-GPT-Live-Gemini-Live-SeedRealtime-Gander%E6%8A%80%E6%9C%AF%E8%B7%AF%E7%BA%BF/)
- **SeedRealtime:** one end-to-end model for audio, video and text, with "no external VAD; turn-taking decided inside the model" — [survey](https://alwayszhang.cn/posts/2026-09-10-%E5%85%A8%E5%8F%8C%E5%B7%A5%E8%AF%AD%E9%9F%B3%E5%A4%A7%E6%A8%A1%E5%9E%8B%E5%85%A8%E6%99%AF%E8%B0%83%E7%A0%94-13%E4%B8%AA%E7%BB%B4%E5%BA%A6%E7%9C%8B%E6%87%82Moshi-GPT-Live-Gemini-Live-SeedRealtime-Gander%E6%8A%80%E6%9C%AF%E8%B7%AF%E7%BA%BF/). Described as fusing sound, picture, timing and expression in one end-to-end model rather than chaining ASR, VLM and TTS — [凤凰网科技](https://tech.ifeng.com/c/8yBFqL4cEQv)
- **Legacy RealtimeAPI (O2.0/SC2.0):** end-to-end speech-to-speech, but turn-taking is `server_vad` only, so it behaves half-duplex with barge-in — [Volcengine RealtimeAPI doc](https://docs.volcengine.com/docs/6561/1594356)
- **Alibaba's framing:** "S2S（端到端，单模型）" vs "Pipeline（级联：ASR → LLM → TTS）". The S2S overview lists Qwen-Audio and Qwen-Omni realtime models on the S2S side — [Alibaba S2S overview](https://www.alibabacloud.com/help/zh/model-studio/s2s-model/). Qwen-Audio-3.1 Realtime uses a "多教师蒸馏架构" — [凤凰网 2026-09-23](https://tech.ifeng.com/c/8wegQx1HOGp)
- **Qwen-Audio-3.1-Live:** "双流交错" — user audio is the A stream; the model's speech, continuation and silence are the S stream, on one timeline. A voice front end handles conversation; a user-configured model or business system handles reasoning, queries and tool calls, coordinated by a "实时协作 Harness" — [IT之家/腾讯新闻](https://news.qq.com/rain/a/20261130A0ATCT00)
- **Qwen3-Omni** (open weights, September 2025): Thinker–Talker MoE; paper reports audio first-packet latency of 234 ms — [survey citing arXiv 2509.17765](https://alwayszhang.cn/posts/2026-09-10-%E5%85%A8%E5%8F%8C%E5%B7%A5%E8%AF%AD%E9%9F%B3%E5%A4%A7%E6%A8%A1%E5%9E%8B%E5%85%A8%E6%99%AF%E8%B0%83%E7%A0%94-13%E4%B8%AA%E7%BB%B4%E5%BA%A6%E7%9C%8B%E6%87%82Moshi-GPT-Live-Gemini-Live-SeedRealtime-Gander%E6%8A%80%E6%9C%AF%E8%B7%AF%E7%BA%BF/)
- **StepFun:** StepAudio 2.5 Realtime is "端到端实时语音" — [StepFun 2.5 Realtime page](https://platform.stepfun.com/docs/zh/guides/models/stepaudio-2.5-realtime). StepAudio 3 Realtime is a "全双工语音模型" with built-in ASR and VAD, and can "边想边说" (think while speaking) — [StepFun StepAudio 3 page](https://platform.stepfun.com/docs/zh/guides/models/stepaudio-3-realtime)
- **Baidu Pro/Lite:** "基于业内首创的 Cross-Attention 跨模态语音大模型", described as end-to-end — [Baidu Pro/Lite doc](https://cloud.baidu.com/doc/SPEECH/s/nmcytnwei)
- **Zhipu GLM-Realtime:** the doc doesn't explicitly say end-to-end, but has a `tts_source` option that accepts `e2e` — [智谱 doc](https://docs.bigmodel.cn/cn/guide/models/sound-and-video/glm-realtime)
- **iFlytek:** marketed as "端到端的语音进、语音出", better than "多能力串联" — [讯飞 solution page](https://www.xfyun.cn/solutions/sparkos_interactive). Yet the API has `nlp.prompt` and an optional `bot_id` such as `sos_app_deepseekv3` — [讯飞 doc](https://www.xfyun.cn/doc/spark/sparkos_interactive.html)
- **Tencent TRTC AI 实时对话** bills an AI dialog service fee plus ASR and TTS separately, and "大模型调用（LLM）需自行从第三方采购" — i.e., cascaded with bring-your-own LLM — [TRTC AI 对话 billing, updated 2026-07-13](https://cloud.tencent.com/document/product/647/115755)
- **SenseTime Realita Agent 版:** chains ASR + LLM + streaming AV generation, and customers can keep their own TTS/LLM — [凤凰网财经 (search snippet)](https://finance.ifeng.com/c/8ylwHIjjZ1J)

### Inferences
- iFlytek 超拟人交互 is probably a hybrid (end-to-end speech front end with a swappable LLM) rather than a pure single-model S2S. This is inferred from the `bot_id` example; iFlytek does not say it.
- For an agent that must hand off structured intents, the Qwen-Audio-3.1-Live hybrid (front voice model, back-end agent) matches the target architecture most directly. ByteDance Seeduplex/SeedRealtime and StepAudio 3 give native full-duplex plus function calls that the app routes itself.

### Gaps
- ByteDance and StepFun publish no technical report for the hosted Seeduplex / SeedRealtime / StepAudio 3 models.
- Whether Baidu Flex is the same model family as Pro/Lite is undocumented.

---

## 3. Transport, protocol, OpenAI Realtime compatibility, SDK needs (Node.js / Swift)

### Takeaway
Every vendor in scope offers a plain WSS JSON-event API. Only Tencent MPS explicitly claims "与标准 OpenAI Realtime 协议一致" (with listed differences); Volcengine's OpenAI-compatible gateway is TTS only. Alibaba, Zhipu, StepFun and Baidu copy OpenAI Realtime event names (often the older beta naming, e.g. `response.audio.delta`) without claiming compatibility. ByteDance's new Seeduplex/SeedRealtime protocol uses "标准化的 Realtime 事件语义" but diverges (`session.create`, `extension`, `role=tool`). ByteDance's legacy API (binary frames) and iFlytek are proprietary. Alibaba also offers WebRTC and AOQ (AI over QUIC).

### Cited Findings

**ByteDance (Seeduplex / SeedRealtime)**
- Pure JSON text frames, one event per frame, audio Base64 inside JSON, routed by `type`. Upstream: `session.create`, `session.update`, `input_audio_buffer.append/commit`, `conversation.item.create`, `response.cancel`, `session.close`. Downstream: `session.created`, `response.output_audio.delta`, `response.done`. Vendor-specific features (singing, web search, cloned voices, hotwords, context init) go in an `extension` object (asr/tts/dialog) that reuses the legacy StartSession payload — [接入必读](https://docs.volcengine.com/docs/doubao-voice/access-must-read?lang=zh)
- Custom events not in OpenAI's schema: `input_audio_mute.commit` / `input_audio_unmute.commit` (keepalive when the mic is off), `speech_text_buffer.commit` (say-hello), `speech_text_buffer.replacement.append/commit` (intervene in the reply) — [Seeduplex doc](https://docs.volcengine.com/docs/DoubaoVoice/endtoend-realtime-voice-full-duplex-version)
- Auth: a single `X-Api-Key` header; the legacy console auth is being phased out. Demos: Go, Python, Web. Separate iOS/Android SDK docs exist — [Seeduplex doc](https://docs.volcengine.com/docs/DoubaoVoice/endtoend-realtime-voice-full-duplex-version); [SeedRealtime doc](https://docs.volcengine.com/docs/doubao-voice/seedrealtime?lang=zh)
- Survey says SeedRealtime's transport is Volcengine MMT (QUIC + MoQ) — [survey](https://alwayszhang.cn/posts/2026-09-10-%E5%85%A8%E5%8F%8C%E5%B7%A5%E8%AF%AD%E9%9F%B3%E5%A4%A7%E6%A8%A1%E5%9E%8B%E5%85%A8%E6%99%AF%E8%B0%83%E7%A0%94-13%E4%B8%AA%E7%BB%B4%E5%BA%A6%E7%9C%8B%E6%87%82Moshi-GPT-Live-Gemini-Live-SeedRealtime-Gander%E6%8A%80%E6%9C%AF%E8%B7%AF%E7%BA%BF/). The public API doc shows only WSS.

**ByteDance legacy RealtimeAPI**
- Binary protocol: 4-byte header + optional fields + payload size + payload, with numeric event ids (e.g. 100 StartSession, 200 TaskRequest, 450 ASRInfo, 515 ClientInterrupt). Headers: `X-Api-App-ID`, `X-Api-Access-Key`, `X-Api-Resource-Id: volc.speech.dialog`, `X-Api-App-Key: PlgvMymc7f3tQnJ6` — [Volcengine RealtimeAPI doc](https://docs.volcengine.com/docs/6561/1594356)

**Alibaba**
- Qwen-Omni-Realtime Beijing endpoint: `wss://{WorkspaceId}.cn-beijing.maas.aliyuncs.com/api-ws/v1/realtime?model=…` with `Authorization: Bearer DASHSCOPE_API_KEY`. WebRTC signalling: `POST …/api/v1/webrtc/realtime`. AOQ needs an app-server call to get connection parameters — [百炼 realtime guide](https://help.aliyun.com/zh/model-studio/realtime)
- 3.8 and Live require the workspace-bound domain — [qwen3.8 model page](https://docs.bailian.console.aliyun.com/zh/model-studio/qwen3-8-omni-flash-realtime); [Qwen-Audio-Live guide](https://help.aliyun.com/zh/model-studio/qwen-audio-live)
- AOQ = "AI over QUIC", for weak networks; its Web SDK needs WebTransport and HTTPS — [百炼 Realtime overview](https://help.aliyun.com/zh/model-studio/realtime-connect-model)
- WebSocket SDKs for Qwen-Omni-Realtime: Python, Java, C#, PHP. No browser JS SDK; Node.js only for some models (e.g. ASR streaming) — [百炼 Realtime overview](https://help.aliyun.com/zh/model-studio/realtime-connect-model)
- Qwen-Audio-Realtime events: `session.update`, `input_audio_buffer.append/commit/clear`, `conversation.item.create/retrieve/delete`, `response.create`, `response.cancel` — [Qwen-Audio client events](https://help.aliyun.com/zh/model-studio/fun-audiochat-client-events)
- **Qwen-Audio-Live uses a new schema**, distinct from OpenAI's and from Alibaba's own Realtime API:
  - Client events: `session.input_audio.append`, `session.input_audio.mute/unmute`, `session.item.create`, `response.item.create`
  - Server events: `session.output_audio.delta`, `session.delegation.created`, `response.event`, `session.usage.updated`
  - Endpoint: `wss://{WorkspaceId}.cn-beijing.maas.aliyuncs.com/api-ws/v1/live?model=qwen-audio-3.1-live`. The old `/api-ws/v1/realtime` path "不再维护" for this service.
  - [Qwen-Audio-Live guide](https://help.aliyun.com/zh/model-studio/qwen-audio-live)
- Alibaba makes no OpenAI Realtime compatibility claim. OpenAI and Gemini appear only in a migration table mapping their models to Bailian equivalents — [Alibaba S2S overview](https://www.alibabacloud.com/help/zh/model-studio/s2s-model/). Non-realtime Qwen-Omni examples do use the "OpenAI 兼容方式" (Chat Completions / Responses) — [Qwen-Omni doc](https://help.aliyun.com/zh/model-studio/qwen-omni)
- OpenRouter resells `qwen-audio-3.1-realtime-flash` through its realtime API (public alpha). That listing says the model "does not accept tools" on OpenRouter, which contradicts Alibaba's doc — [OpenRouter listing (search snippet)](https://openrouter.ai/qwen/qwen-audio-3.1-realtime-flash)

**Zhipu**
- `wss://open.bigmodel.cn/api/paas/v4/realtime`, `Authorization` with JWT or API key. Event names resemble OpenAI's (`session.update`, `input_audio_buffer.append`, `response.created`), but compatibility is not stated. SDKs: Python, Go, TypeScript — [智谱 doc](https://docs.bigmodel.cn/cn/guide/models/sound-and-video/glm-realtime)

**StepFun**
- `wss://api.stepfun.com/v1/realtime?model=…` with a Bearer key. Events copy the OpenAI beta set: `response.audio.delta`, `response.audio_transcript.delta`, `response.function_call_arguments.delta/done`, `rate_limits.updated`, `input_audio_buffer.speech_started`. Compatibility is not claimed — [StepFun realtime guide](https://platform.stepfun.com/docs/zh/guides/developer/realtime)
- An unofficial npm package `stepfun-realtime-api` exists (tool calling from v0.0.16) — [npm (search snippet)](https://www.npmjs.com/package/stepfun-realtime-api). An international doc site with the `api.stepfun.ai` domain also exists — [platform.stepfun.ai (search snippet)](https://platform.stepfun.ai/docs/en/guides/developer/realtime)

**Baidu**
- `wss://aip.baidubce.com/ws/2.0/speech/v1/realtime?model=…`. Auth: `Authorization: Bearer bce-v3/ALTAK-…` or an `access_token` query parameter. Flex uses the full OpenAI-beta-style event set (`conversation.item.created`, `response.output_item.added`, `response.content_part.added`, `response.audio.delta`, `response.audio_transcript.delta`, `response.function_call_arguments.delta/done`) — [Baidu Flex doc](https://cloud.baidu.com/doc/SPEECH/s/Wmtlcgi7c). Pro/Lite use the `realtime.session` object naming. Android/iOS SDKs and Python/HTML demos are provided — [Baidu Pro/Lite doc](https://cloud.baidu.com/doc/SPEECH/s/nmcytnwei)

**iFlytek**
- WSS with RFC6455 JSON frames (`header` / `parameter` / `payload`). Auth points to the general iFlytek auth doc (signed URL). Python/Java demos — [讯飞 doc](https://www.xfyun.cn/doc/spark/sparkos_interactive.html)

**Tencent MPS**
- `wss://{host}/ete/v1/{appid}`; hosts `mps.cloud.tencent.com` (domestic) and `mps.tencentcloud.com` (overseas). TC3-HMAC-SHA256 signature in query params.
- States that it follows the "Realtime WebSocket GA 事件规范" and is "与标准 OpenAI Realtime 协议一致". Known difference: no `session.created`; the client sends `session.update` first. `isProxy=1` passes through each vendor's native protocol.
- [Tencent MPS doc](https://cloud.tencent.com/document/product/862/137503)

### Inferences
- **No vendor SDK is strictly required for a native macOS client or a Node.js host.** Every endpoint is WSS with header auth (or a signed URL for iFlytek and Tencent). Node's `ws` and Swift's `URLSessionWebSocketTask` (via `URLRequest` headers) can open them. Exceptions: Alibaba AOQ, which needs the AOQ SDK, and ByteDance's legacy binary framing, which needs a small custom codec.
- **"OpenAI-like" still means per-vendor adapters.** Field shapes differ:
  - ByteDance: `session.audio.input.format`, `extension`, `role=tool`, a function-call `items` array
  - Alibaba Live: `session.*` events
  - StepFun / Baidu: the OpenAI beta naming
- Only Tencent MPS (and its passthrough models) is likely to work with an OpenAI-Realtime-shaped client with minimal changes.
- Keep API keys on the local host/back end rather than in the shell UI. All these APIs use long-lived account keys (the docs mention no ephemeral client tokens, except iFlytek and Tencent signed URLs).

### Gaps
- I did not find whether any Chinese vendor offers OpenAI-style ephemeral client secrets for direct client connections.
- Whether SeedRealtime's MMT/QUIC transport is exposed to third parties is unknown.

---

## 4. Full-duplex behaviour: VAD / turn-taking, interruption, backchannels, noise, echo

### Takeaway
ByteDance Seeduplex/SeedRealtime, Alibaba Qwen-Audio-3.1 (Realtime with `smart_turn_v2`, Live with `turn_detection: duplex`) and StepAudio 3 Realtime are true full-duplex: the server decides turn-taking and signals barge-in. The others (Baidu, Zhipu, legacy Doubao O2.0, Qwen-Omni-Realtime with server/semantic VAD) are VAD-driven half-duplex with interruption. Echo cancellation is the client's job on WebSocket. Only Alibaba's WebRTC/AOQ paths state built-in AEC and noise suppression. ByteDance publishes strict input-level and SNR requirements.

### Cited Findings

**ByteDance**
- SeedRealtime's client state machine has only LISTENING and SPEAKING. `response.created` means SPEAKING. `response.canceled` is the "服务端打断信号（用户开口说话）": stop and flush the player. ASR events are display-only and "不能根据 transcription.completed 等 ASR 下行事件启停播放器" — [SeedRealtime doc](https://docs.volcengine.com/docs/doubao-voice/seedrealtime?lang=zh)
- Seeduplex: the client can barge in with `response.cancel`; `input_audio_buffer.commit` forces end of turn — [Seeduplex doc](https://docs.volcengine.com/docs/DoubaoVoice/endtoend-realtime-voice-full-duplex-version)
- Uplink rules:
  - Audio must be sent in strict real time, recommended 20 ms / 640 B packets; "发送速率偏离实际节奏（过快或过慢）都将触发服务端错误".
  - The model relies on uplink audio for keepalive. When the mic is off, send `input_audio_mute.commit`, or the server times out.
  - Input quality targets: voice RMS −31.7 to −23.9 dBFS (minimum −37 dBFS); background noise ≤ −50 dBFS with SNR 20–30 dB (minimum SNR 15 dB, noise ≤ −45 dBFS).
  - [接入必读](https://docs.volcengine.com/docs/doubao-voice/access-must-read?lang=zh)
- Claimed Seeduplex gains: end-of-turn judgment about 250 ms faster; interruption response about 300 ms shorter; AI cutting in on complex scenes down 40%; misreply and false-interruption halved under strong interference — [survey quoting official figures](https://alwayszhang.cn/posts/2026-09-10-%E5%85%A8%E5%8F%8C%E5%B7%A5%E8%AF%AD%E9%9F%B3%E5%A4%A7%E6%A8%A1%E5%9E%8B%E5%85%A8%E6%99%AF%E8%B0%83%E7%A0%94-13%E4%B8%AA%E7%BB%B4%E5%BA%A6%E7%9C%8B%E6%87%82Moshi-GPT-Live-Gemini-Live-SeedRealtime-Gander%E6%8A%80%E6%9C%AF%E8%B7%AF%E7%BA%BF/); [163 weekly](https://www.163.com/dy/article/KQ5C3PDL05118I96.html)
- SeedRealtime filters background speech and noise (press) — [凤凰网科技](https://tech.ifeng.com/c/8yBFqL4cEQv)
- **Legacy O2.0:** "目前只支持 server_vad". `end_smooth_window_ms` defaults to 1500 ms (range 500 ms–50 s). Clients stop playback on `ASRInfo` (450, first recognized word). `push_to_talk` and `keep_alive` modes exist. AEC is not mentioned — [Volcengine RealtimeAPI doc](https://docs.volcengine.com/docs/6561/1594356)

**Alibaba**
- **Qwen-Omni-Realtime:** turn detection is `server_vad`, `semantic_vad` ("filters out filler and background sounds", recommended for 3.5/3.8) or manual. WebRTC carries audio over UDP "with built-in echo cancellation and noise reduction". AOQ targets "full-duplex noise handling". Multi-channel input (1/2/4 channels) over WebSocket — [百炼 realtime guide](https://help.aliyun.com/zh/model-studio/realtime)
- **Qwen-Audio-Realtime:**
  - Turn detection: `server_vad` (default), `smart_turn` (acoustic + semantic) or `smart_turn_v2` (recommended; adds context understanding for multi-speaker scenes); `null` = push-to-talk.
  - `silence_duration_ms` default 800. Optional `voiceprint_audio_urls` for speaker lock-in.
  - [Qwen-Audio client events](https://help.aliyun.com/zh/model-studio/fun-audiochat-client-events)
  - Speaker enhancement and barge-in are supported — [qwen-audio-3.1-realtime-flash page](https://help.aliyun.com/zh/model-studio/qwen-audio-3-1-realtime-flash)
- **Qwen-Audio-Live:** `"turn_detection": {"type": "duplex"}`; the model keeps receiving user speech while replying — [Qwen-Audio-Live guide](https://help.aliyun.com/zh/model-studio/qwen-audio-live)
- An independent test found Qwen-Audio-3.1-Realtime-Plus answered during the customer's mid-sentence pauses in 9 of 27 turns, with endpointing set to 600 ms — [voice-cs-eval, 2026-10-12](https://github.com/gaozhemei-hub/voice-cs-eval)

**StepFun**
- StepAudio 3 Realtime: built-in ASR and VAD; "自然打断、附和（backchannel）识别与轮次协调"; stays coherent through brief pauses or acknowledgments — [StepFun StepAudio 3 page](https://platform.stepfun.com/docs/zh/guides/models/stepaudio-3-realtime)
- The API guide documents no dedicated interruption event and advises clearing the playback buffer quickly — [StepFun realtime guide](https://platform.stepfun.com/docs/zh/guides/developer/realtime)

**Zhipu**
- `server_vad` (defaults: prefix 300 ms, silence 500 ms, threshold 0.5) or `client_vad`. `client_vad` is the default when `turn_detection` is omitted. Noise reduction `near_field` / `far_field`. Users can interrupt — [智谱 doc](https://docs.bigmodel.cn/cn/guide/models/sound-and-video/glm-realtime)

**Baidu**
- Only `server_vad`; `interrupt_response` must be true (example silence 200 ms). Noise reduction `near_field` / `far_field`. The HTML demo includes echo cancellation — [Baidu Pro/Lite doc](https://cloud.baidu.com/doc/SPEECH/s/nmcytnwei)
- Flex: `input_audio_buffer.speech_started` interrupts the current response when `interrupt_response` is on — [Baidu Flex doc](https://cloud.baidu.com/doc/SPEECH/s/Wmtlcgi7c)

**iFlytek**
- `continuous` mode is full-duplex (audio must be sent continuously; server VAD). `continuous_vad` is for noisy environments. `vgap` default 800 ms (range 400–10,000 ms) — [讯飞 doc](https://www.xfyun.cn/doc/spark/sparkos_interactive.html)

**Tencent MPS**
- `server_vad` on by default. VAD is forced for `audio-og-live-1` / `audio-gg-3.8-live`, where barge-in is built in and `response.cancel` is a no-op — [Tencent MPS doc](https://cloud.tencent.com/document/product/862/137503)

**Research context: Full-Duplex-Bench v3 (Tencent Gander paper)**
- Pass@1: GPT-Realtime 0.600, Gemini Live 3.1 0.540, cascaded Whisper→GPT-4o→TTS 0.450, Gander 0.400.
- Premature interruption: Gander 8%, cascaded 33%.
- [survey](https://alwayszhang.cn/posts/2026-09-10-%E5%85%A8%E5%8F%8C%E5%B7%A5%E8%AF%AD%E9%9F%B3%E5%A4%A7%E6%A8%A1%E5%9E%8B%E5%85%A8%E6%99%AF%E8%B0%83%E7%A0%94-13%E4%B8%AA%E7%BB%B4%E5%BA%A6%E7%9C%8B%E6%87%82Moshi-GPT-Live-Gemini-Live-SeedRealtime-Gander%E6%8A%80%E6%9C%AF%E8%B7%AF%E7%BA%BF/)
- Qwen-Audio-3.1-Live reportedly self-reports 58.0 pass@1 on FDB-V3 — [search summary of mlq.ai/zerohour (search snippet)](https://mlq.ai/news/alibabas-qwen-audio-31-live-keeps-talking-while-background-agents-work/). Not on Alibaba's pages; unverified.

### Inferences
- On a Mac with laptop speakers, every WebSocket integration needs client-side AEC (e.g. Apple's voice-processing I/O unit). Without it, the agent's own TTS will trigger server VAD or full-duplex barge-in. Alibaba WebRTC/AOQ are the only documented paths with server/SDK-side AEC.
- ByteDance's "send continuously at real-time pace, or explicitly mute" rule fits an always-listening desktop mic. It conflicts with push-to-talk unless mute/unmute events are used.

### Gaps
- No vendor documents backchannel *generation* (the model saying "嗯" while the user talks). Only StepFun mentions backchannel *recognition*.
- No published AEC requirements from ByteDance, StepFun or Zhipu.

---

## 5. Function calling / tool use inside the live session

### Takeaway
Function calling is documented in-session for ByteDance Seeduplex and SeedRealtime, all Alibaba Qwen-Audio and Qwen-Omni-Realtime 3.5/3.8 models (plus remote MCP and web search), Qwen-Audio-3.1-Live (foreground tools plus Client/Responses delegation to a backend agent), StepFun realtime (OpenAI-style, plus built-in `web_search` / `retrieval`), Baidu Flex (function / `web_search` / `file_search`, ≤20 tools), Zhipu GLM-Realtime (voice calls only) and Tencent MPS. It is **not** documented for legacy Doubao O2.0/SC2.0, Baidu Pro/Lite, iFlytek, or Alibaba's 2025 `qwen3-omni-flash-realtime`.

### Cited Findings

**ByteDance (Seeduplex / SeedRealtime)**
- Tools are standard JSON Schema in `session.tools`. Downstream `response.function_call_arguments.done` carries `items`, each with `call_id`, `name` and `arguments`. Results return via `conversation.item.create` with `role: tool` and the same `call_id`.
- Parallel calls: execute each, then return all results at once; "全部回传完成后，模型才会继续生成最终回复".
- Mid-session `session.update` replaces the full tool list (not incremental).
- Built-in web search (`enable_volc_websearch`; `web_custom_api` is about 350 ms faster than `web_global_api`).
- Context cap: 64K tokens for instructions + internal SP + history + FC results.
- [接入必读](https://docs.volcengine.com/docs/doubao-voice/access-must-read?lang=zh); [Seeduplex doc](https://docs.volcengine.com/docs/DoubaoVoice/endtoend-realtime-voice-full-duplex-version); [SeedRealtime doc](https://docs.volcengine.com/docs/doubao-voice/seedrealtime?lang=zh)
- Legacy RealtimeAPI: only built-in web search (`web`, `web_agent`, `web_global_api`) and external RAG text (`ChatRAGText`, ≤4K chars). The page does not mention function calling — [Volcengine RealtimeAPI doc](https://docs.volcengine.com/docs/6561/1594356)

**Alibaba**
- qwen3.8-omni-flash-realtime: custom tool calling, remote MCP tools and web search — [qwen3.8 model page](https://docs.bailian.console.aliyun.com/zh/model-studio/qwen3-8-omni-flash-realtime); [百炼 realtime guide](https://help.aliyun.com/zh/model-studio/realtime)
- All four Qwen-Audio realtime models (3.1/3.0 Plus/Flash) support Function Calling and web search in the same session. `qwen3-omni-flash-realtime-2025-09-15` has no Function Calling or web search — [Alibaba S2S overview](https://www.alibabacloud.com/help/zh/model-studio/s2s-model/)
- **Qwen-Audio-Live delegation:**
  - Client mode (`"delegation": {"type":"client"}`): the app receives `session.delegation.created` (`delegation_id`, `summary`, optional `context`) and feeds progress, follow-up questions or results back via `session.thinking.append`, `session.instruction.append` or `session.commentary.append`.
  - Responses mode: Bailian calls a configured backend model (examples `qwen4-max`, `qwen3.8-flash`); function calls appear as `function_call` items in `response.event`.
  - Foreground tools go in `session.tools`, with results via `session.item.create` (`function_call_output`).
  - [Qwen-Audio-Live guide](https://help.aliyun.com/zh/model-studio/qwen-audio-live)

**StepFun**
- `session.tools` (type `function` with name, description and JSON-Schema parameters). Results via `conversation.item.create` (`function_call_output`, `call_id`, `output`), then `response.create`. Built-in `web_search` (`top_k` 5, timeout 3 s) and `retrieval` (`vector_store_id`) — [StepFun realtime guide](https://platform.stepfun.com/docs/zh/guides/developer/realtime)
- StepAudio 3 Realtime: tools / backend tasks run once intent is clear while the conversation continues — [StepFun StepAudio 3 page](https://platform.stepfun.com/docs/zh/guides/models/stepaudio-3-realtime); "Tool Call 和长任务可异步执行，不阻塞当前语音会话" — [凤凰网科技](https://tech.ifeng.com/c/8wRQDJ8y964)

**Baidu**
- Flex: tool types `function`, `web_search`, `file_search` (needs a Qianfan knowledge base), up to 20 per session or response. Results via `conversation.item.create` + `response.create` — [Baidu Flex doc](https://cloud.baidu.com/doc/SPEECH/s/Wmtlcgi7c)
- Pro/Lite: `tools` fields appear in examples, but support is undocumented — [Baidu Pro/Lite doc](https://cloud.baidu.com/doc/SPEECH/s/nmcytnwei)

**Zhipu**
- `tools` is supported only for voice calls. Built-in `auto_search`, with a `response.function_call.simple_browser` event in video mode — [智谱 doc](https://docs.bigmodel.cn/cn/guide/models/sound-and-video/glm-realtime)

**Tencent MPS**
- `session.tools` (GA function schema), `response.function_call_arguments.done`, results via `function_call_output`. Whether `response.create` is needed varies by model — [Tencent MPS doc](https://cloud.tencent.com/document/product/862/137503)

**iFlytek**
- No function-calling or plugin mechanism documented (prompt, `bot_id` and knowledge-base ids only) — [讯飞 doc](https://www.xfyun.cn/doc/spark/sparkos_interactive.html)

### Inferences
- For "voice front end emits structured intents to a separate planner", the cleanest fits are:
  - (a) Qwen-Audio-3.1-Live **Client mode** — purpose-built: the front end keeps talking while your planner works, and progress is narrated through `session.commentary.append`.
  - (b) Seeduplex / SeedRealtime / StepAudio 3 / Qwen-Audio-3.1-Realtime with one "delegate_task" function.
- StepAudio 3 and Qwen-Audio-Live explicitly support keeping the conversation going during long tool calls. For the others it is undocumented whether the model keeps talking while a tool result is pending.

### Gaps
- Tool-call latency overheads and whether tool calls can be cancelled by barge-in are undocumented for all vendors.

---

## 6. Vision (image / video / screen share) in the live session

### Takeaway
Live vision is documented for ByteDance SeedRealtime (≤2 FPS camera/screen frames; explicit screen-share guidance), Alibaba Qwen-Omni-Realtime 3.5/3.8 (JPG frames, about 1 fps, ≤256 KB), Zhipu GLM-Realtime (camera and screen share, priced as video) and some Tencent MPS models. Seeduplex, Qwen-Audio (Realtime and Live), StepFun, Baidu and iFlytek are audio only.

### Cited Findings
- **SeedRealtime:**
  - Camera or screen frames at "不超过 2 FPS"; config `extension.video.frame_format: JPEG, frame_rate: 2`; visual search via `visual_search_config` — [SeedRealtime doc](https://docs.volcengine.com/docs/doubao-voice/seedrealtime?lang=zh)
  - Recommended: 720p, JPEG q75, ≤2 FPS (extra frames are dropped by the gateway), ≤ about 100 KB per frame, about 1.8 Mbps total uplink. Drop to 0.5–1 FPS on static screens. For screen share, crop to the active window and scale to 720p — [接入必读](https://docs.volcengine.com/docs/doubao-voice/access-must-read?lang=zh)
- **Alibaba Qwen-Omni-Realtime:** images JPG/JPEG only, 480P/720P recommended (≤1080P), ≤256 KB Base64 each, about 1 image per second, audio must be sent before images. Video frame aggregation mode — [百炼 realtime guide](https://help.aliyun.com/zh/model-studio/realtime). Video history up to 50 turns / 240 s cumulative — [qwen3.8 model page](https://docs.bailian.console.aliyun.com/zh/model-studio/qwen3-8-omni-flash-realtime). Qwen-Audio models do not list image input — [Alibaba S2S overview](https://www.alibabacloud.com/help/zh/model-studio/s2s-model/)
- qwen-audio-agent samples vision at up to 1 JPEG per second as live context only; frames don't create user messages — [qwen-audio-agent docs](https://github.com/QwenAudio/qwen-audio-agent/blob/main/docs/voice-frontends/qwen-omni-realtime.zh.md)
- **Zhipu:** base64 JPG frames; camera, AI-PC and screen sharing; in video mode at least one frame must be sent before `response.create`; 32K context for video calls — [智谱 doc](https://docs.bigmodel.cn/cn/guide/models/sound-and-video/glm-realtime)
- **Tencent MPS:** image input only for `audio-og-realtime-2.1`, `audio-og-realtime-2.1mini` and `audio-gg-3.8-live` (Data URL ≤7 MB) — [Tencent MPS doc](https://cloud.tencent.com/document/product/862/137503)
- **Open source:** MiniCPM-o 4.5 does full-duplex continuous video + audio in, with text + speech out, deciding at 1 Hz whether to speak — [HF model card](https://huggingface.co/openbmb/MiniCPM-o-4_5)

### Inferences
- For a computer-use agent, live screen frames are a convenience rather than the main perception channel (the separate action planner has its own screenshots/AX tree). Note that SeedRealtime bills the whole call at the video rate once frames exceed 0.5 fps (see section 9).

### Gaps
- None of these documents mention OCR quality on dense UI screenshots at 720p.

---

## 7. Mandarin quality, dialects, mixed Chinese/English, voices, emotion

### Takeaway
All in-scope vendors are Mandarin-first. ByteDance has the richest dialect TTS (17–18 dialects on TTS 3.0 voices, plus dialect-intent detection). Alibaba Qwen-Omni has the widest language coverage (113 ASR / 36 TTS languages and dialects). Baidu Flex is Chinese-only (70+ voices). StepFun stresses paralinguistics (laughter, sighs, emotion). Independent quality evidence is thin: one 26-question customer-service test.

### Cited Findings
- **ByteDance:**
  - Seeduplex/SeedRealtime voices come from the TTS 2.0 / 3.0 lists plus cloned voices. TTS 3.0 premium voices: "支持 17 种方言" (18 listed: 北京, 东北, 河南, 客家, 闽南, 陕西, 山东, 上海, 四川, 天津, 湖北/武汉, 吴语, 粤语, 长沙, 南昌, 台湾, 唐山, 南京). TTS 2.0: only vivi, 小何, 云舟 and 小天, with 8 dialects. `enable_dialect_intention` lets the model reply in the user's dialect — [SeedRealtime doc](https://docs.volcengine.com/docs/doubao-voice/seedrealtime?lang=zh); [Seeduplex doc](https://docs.volcengine.com/docs/DoubaoVoice/endtoend-realtime-voice-full-duplex-version)
  - Legacy O2.0: Chinese and English, other languages "暂时还不能保证"; English voices `en_male_tim_uranus_bigtts` etc.; speech rate and loudness controls — [Volcengine RealtimeAPI doc](https://docs.volcengine.com/docs/6561/1594356)
- **Alibaba:**
  - Qwen-Omni-Realtime: ASR 113 languages/dialects, TTS 36 — [百炼 realtime guide](https://help.aliyun.com/zh/model-studio/realtime)
  - Chinese dialects: Qwen3.5-Omni lists 7, Qwen3-Omni-Flash 8 — [Alibaba S2S overview](https://www.alibabacloud.com/help/zh/model-studio/s2s-model/)
  - Qwen-Audio-3.1 Realtime: 53 languages and 6 Chinese dialects (Alibaba statement cited by a secondary source) — [voiceaispace](https://www.voiceaispace.com/articles/alibaba-qwen-audio-3-1-live-full-duplex-voice-model)
  - Qwen-Audio session options: `enable_speech_emotion` (default true), `speech_rate` 0.5–2.0, hotword vocabulary up to 2,000, cloned voices via `voice_id`. Default voice `longanqian_v3.1` — [Qwen-Audio client events](https://help.aliyun.com/zh/model-studio/fun-audiochat-client-events)
  - Qwen-Audio-3.1 Realtime recognizes tone and emotion and keeps context across language switches — [凤凰网 2026-09-23](https://tech.ifeng.com/c/8wegQx1HOGp)
- **StepFun:** StepAudio 2.5 Realtime detects hesitation and laughter, and can emit light laughter and sighs; persona customization; voice cloning — [StepFun 2.5 page](https://platform.stepfun.com/docs/zh/guides/models/stepaudio-2.5-realtime). StepAudio 3 understands "语气、情绪、副语言及环境声" — [StepFun StepAudio 3 page](https://platform.stepfun.com/docs/zh/guides/models/stepaudio-3-realtime). In StepFun's own eval, paralinguistic understanding scored 82.18 vs "DouBao Realtime" 16.09 (vendor benchmark, April 2026) — [掘金](https://juejin.cn/post/7637482825114501154)
- **Baidu:** Flex has 70+ voices, including anime IP voices, plus cloning, but "Only Chinese voices are currently supported" — [Baidu Flex doc](https://cloud.baidu.com/doc/SPEECH/s/Wmtlcgi7c). Pro has 4 voices — [Baidu Pro/Lite doc](https://cloud.baidu.com/doc/SPEECH/s/nmcytnwei)
- **Zhipu:** auto language detection; 7 voices (e.g. `tongtong`, `xiaochen`) — [智谱 doc](https://docs.bigmodel.cn/cn/guide/models/sound-and-video/glm-realtime)
- **iFlytek:** zh/en recognition accuracy above 98%, MOS 4.5, realtime emotion sensing (marketing) — [讯飞 solution page](https://www.xfyun.cn/solutions/sparkos_interactive). The API doc lists 2 voices — [讯飞 doc](https://www.xfyun.cn/doc/spark/sparkos_interactive.html)
- **Independent check (2026-10-12):** in a 26-question e-commerce customer-service test, StepAudio 3 Realtime (preview) scored 9.5/10 on quality, Seeduplex 8/10, Qwen-Audio-3.1-Realtime-Plus 7.5/10. Both Doubao and Qwen hallucinated one policy. Customer voices were synthesized with StepFun TTS, which may favour StepFun — [voice-cs-eval](https://github.com/gaozhemei-hub/voice-cs-eval)

### Inferences
- For mixed Chinese/English computer-use vocabulary (app names, menu items), Alibaba's hotword list (≤2,000) and ByteDance's ASR hotwords/replacement lists (`enable_asr_twopass`) are the documented levers.

### Gaps
- No independent measurement of mixed zh/en code-switching accuracy for any of these APIs.
- No public Mandarin WER figures for the hosted realtime models.

---

## 8. Latency, session length, concurrency limits

### Takeaway
Measured first-audio latency ranges from about 0.8 s (Qwen3.5-Omni-Flash-Realtime, measured from the US) to about 1.1–1.5 s (Qwen-Audio-3.1-Realtime-Plus, Seeduplex; one Chinese test). StepAudio 3 Realtime is fast on simple turns (~1.1 s) but very slow on reasoning-heavy turns (2.5 s median; 8.8 s on Artificial Analysis). Session caps: StepFun and iFlytek 30 min; Doubao drops idle sessions after 10 min; Qwen-Audio-Live has no session cap. Default quotas are small everywhere (Doubao QPM 60 / TPM 100k / 5 concurrent for SeedRealtime; Alibaba 60 RPM; Qwen-Audio-Live 5 WebSockets; Zhipu 5–20; Baidu 10).

### Cited Findings

**Artificial Analysis S2S leaderboard (as of November 2026), time to first audio**
- Qwen3.5 Omni Flash Realtime 0.79 s
- Qwen3 Omni Realtime 0.88 s
- Qwen Audio 3.0 Realtime Plus 1.54 s (index 75, Big Bench Audio 99.2%, Full Duplex Bench 98.4%)
- Qwen Audio 3.0 Realtime Flash 1.55 s
- Qwen3.5 Omni Plus Realtime 2.64 s
- StepAudio 3 Realtime 8.83 s (BBA 99.7%, FDB 98.9%)
- Step-Audio R1.1 Realtime 1.53 s
- Ant Ming-3.0-audio-flash 1.12 s
- Doubao, Zhipu, Baidu, Tencent, iFlytek and MiniMax are not listed.
- Reference points: Gemini Live Duplex 1 0.58 s; GPT-Realtime-2 (High) 1.14 s.
- [Artificial Analysis S2S](https://artificialanalysis.ai/speech-to-speech). AA measures TTFT from GCP us-central1, so China-hosted endpoints carry trans-Pacific RTT — [MarkTechPost 2026-08-30 (search snippet)](https://www.marktechpost.com/2026/08/30/lowest-latency-inference-apis-for-voice-and-realtime-agents-a-time-to-first-token-ttft-first-benchmark/)

**Independent China-side test (2026-10-12)**
- Median first packet: Qwen-Audio-3.1-Realtime-Plus 1.1 s; Seeduplex 1.5 s ("most stable"); StepAudio 3 Realtime (preview) 2.5 s — about 1.1 s on simple questions, rising to 3–11 s in multi-turn order dialogues.
- [voice-cs-eval](https://github.com/gaozhemei-hub/voice-cs-eval)

**Vendor claims**
- iFlytek: "平均响应时长控制在 1 秒以内" — [讯飞 solution page](https://www.xfyun.cn/solutions/sparkos_interactive)
- Baidu: user wait cut to "1 秒左右" — [Baidu Pro/Lite doc](https://cloud.baidu.com/doc/SPEECH/s/nmcytnwei)
- Tencent TRTC AI dialog: under 1,000 ms (survey) — [survey](https://alwayszhang.cn/posts/2026-09-10-%E5%85%A8%E5%8F%8C%E5%B7%A5%E8%AF%AD%E9%9F%B3%E5%A4%A7%E6%A8%A1%E5%9E%8B%E5%85%A8%E6%99%AF%E8%B0%83%E7%A0%94-13%E4%B8%AA%E7%BB%B4%E5%BA%A6%E7%9C%8B%E6%87%82Moshi-GPT-Live-Gemini-Live-SeedRealtime-Gander%E6%8A%80%E6%9C%AF%E8%B7%AF%E7%BA%BF/)
- StepFun StepAudio 3: "极低" latency, no number — [StepFun StepAudio 3 page](https://platform.stepfun.com/docs/zh/guides/models/stepaudio-3-realtime)

**Session and context limits**
- **ByteDance:**
  - Idle more than 10 minutes → connection released (45000003). Server keeps the last 20 QA rounds for resume. Seeduplex/SeedRealtime context 64K tokens — [接入必读](https://docs.volcengine.com/docs/doubao-voice/access-must-read?lang=zh)
  - Legacy O2.0/SC2.0 context 12K — [Volcengine RealtimeAPI doc](https://docs.volcengine.com/docs/6561/1594356)
  - Error `ExceededConcurrentDurationLimit` exists — [接入必读](https://docs.volcengine.com/docs/doubao-voice/access-must-read?lang=zh)
- **Alibaba:**
  - qwen3.8-omni-flash-realtime: input cap 196,608 tokens, output 65,536, audio history 100 turns / 600 s cumulative — [qwen3.8 model page](https://docs.bailian.console.aliyun.com/zh/model-studio/qwen3-8-omni-flash-realtime)
  - qwen-audio-3.1-realtime-flash: context 262,144, audio history 50 turns / 300 s — [flash page](https://help.aliyun.com/zh/model-studio/qwen-audio-3-1-realtime-flash)
  - Qwen-Audio-Live: "单次会话没有时长上限" — [Qwen-Audio-Live guide](https://help.aliyun.com/zh/model-studio/qwen-audio-live); instructions + function definitions ≤65,536 tokens — [qwen-audio-3.1-live page](https://help.aliyun.com/zh/model-studio/qwen-audio-3-1-live)
- **StepFun:** "实时会话的最长持续时间为 30 分钟" — [StepFun realtime guide](https://platform.stepfun.com/docs/zh/guides/developer/realtime)
- **iFlytek:** "单个连接最长可持续 30 分钟"; disconnects if no data within 10 s of the handshake — [讯飞 doc](https://www.xfyun.cn/doc/spark/sparkos_interactive.html)
- **Zhipu:** "通话记忆时长长达 2 分钟"; 8K context for audio (~20 turns); max output 1K tokens — [智谱 doc](https://docs.bigmodel.cn/cn/guide/models/sound-and-video/glm-realtime)
- **Tencent MPS:** idle timeout 30 s by default, up to 120 s — [Tencent MPS doc](https://cloud.tencent.com/document/product/862/137503)

**Concurrency and rate limits**
- **ByteDance:** Seeduplex QPM 60 (StartSession) and TPM 100k per AppID; SeedRealtime 5 concurrent by default — [接入必读](https://docs.volcengine.com/docs/doubao-voice/access-must-read?lang=zh); [Volcengine pricing](https://docs.volcengine.com/docs/doubao-voice/billing-instructions?lang=zh)
- **Alibaba:** qwen3.8-omni-flash-realtime 60 RPM / 2,000,000 TPM — [qwen3.8 model page](https://docs.bailian.console.aliyun.com/zh/model-studio/qwen3-8-omni-flash-realtime); qwen-audio-3.1-realtime-plus/flash 60 RPM / 100,000 TPM with no separate WebSocket limit — [flash page](https://help.aliyun.com/zh/model-studio/qwen-audio-3-1-realtime-flash); Qwen-Audio-Live max 5 simultaneous WebSockets — [qwen-audio-3.1-live page](https://help.aliyun.com/zh/model-studio/qwen-audio-3-1-live)
- **Zhipu:** in-flight requests by tier: V0 5, V1 10, V2 15, V3 20 — [智谱 doc](https://docs.bigmodel.cn/cn/guide/models/sound-and-video/glm-realtime)
- **Baidu:** 10 concurrent after paid activation — [Baidu pricing](https://cloud.baidu.com/doc/SPEECH/s/Tmq8y6vdh)
- **iFlytek:** concurrency 1–20 depending on package — [讯飞 solution page](https://www.xfyun.cn/solutions/sparkos_interactive)
- **Tencent TRTC AI 对话:** concurrency 100 — [TRTC billing](https://cloud.tencent.com/document/product/647/115755)

### Inferences
- For a single-user desktop agent, quotas are not binding.
- Under ByteDance token metering, one session uses roughly 1.5k output-audio tokens per minute of agent speech (25 tok/s) plus input and context, so the default 100k TPM covers on the order of dozens of simultaneous sessions. This is an estimate.
- StepFun's 30-min cap and Doubao's 10-min idle timeout mean an always-on assistant must reconnect and resume (Doubao: `session.id`; StepFun: re-seed context).

### Gaps
- No vendor publishes p50/p95 server-side latency.
- The AA and China-side numbers are single-snapshot and network-location dependent; Doubao has no AA entry.

---

## 9. Pricing (RMB), rough cost per hour, free quotas

### Takeaway
Rough cost per hour of conversation:
- Alibaba qwen-audio-3.1-realtime-flash / qwen3.8-omni-flash-realtime: likely the cheapest per token (6 / 12 元 per M audio tokens in/out).
- Qwen-Audio-3.1-Live: about 12 元/h plus backend LLM tokens.
- Doubao SeedRealtime: 12 元/h voice, 24 元/h with video.
- Doubao token-metered realtime model: about 27 元 per hour of *agent speech* plus about 1.8 元 per hour of user audio, plus text.
- StepAudio 3 Realtime: 39 元/h.
- GLM-Realtime: 10.8 元/h (Flash) to 18 元/h (Air) audio; 72–126 元/h video.
- iFlytek: 6–12 元/h prepaid packages.
- Baidu Pro: 64 / 240 元 per M audio tokens.

### Cited Findings

**ByteDance — Volcengine 豆包语音 pricing (updated 2026-11-23)** — [Volcengine 模型价格](https://docs.volcengine.com/docs/doubao-voice/billing-instructions?lang=zh)
- **Doubao-Seed-Realtime-1.0 postpaid:** voice call 0.2 元/min; video call 0.4 元/min (includes voice).
  - If no frames or images are sent, it is billed as voice.
  - Frames above 0.5 fps make the whole call video-billed. Below 0.5 fps, each image counts as 2 s of video.
  - Prepaid packages (1 year): 100 min 19.6 元 (0.196/min), 50k min 9,600 元, 500k min 94,000 元, 2M min 360,000 元 (0.18/min). Video deducts at 1:2.
  - Default 5 concurrent.
- **豆包实时语音大模型 (token-metered):**
  - Input: text 10 元/M; audio 80 元/M; text cached 5 元/M; audio cached 5 元/M
  - Output: text 80 元/M; audio 300 元/M
  - "输入每1秒的音频大致对应 6.25 个 Token，输出音频每1秒大致对应 25 个 token"
  - Input includes context, system prompt and clone audio. Output includes ASR text returned.
  - QPM 60, TPM 100,000.
- **Free trials:** 豆包端到端实时语音大模型 1M tokens (half a year, postpaid only, no prepaid); Realtime-1.0 60 minutes (half a year) — [Volcengine 计费概述 (updated 2026-11-23)](https://docs.volcengine.com/docs/6561/1359369)
- Seeduplex (实时语音模型 3.0) has no separate line on the pricing page.

**Alibaba (Beijing region; Singapore about 13% higher)**
- **qwen3.8-omni-flash-realtime:** audio in 6, audio out 12, text/image/video in 1.5, text out 4.5 元/M. Free 1M tokens (page says Beijing only, 90 days) — [qwen3.8 model page](https://docs.bailian.console.aliyun.com/zh/model-studio/qwen3-8-omni-flash-realtime). This conflicts with the regions page, which says free quota exists only in Singapore (国际) — [百炼 regions (search snippet)](https://help.aliyun.com/zh/model-studio/regions/)
- **qwen-audio-3.1-realtime-flash:** text in 1.5, audio in 6, text out 4.5, audio out 12 元/M. With mixed output, only audio is charged — [flash page](https://help.aliyun.com/zh/model-studio/qwen-audio-3-1-realtime-flash)
- **qwen-audio-3.1-realtime-plus:** text in 5, audio in 40, text out 40, audio out 150 元/M — [plus page](https://help.aliyun.com/zh/model-studio/qwen-audio-3-1-realtime-plus)
- **qwen-audio-3.1-live:** 0.003330 元/s (Beijing), 0.005177 元/s (Singapore), billed on session time including silence and idle, minimum 3 s. Backend model tokens in Responses mode are extra — [qwen-audio-3.1-live page](https://help.aliyun.com/zh/model-studio/qwen-audio-3-1-live). 36,000 s (10 h) free in Singapore for 90 days — [voiceaispace](https://www.voiceaispace.com/articles/alibaba-qwen-audio-3-1-live-full-duplex-voice-model)
- AA lists per-hour audio prices for Qwen3.5 Omni realtime of $0.16/h in and $0.82/h out (AA data; plausibility unverified) — [Artificial Analysis S2S](https://artificialanalysis.ai/speech-to-speech)

**StepFun** — [StepFun pricing](https://platform.stepfun.com/docs/zh/guides/pricing/details.md)
- `stepaudio-3-realtime`: 0.65 元 per session minute (39 元 per session hour), counting user and agent speech, billed per second (effective 2026-11-23 12:00).
- `stepaudio-2.5-realtime`: 13 / 3 / 90 元/M (input miss / input hit / output) on the pricing page, but 10 / 2 / 70 on its model page — [StepFun 2.5 page](https://platform.stepfun.com/docs/zh/guides/models/stepaudio-2.5-realtime). Conflict.
- A third-party review estimates 1,500–3,000 tokens per minute of input speech for StepAudio 2.5 — [控场AI review (search snippet)](https://kongchang.com/articles/step-audio-2-5shi-ce-guo-chan-shi-shi-yu-yin-aineng-fou-tiao-zhan-gpt-realtime-2)

**Zhipu**
- GLM-Realtime-Flash: audio 0.18 元/min, video 1.2 元/min. GLM-Realtime-Air: audio 0.3, video 2.1 元/min. `usage` currently returns 0 ("实际计算规划开发中") — [智谱 doc](https://docs.bigmodel.cn/cn/guide/models/sound-and-video/glm-realtime); [智谱 pricing (search snippet)](https://docs.bigmodel.cn/cn/guide/start/pricing)

**Baidu** (updated 2026-12-11) — [Baidu pricing](https://cloud.baidu.com/doc/SPEECH/s/Tmq8y6vdh)
- Pro pay-as-you-go per 千 tokens: audio in 0.064, text in 0.008, audio out 0.24, text out 0.064 — i.e. 64 / 8 / 240 / 64 元/M.
- Lite: 16 / 2 / 60 / 16 元/M.
- Search enhancement: 0.036 元/call.
- Flex price not shown.

**iFlytek 超拟人交互** — [讯飞 solution page](https://www.xfyun.cn/solutions/sparkos_interactive)
- Packages: 600 元 / 50 h (2 concurrent); 3,000 元 / 300 h (5); 8,000 元 / 1,000 h (10); 30,000 元 / 5,000 h (20).
- Free: personal 2 h, enterprise 10 h (3 months).

**Tencent TRTC AI 对话 (cascaded)**
- AI dialog service 0.01 元/min, plus ASR, TTS, LLM (bring your own) and TRTC audio minutes — [TRTC billing](https://cloud.tencent.com/document/product/647/115755)
- Realtime ASR (bigmodel / hy_3.0) 0.017 元/min; TTS 3.0–3.5 元 per 10k characters — [TRTC AI 智能语音, updated 2026-12-07](https://cloud.tencent.com/document/product/647/137853)
- MPS S2S: no prices ("实际计费以账单为准") — [Tencent MPS doc](https://cloud.tencent.com/document/product/862/137503)

**DeepSeek**
- ASR 0.78 元/h list (0.39 promo); TTS priced per billing character (price not captured) — [DeepSeek ASR guide](https://api-docs.deepseek.com/zh-cn/guides/asr)

### Inferences (cost per hour, my arithmetic)
- **Doubao token model:** an hour with the agent speaking 30% (1,080 s × 25 tok/s × 300 元/M ≈ 8.1 元), plus 3,600 s of streamed user audio (× 6.25 tok/s × 80 元/M ≈ 1.8 元), plus text, ASR text and cached context (≈ 1–4 元) gives **≈ 11–14 元/h**. At 50% agent speech, **≈ 17–20 元/h**. Applying this rate to Seeduplex is an assumption.
- **SeedRealtime:** 12 元/h (voice) or 24 元/h (video), down to 10.8 元/h on the largest prepaid voice tier. Screen frames above 0.5 fps double the price.
- **Qwen-Audio-3.1-Live:** 0.00333 × 3,600 = **≈ 12.0 元/h** (Beijing), 18.6 元/h (Singapore), plus backend LLM tokens if Responses mode is used. Client mode with your own planner avoids those.
- **qwen-audio-3.1-realtime-flash / qwen3.8-omni-flash-realtime:** Alibaba does not publish its realtime audio token rate. If audio were 25 tok/s (ByteDance's output rate), an hour of input audio would cost about 0.54 元 and an hour of output about 1.08 元 — an order of magnitude cheaper than Doubao token pricing. This is unverified and depends on the token rate. The `-plus` model is 6.7× (input) to 12.5× (output) the flash price.
- **StepAudio 3 Realtime:** 39 元/h flat, the most expensive per-minute option among full-duplex S2S.
- **GLM-Realtime:** 10.8 元/h (Flash audio), 18 元/h (Air audio), 72–126 元/h with video.
- **iFlytek:** 12 → 6 元/h depending on package size.

### Gaps
- Seeduplex's own price line and whether it shares the 80/300 元/M token pricing.
- Alibaba's realtime audio-token-per-second rate.
- Baidu Flex pricing.
- Tencent MPS S2S pricing.
- Hy Realtime pricing.
- Whether Doubao token pricing counts streamed silence as input audio.

---

## 10. Access constraints (实名认证, enterprise-only, regions, individual developers, overseas)

### Takeaway
All mainland services require a Chinese real-name-verified (实名) account. Individuals can verify, but some products are invite or enterprise gated: Seeduplex was 邀测 at launch, and Baidu Pro/Lite reportedly need a work order with a company name. Alibaba is the only one with a clearly separate international region (Singapore, separate keys). Tencent MPS has an overseas host. StepFun has an international site. ByteDance documents no overseas endpoint for these voice APIs.

### Cited Findings
- **Volcengine:** individual developers must complete personal 实名认证 before using the 火山方舟 console (older report) — [IT之家 (search snippet; older)](https://www.ithome.com/0/774/730.htm). The Seeduplex API launched as 邀测 on 2026-06-18 — [财闻网 (search snippet)](https://www.caiwennews.com/article/1487838.shtml). SeedRealtime is 全量上线 with self-serve API keys (控制台 > API Key 管理) and a web demo that only needs an API key — [SeedRealtime doc](https://docs.volcengine.com/docs/doubao-voice/seedrealtime?lang=zh). For quota beyond the defaults, "提前联系对应商务沟通扩容" — [接入必读](https://docs.volcengine.com/docs/doubao-voice/access-must-read?lang=zh)
- **Alibaba:** Beijing (中国内地) and Singapore (国际) are separate regions with different endpoints and non-interchangeable API keys. Mainland-node services require 实名认证, and holders of only a mainland ID or a mainland-registered company are directed to aliyun.com — [百炼 regions / account verification (search snippet)](https://help.aliyun.com/zh/model-studio/regions/). 3.8 and Live require the workspace-bound WebSocket domain and a region-specific key — [qwen3.8 model page](https://docs.bailian.console.aliyun.com/zh/model-studio/qwen3-8-omni-flash-realtime). Qwen-Audio-3.1-Live is also offered on "千问 AI 平台" (qianwenai.com) — [IT之家/腾讯新闻](https://news.qq.com/rain/a/20261130A0ATCT00). A search summary described `platform.qianwenai.com` as a non-official mirror; this conflicts with IT之家's link and is unverified.
- **Baidu:** Pro/Lite access reportedly requires a cooperation inquiry or work order with company name, Cloud ID and scenario (search snippet of [Baidu Pro/Lite doc](https://cloud.baidu.com/doc/SPEECH/s/nmcytnwei)). Flex is 公测 — [Baidu Flex doc](https://cloud.baidu.com/doc/SPEECH/s/Wmtlcgi7c). 10 concurrent after paid activation — [Baidu pricing](https://cloud.baidu.com/doc/SPEECH/s/Tmq8y6vdh)
- **iFlytek:** free trial for new personal (2 h) and enterprise (10 h) users; access via purchased authorization packages — [讯飞 solution page](https://www.xfyun.cn/solutions/sparkos_interactive); [讯飞 doc](https://www.xfyun.cn/doc/spark/sparkos_interactive.html)
- **Tencent MPS:** overseas host `mps.tencentcloud.com`. `responses` delegation for `audio-og-live-1` must be enabled by contacting Tencent — [Tencent MPS doc](https://cloud.tencent.com/document/product/862/137503)
- **StepFun:** an international doc site / API domain exists (`platform.stepfun.ai`, `api.stepfun.ai`) — [StepFun intl docs (search snippet)](https://platform.stepfun.ai/docs/en/guides/developer/realtime)
- **Overseas resale:** OpenRouter resells `qwen-audio-3.1-realtime-flash` (realtime API alpha) — [OpenRouter (search snippet)](https://openrouter.ai/qwen/qwen-audio-3.1-realtime-flash)

### Inferences
- For a product whose users are mostly in mainland China, the Beijing (Alibaba) or Volcengine endpoints are right. Expect a company account for production quota increases.
- For dev or test from overseas, Alibaba Singapore is the most straightforward documented path.

### Gaps
- Real-name requirements for Zhipu and StepFun were not verified in this pass.
- Whether `openspeech.bytedance.com` realtime endpoints are reachable and permitted from outside mainland China is undocumented.
- Whether StepFun's international site serves `stepaudio-3-realtime` is unverified.

---

## 11. Open-source-lineage and hosted alternatives (SenseVoice/CosyVoice, MiniCPM-o, Qwen3-Omni weights)

### Takeaway
There is no Chinese hosted *realtime S2S* service built on open weights. The open-source route is self-hosting MiniCPM-o 4.5 (Apache-2.0, full-duplex, runs on Apple Silicon) or Qwen3-Omni, or assembling a cascaded pipeline from DashScope Fun-ASR/Qwen3-ASR realtime and CosyVoice v3.5 (the open-source lineage of SenseVoice/CosyVoice).

### Cited Findings
- **MiniCPM-o 4.5:**
  - 9B parameters (SigLip2 + Whisper-medium + CosyVoice2 + Qwen3-8B), Apache-2.0.
  - Full-duplex audio-video, "decides at a frequency of 1Hz to speak or not". Realtime speech in Chinese and English. Voice cloning.
  - On Mac via llama.cpp-omni: full-duplex needs "Apple M4 Max chip with at least 24GB RAM"; half-duplex needs M3/M4/M5 with ≥16 GB.
  - Function calling not mentioned; no hosted API listed on the card. Tech report arXiv 2604.27393 (2026-04-30); news item 2026-02-06.
  - [HF model card](https://huggingface.co/openbmb/MiniCPM-o-4_5)
  - A Qbitai/BAAI report mentions a "全模态全双工 API", but details were not found — [search snippet](https://www.qbitai.com/2026/04/410506.html)
- **Qwen3-Omni (open weights, Apache 2.0, September 2025):** audio first packet 234 ms, video 547 ms (paper) — [survey](https://alwayszhang.cn/posts/2026-09-10-%E5%85%A8%E5%8F%8C%E5%B7%A5%E8%AF%AD%E9%9F%B3%E5%A4%A7%E6%A8%A1%E5%9E%8B%E5%85%A8%E6%99%AF%E8%B0%83%E7%A0%94-13%E4%B8%AA%E7%BB%B4%E5%BA%A6%E7%9C%8B%E6%87%82Moshi-GPT-Live-Gemini-Live-SeedRealtime-Gander%E6%8A%80%E6%9C%AF%E8%B7%AF%E7%BA%BF/). SiliconFlow lists Qwen3-Omni-30B-A3B (Instruct/Thinking/Captioner) at $0.10 in / $0.40 out per M tokens as a chat API, not realtime — [302.ai listing (search snippet)](https://302.ai/product/detail/siliconflow-qwen-qwen3-omni-30b-a3b-instruct)
- **SiliconFlow TTS:** CosyVoice2-0.5B at $7.15 per M UTF-8 bytes — [SiliconFlow blog (search snippet)](https://www.siliconflow.com/articles/the-cheapest-speech-to-text-models)
- **DashScope cascaded parts released in 2026:** `fun-asr-realtime-2026-02-28` (low-latency realtime ASR), `qwen3-asr-flash-realtime-2026-02-10`, `cosyvoice-v3.5-plus/flash` (2026-02-27), `qwen-audio-3.1-asr-flash-streaming` (2026-09-21), `qwen-audio-3.1-tts-flash` — [百炼 新发布模型](https://help.aliyun.com/zh/model-studio/newly-released-models)
- **Tencent Gander:** open model, code and data — [survey](https://alwayszhang.cn/posts/2026-09-10-%E5%85%A8%E5%8F%8C%E5%B7%A5%E8%AF%AD%E9%9F%B3%E5%A4%A7%E6%A8%A1%E5%9E%8B%E5%85%A8%E6%99%AF%E8%B0%83%E7%A0%94-13%E4%B8%AA%E7%BB%B4%E5%BA%A6%E7%9C%8B%E6%87%82Moshi-GPT-Live-Gemini-Live-SeedRealtime-Gander%E6%8A%80%E6%9C%AF%E8%B7%AF%E7%BA%BF/)

### Inferences
- MiniCPM-o 4.5 is the only realistic on-device full-duplex Mandarin option for a Mac, but only on high-end Apple Silicon and without documented tool calling. A cloud model remains the practical choice for the voice front end.

### Gaps
- Pricing and endpoint details of the MiniCPM-o "API".
- Whether any Chinese cloud hosts Qwen3-Omni with a realtime WebSocket.

---

## 12. Compact comparison table (as of 2026-12-21)

### Takeaway
Shortlist for a Mandarin desktop agent's voice front end:
1. **Alibaba Qwen-Audio-3.1-Live** (Client-mode delegation is built for "front end talks, planner acts"; about 12 元/h).
2. **Alibaba qwen-audio-3.1-realtime-flash / -plus** or **qwen3.8-omni-flash-realtime** (cheapest tokens, function calling, semantic turn-taking; 3.8 adds live vision).
3. **ByteDance Seeduplex / Doubao-Seed-Realtime-1.0** (best dialect TTS, native full duplex, function calling; SeedRealtime adds screen frames; 12–24 元/h).
4. **StepAudio 3 Realtime** (strong quality and backchannels, async tools, but slow on reasoning turns and 39 元/h).

The rest are fallbacks or not applicable.

### Cited Findings (table; sources as in sections 1–11)

| Vendor | Model / id | Native S2S or cascaded | Transport | OpenAI-Realtime-compatible? | Tool calling | Vision | Latency (measured / claimed) | Price (RMB) | Access constraints |
|---|---|---|---|---|---|---|---|---|---|
| ByteDance (Volcengine) | 豆包实时语音模型 3.0 **Seeduplex**, `session.model=1.2.6.1` | Native full-duplex S2S | WSS JSON (`…/api/v3/duplex/realtime/dialogue`), `X-Api-Key` | OpenAI-*like* ("标准化 Realtime 事件语义"); not drop-in (`session.create`, `extension`, `role=tool`) | Yes (JSON-Schema tools, parallel calls) + web search | No | 1.5 s median first packet (1 test); vendor: end-of-turn ~250 ms faster | Not listed separately; 豆包实时语音大模型 token rate is 80 / 300 元/M audio in/out (≈ 11–20 元/h) — mapping unverified | 实名; launched 邀测 2026-06-18; QPM 60 / TPM 100k; 10-min idle drop |
| ByteDance | **Doubao-Seed-Realtime-1.0**, `1.3.0.0` | Native full-duplex audio+video S2S | WSS JSON (`…/api/v3/realtime`) | Same as Seeduplex | Yes | Yes: camera/screen ≤2 FPS (720p JPEG), visual search | No published number | 0.2 元/min voice (12 元/h); 0.4 元/min video (24 元/h); 60 free min | GA 2026-11-19; 5 concurrent default |
| ByteDance | Legacy RealtimeAPI O2.0 `1.2.1.1` / SC2.0 `2.2.0.0` | E2E S2S, VAD half-duplex | WSS binary frames, numeric events | No | No FC (web search + external RAG only) | No | — | Token: 80 / 300 元/M audio in/out; 1M free tokens | 12K context; QPM 60; superseded |
| Alibaba (Bailian) | **qwen-audio-3.1-live** (foreground `qwen-audio-4.0-realtime-preview`) | Native full-duplex dual-stream front end + delegated backend LLM (hybrid) | WSS `/api-ws/v1/live`, WebRTC, AOQ | No (own `session.*` / `delegation` schema) | Yes: foreground tools + Client/Responses delegation | No | — (FDB-V3 58.0 self-reported, unverified) | 0.00333 元/s ≈ 12 元/h (Beijing) + backend tokens | Beijing / Singapore; 5 WebSockets; status unstated (press: Preview) |
| Alibaba | **qwen-audio-3.1-realtime-plus / -flash** | Native S2S full-duplex | WSS, WebRTC, AOQ | OpenAI-like, not claimed | Yes + web search | No | Plus: 1.1 s median (CN test); 3.0 Plus 1.54 s (AA) | Flash 6 / 12 元/M audio; Plus 40 / 150 | 60 RPM / 100k TPM |
| Alibaba | **qwen3.8-omni-flash-realtime** (also 3.5-omni-plus/flash) | Native E2E omni | WSS (workspace domain), WebRTC, AOQ | OpenAI-like, not claimed | Yes + remote MCP + web search | Yes: JPG frames ~1 fps, ≤256 KB | 3.5-Flash-Realtime 0.79 s TTFA (AA, from US) | 6 / 12 元/M audio; 1.5 text/image in | 60 RPM / 2M TPM; free 1M tokens (region conflict) |
| StepFun | **stepaudio-3-realtime** (GA 2026-12-18) | Full-duplex (vendor; built-in ASR + VAD) | WSS `api.stepfun.com/v1/realtime` | OpenAI-beta-like, not claimed | Yes + built-in `web_search` / `retrieval`; async tools | No | 2.5 s median (preview, CN test), ~1.1 s simple; 8.83 s TTFA (AA) | 0.65 元/session-min = 39 元/h | 30-min session cap; preview ids end 2026-12-31 |
| StepFun | stepaudio-2.5-realtime | E2E (vendor) | Same | Same | Function calling per API guide | No | — | 13 / 90 元/M (or 10 / 70 — conflict) | — |
| Zhipu | GLM-Realtime Flash (9B) / Air (32B) | Claimed E2E (2025) | WSS `open.bigmodel.cn/api/paas/v4/realtime` | OpenAI-like, not claimed | Yes (voice calls only) + auto search | Yes (video frames, screen share) | — | Flash 0.18 元/min audio (10.8 元/h), 1.2 video; Air 0.3 / 2.1 | 5–20 concurrent by tier; 8K context, 1K output, 2-min memory; stale |
| Baidu | Flex `qianfan-realtime-flex-v1` (公测); Pro `audio-realtime-*`, Lite `audio-mini-realtime-*` | Claimed E2E (Cross-Attention) | WSS `aip.baidubce.com/ws/2.0/speech/v1/realtime` | OpenAI-beta-style schema, not claimed | Flex: function / `web_search` / `file_search` (≤20); Pro/Lite undocumented | No | Vendor: ~1 s | Pro 64 / 240 元/M audio in/out; Lite 16 / 60; Flex n/a | Chinese-only; 10 concurrent; Pro/Lite may need 工单 |
| iFlytek | 超拟人交互 (2025) | Vendor says E2E (LLM selectable via `bot_id`, likely hybrid) | WSS `sparkos.xfyun.cn`, signed auth, proprietary JSON | No | Not documented | No (avatar option) | Vendor: avg <1 s | 6–12 元/h packages; 2 h free (personal) | 30-min connection cap; concurrency by package |
| Tencent | Hy Realtime (2026-11-13) | Realtime voice model (details undisclosed) | Public API not found | — | Tool calling in product | — | — | — | API "近期上线腾讯云" (pending) |
| Tencent | MPS S2S gateway (`audio-og-*`, `audio-s-realtime-3.0`, `audio-gg-3.8-live`) | S2S passthrough (vendors unnamed) | WSS `mps.cloud.tencent.com` / `mps.tencentcloud.com`, TC3 signature | **Yes, claimed** ("与标准 OpenAI Realtime 协议一致", with differences) | Yes | Some models | — | Not published | Overseas host available |
| Tencent | TRTC AI 实时对话 | Cascaded (ASR + BYO LLM + TTS) | TRTC SDK | n/a | Via your LLM | n/a | Survey: <1 s | 0.01 元/min + ASR 0.017 元/min + TTS + LLM | 100 concurrent |
| MiniMax | (2024 Realtime API delisted); Speech-2.8 TTS | TTS only today | WSS TTS | n/a | n/a | n/a | — | — | No realtime API listed (Dec 2026) |
| SenseTime | SenseNova Realita (digital human) | Cascaded (Agent 版: ASR + LLM + AV gen) | — | n/a | — | Digital-human video out | — | — | Enterprise API |
| DeepSeek | ASR + TTS APIs | Components only | HTTP ASR; WSS TTS | n/a | n/a | n/a | — | ASR 0.78 元/h (0.39 promo) | — |
| Kimi / 01.AI | — | No live voice API found | — | — | — | — | — | — | — |
| Open source | MiniCPM-o 4.5 (Apache-2.0); Qwen3-Omni weights | Native full-duplex (self-host) | Self-hosted | n/a | Not documented (MiniCPM-o) | Yes | Qwen3-Omni 234 ms (paper) | Hardware cost | Mac full-duplex needs M4 Max ≥24 GB |

### Inferences
- Since a separate planner does the real work, the voice front end mainly needs low-latency Mandarin turn-taking, reliable barge-in, a clean "delegate intent" tool call, and the ability to keep talking or narrate while the planner runs. On documented features, Qwen-Audio-3.1-Live (Client mode) is the closest match, with Seeduplex/SeedRealtime and qwen-audio-3.1-realtime as strong function-call-based alternatives.
- A thin provider-adapter layer is advisable regardless: every vendor's event schema differs in detail, even the "OpenAI-like" ones. The `qwen-audio-agent` repo uses exactly this gateway + provider-adapter pattern.

### Gaps
- No head-to-head measurement of barge-in reaction time, false-interrupt rate with laptop speakers, or tool-call round-trip latency across these APIs. A small in-house benchmark (same audio, Mac mic/speaker, AEC on/off) is the missing evidence.
- Doubao, Zhipu, Baidu, Tencent and iFlytek have no Artificial Analysis entries.
