/// 刚装好、什么都没接时的现状。真的设置命令（app/host/settings.mjs 的 status）吐出来的，原样抄来，不要手改；厂商目录、自带的模型变了就重抄一份：
///
///     echo '{"id":1,"op":"status"}' | env -i PATH="$PATH" HOME=<空目录> HAMMOCK_CONFIG_DIR=<空目录> node app/host/settings.mjs
let freshStatus = #"""
{
"broken": null,
"vendors": [
  {"id": "deepseek", "name": "DeepSeek", "blurb": "", "kinds": ["model"], "keyUrl": "https://platform.deepseek.com/api_keys", "keyRequired": true, "verified": "2026-12-25", "pick": "deepseek-flash", "fields": []},
  {"id": "openai", "name": "OpenAI", "blurb": "GPT", "kinds": ["model", "ear", "live"], "keyUrl": "https://platform.openai.com/api-keys", "keyRequired": true, "verified": null, "pick": "gpt-6.1-terra", "fields": []},
  {"id": "anthropic", "name": "Anthropic", "blurb": "Claude", "kinds": ["model"], "keyUrl": "https://platform.claude.com/keys/api-keys", "keyRequired": true, "verified": null, "pick": "claude-haiku-5-5", "fields": []},
  {"id": "gemini", "name": "Google", "blurb": "Gemini，免费版内容会用于改进产品", "kinds": ["model", "ear", "live"], "keyUrl": "https://aistudio.google.com/apikey", "keyRequired": true, "verified": null, "pick": "gemini-helium", "fields": []},
  {"id": "xai", "name": "xAI", "blurb": "Grok", "kinds": ["model", "ear", "live"], "keyUrl": "https://console.x.ai/team/default/api-keys", "keyRequired": true, "verified": null, "pick": "grok-4.7", "fields": []},
  {"id": "qwen", "name": "阿里云百炼", "blurb": "通义千问", "kinds": ["model", "ear", "live"], "keyUrl": "https://bailian.console.aliyun.com/cn-beijing/model/settings/api-key", "keyRequired": true, "verified": null, "pick": null, "fields": [{"id": "workspace", "name": "业务空间 ID", "hint": "以 llm- 或 ws- 开头", "url": "https://bailian.console.aliyun.com/cn-beijing", "kinds": ["ear", "live"]}]},
  {"id": "ark", "name": "火山方舟", "blurb": "豆包", "kinds": ["model"], "keyUrl": "https://ark.volcengine.com/region:cn-beijing/apiKey", "keyRequired": true, "verified": null, "pick": null, "fields": []},
  {"id": "zhipu", "name": "智谱", "blurb": "GLM", "kinds": ["model", "ear"], "keyUrl": "https://bigmodel.cn/usercenter/proj-mgmt/apikeys", "keyRequired": true, "verified": null, "pick": null, "fields": []},
  {"id": "moonshot", "name": "月之暗面", "blurb": "Kimi", "kinds": ["model"], "keyUrl": "https://platform.kimi.com/console/api-keys", "keyRequired": true, "verified": null, "pick": null, "fields": []},
  {"id": "stepfun", "name": "阶跃星辰", "blurb": "Step", "kinds": ["model", "ear", "live"], "keyUrl": "https://platform.stepfun.com/interface-key", "keyRequired": true, "verified": null, "pick": null, "fields": []},
  {"id": "siliconflow", "name": "硅基流动", "blurb": "开源模型。2026-12-09 20:00 前创建的密钥，2027 年起失效", "kinds": ["model", "ear"], "keyUrl": "https://cloud.siliconflow.cn/account/ak", "keyRequired": true, "verified": null, "pick": null, "fields": []},
  {"id": "moss", "name": "MOSS", "blurb": "", "kinds": ["ear", "live"], "keyUrl": "https://platform.moss.cn/app/api-keys", "keyRequired": true, "verified": "2026-12-25", "pick": null, "fields": []},
  {"id": "doubao", "name": "豆包语音", "blurb": "", "kinds": ["ear", "live"], "keyUrl": "https://console.volcengine.com/speech/new/setting/apikeys", "keyRequired": true, "verified": null, "pick": null, "fields": []},
  {"id": "groq", "name": "Groq", "blurb": "Whisper，免费版每天限 100 次", "kinds": ["ear"], "keyUrl": "https://console.groq.com/keys", "keyRequired": true, "verified": null, "pick": null, "fields": []},
  {"id": "mistral", "name": "Mistral", "blurb": "Voxtral", "kinds": ["ear"], "keyUrl": "https://console.mistral.ai/api-keys", "keyRequired": true, "verified": null, "pick": null, "fields": []},
  {"id": "elevenlabs", "name": "ElevenLabs", "blurb": "Scribe，会保留请求记录，仅企业版可关闭", "kinds": ["ear"], "keyUrl": "https://elevenlabs.io/app/api/api-keys", "keyRequired": true, "verified": null, "pick": null, "fields": []},
  {"id": "deepgram", "name": "Deepgram", "blurb": "Nova", "kinds": ["ear"], "keyUrl": "https://console.deepgram.com/signup?jump=keys", "keyRequired": true, "verified": null, "pick": null, "fields": []},
  {"id": "assemblyai", "name": "AssemblyAI", "blurb": "Universal", "kinds": ["ear"], "keyUrl": "https://www.assemblyai.com/dashboard/home", "keyRequired": true, "verified": null, "pick": null, "fields": []},
  {"id": "minimax", "name": "MiniMax", "blurb": "", "kinds": ["ear"], "keyUrl": "https://platform.minimax.cn/user-center/basic-information/interface-key", "keyRequired": true, "verified": null, "pick": null, "fields": []},
  {"id": "tencent", "name": "腾讯云", "blurb": "混元", "kinds": ["ear"], "keyUrl": "https://console.cloud.tencent.com/tokenhub/apikey", "keyRequired": true, "verified": null, "pick": null, "fields": []},
  {"id": "openrouter", "name": "OpenRouter", "blurb": "多家模型", "kinds": ["ear"], "keyUrl": "https://openrouter.ai/settings/keys", "keyRequired": true, "verified": null, "pick": null, "fields": []},
  {"id": "compatible", "name": "自定义", "blurb": "兼容 OpenAI 接口", "kinds": ["model", "ear", "live"], "keyUrl": null, "keyRequired": false, "verified": null, "pick": null, "fields": []}
],
"connections": [],
"choices": {
  "model": [
    {"id": "claude-fable-5-2", "label": "Claude Fable 5.2", "model": "claude-fable-5-2", "connection": "anthropic", "vendor": "anthropic", "ready": false, "mine": false},
    {"id": "claude-haiku-5-5", "label": "Claude Haiku 5.5", "model": "claude-haiku-5-5", "connection": "anthropic", "vendor": "anthropic", "ready": false, "mine": false},
    {"id": "claude-opus-5-6", "label": "Claude Opus 5.6", "model": "claude-opus-5-6", "connection": "anthropic", "vendor": "anthropic", "ready": false, "mine": false},
    {"id": "claude-sonnet-5-6", "label": "Claude Sonnet 5.6", "model": "claude-sonnet-5-6", "connection": "anthropic", "vendor": "anthropic", "ready": false, "mine": false},
    {"id": "deepseek-flash", "label": "DeepSeek Flash", "model": "deepseek-flash", "connection": "deepseek", "vendor": "deepseek", "ready": false, "mine": false},
    {"id": "gemini-4-neon", "label": "Gemini 4 Neon", "model": "gemini-4-neon", "connection": "gemini", "vendor": "gemini", "ready": false, "mine": false},
    {"id": "gemini-helium", "label": "Gemini Helium", "model": "gemini-helium", "connection": "gemini", "vendor": "gemini", "ready": false, "mine": false},
    {"id": "gpt-6.1-terra", "label": "GPT-6.1 Terra", "model": "gpt-6.1-terra", "connection": "openai", "vendor": "openai", "ready": false, "mine": false},
    {"id": "gpt-6.2-astra", "label": "GPT-6.2 Astra", "model": "gpt-6.2-astra", "connection": "openai", "vendor": "openai", "ready": false, "mine": false},
    {"id": "gpt-6.3-astra", "label": "GPT-6.3 Astra", "model": "gpt-6.3-astra", "connection": "openai", "vendor": "openai", "ready": false, "mine": false},
    {"id": "grok-4.20-non-reasoning", "label": "Grok 4.20 非推理", "model": "grok-4.20-non-reasoning", "connection": "xai", "vendor": "xai", "ready": false, "mine": false},
    {"id": "grok-4.7", "label": "Grok 4.7", "model": "grok-4.7", "connection": "xai", "vendor": "xai", "ready": false, "mine": false}
  ],
  "ear": [
    {"id": "moss-ear", "label": "MOSS 语音识别（不出声）", "model": "moss-live-1.1", "connection": "moss", "vendor": "moss", "ready": false, "mine": false, "verified": "2026-12-25", "more": false},
    {"id": "openai-ear", "label": "OpenAI 语音识别（不出声）", "model": "gpt-live-transcribe", "connection": "openai", "vendor": "openai", "ready": false, "mine": false, "verified": null, "more": false},
    {"id": "doubao-ear", "label": "豆包语音识别（不出声）", "model": "seed-asr-realtime-2.0", "connection": "doubao", "vendor": "doubao", "ready": false, "mine": false, "verified": null, "more": false},
    {"id": "siliconflow-ear", "label": "硅基流动语音识别（不出声）", "model": "FunAudioLLM/SenseVoiceSmall", "connection": "siliconflow", "vendor": "siliconflow", "ready": false, "mine": false, "verified": null, "more": false},
    {"id": "on-device", "label": "本机识别（不出声）", "model": "SpeechTranscriber", "connection": "on-device", "vendor": null, "ready": true, "mine": false, "verified": "2026-12-23", "more": false},
    {"id": "assemblyai-ear", "label": "AssemblyAI 语音识别（不出声）", "model": "universal-3-6-pro", "connection": "assemblyai", "vendor": "assemblyai", "ready": false, "mine": false, "verified": null, "more": true},
    {"id": "deepgram-ear", "label": "Deepgram 语音识别（不出声）", "model": "nova-3", "connection": "deepgram", "vendor": "deepgram", "ready": false, "mine": false, "verified": null, "more": true},
    {"id": "elevenlabs-ear", "label": "ElevenLabs 语音识别（不出声）", "model": "scribe_v3", "connection": "elevenlabs", "vendor": "elevenlabs", "ready": false, "mine": false, "verified": null, "more": true},
    {"id": "gemini-ear", "label": "Google 语音识别（不出声）", "model": "gemini-transcribe-1", "connection": "gemini", "vendor": "gemini", "ready": false, "mine": false, "verified": null, "more": true},
    {"id": "groq-ear", "label": "Groq 语音识别（不出声）", "model": "whisper-large-v3-turbo", "connection": "groq", "vendor": "groq", "ready": false, "mine": false, "verified": null, "more": true},
    {"id": "minimax-ear", "label": "MiniMax 语音识别（不出声）", "model": "asr-1.0", "connection": "minimax", "vendor": "minimax", "ready": false, "mine": false, "verified": null, "more": true},
    {"id": "mistral-ear", "label": "Mistral 语音识别（不出声）", "model": "voxtral-mini-transcribe-3", "connection": "mistral", "vendor": "mistral", "ready": false, "mine": false, "verified": null, "more": true},
    {"id": "openrouter-ear", "label": "OpenRouter 语音识别（不出声）", "model": "openai/whisper-large-v3", "connection": "openrouter", "vendor": "openrouter", "ready": false, "mine": false, "verified": null, "more": true},
    {"id": "qwen-ear", "label": "阿里云百炼语音识别（不出声）", "model": "qwen-audio-3.1-asr-flash", "connection": "qwen", "vendor": "qwen", "ready": false, "mine": false, "verified": null, "more": true},
    {"id": "stepfun-ear", "label": "阶跃星辰语音识别（不出声）", "model": "stepaudio-3-asr", "connection": "stepfun", "vendor": "stepfun", "ready": false, "mine": false, "verified": null, "more": true},
    {"id": "tencent-ear", "label": "腾讯云语音识别（不出声）", "model": "hy-asr-3.0", "connection": "tencent", "vendor": "tencent", "ready": false, "mine": false, "verified": null, "more": true},
    {"id": "xai-ear", "label": "xAI 语音识别（不出声）", "model": "grok-voice-transcribe-2.0", "connection": "xai", "vendor": "xai", "ready": false, "mine": false, "verified": null, "more": true},
    {"id": "zhipu-ear", "label": "智谱语音识别（不出声）", "model": "glm-asr-2512", "connection": "zhipu", "vendor": "zhipu", "ready": false, "mine": false, "verified": null, "more": true}
  ],
  "live": [
    {"id": "moss-live", "label": "MOSS Live", "model": "moss-live-1.1", "connection": "moss", "vendor": "moss", "ready": false, "mine": false, "verified": null, "more": false, "vision": true, "textOnly": false},
    {"id": "gemini-live", "label": "Gemini Live", "model": "gemini-live-1", "connection": "gemini", "vendor": "gemini", "ready": false, "mine": false, "verified": null, "more": false, "vision": false, "textOnly": false},
    {"id": "gpt-live", "label": "GPT-Live", "model": "gpt-live-1.2", "connection": "openai", "vendor": "openai", "ready": false, "mine": false, "verified": null, "more": false, "vision": false, "textOnly": false},
    {"id": "qwen-audio-live", "label": "千问 Live", "model": "qwen-audio-3.1-live", "connection": "qwen", "vendor": "qwen", "ready": false, "mine": false, "verified": null, "more": false, "vision": false, "textOnly": false},
    {"id": "doubao-seed-realtime", "label": "豆包实时语音", "model": "1.3.0.0", "connection": "doubao", "vendor": "doubao", "ready": false, "mine": false, "verified": null, "more": true, "vision": false, "textOnly": false},
    {"id": "gpt-realtime-2.1", "label": "GPT Realtime 2.1", "model": "gpt-realtime-2.1", "connection": "openai", "vendor": "openai", "ready": false, "mine": false, "verified": null, "more": true, "vision": false, "textOnly": true},
    {"id": "gpt-realtime-2.1-mini", "label": "GPT Realtime 2.1 mini", "model": "gpt-realtime-2.1-mini", "connection": "openai", "vendor": "openai", "ready": false, "mine": false, "verified": null, "more": true, "vision": false, "textOnly": true},
    {"id": "grok-voice-3", "label": "Grok Voice", "model": "grok-voice-3.0", "connection": "xai", "vendor": "xai", "ready": false, "mine": false, "verified": null, "more": true, "vision": false, "textOnly": false},
    {"id": "qwen-audio-3.1-realtime-flash", "label": "千问 Realtime Flash", "model": "qwen-audio-3.1-realtime-flash", "connection": "qwen", "vendor": "qwen", "ready": false, "mine": false, "verified": null, "more": true, "vision": false, "textOnly": true},
    {"id": "qwen-audio-3.1-realtime-plus", "label": "千问 Realtime Plus", "model": "qwen-audio-3.1-realtime-plus", "connection": "qwen", "vendor": "qwen", "ready": false, "mine": false, "verified": null, "more": true, "vision": false, "textOnly": true},
    {"id": "stepaudio-3-realtime", "label": "阶跃 StepAudio 3", "model": "stepaudio-3-realtime", "connection": "stepfun", "vendor": "stepfun", "ready": false, "mine": false, "verified": null, "more": true, "vision": false, "textOnly": false}
  ]
},
"roles": {
  "hands": {"value": null, "from": "default", "using": "deepseek-flash", "why": "no_key"},
  "careful": {"value": null, "from": "default", "using": null, "why": "no_key"},
  "standby": {"value": null, "from": "default", "using": null, "why": "no_key"}
},
"voice": {"mode": "ear", "value": null, "from": "default", "using": "on-device", "why": "no_key", "locale": "zh-CN", "sound": true, "screen": false},
"sees": [],
"settings": {
  "voiceLocale": {"value": null, "from": "default", "using": "zh-CN"},
  "screenHiddenApps": {"value": null, "from": "default", "using": ["com.apple.keychainaccess", "com.apple.Passwords", "com.1password.1password", "com.agilebits.onepassword7", "com.bitwarden.desktop", "org.keepassxc.keepassxc", "com.lastpass.LastPass"]},
  "screenSearchUrl": {"value": null, "from": "default", "using": null},
  "screenKeepAwake": {"value": null, "from": "default", "using": true},
  "voiceSound": {"value": null, "from": "default", "using": true},
  "systemProxy": {"value": null, "from": "default", "using": false},
  "systemCertificates": {"value": null, "from": "default", "using": false},
  "checkUpdates": {"value": null, "from": "default", "using": true}
},
"shell": {"hotkey": null, "reduceMotion": null}
}
"""#
