import { TO_SHELL_TYPES, normalizeShellMessage } from '../shell/shell-port.mjs'
import { nullTracer } from '../lib/trace.mjs'
import { ClauseDispatch } from './front/clause-dispatch.mjs'
import { stopInstead } from './hearing/ear.mjs'
import { connectError, describeError, earBackText, earError, endError, micError, troubleText } from './front/errors.mjs'
import { JUDGE_TIMEOUT_MS, looksLikeGuide, matchEarly } from './front/early-dispatch.mjs'
import { CONFIRM_ON_SCREEN_TEXT, feedbackFor, progressText } from './front/feedback.mjs'
import { justNods, worthHanding } from './front/filler.mjs'
import { answeredText, farewellText, handledText, instructionsFor, noteText, resumeInstructions, speakText, stillDoingText } from './front/instructions.mjs'
import { compact, intentText } from './front/intent-text.mjs'
import { createRateLimiter } from './front/limiter.mjs'
import { asides, onlyRefuses, refuses, wantsIt } from './front/refusal.mjs'
import { TalkScreen, newScreenState, sameIds, videoOptions } from './front/screen.mjs'
import { addNames } from './hearing/names.mjs'
import { controlsOf, isCalledOff, isEndPhrase, isStopSaid, isSureStop, saysGoodbye } from '../core/stop-phrases.mjs'

/**
 * 语音前台（contract “语音前台”一节，尤其是“VoiceFront 的行为”）：一个实时语音模型听用户说话、用声音回答，
 * 把用户想让电脑做的事交给会话。它不看屏幕，也不出动作（不变量五：意图前台只出意图）。
 *
 *   外壳  ⇄ 标准输入输出 ⇄  VoiceFront  ⇄  ShellHub  ⇄  会话
 *                            ⇅        ⇅
 *        音频进程（AudioPort）        VoiceSession ⇄ 厂商的实时接口
 *
 * VoiceFront 包住原生外壳端口，对 ShellHub 来说它就是外壳端口（send、start、stop、onMessage、degraded）。
 * 它只通过外壳消息和会话打交道：委托以外壳的名义发 summon 和 intent，停以外壳的名义发 stop，
 * 会话的进展从会话发给外壳的消息里看。没有配置语音档案、或者对话没开着时，两个方向原样转发。
 *
 * 对话（外壳的 voice 消息开关）：
 *   start   先开音频进程和麦克风（audio.start；麦克风不可用就以 mic_denied / mic_unavailable 结束，不连语音模型），
 *           再连语音模型；状态用 voice 消息告诉外壳（外壳 hello 之后先发一条，带 available）
 *   结束    外壳发 stop、模型发 end、空闲（两边都没出声且会话不在做事，缺省 90 秒）、硬上限（缺省 30 分钟，reason limit）、
 *           不能恢复的错（error）；外壳进程退出时悄悄结束，新外壳的 hello 之后重发 voice
 *   藏起来  外壳发 capsule：麦克风开着，屏幕上就一定看得到麦克风钮，所以藏着的时候不听。对话结束，音频进程也结束，退干净了才发 ended，
 *           外壳等到这一条才收起胶囊。藏之前在听、静音着的，叫回来以后还是那样
 *   重连    连接意外断开时悄悄重连，最多两次（连上之后稳定一分钟补回次数）；厂商的单次会话上限（档案 session.maxMinutes）
 *           到之前找一个两边都不出声的空档换一条连接，不算次数。新会话的说明里只带一段文字摘要（最近几句话、手上正在做的事），
 *           不重放任何委托。重连期间会话照常做事，回灌的话原样显示在胶囊上
 *
 * 委托：立刻 resolve accepted → 以外壳的名义发 summon 和 intent（source voice，final true）→ 回显 voice_intent。
 *   intent 的文字用模型那一句，和用户刚定稿的原话出入明显时附上“（原话：……）”（./front/intent-text.mjs）。
 *   会话在等用户点确认卡时不转发：resolve rejected，并让它说“需要你在屏幕上点按钮确认”。
 *   有事在做时来了新的委托照常转发（会话会把它当作中途补充的一句）。
 * 抢跑（档案 dispatch 为 'transcript'）：user_turn 的 addressed 为 true 时先问注入的 judge(text)（1200 毫秒没回答按 'chat'）；
 *   'task' 就不等模型，用用户的原话立刻交给会话，之后模型交来的同一句只回 accepted（./front/early-dispatch.mjs）。
 *   judge 收到 { signal, turnId }：对话结束、或者这一句模型已经自己交出来时中止。
 *   “指给我看”一类、确认期间、“停”不抢跑。
 * 边听边做（构造参数 early，并且档案 dispatch 为 'transcript'；此时代替上面的抢跑）：不等一句话说完。用户一开口就
 *   发 summon，每说完一段就发一次 intent（final false，同一个 turnId，文字从这句话开头给全），说完再发 final true
 *   的整句；不算数了发 retract，像要改口时发 hold，话没说完也能停。什么时候发哪一条由 ./front/clause-dispatch.mjs 决定，这里只管
 *   把它接到外壳、判定、计时和轨迹上。模型一两秒后自己把同一句交来：只应一声，它带来新信息的才照常交（编号另起一个）。
 *   构造参数 ear 给了，还让音频进程开本机听写：它在停顿 0.2 秒后就有字，比模型的转写早一两秒，所以先听到的
 *   部分先交、先停；对错和界面上的字以模型的转写为准。开不了（系统太旧、没有这种语言的模型）就只用转写，对话照常。
 *   说话也跟着变少：结果只说一句短的，短口令（done.quiet）做完不说，用户还在说时不插话、不报进度，步骤攒 1.5 秒才告诉它一次。
 * 停：stop 事件，或者有事在做时用户定稿的那句话本身就是“停”一类（../core/stop-phrases.mjs）：立刻以外壳的名义发
 *   { type:'stop', source:'voice' }，并清掉还没放完的声音。外壳的停止钮、两次 Esc 也让它闭嘴。边听边做时不等定稿，
 *   所以模型一两秒后才到的 stop 多半是同一声“停”，不再停第二次（他可能已经接着交代了别的）。
 * 停嘴：用户说“先别说了”（从原话里认），或者外壳发 quiet_on（点光珠）：清掉正在放的，之后不出声——模型自己开口的不放，
 *   要说的不交给它念，确认的问话也一样；都改成字幕发给外壳，写在气泡里。它照样听、照样做，手上的事一点不受影响。直到用户说“你说吧”、外壳发 quiet_off，或者对话结束；断线重连、换连接都不变。voice 消息带 quiet: true。
 *   反过来，“先别点”只停手：照发 stop，正在说的让它说完。“继续”：会话停着（用户接手、出错、刚停下不到 60 秒）就以外壳的名义发 resume，
 *   停的那一句里会话还没听到的几段跟在后面交。
 * 说出声关着（构造参数 sound 为 false）：对话一开始就停着嘴，扬声器也不开，别的应用的声音不会被压低；档案 capabilities.textOnly 为 true
 *   的，连声音都不要它生成。它随口应的“好”“嗯”不写。他说“可以说话了”、点光珠，扬声器这才打开，管到这次对话结束。
 * 回灌：会话发给外壳的消息按 ./front/feedback.mjs 变成 say 和 note（前缀见 ./front/instructions.mjs）。对话开着时
 *   规划模型的 caption 不再发给外壳；say 说不出去（失败、断线、对话结束时还压着）就把原来的 caption 照发。
 *   要说的话等用户说完、等它说完再说（最多压 8 秒），几条一起说。有事在做、它已经 12 秒没出声时播报一句当前步骤
 *   （“还在做：……”），两次播报至少隔 8 秒；等用户确认时不播。
 * 声音：麦克风帧 → session.appendAudio；agent_audio → audio.play；一句话的声音发完 → audio.end。打断看档案的
 *   capabilities.fullDuplex：回合制的模型，它说话时用户开口、或服务器报 interrupted，就先 audio.clear() 拿到实际放出的
 *   毫秒数，再 session.interrupt({ playedMs })；真全双工的模型，用户开口不清（收不收声由模型自己判断），只有 interrupted
 *   或本机判定要停（“停”、按钮、两次 Esc）才清。没有回声消除且走扬声器时，它说话期间不上送麦克风（gated），
 *   放完再过 300 毫秒恢复；这时外壳的麦克风钮（unmute）当作“我要说话”，打断它。恢复时用户那句已经说了一半，剩下的半句两边都不听
 *   （音频进程报 clipped），这一句作废、交出去的撤回来，给一条字幕请他再说一遍，不念。用户正说着时它要出声，不放声音、只上字幕，
 *   免得把麦克风关在半句话中间。音量转给外壳（voice_level，每秒最多 30 条）。
 *   麦克风开着、收到的却一直全是 0（音频进程报 silent）：给一条字幕请他看看麦克风，不念，一次对话只说一次；对话照常开着，
 *   用户可能是自己按了硬件上的静音。
 *
 * 屏幕上写的和嘴上说的（docs/dev/screen.md）：
 *   写     会话要说的话、结果、做不到的原因，外壳都原样写在屏幕上。嘴上只说一句短的，那一句不上字幕（./front/feedback.mjs 的 written）。
 *          构造参数 alongside 为 false 的没有这一样：长短都由它说
 *   不要   会话在等确认时，他嘴上说的“不要”交给会话，它把卡收起来；“好”不算（./front/refusal.mjs）
 *   照办   “不要”“先别说了”“先别点”没有边听边做也从原话里认，不等模型；“停一下”连定稿都不等。模型晚一两秒把同一声又交来，只应一声
 *
 * 接不上、接不回来：给了构造参数 standIn 的，这一次由那份听写顶上，照下面“只听不说”的来，上一条字幕说是谁、为什么；安静久了、到了时长照样
 *   结束，下一次点开还是先连语音模型。没给、它也开不了（没装听写模型），照原来的原因以 error 结束。
 *
 * 只听不说（档案 capabilities.speaks 为 false，即云端听写和 on-device；docs/dev/screen.md 第 4 节）：没有语音模型。音频进程的本机听写
 *   管他什么时候开口、说完，连接器把听到的整理成一句一句的话：云端听写交出去的字是那一家听的，本机的只先显示着；on-device 全是本机的。
 *   和上面不一样的：
 *   开   startListening() 由主机起来后调一次：外壳 hello 之后自己开始听，外壳重启也接着听；用户自己关掉的不再自己开。麦克风只收不放
 *        （不做回声消除，免得压低别的应用的声音）。不因为安静结束，没有时长上限。听写也开好了才算开着
 *   掉   音频进程退出、麦克风没了、听写坏了：隔 1、2、5 秒重开，之后每 10 秒，直到好为止，外壳看到的是 connecting。重试没有用的
 *        （没有权限；一上来就没有麦克风、没装听写模型、没有音频进程）照常以 error 结束
 *   听   照边听边做一段一段地交，不要 early，也不问 judge：是不是叫它做事由会话那边看着画面判断。只有口头语不交、不显示（./front/filler.mjs）。
 *        没定稿的字也马上给外壳（voice_text），只用来早一点停手，不交。第一次有字时发一次 summon（会话只做准备，状态不变）。
 *        每个停顿都交，没说全的也交；会话在等用户点确认时，“不要”它自己认，说完的一句照样交给它
 *   名字 hint(names) 随时可以给：屏幕上看得见的名字，听写照着写
 *   换耳朵 云端那一家用不了时顶上本机的，换过去、换回来各给一条字幕（source 事件），不悄悄换
 *   说   一句都不说：会话的消息原样给外壳，不回灌、不播报。没有停嘴（“先别说了”和 quiet_on 不起作用），说“再见”也不结束
 *   voice 消息都带 local: true。
 *
 * 屏幕画面（档案 capabilities.vision 为 'screen' 且设置 voiceScreen 打开）：createVoiceSession 带 video 选项（./front/screen.mjs），
 *   接通后按 session.video 启动注入的屏幕画面源（ScreenFeed），session.setVideo 打开，帧转给 session.appendVideo（captureMs 换算到
 *   和麦克风帧同一个起点：语音会话接上的那一刻为 0）。对话结束、外壳发 screen_off、画面源出错或 ended 时关掉；screen_on 再打开。
 *   画面源 paused（正在输密码、名单里的应用在最前面）时外壳的 screen 为 'paused'，这期间的帧一帧也不发。重连之后 requestKeyframe。
 *   画面源开不起来（没有权限、helper 太旧）时对话照常，只是不看屏幕；没有权限的话给一条字幕说清楚（不念，一次对话只说一次）。
 *   外壳 hello 的窗口编号作为 excludeWindowIds，变了就重开画面源。
 *
 * 轨迹（记在 voice.jsonl；不记任何音频内容，用户的话和它的话的文字照记，和打字的意图同一个敏感级别）：
 *   voice.start { profile, instead? }     voice.open { profile, vendor, connector, ms, reconnect?, rotate? }     instead：听写替语音模型顶上的
 *   voice.delegate { id, turnId?, mode, request, text?, accepted, reason?, busy, early?, matched? }
 *                                                   text 是附了原话之后交给会话的那句；early：不等模型、由我们交出去的（边听边做的一句
 *                                                   只在定稿时记一条）；matched：模型交来的这句我们已经交过了，没再交
 *   voice.dispatch { turnId, verdict, ms, timedOut?, aborted?, action }   问过判定的一句最后怎么处理的（判定模块自己另记 voice.judge）：
 *                                                   action 'early'（不等模型，交出去了）、'none'
 *   voice.clause { turnId, n, chars, local, action, verdict?, ms?, timedOut? }   边听边做：又说完了几段之后怎么处理的。n 是说完了几段，
 *                                                   chars 是说完的部分有多长；local：没问判定（本机直接认得出，或者只听不说）；verdict、ms 只在问过时有；
 *                                                   action 'intent'（第一次交）、'update'（交过了，更新）、'final'（交整句）、'none'（判成闲聊）
 *   voice.hold { turnId }    voice.retract { turnId, reason }                    边听边做：让会话先停住手、告诉它这句话不算数
 *   voice.ear { turnId, n, chars, silenceMs, used }   本机听写定稿了第 n 段、有多长、停了多久才定稿；used：它让我们早一步知道了什么
 *                                                   （多听到了字，或者先知道了一段说完了）；turnId 为 null：没人对它说话，过期了
 *   voice.hearing { turnId, via, ms, text: { local, live?, upload? } }   云端听写：一句话最后用的是谁听的（live、upload、local、stop、short、none），
 *                                                   他停下之后多久，各自听成了什么
 *   voice.source { source, why? }                    云端听写：交出去的字换了一家，source 是档案的 provider 或者 'local'。换了就上一条字幕
 *   voice.stop { origin: 'tool'|'phrase'|'delegate', text?, busy, partial?, hands? }     partial：话没说完就停了；hands：只停手，嘴不停
 *   voice.quiet { on, origin: 'phrase'|'delegate'|'shell' }    停嘴、让它说        voice.resume { turnId }   用户说“继续”，让停着的事接着做
 *   voice.stop_echo { origin }                      模型跟着调的 stop 是刚才那声“停”的回声，没再停一次
 *   voice.refuse { text }                            确认卡开着，他嘴上说了“不要”，交给会话了
 *   voice.clipped                                    恢复听的时候用户那句已经说了一半，没有听，请他再说一遍
 *   voice.silent                                     麦克风开着，收到的一直全是 0，请他看看麦克风
 *   voice.reopen { why, n, waitMs }                  只听不说时听不成了，过 waitMs 重开；n 是连着第几次
 *   voice.hush { turnId }                            这一句已经交给会话了，没让它自己应声
 *   voice.say { text, count, forced?, progress? }    voice.note { text }
 *   voice.interrupt { why, itemId, playedMs }        voice.text { role: 'user'|'agent', text }   定稿的一句话
 *   voice.farewell { silent }                        他说了再见，它没结束对话：替它结束（silent：它连道别都没说，也替它说了）
 *   voice.close { reason, code?, ms, live, delegations, reconnects }
 *   voice.error { phase, code?, message?, ... }      voice.usage { usage }     phase 'ear'：本机听写开不了
 *   voice.screen { state: 'on'|'off'|'paused', reason?, width?, height?, frames?, bytes? }   不记画面；关的时候带累计的帧数和字节数
 */

const RUNNING_STATES = new Set(['planning', 'acting'])
/** 我们办过、说过的，模型晚一两秒跟着来的算同一声：这么久之内的。 */
const ECHO_MS = 8000
/** 屏幕上写着全文，它又不会自己挑要紧的说（档案 capabilities.rephrases 为 false）：念这一句。 */
const LOOK_AT_SCREEN_TEXT = '写在屏幕上了，你看一下'
/** 没有编号的协议，同一句的定稿来了两遍：隔这么久之内的不算新的一句。 */
const REPEAT_MS = 1000
/** 写给语音模型看的消息都以这种标记开头；它自己说话不会这样开头，开口就是它在照着念。 */
const ECHO_MARK = /^\s*【后台/

const VOICE_FRONT_DEFAULTS = Object.freeze({
  /** 两边都没出声、会话也没在做事，这么久就结束（档案的 session.idleCloseSeconds 优先）。 */
  idleCloseSeconds: 90,
  /** 单次对话的硬上限（reason 'limit'）。 */
  maxConversationMinutes: 30,
  /** 没有回声消除时：放完再过这么久恢复上送麦克风。 */
  gateReleaseMs: 300,
  /** voice_level 每秒最多几条。 */
  levelsPerSecond: 30,
  /** 意外断开时最多重连几次；连上之后稳定 reconnectStableMs 才补回次数。 */
  maxReconnects: 2,
  reconnectStableMs: 60_000,
  /** 第 n 次重连之前等多久。 */
  reconnectDelaysMs: [250, 1000],
  /** 厂商的单次会话上限到之前这么久开始找空档换连接。 */
  rotateLeadMs: 20_000,
  /** 用户说完之后这么久之内不插话（它多半要先回应用户）。 */
  replyGapMs: 800,
  /** 刚让它说了一句，这么久之内它还没开口，就不等了，接着说下一句。 */
  sayReplyMs: 1500,
  /** 要说的话最多压这么久。 */
  sayHoldMs: 8000,
  /** 有事在做、它这么久没出声，就播报一句当前步骤；0 表示不播。 */
  progressSilenceMs: 12_000,
  /** 两次进度播报至少隔这么久。 */
  progressGapMs: 8000,
  /** 边听边做时，步骤攒这么久才告诉它一次（只给最新的一条）。 */
  stepNoteMs: 1500,
  /** 用户说“再见”（协议里没有 end_conversation 时）之后等它开口道别的时间。 */
  endGraceMs: 2500,
  /** 有 end_conversation 的协议：他道了别，等它自己道别、结束这么久。 */
  farewellMs: 2200,
  /** 等道别放完的上限。 */
  endDrainMs: 6000,
  /** 同一次“停”（函数调用和用户原话各来一次）只发一次。 */
  stopDebounceMs: 1000,
  /** 停下之后会话把那件事留这么久（contract 的 resume），这期间说“继续”就接着做。 */
  resumeWindowMs: 60_000,
  /** 一句话的声音按时长该放完了，音频进程还不报 played：再多等这么久就当放完。 */
  streamGraceMs: 5000,
  /** 它报了“开始说”之后这么久没有任何声音和文字，就不再当它在说话。 */
  speakingStaleMs: 15_000,
  /** 关会话、关麦克风最多等多久（主机退出时）。 */
  closeTimeoutMs: 2000,
  /** 只听不说时，听不成了隔多久重开；最后一个一直用下去。好好听了 reconnectStableMs 之后从头数。 */
  reopenDelaysMs: [1000, 2000, 5000, 10_000],
  /** 只听不说时，等本机听写准备好的上限。 */
  earTimeoutMs: 15_000,
})

// resolve 的 text：accepted 的只给模型看（不出声）；rejected 的有的连接器会念出来（delegating-live 走旁白通道），
// 所以写成给用户听的话，或者干脆不给（确认期间的拒绝另外用 say 说）。
const ACCEPTED_TEXT = '收到，已经交出去了。结果会用【后台·说给用户】的消息告诉你，不要自己编结果。'
const REJECTED_EMPTY_TEXT = '没听清要做什么，再说一遍吧。'
// 边听边做时它交来的往往是已经在做、甚至已经做完的那一句：让它别再开口
const ACCEPTED_EARLY_TEXT = '收到，已经在做了。不用再说话，结果会用【后台·说给用户】的消息告诉你，不要自己编结果。'
const ACCEPTED_DONE_TEXT = '这件事已经做好了，用户看得到。不用再说话。'
const ACCEPTED_STOPPED_TEXT = '已经停下了，不用再说话。'
/** 它把“先别说了”“你说吧”“继续”当成一件事交过来。 */
const ACCEPTED_HEEDED_TEXT = '已经照办了，不用再说话。'
/** 恢复听麦克风的时候，用户那句已经说了一半：上的字幕（contract 音频进程的 clipped）。 */
const CLIPPED_TEXT = '语音不完整，请重说'
/** 麦克风开着，收到的一直全是 0（contract 音频进程的 silent）。 */
const SILENT_TEXT = '未检测到声音，请检查麦克风'
/** 只听不说时麦克风一直打不开。 */
const REOPENING_TEXT = '麦克风不可用，正在重试'
/** 连着几次打不开才说。 */
const REOPENING_AFTER = 3
/** 只听不说时用的本机听写，主机没给就用它：普通话，停顿 0.2 秒算一段。 */
const LISTEN_EAR = { locale: 'zh-CN', endMs: 200 }

const clamp01 = (v) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0)

function ratesOf(profile) {
  const a = profile?.audio ?? {}
  return { inputRate: a.inputRate === 16000 ? 16000 : 24000, outputRate: a.outputRate === 16000 ? 16000 : 24000 }
}

function msOf(bytes, rate) {
  return rate > 0 ? Math.round((bytes / 2 / rate) * 1000) : 0
}

/** 只听不说的档案。 */
const listensOnly = (profile) => profile?.capabilities?.speaks === false

/** 协议给的编号：没有就是 null。 */
function idOf(v) {
  return v != null && v !== '' ? String(v) : null
}

/** 厂商一起发来的几条消息会分几次读到：等已经到了的都读完（事件循环转两圈，不到一毫秒）。 */
async function caughtUp() {
  for (let i = 0; i < 2; i++) await new Promise((resolve) => setImmediate(resolve))
}

/** 立刻调用（不推到下一拍），结果包成 Promise；同步抛错也变成被拒的 Promise。 */
function callNow(fn) {
  try {
    return Promise.resolve(fn())
  } catch (err) {
    return Promise.reject(err)
  }
}

function usageAttrs(p) {
  try {
    const json = JSON.stringify(p ?? {})
    return json.length <= 2000 ? { usage: p ?? {} } : { usage: json.slice(0, 2000), truncated: true }
  } catch {
    return {}
  }
}

export class VoiceFront {
  #port
  #profileId
  #createSession
  #createAudio
  #listProfiles
  #judge
  #early
  #localCommand
  #ear
  #sound
  #alongside
  #language
  #standIn
  /** 用本机听写顶过班：这之后不是听写的对话要跟外壳写明，它记着上一次的。 */
  #stoodIn = false
  /** 屏幕上看得见的名字、装着的应用名，新的在前。 */
  #names = []
  /** 说过“已切换到本机识别”，还没说切换回来：为什么。 */
  #earTrouble = null
  /** 边听边做给用户的话编号用的计数（跨对话共用，见 ./front/clause-dispatch.mjs）。 */
  #turnIds = { conn: 0, made: 0 }
  #screen
  #tracer
  #log
  #now
  #setTimeout
  #clearTimeout
  #opts
  #onMessage = null

  // 只听不说：wanted 是要一直听着（主机叫它开始听、或者用户点了开始，之后没有关掉），shellUp 是外壳连着
  #wanted = false
  #shellUp = false

  /** 胶囊藏着：藏之前在不在听，'live'、'muted'、'off'。没藏着是 null。 */
  #hidden = null
  /** 为了藏起来，正在关麦克风。 */
  #closing = null

  // 外壳
  #helloPid = undefined
  #helloWindowIds = []

  // 会话那边：从它发给外壳的消息里看
  #sessionState = 'idle'
  #pendingConfirm = null
  /** 最近一张确认卡：主按钮上写的动作（“删除”“发送”），什么时候出来的。 */
  #card = { act: '', at: -Infinity }
  #lastFailAt = -Infinity
  #currentStep = null
  /** 上一次停下的时刻：那件事还留着，中间没有交过新的（“继续”接的是它）。 */
  #stoppedAt = -Infinity

  // 对话
  #conv = null
  #convSeq = 0
  #profile = undefined
  #audio = null
  #audioOffs = []
  #audioStatus = null
  #levels

  /**
   * @param {Object} deps
   * @param {Object} deps.port                    原生外壳端口（NativeShellPort 或同形态的假端口）
   * @param {string|null} [deps.profileId]        语音档案；null 时完全透明
   * @param {(profileId:string, options:Object)=>Promise<Object>} [deps.createSession]   host/voice/index.mjs 的 createVoiceSession
   * @param {()=>Object} [deps.createAudio]       建 AudioPort（第一次开始对话时才调）
   * @param {()=>Promise<Object[]>} [deps.listProfiles]   host/voice/index.mjs 的 listVoiceProfiles（取采样率、会话上限）
   * @param {(text:string, opts:Object)=>Promise<'task'|'chat'>} [deps.judge]   这句话是不是要电脑做事（只看文字）；不给时等同于永远
   *                                              'chat'，不抢跑。opts：{ signal, turnId }，边听边做时另有 { partial, context: { previous?, busy } }
   *                                              capabilities.speaks 为 false 的档案（听写）不用给 judge、early、screen：它不问，也不看
   * @param {boolean} [deps.early]                边听边做：用户还在说，说完的分句就交给会话。只在档案 dispatch 为 'transcript' 时启用；
   *                                              别的情况给了也不起作用
   * @param {(text:string)=>boolean} [deps.localCommand]   边听边做时先问它：这一段本机直接认得出（同步），就不用等判定
   * @param {{locale:string, endMs:number}|null} [deps.ear]   边听边做时让音频进程同时开本机听写（contract “音频进程”的 ear）；不给就不开。
   *                                              只听不说的档案一定要听写，不给就用普通话
   * @param {boolean} [deps.sound]                设置 voiceSound：false 时对话一开始就不出声，也不开扬声器，话都写在屏幕上
   * @param {boolean} [deps.alongside]            原文一律写在屏幕上，嘴上只说一句短的，这一句不上字幕。false：长短都由它说，
   *                                              念什么屏幕上写什么
   * @param {string|null} [deps.language]         他说哪种话（zh-CN 这样写）；不给就不告诉语音模型
   * @param {string|null} [deps.standIn]          语音模型接不上、接不回来时，这一次改用的听写档案；不给就以 error 结束
   * @param {'live'|'muted'|'off'|null} [deps.hidden]   起来时胶囊藏着（主机意外没了，重起的这一份）：藏之前在不在听
   * @param {()=>Object} [deps.createScreenFeed]  建屏幕画面源（host/voice/screen-feed.mjs 的 ScreenFeed）；不给时不看屏幕
   * @param {{enabled?:boolean, pauseForApps?:string[]}} [deps.screen]   设置 voiceScreen、voiceScreenPauseApps
   * @param {Object} [deps.tracer]
   * @param {(line:string)=>void} [deps.log]
   * @param {()=>number} [deps.now]
   * @param {Function} [deps.setTimeout]
   * @param {Function} [deps.clearTimeout]
   * @param {Partial<typeof VOICE_FRONT_DEFAULTS>} [deps.options]
   */
  constructor({ port, profileId = null, createSession = null, createAudio = null, listProfiles = null,
    judge = null, early = false, localCommand = null, ear = null, sound = true, alongside = true, language = null, standIn = null, hidden = null, createScreenFeed = null, screen = null, tracer = nullTracer, log = () => {},
    now = Date.now, setTimeout: setT = globalThis.setTimeout, clearTimeout: clearT = globalThis.clearTimeout, options = {} }) {
    if (!port || typeof port.send !== 'function') throw new TypeError('VoiceFront 需要一个外壳端口')
    this.#port = port
    this.#profileId = typeof profileId === 'string' && profileId.trim() ? profileId.trim() : null
    this.#createSession = createSession
    this.#createAudio = createAudio
    this.#listProfiles = listProfiles
    this.#judge = typeof judge === 'function' ? judge : null
    this.#early = early === true
    this.#localCommand = typeof localCommand === 'function' ? localCommand : null
    this.#ear = ear && typeof ear === 'object' ? { ...ear } : null
    this.#sound = sound !== false
    this.#alongside = alongside !== false
    this.#language = language || null
    this.#standIn = standIn || null
    this.#hidden = hidden
    this.#tracer = tracer ?? nullTracer
    this.#log = log ?? (() => {})
    this.#now = now
    this.#setTimeout = (fn, ms) => setT(fn, ms)
    this.#clearTimeout = (h) => clearT(h)
    this.#opts = { ...VOICE_FRONT_DEFAULTS, ...options }
    this.#levels = createRateLimiter({ max: this.#opts.levelsPerSecond, windowMs: 1000, now: this.#now })
    this.#screen = new TalkScreen({
      createFeed: createScreenFeed, ...screen,
      io: {
        talk: () => this.#conv, profileOf: (conv) => (conv ? this.#profileOf(conv) : this.#profile), windowIds: () => this.#helloWindowIds,
        changed: () => this.#sendVoiceState(), note: (conv, text) => this.#note(conv, text), hint: (conv, text) => this.#hintOnce(conv, text),
        now: this.#now, trace: (attrs) => this.#tracer.event('voice.screen', attrs), log: (line) => this.#log(line),
      },
    })
    port.onMessage = (msg) => this.#fromShell(msg)
    port.onExit = (info) => this.#onShellExit(info)
  }

  // ───────────── 外壳端口的形态（ShellHub 用） ─────────────

  set onMessage(fn) { this.#onMessage = fn }
  get degraded() { return Boolean(this.#port.degraded) }
  get alive() { return this.#port.alive }
  get pid() { return this.#port.pid ?? null }
  get sentCounts() { return this.#port.sentCounts }

  /** 配置了语音档案（外壳据此画麦克风钮）。 */
  get available() { return Boolean(this.#profileId) }
  /** 外壳 voice 消息的 state 里的 off、connecting、live（ended 只是发给外壳的一刻）。 */
  get state() { return !this.#conv ? 'off' : this.#conv.live ? 'live' : 'connecting' }
  /** 诊断和测试用。 */
  get voice() {
    const c = this.#conv
    return {
      available: this.available, state: this.state, muted: Boolean(c?.muted), quiet: Boolean(c?.quiet), gated: Boolean(c?.gated),
      reconnecting: Boolean(c?.reconnecting), screen: this.#screen.value, local: this.#local,
    }
  }

  start() {
    // 先把档案读进来：外壳 hello 之后那条 voice 要说清能不能看屏幕
    if (this.available) void this.#loadProfile()
    this.#port.start?.()
    return this
  }

  /** 只听不说的档案（没读进来之前是 false）；语音模型用不了，这次对话改用听写的时候也是。 */
  get #local() { return listensOnly(this.#profile) || Boolean(this.#conv?.local) }

  /**
   * 打开就听（docs/dev/screen.md 第 4 节）：主机起来后调一次。只对只听不说的档案起作用，返回是不是。外壳还没连上就先记着，胶囊藏着的
   * 等叫回来再说：麦克风不能在用户看不见的时候开着。
   * @returns {Promise<boolean>}
   */
  async startListening() {
    if (!this.available) return false
    await this.#loadProfile()
    if (!this.#local) return false
    if (this.#hidden) return true
    this.#wanted = true
    this.#resumeListening()
    return true
  }

  /**
   * 听写照着写的名字：窗口标题、控件和文字、装着的应用名、刚用过的词。随时可以给，给多少都行，会话每看一眼就给一次最好；
   * 用哪几个由连接器按读音挑（./hearing/names.mjs）。只有只听不说的档案用得上。
   * @param {Iterable<string>} names
   */
  hint(names) {
    this.#names = addNames(this.#names, names)
    this.#conv?.session?.hint?.(names)
  }

  #resumeListening() {
    if (!this.#wanted || !this.#local || !this.#shellUp || this.#conv) return
    void this.#start().catch((err) => this.#log(`开始听出错：${describeError(err)}`))
  }

  /** 主机退出：结束对话、关掉音频进程，再关外壳。 */
  async stop(opts) {
    this.#wanted = false
    await this.#end('shutdown', { notify: false })
    await this.#bounded(this.#dropAudio())
    await this.#port.stop?.(opts)
  }

  /** 会话 → 外壳。对话开着时看一眼（回灌）；规划模型的字幕这时不发给外壳。 */
  send(msg) {
    if (msg && typeof msg === 'object' && TO_SHELL_TYPES.includes(msg.type) && this.#observe(msg)) return true
    return this.#port.send(msg)
  }

  // ───────────── 外壳 → 会话 ─────────────

  #fromShell(msg) {
    if (!msg || typeof msg !== 'object') return
    switch (msg.type) {
      case 'hello':
        this.#onHello(msg)
        break
      case 'voice':
        this.#onVoiceAction(msg.action)
        return
      case 'capsule':
        this.#onCapsule(msg.hidden)
        return
      case 'stop': {
        // 停止钮：会话停下，它正在说的话也停下（没有回声消除时这是打断它的办法之一）
        const conv = this.#conv
        if (conv?.live) {
          conv.lastStopAt = this.#now()
          conv.flow?.halted()
          void this.#cutSpeech(conv, 'button')
        }
        break
      }
      default:
        break
    }
    this.#up(msg)
  }

  /** 以外壳的名义交给 ShellHub。 */
  #up(msg) {
    if (msg.type === 'intent') this.#stoppedAt = -Infinity // 有了新的事，会话就不留停下的那件了
    try {
      this.#onMessage?.(msg)
    } catch (err) {
      this.#log(`交给会话出错：${err?.message ?? err}`)
    }
  }

  #toShell(msg) {
    try {
      return this.#port.send(msg)
    } catch (err) {
      this.#log(`发给外壳失败：${err?.message ?? err}`)
      return false
    }
  }

  #onHello(msg) {
    const pid = Number.isInteger(msg.pid) ? msg.pid : null
    const restarted = this.#helloPid !== undefined && this.#helloPid !== null && pid !== null && pid !== this.#helloPid
    this.#helloPid = pid
    this.#shellUp = true
    const ids = Array.isArray(msg.windowIds) ? msg.windowIds.map(String) : []
    const windowsChanged = !sameIds(ids, this.#helloWindowIds)
    this.#helloWindowIds = ids
    // 换了一个外壳进程（重启）：对话已经没有胶囊了，悄悄结束；新外壳从“没开”开始
    if (restarted && this.#conv) void this.#end('shell', { notify: false })
    // 外壳的窗口变了：画面源按新的窗口编号重开（外壳自己的窗口不进画面）
    const conv = this.#conv
    if (windowsChanged && conv && (conv.screen.state === 'on' || conv.screen.state === 'paused')) {
      this.#screen.stop(conv, 'windows', { notify: false })
      void this.#screen.start(conv)
    }
    if (!this.available) return
    const before = this.#screen.value
    this.#sendVoiceState()
    // 档案还没读进来（不知道能不能看屏幕、出不出声）：读完了有变化再报一次
    if (this.#profile === undefined) void this.#loadProfile().then(() => { if (this.#screen.value !== before || this.#local) this.#sendVoiceState() })
    this.#resumeListening()
  }

  #onShellExit() {
    this.#shellUp = false
    // 胶囊不在了：对话立刻结束（麦克风不能在用户看不见的时候开着）。新外壳的 hello 到了再报一次状态。
    if (this.#conv) void this.#end('shell', { notify: false })
  }

  /** 胶囊藏起来了、叫回来了。 */
  #onCapsule(hidden) {
    if (hidden === Boolean(this.#hidden)) return
    if (hidden) {
      const conv = this.#conv
      const listening = conv ? !conv.ending : this.#wanted && this.#local
      this.#hidden = !listening ? 'off' : conv?.muted ? 'muted' : 'live'
      this.#wanted = false
      if (conv) this.#shut(conv)
      return
    }
    const before = this.#hidden
    this.#hidden = null
    if (before === 'off') return
    this.#wanted = true
    void this.#start({ muted: before === 'muted' }).catch((err) => this.#log(`接着听出错：${describeError(err)}`))
  }

  /** 为了藏起来结束对话。关到一半又叫回来的，不报 ended：等它关好，接着开。 */
  #shut(conv) {
    const closing = this.#closing = Promise.all([this.#closing, this.#end('user', { notify: false })]).then(() => this.#dropAudio()).then(() => {
      if (this.#closing !== closing) return // 叫回来又藏了一次：由后一次说
      this.#closing = null
      if (this.#hidden && !this.#conv) this.#sendEnded(conv, 'user')
    })
  }

  #onVoiceAction(action) {
    if (!this.available) {
      this.#toShell({ type: 'voice', available: false, state: 'off' })
      return
    }
    switch (action) {
      case 'start':
        this.#hidden = null // 从菜单里点的开始：胶囊跟着就出来，听不听照这一下的
        this.#wanted = true
        void this.#start().catch((err) => this.#log(`开始对话出错：${describeError(err)}`))
        return
      case 'stop':
        this.#wanted = false
        if (this.#conv) void this.#end('user')
        else this.#sendVoiceState()
        return
      case 'mute':
      case 'unmute':
        this.#setMuted(action === 'mute')
        return
      case 'screen_on':
      case 'screen_off':
        this.#screen.set(action === 'screen_on')
        return
      case 'quiet_on':
      case 'quiet_off':
        this.#setQuiet(action === 'quiet_on', 'shell')
        return
      default:
        return
    }
  }

  #voiceMessage() {
    const conv = this.#conv
    if (!this.available) return { type: 'voice', available: false, state: 'off' }
    const screen = this.#screen.value
    const local = this.#localMark(this.#local)
    if (!conv) return { type: 'voice', available: true, state: 'off', screen, ...local }
    const more = { screen, ...(conv.quiet ? { quiet: true } : {}), ...local }
    if (!conv.live) return { type: 'voice', available: true, state: 'connecting', muted: conv.muted, ...more }
    return { type: 'voice', available: true, state: 'live', muted: conv.muted, gated: conv.gated, ...more }
  }

  #sendVoiceState() {
    if (this.#closing && !this.#conv) return // 麦克风还没关好，不能说已经没在听
    this.#toShell(this.#voiceMessage())
  }

  #sendEnded(conv, reason, error = null) {
    this.#toShell({ type: 'voice', available: true, state: 'ended', reason, ...(error ? { error } : {}), screen: this.#screen.value, ...this.#localMark(conv.local || this.#local) })
  }

  #localMark(local) {
    return local ? { local: true } : this.#stoodIn ? { local: false } : {}
  }

  #setMuted(muted) {
    const conv = this.#conv
    if (!conv) { this.#sendVoiceState(); return }
    if (!muted && conv.gated && !conv.muted) {
      // 暂时不听（没有回声消除、它在说话）时点麦克风钮：用户要说话。打断它，马上恢复上送。
      // 这只是打断它说话，不是停下手上的事：不记成“停”（紧接着说的“停”不能被当成重复的停而丢掉）
      void this.#cutSpeech(conv, 'button')
      this.#ungate(conv)
      this.#sendVoiceState()
      return
    }
    conv.muted = muted
    if (conv.audioStarted) { try { this.#audio?.setMuted(muted) } catch (err) { this.#log(`静音失败：${err?.message ?? err}`) } }
    if (conv.session) { try { conv.session.setMuted(muted) } catch (err) { this.#log(`静音失败：${err?.message ?? err}`) } }
    if (muted && conv.flow) {
      // 话说到一半就静音了：说到一半的不算数。静音之后不会再有“停口”，自己记上，不然有话要说时还以为他在说
      conv.flow.muted()
      if (conv.userSpeaking) this.#onUserSpeech(conv, { phase: 'stop' })
    }
    this.#sendVoiceState()
  }

  /**
   * 停嘴、让它说。只管出不出声：它照样听、照样做，手上的事不动，要说的改成字幕。不自己恢复。
   * @param {'phrase'|'delegate'|'shell'} origin   用户说的（从原话认的、模型交来的），还是在外壳上点的（点的没变也回一条状态，它好对上）
   */
  #setQuiet(on, origin) {
    const conv = this.#conv
    if (this.#local) { // 本来就不出声，没有嘴可停
      if (origin === 'shell') this.#sendVoiceState()
      return
    }
    const changed = Boolean(conv) && conv.quiet !== on
    if (changed) {
      conv.quiet = on
      this.#tracer.event('voice.quiet', { on, origin })
      if (on) this.#hush(conv)
      else if (conv.silent) void this.#openSpeaker(conv)
    }
    if (changed || origin === 'shell') this.#sendVoiceState()
    // 声音清掉了，就不会再有“放完了”：在等它道完别的对话、到点要换的连接，从这儿接着走
    if (changed && on) this.#afterAgentQuiet(conv)
  }

  /** 设置里关了“说出声”，他让它说了：扬声器这才打开；只要了文字的连接换一条带声音的。管到这次对话结束。 */
  async #openSpeaker(conv) {
    conv.silent = false
    if (conv.audioStarted && !await this.#restartAudio(conv, conv.rates)) return
    if (conv.wordsOnly) void this.#rotate(conv)
  }

  /**
   * 从现在起不出声：正在放的清掉，排着没说的改写在气泡里。正在说的那一句字幕接着给，不用告诉服务器它被打断了：
   * 它以为自己说完了，用户也正好看得到整句。
   */
  #hush(conv) {
    for (const [key, s] of conv.streams) {
      if (s.timer != null) this.#clearTimeout(s.timer)
      conv.muffled.add(key)
    }
    if (conv.streams.size && this.#audio) {
      conv.streams.clear()
      this.#noteSilence(conv)
      callNow(() => this.#audio.clear()).catch((err) => this.#log(`清掉声音失败：${err?.message ?? err}`))
    }
    this.#clearTimer(conv, 'sayHold')
    for (const item of conv.sayQueue.splice(0)) this.#showInstead(conv, item)
    // 没有回声消除时它出声期间不听麦克风：不出声了就可以听了，不用等它把字吐完
    this.#scheduleUngate(conv)
  }

  // ───────────── 会话 → 外壳：看一眼 ─────────────

  /** @returns {boolean} true 表示这条消息不发给外壳 */
  #observe(msg) {
    try {
      const prevState = this.#sessionState
      switch (msg.type) {
        case 'state': this.#onSessionState(msg.state, prevState); break
        case 'confirm': this.#pendingConfirm = msg.id ?? true; this.#card = { act: msg.primary ?? '', at: this.#now() }; break
        case 'confirm_clear': if (this.#pendingConfirm === msg.id) this.#pendingConfirm = null; break
        case 'fail': this.#lastFailAt = this.#now(); break
        case 'step': if (typeof msg.title === 'string' && msg.title.trim()) this.#currentStep = msg.title.trim(); break
        default: break
      }
      const conv = this.#conv
      conv?.flow?.session(msg, { wasRunning: RUNNING_STATES.has(prevState), running: this.#busy() })
      if (!conv?.live || conv.ending || conv.local) return false
      const fb = feedbackFor(msg, { prevState, recentFail: this.#now() - this.#lastFailAt < 1000, brief: Boolean(conv.flow), written: this.#alongside })
      if (!fb.say && !fb.note && !fb.hide) return false
      if (!conv.session || conv.reconnecting) {
        // 断线重连期间：原样转发（不能让用户既听不到也看不到），接上之后在前情摘要里补给它
        if (fb.say) this.#remember(conv, '后台', fb.about ?? fb.say)
        return false
      }
      if (fb.note && conv.flow && msg.type === 'step') this.#noteStep(conv, fb.note)
      else if (fb.note) this.#note(conv, fb.note)
      if (fb.say) this.#speak(conv, fb.say, fb.hide ? msg : null, { verbatim: fb.verbatim === true, about: fb.about, onScreen: fb.onScreen === true })
      return Boolean(fb.hide)
    } catch (err) {
      this.#log(`语音前台看外壳消息出错：${err?.message ?? err}`)
      return false
    }
  }

  #onSessionState(state, prev) {
    this.#sessionState = state
    if (state === 'idle' || state === 'stopped') this.#pendingConfirm = null
    if (!RUNNING_STATES.has(state)) this.#currentStep = null
    const conv = this.#conv
    // 停下的那件事会话留 60 秒。手上本来就没有事时的停不算
    const had = RUNNING_STATES.has(prev) || prev === 'yielded' || prev === 'listening'
    if (state === 'stopped' && had) this.#stoppedAt = this.#now()
    if (RUNNING_STATES.has(state)) this.#stoppedAt = -Infinity
    if (!conv?.live || state === prev) return
    if (RUNNING_STATES.has(prev) !== RUNNING_STATES.has(state)) {
      // 开始做事、做完了都算动静：空闲从这时重新算；开始做事时进度播报从这时算
      this.#touch(conv)
      if (RUNNING_STATES.has(state)) { conv.busySince = this.#now(); this.#armProgress(conv) }
    }
    // 不是从语音来的停（两次 Esc、别的客户端）：它正在说的话也停下
    if (state === 'stopped' && this.#now() - conv.lastStopAt > this.#opts.stopDebounceMs) {
      conv.lastStopAt = this.#now()
      conv.flow?.halted()
      void this.#cutSpeech(conv, 'stopped')
    }
  }

  #busy() {
    return RUNNING_STATES.has(this.#sessionState)
  }

  /** 确认卡开着，在等他点。 */
  #confirming() {
    return this.#pendingConfirm !== null
  }

  /** 有停着的事，说“继续”会话就能接着做：用户接手了、出错停下了，或者刚停下不久。 */
  #resumable() {
    return this.#sessionState === 'yielded' || this.#now() - this.#stoppedAt < this.#opts.resumeWindowMs
  }

  // ───────────── 开始和结束 ─────────────

  #newConv() {
    const now = this.#now()
    return {
      seq: ++this.#convSeq, startedAt: now, liveAt: null, live: false,
      abort: new AbortController(), profile: null, rates: null, audioStarted: false,
      session: null, sessionAt: 0, sessionOffs: [],
      reconnecting: false, rotating: false, rotateDue: false, reconnectBudget: this.#opts.maxReconnects, reconnects: 0,
      muted: false, gated: false,
      // 他有一句只听到了开头（我们出声的时候不听）；上次请他再说一遍的时刻
      halfHeard: false, lastAskedAgainAt: -Infinity,
      // 一次对话只说一次的提示，说过了哪几条
      hinted: new Set(),
      // 停嘴；muffled 是声音没放（或者没放完）的那几句：让它说了之后，也不从半截放起。silent 是设置里关了“说出声”，扬声器还没开；
      // wordsOnly 是这条连接只要了文字
      quiet: !this.#sound && !this.#local, silent: !this.#sound && !this.#local, wordsOnly: false, muffled: new Set(),
      userSpeaking: false, lastUserStopAt: -Infinity, userFinals: [], early: [],
      agentGenerating: false, lastAgentAt: -Infinity, lastAgentSoundAt: -Infinity, currentItem: null, autoSeq: 0,
      streams: new Map(), interrupted: new Set(), agentTexts: new Map(), speechDone: new Set(), soundEndedAt: -Infinity,
      sayQueue: [], lastSayAt: -Infinity, awaitingSayReply: false,
      // 屏幕上写着全文、只让它挑一句说的，那一句不上字幕：told 是让它说了、还没开口的几次，met 是它开过口的几句，written 是其中不上字幕的
      told: [], met: new Set(), written: new Set(),
      // 他的一句话已经照原话办过了（“不要”“先别说了”）：模型隔一两秒跟着来的是同一声，见 #echoes
      heeded: null,
      // 它自己正在回应用户的哪一句（见 #onAgentReply）：{ turnId, itemId, at, spoke, hushed }
      reply: null,
      busySince: -Infinity, lastProgressAt: -Infinity,
      lastActivity: now, lastStopAt: -Infinity, lastDelegateAt: -Infinity, ending: null,
      delegations: 0, lastRequest: null, transcript: [], transcriptSeq: 0, chain: Promise.resolve(),
      screen: newScreenState(),
      // 它开口念写给它看的内容的那几句（见 #onAgentText）
      echoed: new Set(),
      // 正在等的 judge（对话结束时一起中止）
      judging: new Set(),
      // 边听边做：逐句的状态机（没有启用时是 null）
      flow: null, stepNote: null,
      // 他说了再见，正等它道别：{ said, at }
      farewell: null,
      // 只听不说：opening 数到第几次开（等的时候又重开了，前一次的结果就不要了），reopens 是连着重开了几次，ear 是听写报的状态、
      // onEar 在等它，wordsOf 是外壳上那行字是哪一句的
      // standsIn：语音模型用不了，这次是替它听的：{ error, why, profile } 是原来的结束原因、说给他听的是哪一种、原来的档案
      local: this.#local, opening: 0, reopens: 0, ear: null, onEar: null, wordsOf: null, standsIn: null,
      timers: {},
    }
  }

  async #start({ muted = false } = {}) {
    if (this.#conv) { this.#sendVoiceState(); return }
    if (this.#port.degraded) return
    const conv = this.#newConv()
    conv.muted = muted
    this.#conv = conv
    this.#sendVoiceState()
    this.#tracer.event('voice.start', { profile: this.#profileId })
    const known = this.#profile !== undefined
    const profile = await this.#loadProfile()
    if (this.#closing) await this.#closing // 上一个音频进程退了再起新的
    if (conv !== this.#conv) return
    conv.profile = profile
    conv.rates = ratesOf(profile)
    conv.local = listensOnly(profile)
    if (conv.local) {
      conv.quiet = conv.silent = false
      if (!known) this.#sendVoiceState()
      return this.#listen(conv)
    }
    if (this.#hearsClauses(conv)) queueMicrotask(() => this.#warmSession(conv)) // 先把麦克风开起来
    let audio
    try {
      audio = this.#ensureAudio()
    } catch (err) {
      this.#tracer.event('voice.error', { phase: 'audio', message: describeError(err) })
      return this.#endWith(conv, 'error', endError('audio'))
    }
    let status
    const { silent } = conv
    try {
      status = await audio.start(this.#audioOptions(conv, conv.rates))
    } catch (err) {
      if (conv !== this.#conv) return
      this.#log(`音频进程开不起来：${describeError(err)}`)
      this.#tracer.event('voice.error', { phase: 'audio', message: describeError(err) })
      return this.#endWith(conv, 'error', endError('audio'))
    }
    if (conv !== this.#conv) {
      // 等麦克风的时候对话已经结束了：麦克风不能留着
      if (!this.#conv) void this.#bounded(callNow(() => audio.stop()))
      return
    }
    conv.audioStarted = true
    this.#audioStatus = status ?? null
    if (status?.mic !== 'ok') {
      this.#tracer.event('voice.error', { phase: 'mic', code: status?.mic ?? null, ...(status?.detail ? { message: String(status.detail).slice(0, 200) } : {}) })
      if (status?.detail) this.#log(`麦克风不能用（${status?.mic}）：${String(status.detail).slice(0, 200)}`)
      // 音频进程自己没起来（例如还没编译，真端口这时报 mic unavailable）：那不是麦克风的问题
      const error = status?.mic !== 'denied' && audio.alive === false ? endError('audio') : micError(status)
      return this.#endWith(conv, 'error', error)
    }
    if (conv.muted) { try { audio.setMuted(true) } catch {} }
    if (silent !== conv.silent && !await this.#restartAudio(conv, conv.rates)) return // 等麦克风的时候他让它说了
    await this.#connect(conv, { first: true })
  }

  // ───────────── 只听不说 ─────────────

  /**
   * 开麦克风（只收不放）和本机听写，都好了才算开着；不连任何服务。开不起来的，重试有用就过一会儿再来（#reopen），没有用的结束，
   * 告诉外壳为什么。替语音模型听的（conv.standsIn），一上来就开不了便不等了：说语音模型为什么用不了。
   */
  async #listen(conv) {
    const startedAt = this.#now()
    const opening = ++conv.opening
    const first = conv.liveAt === null
    const current = () => conv === this.#conv && opening === conv.opening
    const fail = (error) => this.#endWith(conv, 'error', conv.standsIn?.error ?? error)
    const retry = (why) => (first && conv.standsIn ? fail() : this.#reopen(conv, why))
    conv.ear = null
    let audio = null
    let status = null
    try {
      audio = this.#ensureAudio()
      status = await audio.start(this.#audioOptions(conv, conv.rates))
    } catch (err) {
      this.#log(`音频进程开不起来：${describeError(err)}`)
      this.#tracer.event('voice.error', { phase: 'audio', message: describeError(err) })
    }
    if (!current()) {
      // 等麦克风的时候已经关掉了：麦克风不能留着
      if (!this.#conv && audio) void this.#bounded(callNow(() => audio.stop()))
      return
    }
    conv.audioStarted = Boolean(audio)
    this.#audioStatus = status
    if (status && status.mic !== 'ok') {
      this.#tracer.event('voice.error', { phase: 'mic', code: status.mic ?? null, ...(status.detail ? { message: String(status.detail).slice(0, 200) } : {}) })
      if (status.detail) this.#log(`麦克风不能用（${status.mic}）：${String(status.detail).slice(0, 200)}`)
    }
    if (status?.mic === 'denied') return fail(micError(status))
    if (first && (!audio || (status?.mic === 'unavailable' && audio.alive === false))) return fail(endError('audio')) // 没有音频进程
    if (first && status?.mic === 'unavailable') return fail(micError(status))
    if (status?.mic !== 'ok') return retry('mic')
    if (conv.muted) { try { audio.setMuted(true) } catch {} }

    const ear = conv.ear ?? await this.#earReady(conv)
    if (!current()) return
    if (first && ear && ear.state !== 'ok') return fail(earError(ear.detail)) // 这台机器听写不了
    if (ear?.state !== 'ok') return retry('ear')

    let session
    try {
      if (typeof this.#createSession !== 'function') throw Object.assign(new Error('没有会话连接器'), { code: 'VOICE_CONFIG' })
      session = await this.#createSession(conv.profile.id, {
        signal: conv.abort.signal, language: this.#ear?.locale ?? LISTEN_EAR.locale,
        knows: (text) => this.#knowsLocally(text), setTimeout: this.#setTimeout, clearTimeout: this.#clearTimeout,
      })
    } catch (err) {
      if (!current()) return
      this.#log(`建不起来：${describeError(err)}`)
      this.#tracer.event('voice.error', { phase: 'connect', code: err?.code ?? null, message: describeError(err) })
      return fail(connectError(err, conv.profile.session?.errors))
    }
    if (!current()) { void this.#closeSession(session, 'cancelled'); return }
    this.#attach(conv, session)
    if (conv.muted) session.setMuted(true)
    const profile = this.#profileOf(conv)
    this.#tracer.event('voice.open', {
      profile: conv.profile.id, vendor: profile.vendor ?? null, connector: profile.connector ?? null,
      ms: this.#now() - startedAt, ...(first ? {} : { reconnect: conv.reopens }),
    })
    conv.live = true
    conv.liveAt ??= this.#now()
    this.#sendVoiceState()
    if (!conv.standsIn) return
    // 他点开的是一次对话，不是一直听：说一声换了谁，安静久了照样结束
    if (first) this.#armLimit(conv)
    this.#hintOnce(conv, troubleText(conv.standsIn.why, conv.standsIn.profile))
    this.#touch(conv)
    this.#armIdle(conv)
  }

  /**
   * 语音模型接不上、接不回来，error 是为什么。给了 standIn 的，这一次改用那份听写接着听，下一次点开还是先连语音模型；
   * 没给、或者它也开不了（没装听写模型），照原来的原因结束。
   */
  async #giveUp(conv, error, why = error.code) {
    const ear = this.#standIn && !conv.ending ? await this.#findProfile(this.#standIn) : null
    if (conv !== this.#conv) return
    if (!ear) { void this.#end('error', { error }); return }
    const standsIn = { error, why, profile: this.#profileOf(conv) }
    const closed = this.#end('error', { error, notify: false })
    const next = this.#conv = Object.assign(this.#newConv(), { profile: ear, rates: ratesOf(ear), local: true, quiet: false, silent: false, muted: conv.muted, standsIn })
    this.#stoodIn = true
    this.#sendVoiceState()
    this.#tracer.event('voice.start', { profile: ear.id, instead: true })
    await closed // 麦克风要先关掉再开
    if (next === this.#conv) await this.#listen(next)
  }

  /** 等听写报一次状态；一直不报是 null。 */
  #earReady(conv) {
    return new Promise((resolve) => {
      const done = (ear) => { conv.onEar = null; this.#clearTimer(conv, 'ear'); resolve(ear) }
      conv.onEar = done
      conv.timers.ear = this.#timer(() => done(null), this.#opts.earTimeoutMs)
    })
  }

  /** 听不成了：没说完的不算数，关干净，隔一会儿重开。已经在等着重开的不重复算：麦克风没了、进程跟着退出，是一回事。 */
  #reopen(conv, why) {
    if (conv.timers.reopen != null) return
    conv.opening++ // 正在开的那一次作废
    conv.onEar?.(null)
    const session = this.#detach(conv)
    void this.#closeSession(session, 'audio')
    conv.userSpeaking = false
    if (conv.live) { conv.live = false; this.#sendVoiceState() }
    const audio = this.#audio
    if (audio && conv.audioStarted) void this.#bounded(callNow(() => audio.stop()))
    conv.audioStarted = false
    const waits = this.#opts.reopenDelaysMs
    const waitMs = waits[Math.min(conv.reopens++, waits.length - 1)]
    this.#tracer.event('voice.reopen', { why, n: conv.reopens, waitMs })
    if (conv.reopens > REOPENING_AFTER) this.#hintOnce(conv, REOPENING_TEXT)
    conv.timers.reopen = this.#timer(() => { conv.timers.reopen = null; void this.#listen(conv) }, waitMs)
  }

  async #loadProfile() {
    if (this.#profile) return this.#profile
    const found = await this.#findProfile(this.#profileId)
    if (found) this.#profile = found
    return found
  }

  async #findProfile(id) {
    if (typeof this.#listProfiles !== 'function') return null
    try {
      const list = await this.#listProfiles()
      return Array.isArray(list) ? list.find((p) => p?.id === id) ?? null : null
    } catch (err) {
      this.#log(`读不到语音档案：${describeError(err)}`)
      return null
    }
  }

  /**
   * 开音频进程的选项。本机听写只在边听边做时开：别的用法不看它。只听不说时只收不放，听写还要报开口和停下；关了“说出声”的也只收不放，
   * 不做回声消除，别的应用的声音就不会被压低。
   */
  #audioOptions(conv, { inputRate, outputRate }, profile = this.#profileOf(conv)) {
    if (conv.local) return { inputRate, outputRate, frameMs: 20, output: false, ear: { ...LISTEN_EAR, ...this.#ear, speaking: true } }
    return {
      inputRate, outputRate, frameMs: 20, ...(conv.silent ? { output: false } : {}),
      ...(this.#ear && this.#hearsClauses(conv, profile) ? { ear: { ...this.#ear } } : {}),
    }
  }

  /** 对话开着的时候换一种开法重开麦克风和扬声器。开不了就结束对话，返回 false。 */
  async #restartAudio(conv, rates, profile) {
    let status
    try {
      await this.#audio.stop()
      if (conv !== this.#conv) return false
      status = await this.#audio.start(this.#audioOptions(conv, rates, profile))
    } catch (err) {
      this.#log(`重开麦克风失败：${describeError(err)}`)
      void this.#endWith(conv, 'error', endError('audio'))
      return false
    }
    this.#audioStatus = status ?? null
    conv.rates = { inputRate: rates.inputRate, outputRate: rates.outputRate }
    if (conv !== this.#conv) return false
    if (status?.mic !== 'ok') { void this.#endWith(conv, 'error', micError(status)); return false }
    if (conv.muted) { try { this.#audio.setMuted(true) } catch {} }
    return true
  }

  /** 重连、换连接时的说明：原来的说明加一段前情摘要。不重放任何委托。 */
  #resumeInstructions(conv, rotate) {
    const lines = conv.transcript.slice(-8).map((e) => `${e.who}：${e.text}`)
    return resumeInstructions({ lines, working: this.#busy() ? conv.lastRequest : null, rotate, screen: this.#screen.allowed(conv) })
  }

  /**
   * 连语音模型。first：对话的第一次（失败就结束对话）；否则是重连或换连接（失败由调用方决定再试还是结束）。
   * @returns {Promise<boolean>}
   */
  async #connect(conv, { first = false, rotate = false } = {}) {
    const startedAt = this.#now()
    const screen = this.#screen.allowed(conv)
    const instructions = first ? instructionsFor({ screen }) : this.#resumeInstructions(conv, rotate)
    const summarizedSeq = conv.transcriptSeq
    const wordsOnly = conv.silent && this.#profileOf(conv)?.capabilities?.textOnly === true
    let session
    try {
      if (typeof this.#createSession !== 'function') throw Object.assign(new Error('没有会话连接器'), { code: 'VOICE_CONFIG' })
      session = await this.#createSession(this.#profileId, {
        instructions, signal: conv.abort.signal,
        ...(this.#language ? { language: this.#language } : {}),
        ...(wordsOnly ? { textOnly: true } : {}),
        ...(screen ? { video: videoOptions(this.#profileOf(conv)) } : {}),
      })
    } catch (err) {
      if (conv !== this.#conv) return false
      this.#log(`连不上语音模型：${describeError(err)}`)
      this.#tracer.event('voice.error', { phase: first ? 'connect' : 'reconnect', code: err?.code ?? null, ...(err?.reason ? { reason: err.reason } : {}), message: describeError(err) })
      if (first) void this.#giveUp(conv, connectError(err, this.#profileOf(conv)?.session?.errors), err?.lacking)
      return false
    }
    if (conv !== this.#conv || conv.ending) {
      void this.#closeSession(session, 'cancelled')
      return false
    }
    if (first && session.audio && conv.rates
      && (session.audio.inputRate !== conv.rates.inputRate || session.audio.outputRate !== conv.rates.outputRate)) {
      // 连接器给的采样率和开麦时用的不一样（读不到档案时才会这样）：按连接器的重开一次麦克风
      if (!await this.#restartAudio(conv, session.audio, session.profile)) { void this.#closeSession(session, 'audio'); return false }
    }
    conv.wordsOnly = wordsOnly
    this.#attach(conv, session)
    if (conv.muted) { try { session.setMuted(true) } catch {} }
    const profile = session.profile ?? conv.profile ?? {}
    this.#tracer.event('voice.open', {
      profile: this.#profileId, vendor: profile.vendor ?? null, connector: profile.connector ?? null, ms: this.#now() - startedAt,
      ...(first ? {} : rotate ? { rotate: true } : { reconnect: conv.reconnects }),
    })
    if (first) {
      conv.live = true
      conv.liveAt = this.#now()
      this.#touch(conv)
      this.#armIdle(conv)
      this.#armLimit(conv)
      if (this.#busy()) { conv.busySince = this.#now(); this.#armProgress(conv) }
      this.#sendVoiceState()
      if (screen && conv.screen.want) void this.#screen.start(conv)
    } else {
      conv.reconnecting = false
      this.#screen.resume(conv)
      // 连接中途（摘要已经写好之后）到的回灌：补一条只让它知道的消息，它被问到时答得上
      const missed = conv.transcript.filter((e) => e.seq > summarizedSeq && e.who === '后台').map((e) => e.text)
      if (missed.length) this.#note(conv, `接上之前后台说过（已经显示在屏幕上了）：\n${missed.join('\n')}`)
    }
    this.#armRotate(conv)
    if (conv.wordsOnly && !conv.silent) conv.timers.speak = this.#timer(() => void this.#rotate(conv), 0) // 正接着的时候他让它说了
    return true
  }

  #attach(conv, session) {
    conv.session = session
    conv.sessionAt = this.#now()
    conv.sessionOffs = []
    if (this.#hearsClauses(conv)) {
      conv.flow ??= this.#createFlow(conv)
      conv.flow.connected()
    }
    const on = (type, fn) => {
      try {
        const off = session.on(type, (payload) => {
          if (this.#conv !== conv || conv.session !== session) return
          try { fn(payload ?? {}) } catch (err) { this.#log(`处理语音事件 ${type} 出错：${err?.message ?? err}`) }
        })
        if (typeof off === 'function') conv.sessionOffs.push(off)
      } catch (err) {
        this.#log(`订阅语音事件 ${type} 失败：${err?.message ?? err}`)
      }
    }
    on('user_speech', (p) => this.#onUserSpeech(conv, p))
    on('user_text', (p) => this.#onUserText(conv, p))
    on('user_turn', (p) => this.#onUserTurn(conv, p))
    on('agent_reply', (p) => this.#onAgentReply(conv, p))
    on('agent_speech', (p) => this.#onAgentSpeech(conv, p))
    on('agent_audio', (p) => this.#onAgentAudio(conv, p))
    on('agent_text', (p) => this.#onAgentText(conv, p))
    on('interrupted', (p) => { void this.#cutSpeech(conv, 'server', p.itemId) })
    on('delegate', (p) => this.#onDelegate(conv, p))
    on('stop', () => this.#modelStop(conv, 'tool'))
    on('end', () => this.#onEndRequest(conv, 'tool'))
    on('usage', (p) => this.#tracer.event('voice.usage', usageAttrs(p)))
    // 只听不说的才报：漏听了一段；交出去的字换了一家；一句话各自听成了什么
    on('clipped', () => this.#askAgain(conv))
    on('source', (p) => this.#onEarSource(conv, p))
    on('ear', ({ turnId, via, ms, ...text }) => {
      this.#tracer.event('voice.hearing', { turnId, via, ms, text }) // 听到的字都放在 text 下面：轨迹不记话的时候整个去掉
      if (via === 'live' || via === 'upload') this.#onEarSource(conv, { source: this.#profileOf(conv).provider }) // 换过一条会话的，它不知道之前说过什么
    })
    on('error', (p) => this.#onSessionError(conv, session, p))
    on('close', (p) => this.#lost(conv, session, 'close', p))
    if (this.#names.length) session.hint?.(this.#names)
    this.#clearTimer(conv, 'stable')
    conv.timers.stable = this.#timer(() => { conv.timers.stable = null; conv.reconnectBudget = this.#opts.maxReconnects; conv.reopens = 0 }, this.#opts.reconnectStableMs)
  }

  /** 摘下当前的语音会话（不关它），返回它。 */
  #detach(conv) {
    for (const off of conv.sessionOffs) { try { off() } catch {} }
    conv.sessionOffs = []
    const session = conv.session
    conv.session = null
    conv.flow?.dropped() // 没听完的话不算数
    this.#clearTimer(conv, 'stable')
    return session
  }

  #closeSession(session, reason) {
    if (!session) return Promise.resolve()
    return this.#bounded(callNow(() => session.close?.(reason)))
  }

  /** 最多等 closeTimeoutMs；出错不抛。 */
  #bounded(promise) {
    return new Promise((resolve) => {
      const t = this.#timer(resolve, this.#opts.closeTimeoutMs)
      Promise.resolve(promise).catch((err) => this.#log(`收尾出错：${err?.message ?? err}`)).finally(() => { this.#clearTimeout(t); resolve() })
    })
  }

  #endWith(conv, reason, error = null) {
    if (conv !== this.#conv) return Promise.resolve()
    return this.#end(reason, { error })
  }

  /**
   * 结束对话。reason：user、agent、idle、limit、error 发给外壳（ended）；shell、shutdown 只记轨迹。
   * 状态立刻变成 off，之后的收尾（关会话、关麦克风）在返回的 Promise 里。
   */
  async #end(reason, { error = null, notify = true } = {}) {
    const conv = this.#conv
    if (!conv) return
    this.#conv = null
    conv.flow?.close() // 先收回没听完的，再中止判定
    for (const key of Object.keys(conv.timers)) this.#clearTimer(conv, key)
    for (const s of conv.streams.values()) if (s.timer != null) this.#clearTimeout(s.timer)
    try { conv.abort.abort(new Error('对话结束了')) } catch {}
    for (const ctl of [...conv.judging]) { try { ctl.abort(new Error('对话结束了')) } catch {} }
    this.#screen.stop(conv, reason, { notify: false })
    const session = this.#detach(conv)
    // 还压着没说出去的话：原样显示在胶囊上
    for (const item of conv.sayQueue.splice(0)) if (item.fallback) this.#toShell(item.fallback)
    if (notify) this.#sendEnded(conv, reason, error)
    this.#tracer.event('voice.close', {
      reason, ...(error ? { code: error.code } : {}), ms: this.#now() - conv.startedAt, live: conv.live,
      delegations: conv.delegations, reconnects: conv.reconnects,
    })
    const tasks = []
    if (session) tasks.push(this.#closeSession(session, reason))
    if (conv.audioStarted && this.#audio) {
      const audio = this.#audio
      tasks.push(this.#bounded(callNow(() => audio.stop())))
    }
    await Promise.all(tasks)
  }

  // ───────────── 断线和重连 ─────────────

  #onSessionError(conv, session, p) {
    this.#tracer.event('voice.error', { phase: 'session', code: p?.code ?? null, fatal: Boolean(p?.fatal), message: String(p?.message ?? '').slice(0, 300) })
    if (p?.fatal) this.#lost(conv, session, 'error', p)
  }

  /** 语音会话意外没了（close 或 fatal 的 error）。 */
  #lost(conv, session, why, p) {
    if (conv !== this.#conv || conv.session !== session) return
    this.#detach(conv)
    void this.#closeSession(session, 'lost')
    if (conv.ending) { void this.#endWith(conv, 'agent'); return }
    const free = this.#capReached(conv)
    this.#tracer.event('voice.error', { phase: 'drop', why, code: p?.code ?? null, ...(p?.reason ? { reason: String(p.reason).slice(0, 200) } : {}), free })
    void this.#reconnect(conv, { free })
  }

  /** 厂商的单次会话上限（档案 session.maxMinutes）到了没有。 */
  #capReached(conv) {
    const cap = conv.profile?.session?.maxMinutes
    if (!(Number.isFinite(cap) && cap > 0)) return false
    const capMs = cap * 60_000
    return this.#now() - conv.sessionAt >= capMs - Math.min(this.#opts.rotateLeadMs, capMs / 4)
  }

  async #reconnect(conv, { free = false } = {}) {
    conv.reconnecting = true
    conv.agentGenerating = false
    // 压着的话说不出去了：原样显示
    this.#flushSays(conv)
    let attempt = 0
    while (conv === this.#conv && !conv.ending) {
      if (!free) {
        if (conv.reconnectBudget <= 0) {
          void this.#giveUp(conv, endError('dropped'))
          return
        }
        conv.reconnectBudget--
      }
      free = false
      conv.reconnects++
      const delays = this.#opts.reconnectDelaysMs
      const delay = delays.length ? delays[Math.min(attempt, delays.length - 1)] : 0
      attempt++
      if (delay > 0) await this.#sleep(delay)
      if (conv !== this.#conv || conv.ending) return
      if (await this.#connect(conv)) return
    }
  }

  #armRotate(conv) {
    this.#clearTimer(conv, 'rotate')
    this.#clearTimer(conv, 'rotateForce')
    conv.rotateDue = false
    const cap = conv.profile?.session?.maxMinutes
    if (!(Number.isFinite(cap) && cap > 0)) return
    const capMs = cap * 60_000
    const lead = Math.min(this.#opts.rotateLeadMs, capMs / 4)
    conv.timers.rotate = this.#timer(() => {
      conv.timers.rotate = null
      conv.rotateDue = true
      // 到上限之前一定要换：留 1 秒余量
      conv.timers.rotateForce = this.#timer(() => { conv.timers.rotateForce = null; void this.#rotate(conv) }, Math.max(0, lead - 1000))
      this.#maybeRotate(conv)
    }, capMs - lead)
  }

  #maybeRotate(conv) {
    if (!conv.rotateDue || conv.sayQueue.length) return
    const at = this.#quietAt(conv)
    if (at !== null && at <= this.#now()) void this.#rotate(conv)
  }

  /** 换一条连接（厂商的单次会话上限）：不算重连次数，会话照常做事。 */
  async #rotate(conv) {
    if (conv !== this.#conv || conv.rotating || conv.reconnecting || !conv.session || conv.ending) return
    conv.rotating = true
    conv.rotateDue = false
    this.#clearTimer(conv, 'rotateForce')
    const old = this.#detach(conv)
    void this.#closeSession(old, 'rotate')
    conv.reconnecting = true
    const ok = await this.#connect(conv, { rotate: true })
    conv.rotating = false
    if (!ok && conv === this.#conv) void this.#reconnect(conv)
  }

  #remember(conv, who, text) {
    conv.transcript.push({ seq: ++conv.transcriptSeq, who, text: String(text).slice(0, 200) })
    if (conv.transcript.length > 20) conv.transcript.splice(0, conv.transcript.length - 20)
  }

  // ───────────── 空闲 ─────────────

  #touch(conv) {
    conv.lastActivity = this.#now()
  }

  #idleMs(conv) {
    const fromProfile = conv.profile?.session?.idleCloseSeconds
    const s = Number.isFinite(fromProfile) && fromProfile > 0 ? fromProfile : this.#opts.idleCloseSeconds
    return s * 1000
  }

  #armLimit(conv) {
    conv.timers.limit = this.#timer(() => { void this.#endWith(conv, 'limit') }, this.#opts.maxConversationMinutes * 60_000)
  }

  #armIdle(conv, ms = this.#idleMs(conv)) {
    this.#clearTimer(conv, 'idle')
    conv.timers.idle = this.#timer(() => { conv.timers.idle = null; this.#checkIdle(conv) }, ms)
  }

  #checkIdle(conv) {
    if (conv !== this.#conv || !conv.live || conv.ending) return
    const idleMs = this.#idleMs(conv)
    if (this.#busy() || conv.userSpeaking || this.#agentSpeaking(conv) || conv.reconnecting || conv.sayQueue.length) {
      this.#touch(conv)
      this.#armIdle(conv)
      return
    }
    const quietFor = this.#now() - conv.lastActivity
    if (quietFor < idleMs) { this.#armIdle(conv, idleMs - quietFor); return }
    void this.#end('idle')
  }

  // ───────────── 进度播报 ─────────────

  /** 有事在做、它已经 progressSilenceMs 没出声：播报一句当前步骤；两次至少隔 progressGapMs。 */
  #progressDue(conv) {
    // 边听边做时用户说话的那会儿事情已经在做了：从他说完重新算，不能他话音刚落就报进度
    const heard = conv.flow ? Math.max(conv.lastUserStopAt, conv.flow.heardAt) : -Infinity
    const base = Math.max(conv.lastAgentSoundAt, conv.busySince, conv.lastSayAt, heard)
    return Math.max(base + this.#opts.progressSilenceMs, conv.lastProgressAt + this.#opts.progressGapMs)
  }

  #armProgress(conv, minDelayMs = 250) {
    if (!(this.#opts.progressSilenceMs > 0) || conv.local) return
    this.#clearTimer(conv, 'progress')
    if (!this.#busy()) return
    const wait = Math.max(minDelayMs, this.#progressDue(conv) - this.#now())
    conv.timers.progress = this.#timer(() => { conv.timers.progress = null; this.#checkProgress(conv) }, wait)
  }

  #checkProgress(conv) {
    if (conv !== this.#conv || !conv.live || conv.ending || !this.#busy()) return
    const now = this.#now()
    if (now < this.#progressDue(conv)) { this.#armProgress(conv); return }
    // 等用户确认的时候不播“还在做”：那时是在等用户。别的原因（有人在说话、有话要说、还没有步骤）过一秒再看
    const blocked = this.#confirming() || !conv.session || conv.reconnecting || conv.quiet || conv.sayQueue.length > 0
      || conv.userSpeaking || this.#agentSpeaking(conv) || !this.#currentStep
    if (blocked) { this.#armProgress(conv, 1000); return }
    conv.lastProgressAt = now
    this.#speak(conv, progressText(this.#currentStep), null, { progress: true, verbatim: Boolean(conv.flow), onScreen: this.#alongside })
    this.#armProgress(conv)
  }

  // ───────────── 用户说话 ─────────────

  #fullDuplex(conv) {
    return (conv.session?.profile ?? conv.profile)?.capabilities?.fullDuplex === true
  }

  #onUserSpeech(conv, { phase }) {
    this.#touch(conv)
    conv.flow?.speech(phase)
    if (phase === 'start') {
      conv.userSpeaking = true
      conv.told = [] // 它接下来开口的，多半是在应他
      this.#forgetFarewell(conv)
      if (!conv.local) this.#judge?.prepare?.() // 他说完第一段就要问它：趁他说着，先把连接连好
      // 报得晚：他抢在我们出声的那一刻开的口，听到的只有关麦之前那一点点
      if (conv.gated) { conv.halfHeard = true; conv.flow?.clipped() }
      // 排着没说的进度不说了：等他说完，做到的早就不是这一步了
      if (conv.flow) conv.sayQueue = conv.sayQueue.filter((item) => !item.progress)
      // 回合制的模型：它正在说话时用户开口就是打断。真全双工的模型自己判断要不要收声（用户“嗯”一声它不该停）。
      // 它没在说话时什么都不清。
      if (!this.#fullDuplex(conv) && this.#agentSpeaking(conv)) void this.#cutSpeech(conv, 'user')
    } else if (phase === 'stop') {
      conv.userSpeaking = false
      conv.lastUserStopAt = this.#now()
      this.#scheduleFlush(conv, this.#opts.replyGapMs)
    }
  }

  #onUserText(conv, { text, stable, final, turnId, itemId }) {
    if (conv.flow) { this.#onClauseText(conv, { text, stable, final: final === true, turnId: idOf(turnId), itemId: idOf(itemId) }); return }
    const t = String(text ?? '')
    this.#touch(conv)
    this.#toShell({ type: 'voice_text', text: t, final: final === true })
    if (final !== true) {
      // 有的协议停口之后一两秒才给定稿：接管着整台电脑，说到能断定是叫停就停，不等它
      if (this.#busy() && isSureStop(t)) this.#voiceStop(conv, 'phrase', t, { partial: true })
      return
    }
    const said = t.trim()
    if (!said) return
    this.#recordFinal(conv, said, turnId)
    this.#remember(conv, '用户', said)
    this.#tracer.event('voice.text', { role: 'user', text: said.slice(0, 500) })
    if (this.#calledToStop(said)) {
      this.#voiceStop(conv, 'phrase', said)
      return
    }
    if (this.#heed(conv, said, idOf(turnId))?.whole) return
    // 协议里没有 end_conversation（委托走协议自带通道）时，“再见”由这里兜底
    if (this.#profileOf(conv)?.capabilities?.delegation === 'native' && isEndPhrase(said)) this.#onEndRequest(conv, 'phrase')
  }

  /** 手上有事，他整句是在叫停。认得和会话一样宽：“停下来”“行了，停一下”也算。 */
  #calledToStop(said) {
    return this.#busy() && isStopSaid(said)
  }

  /** 边听边做时的用户转写：照样显示、照样记，再交给逐句的状态机（说完的分句由它一段一段地交）。 */
  #onClauseText(conv, { text, stable, final, turnId, itemId }) {
    // 开头的空白两边都去掉：外壳按“这句话的前几个字符”画交出去了多少，voice_text 和 intent 的起点要一样
    let t = String(text ?? '').trimStart()
    this.#touch(conv)
    const turn = conv.flow.open({ turnId, itemId, text: t })
    // 只看他开口的时候手上有没有事：停下之后就没有了，定稿还得照样换；没有事时，这句话自己交出去了也算有事，不能换
    turn.amid ??= conv.flow.engaged
    if (turn.amid) t = stopInstead(t)
    const said = t.trim()
    // 一直开着听：口头语不拿去晃他的眼
    if (!conv.local || conv.wordsOf === turn.id || conv.flow.heeds(t)) {
      conv.wordsOf = turn.id
      this.#toShell({ type: 'voice_text', text: t, final, ...(turnId ? { turnId: turn.id } : {}) })
    }
    if (final && said) {
      this.#recordFinal(conv, said, turnId)
      this.#remember(conv, '用户', said)
      this.#tracer.event('voice.text', { role: 'user', text: said.slice(0, 500) })
      // “再见”先于交出去：正在结束的对话不再交新的事
      if (this.#profileOf(conv)?.capabilities?.delegation === 'native' && isEndPhrase(said)) this.#onEndRequest(conv, 'phrase')
      // “等等”“算了”归它，照停
      if (!isStopSaid(said) && !isCalledOff(said) && this.#heed(conv, said, turnId)?.whole) { conv.flow.obeyed(turn, t); return }
    }
    conv.flow.update(turn, { text: t, final, stable })
  }

  /**
   * 他这句话说的是我们，不是要电脑做的事：当场照办，不等模型转述。两种：确认卡上的“不要”；“先别说了”“可以说话了”
   * “先别点”（边听边做时原话归 ./front/clause-dispatch.mjs，它认得更早）。origin 'delegate' 是转写没听清、模型听懂了交来的。
   * 同一句话会来好几遍（user_text、user_turn、模型交来的），只办一次。
   * @returns {{ whole:boolean }|null}   null 不是；whole：整句就是这个意思，没有别的事要交
   */
  #heed(conv, said, turnId, origin = 'phrase') {
    const h = conv.heeded
    const now = this.#now()
    if (h && (turnId && h.turnId ? turnId === h.turnId : now - h.at < REPEAT_MS && compact(said) === compact(h.text))) return h
    const refused = this.#refuse(conv, said, turnId, origin)
    const ours = !conv.flow || origin === 'delegate'
    const controls = refused ? asides(said) : controlsOf(said) // “不要，别说了”：一句里两件都办
    if (!(ours && this.#control(conv, controls, said, origin)) && !refused) return null
    conv.heeded = {
      at: now, turnId, text: said, whole: !refused || onlyRefuses(said, this.#card.act), hands: Boolean(controls?.includes('hands')), echoed: origin === 'delegate',
    }
    return conv.heeded
  }

  /**
   * 确认卡开着，他嘴上说“不要”：交给会话，它把卡收起来，那一步不做。听写的话本来就都交给它，不用在这里管。
   * 点头不归这里，也不归任何一句话：只认点击和键盘。
   */
  #refuse(conv, said, turnId, origin) {
    const { act, at } = this.#card
    if (conv.local || !this.#confirming() || !refuses(said, act)) return false
    // 看着卡片他说的是“不用确认了，直接删”，模型转述成了“取消”：以他的原话为准。原话里听不出来的，信模型的
    const own = origin === 'delegate' ? this.#originalOf(conv, turnId) : null
    if (own?.at >= at && this.#now() - own.at <= ECHO_MS && wantsIt(own.text, act)) return false
    this.#touch(conv)
    this.#tracer.event('voice.refuse', { text: said.slice(0, 100) })
    this.#up(normalizeShellMessage({ type: 'intent', text: said, final: true, mode: 'act', source: 'voice' }))
    return true
  }

  /** “先别说了”“可以说话了”“先别点”照办（controls 见 controlsOf）。返回有没有。“继续”不在这里：照常交，会话自己认。 */
  #control(conv, controls, text, origin) {
    if (!controls?.length || controls.includes('continue')) return false
    for (const kind of controls) if (kind !== 'hands') this.#setQuiet(kind === 'quiet', origin)
    if (controls.includes('hands')) {
      if (origin === 'delegate') this.#modelStop(conv, origin, text, { hands: true })
      else if (this.#busy()) this.#voiceStop(conv, origin, text, { hands: true })
    }
    return true
  }

  /**
   * 模型晚一两秒把同一句话又交来，或者跟着调一次 stop：刚才照原话办过了（#heed），只应一声。只认一次，那之后他又说了别的也不算。
   */
  #echoes(conv, { turnId = null, request = null } = {}) {
    const h = conv.heeded
    if (!h?.whole || h.echoed || this.#now() - h.at > ECHO_MS) return false
    // 他叫停手的时候手上还没有事，或者停过之后又有了（前一句它这会儿才交来）：它跟着叫的停不是多余的，照停
    if (request === null && h.hands && (conv.lastStopAt < h.at || this.#busy())) return false
    const same = turnId && h.turnId ? turnId === h.turnId
      : !conv.userFinals.some((f) => f.at > h.at && compact(f.text) !== compact(h.text))
        && (request === null || onlyRefuses(request, this.#card.act) || controlsOf(request) !== null)
    h.echoed ||= same
    return same
  }

  /** 用户定稿的话（给委托附原话、给抢跑用）。只留最近几句。 */
  #recordFinal(conv, text, turnId = null) {
    const id = turnId != null && turnId !== '' ? String(turnId) : null
    if (id && conv.userFinals.some((f) => f.turnId === id && f.text === text)) return
    conv.userFinals.push({ text, at: this.#now(), turnId: id })
    if (conv.userFinals.length > 8) conv.userFinals.splice(0, conv.userFinals.length - 8)
  }

  /** 模型转述的是他哪一句。两边都有编号的，只认同一句：有的协议交来的时候这一句还没定稿，最近定稿的是上一句。 */
  #originalOf(conv, turnId) {
    return conv.userFinals.findLast((f) => !turnId || !f.turnId || f.turnId === turnId) ?? null
  }

  #profileOf(conv) {
    return conv.session?.profile ?? conv.profile ?? null
  }

  /**
   * 一句说完了（user_turn）。档案 dispatch 为 'transcript' 时，模型判定是对它说的就先问 judge：
   * 'task' 不等模型，立刻交给会话；'chat' 什么都不做，等模型自己交。
   */
  #onUserTurn(conv, { turnId, text, addressed }) {
    const said = String(text ?? '').trim()
    if (addressed === true && saysGoodbye(said) && !conv.local) this.#onFarewell(conv, said)
    if (conv.flow) {
      this.#touch(conv)
      if (said) this.#recordFinal(conv, said, idOf(turnId))
      conv.flow.turned({ turnId: idOf(turnId), text: said, addressed })
      return
    }
    if (!said) return
    const id = turnId != null && turnId !== '' ? String(turnId) : null
    this.#touch(conv)
    this.#recordFinal(conv, said, id)
    // 没有逐字定稿的协议也要能兜底“停”
    if (this.#calledToStop(said)) { this.#voiceStop(conv, 'phrase', said); return }
    if (this.#heed(conv, said, id)?.whole) return
    if (addressed !== true || conv.ending) return
    if (this.#profileOf(conv)?.dispatch !== 'transcript' || !this.#judge) return
    // 确认期间不抢跑（“好”不算确认）；“指给我看”一类等模型交（它带着 mode）；同一句不抢两次
    if (this.#confirming() || looksLikeGuide(said)) return
    if (id && conv.early.some((e) => e.turnId === id)) return
    const entry = { turnId: id, text: said, at: this.#now(), state: 'judging' }
    conv.early.push(entry)
    if (conv.early.length > 8) conv.early.splice(0, conv.early.length - 8)
    void this.#judgeTurn(conv, entry)
  }

  /**
   * 问 judge 这句话是不是要电脑做事（只给文字，带 { signal, turnId }）；JUDGE_TIMEOUT_MS 没回答、出错、被中止都按 'chat'。
   * 返回 { verdict, ms, timedOut, aborted }。ctl 是调用方的 AbortController：对话结束、这一句模型已经自己交了时由调用方中止。
   * extra：边听边做时多给的 { partial, context }。
   */
  async #askJudge(conv, text, turnId, ctl = new AbortController(), extra = {}) {
    if (!this.#judge) return { verdict: 'chat', ms: 0, timedOut: false, aborted: false }
    const startedAt = this.#now()
    let timer = null
    let timedOut = false
    conv.judging.add(ctl)
    const timeout = new Promise((resolve) => { timer = this.#timer(() => { timedOut = true; ctl.abort(new Error('timeout')); resolve('chat') }, JUDGE_TIMEOUT_MS) })
    const aborted = new Promise((resolve) => { ctl.signal.addEventListener('abort', () => resolve('chat'), { once: true }) })
    let verdict
    try {
      verdict = await Promise.race([callNow(() => this.#judge(text, { signal: ctl.signal, turnId: turnId ?? undefined, ...extra })), timeout, aborted])
    } catch (err) {
      if (!ctl.signal.aborted) this.#log(`判定这句话出错：${describeError(err)}`)
      verdict = 'chat'
    } finally {
      if (timer != null) this.#clearTimeout(timer)
      conv.judging.delete(ctl)
    }
    return { verdict: verdict === 'task' && !ctl.signal.aborted ? 'task' : 'chat', ms: this.#now() - startedAt, timedOut, aborted: ctl.signal.aborted && !timedOut }
  }

  #traceDispatch(turnId, judged, action) {
    this.#tracer.event('voice.dispatch', {
      turnId: turnId ?? null, verdict: judged.verdict, ms: judged.ms,
      ...(judged.timedOut ? { timedOut: true } : {}), ...(judged.aborted ? { aborted: true } : {}), action,
    })
  }

  async #judgeTurn(conv, entry) {
    entry.ctl = new AbortController()
    const judged = await this.#askJudge(conv, entry.text, entry.turnId, entry.ctl)
    const verdict = judged.verdict
    // 等判定的时候模型已经把这句交来了（交来的那句照常交出去了）、或者对话结束了：不再抢跑
    if (entry.state !== 'judging' || conv !== this.#conv || conv.ending) { this.#traceDispatch(entry.turnId, judged, 'none'); return }
    if (verdict !== 'task' || this.#confirming()) { entry.state = 'chat'; this.#traceDispatch(entry.turnId, judged, 'none'); return }
    entry.state = 'dispatched'
    this.#traceDispatch(entry.turnId, judged, 'early')
    conv.delegations++
    conv.lastRequest = entry.text
    conv.lastDelegateAt = this.#now()
    this.#remember(conv, '交给后台', entry.text)
    this.#tracer.event('voice.delegate', { id: null, turnId: entry.turnId, mode: 'act', request: entry.text.slice(0, 500), accepted: true, busy: this.#busy(), early: true })
    this.#forwardDelegation(conv, entry.text, 'act')
  }

  // ───────────── 边听边做 ─────────────

  /** 两样都成立才启用（contract “边听边做”）；别的情况行为和没有它时完全一样。只听不说的一直这样。 */
  #hearsClauses(conv, profile = this.#profileOf(conv)) {
    return conv.local || (this.#early && profile?.dispatch === 'transcript')
  }

  /** 逐句的状态机，和这次对话接上。什么时候该发什么、停什么，规则都在 ./front/clause-dispatch.mjs。 */
  #createFlow(conv) {
    return new ClauseDispatch({
      ids: this.#turnIds,
      io: {
        now: this.#now,
        timer: (fn, ms) => this.#timer(fn, ms),
        clearTimer: (h) => this.#clearTimeout(h),
        enqueue: (fn) => { conv.chain = conv.chain.then(fn).catch((err) => this.#log(`交给会话出错：${err?.message ?? err}`)) },
        summon: () => this.#up({ type: 'summon' }),
        up: (msg) => {
          const m = normalizeShellMessage(msg)
          if (m.type === 'resume') conv.lastDelegateAt = this.#now() // 又做起来了：紧接着的“停”不是重复的
          this.#up(m)
          return m
        },
        toShell: (msg) => this.#toShell(msg),
        judge: (text, { ctl, turnId, ...extra }) => this.#askJudge(conv, text, turnId, ctl, extra),
        local: (text) => this.#knowsLocally(text),
        ...(conv.local ? { worth: (text) => worthHanding(text, { engaged: conv.flow.engaged }) } : {}),
        busy: () => this.#busy(),
        blocked: ({ final = false } = {}) => Boolean(conv.ending) || (this.#confirming() && !(final && conv.local)),
        stop: (text, { partial, hands }) => this.#voiceStop(conv, 'phrase', text, { partial, hands }),
        quiet: (on) => this.#setQuiet(on, 'phrase'),
        hushed: () => conv.quiet,
        resumable: () => this.#resumable(),
        handed: (text, info) => this.#onHanded(conv, text, info),
        sounded: () => (conv.streams.size > 0 ? this.#now() : conv.soundEndedAt),
        trace: (name, attrs) => this.#tracer.event(name, attrs),
      },
    })
  }

  /** 刚点开对话、麦克风和语音模型还在接通：趁这会儿让会话把模型的连接和画面准备好，第一句不用等。手上有事的不用。 */
  #warmSession(conv) {
    if (!this.#port.alive || conv !== this.#conv || conv.ending) return
    if (this.#sessionState !== 'idle' && this.#sessionState !== 'stopped') return
    this.#up({ type: 'summon' })
  }

  /** 这一段本机直接认得出（会话提供，同步）。出错当认不出：再问判定就是了。 */
  #knowsLocally(text) {
    if (!this.#localCommand) return false
    try {
      return this.#localCommand(text) === true
    } catch (err) {
      this.#log(`问本机认不认得出错：${err?.message ?? err}`)
      return false
    }
  }

  /** 用户的一句话交出去一次（还没说完的，说完一段算一次）。一句只算一件，定稿了才记进前情和轨迹。 */
  #onHanded(conv, text, { first, final, turnId }) {
    this.#hushReply(conv)
    conv.lastDelegateAt = this.#now()
    conv.lastRequest = text
    if (first) conv.delegations++
    if (!final) return
    this.#remember(conv, '交给后台', text)
    this.#tracer.event('voice.delegate', { id: null, turnId, mode: 'act', request: text.slice(0, 500), accepted: true, busy: this.#busy(), early: true })
  }

  /**
   * 模型叫停：调了 stop，或者把“停”当成一件事交过来。边听边做时我们听到“停”的原话就已经停过了，这一两秒之后才到的
   * 不再停一次：他可能接着交代了别的（“停，改成郭明”），不能把那件也停掉。
   */
  #modelStop(conv, origin, text = null, { hands = false } = {}) {
    const stopped = conv.flow?.echoesStop()
    if (stopped || (origin === 'tool' && this.#echoes(conv))) {
      this.#touch(conv)
      this.#tracer.event('voice.stop_echo', { origin })
      // 他说的是“别说了”“不要”，手上的事还在做，连接器却已经回它“停下了”
      if (!stopped && this.#busy()) this.#note(conv, stillDoingText(conv.heeded.text))
      return
    }
    this.#voiceStop(conv, origin, text, { hands })
    conv.flow?.halted({ byModel: true })
  }

  // ───────────── 它说话 ─────────────

  /**
   * 一句话的编号（音频进程的 stream）。contract 里事件都带 itemId；万一连接器没给，用当前这一句，
   * 当前这一句已经被打断了就算新的一句（宁可多放几块旧声音，也不能把之后的话全丢掉）。
   */
  #streamId(conv, itemId) {
    if (itemId != null && itemId !== '') return String(itemId)
    if (!conv.currentItem || conv.interrupted.has(conv.currentItem)) conv.currentItem = `auto_${++conv.autoSeq}`
    return conv.currentItem
  }

  /** 它在说话。停嘴的时候它还在往外吐字也算：换连接、收尾要等它说完。 */
  #agentSpeaking(conv) {
    if (conv.streams.size > 0) return true
    return conv.agentGenerating && this.#now() - conv.lastAgentAt < this.#opts.speakingStaleMs
  }

  /** 它的这一句用户听得到（停嘴期间开口的，让它说了之后也不半截放起来）。 */
  #audible(conv, stream) {
    return !conv.quiet && !conv.muffled.has(stream)
  }

  /** 它新开口的一句。是我们刚让它说的、屏幕上已经写着全文的，就不上字幕：短的一句会把全文顶掉。 */
  #meet(conv, stream) {
    if (conv.met.has(stream)) return
    conv.met.add(stream)
    if (conv.reply?.itemId === stream) return // 它在应用户的话
    const [told, ...rest] = conv.told.filter((x) => this.#now() - x.at <= ECHO_MS)
    conv.told = rest
    if (told?.onScreen) conv.written.add(stream)
  }

  /** 它说的话上字幕。设置里关了“说出声”的，随口应的“好”“嗯”不写：写出来的都该是要看的。 */
  #caption(conv, stream, text, final) {
    const aloud = this.#audible(conv, stream)
    if (conv.written.has(stream) || (!aloud && !this.#sound && justNods(text))) return
    this.#toShell({ type: 'caption', text, final, ...(aloud ? { spoken: true } : {}) })
  }

  /**
   * 它要自己回应用户的一句话，还没出声。这一句已经交给会话的，就不让它开口：“好，我看一下”要念一两秒，结果只能排在后面，
   * 而它多半 1 秒之内就做完了（MOSS-Live 实测：结果 1.4 秒就有，念出来要到 2.6 到 3.3 秒）。
   */
  #onAgentReply(conv, { turnId, itemId, withdrawn = false }) {
    if (!turnId || itemId == null || itemId === '') return
    if (withdrawn) {
      if (conv.reply?.itemId === String(itemId)) { conv.reply.hushed = true; this.#flushSays(conv) }
      if (conv.farewell) this.#bidFarewell(conv)
      return
    }
    conv.reply = { turnId, itemId: String(itemId), at: this.#now(), spoke: false, hushed: false }
    this.#hushReply(conv)
  }

  /**
   * 不让它回应这一句：还没出声的一个字都不放。已经出了声的（判定慢了，它先应了一声）返回 false，让它先说着，
   * 等有话要说了再掐（#cutReply）：光剩半个“好”比说完更难听。
   * 看得见画面的会话除外：屏幕上的问题它自己能答，图表、照片只有它答得了。
   */
  #hushReply(conv) {
    const r = conv.reply
    if (!this.#needless(conv, r) || r.spoke) return false
    r.hushed = true
    conv.interrupted.add(r.itemId)
    this.#tracer.event('voice.hush', { turnId: r.turnId })
    try { conv.session?.interrupt({ itemId: r.itemId }) } catch (err) { this.#log(`interrupt 失败：${err?.message ?? err}`) }
    this.#answered(conv, conv.flow.covers(r.turnId))
    this.#flushSays(conv)
    return true
  }

  /**
   * 没让它应的那一声，在它的历史里补上。不补的话，在它看来这一句还没人办，下一次轮到它开口会先把它补交一遍
   * （真 MOSS 上问它天气冷不冷，它一声不吭，把前两句各交了一遍）。
   */
  #answered(conv, said) {
    const session = conv.session
    if (typeof session?.answered !== 'function') { this.#note(conv, handledText(said)); return }
    try { session.answered({ text: answeredText(said) }) } catch (err) { this.#log(`answered 失败：${err?.message ?? err}`) }
  }

  #needless(conv, r) {
    return Boolean(r && !conv.interrupted.has(r.itemId) && conv.flow?.covers(r.turnId) && conv.screen.state !== 'on')
  }

  /** 结果来了，它还在念那句客套话：掐掉，念结果。 */
  #cutReply(conv) {
    const r = conv.reply
    if (conv.userSpeaking || !this.#needless(conv, r) || r.itemId !== conv.currentItem) return false
    void this.#cutSpeech(conv, 'result', r.itemId).then(() => {
      if (conv === this.#conv && this.#fullDuplex(conv)) { try { conv.session?.interrupt({ itemId: r.itemId }) } catch {} }
    })
    return true
  }

  #onAgentSpeech(conv, { phase, itemId }) {
    // 没有 itemId 的“开始说”一定是新的一句
    const stream = phase === 'start' && (itemId == null || itemId === '') ? (conv.currentItem = `auto_${++conv.autoSeq}`) : this.#streamId(conv, itemId)
    if (conv.interrupted.has(stream)) return
    const now = this.#now()
    this.#touch(conv)
    this.#meet(conv, stream)
    conv.lastAgentAt = now
    if (conv.reply?.itemId === stream) conv.reply.spoke = true
    if (phase === 'start') {
      conv.agentGenerating = true
      conv.awaitingSayReply = false
      conv.lastAgentSoundAt = now
      if (itemId != null && itemId !== '') conv.currentItem = String(itemId)
    } else if (phase === 'stop') {
      conv.agentGenerating = false
      conv.speechDone.add(stream)
      this.#endStream(conv, stream)
      this.#afterAgentQuiet(conv)
    }
  }

  /** 一句话的声音发完了：告诉音频进程（放完之后它回 played，done 为 true）。 */
  #endStream(conv, stream) {
    const s = conv.streams.get(stream)
    if (!s || s.ended) return
    s.ended = true
    try { this.#audio?.end(stream) } catch (err) { this.#log(`audio.end 失败：${err?.message ?? err}`) }
    this.#armStreamExpiry(conv, stream)
  }

  #onAgentAudio(conv, { pcm, itemId }) {
    if (!pcm || !pcm.length) return
    const stream = this.#streamId(conv, itemId)
    if (conv.interrupted.has(stream)) return
    const now = this.#now()
    this.#meet(conv, stream)
    conv.lastAgentAt = now
    conv.lastActivity = now
    conv.awaitingSayReply = false
    let s = conv.streams.get(stream)
    // 没有回声消除时一出声就得关麦：他正说着，就让他说完，这句只上字幕
    if (!this.#audible(conv, stream) || (!s && conv.userSpeaking && this.#needGate(conv))) {
      conv.muffled.add(stream)
      conv.currentItem = stream
      return
    }
    conv.lastAgentSoundAt = now
    if (!s) {
      // 上一句没报“说完”就开始了新的一句：上一句的声音也发完了
      for (const [key, other] of conv.streams) if (key !== stream && !other.ended) this.#endStream(conv, key)
      s = { bytes: 0, ended: false, timer: null, startedAt: now }
      conv.streams.set(stream, s)
      conv.currentItem = stream
      // 没有回声消除、声音从扬声器出来：它说话期间不上送麦克风
      if (this.#needGate(conv)) this.#gate(conv)
    }
    s.bytes += pcm.length
    try { this.#audio?.play(stream, pcm) } catch (err) { this.#log(`播放失败：${err?.message ?? err}`) }
    // “说完”先到、声音后到（个别协议的事件顺序）：这一句也已经发完了
    if (conv.speechDone.has(stream)) this.#endStream(conv, stream)
    else this.#armStreamExpiry(conv, stream)
  }

  #onAgentText(conv, { text, final, itemId }) {
    const stream = this.#streamId(conv, itemId)
    if (conv.interrupted.has(stream)) return
    const t = String(text ?? '')
    this.#meet(conv, stream)
    conv.lastAgentAt = this.#now()
    this.#touch(conv)
    if (!t && final !== true) return
    // 它在念我们写给它看的后台消息（实测有过）：这句话不上字幕，声音马上掐掉，并让服务器停下这次回应
    if (ECHO_MARK.test(t)) {
      if (!conv.echoed.has(stream)) {
        conv.echoed.add(stream)
        this.#tracer.event('voice.echo', { itemId: itemId ?? null })
        this.#log('它开始念写给它看的内容，已经掐掉')
        void this.#cutSpeech(conv, 'echo', stream).then(() => {
          // 真全双工的模型 #cutSpeech 不通知服务器：这里要它停下这次回应
          if (conv === this.#conv && this.#fullDuplex(conv)) { try { conv.session?.interrupt({ itemId: stream }) } catch {} }
        })
      }
      return
    }
    this.#caption(conv, stream, t, final === true)
    if (final === true) {
      conv.agentTexts.delete(stream)
      const said = t.trim()
      if (said) {
        this.#remember(conv, '你', said)
        this.#tracer.event('voice.text', { role: 'agent', text: said.slice(0, 500) })
      }
    } else {
      conv.agentTexts.set(stream, t)
    }
  }

  /** 一句话的声音按时长早该放完了，音频进程还不报：当放完。 */
  #armStreamExpiry(conv, stream) {
    const s = conv.streams.get(stream)
    if (!s) return
    if (s.timer != null) this.#clearTimeout(s.timer)
    const rate = conv.rates?.outputRate ?? 24000
    const due = s.startedAt + msOf(s.bytes, rate) + this.#opts.streamGraceMs - this.#now()
    s.timer = this.#timer(() => { s.timer = null; this.#onPlayed({ stream }) }, due)
  }

  #onPlayed({ stream }) {
    const conv = this.#conv
    if (!conv) return
    const key = String(stream)
    const s = conv.streams.get(key)
    if (!s) return
    if (s.timer != null) this.#clearTimeout(s.timer)
    conv.streams.delete(key)
    this.#noteSilence(conv)
    this.#touch(conv)
    this.#afterAgentQuiet(conv)
  }

  /** 我们的声音停下的时刻：这之后一小会儿之内，本机听写听到的还可能是它的尾音。 */
  #noteSilence(conv) {
    if (conv.streams.size === 0) conv.soundEndedAt = this.#now()
  }

  /** 它说完了（或被清掉了）：恢复上送、把压着的话说出去、到点的换连接、等着结束的结束。 */
  #afterAgentQuiet(conv) {
    if (conv !== this.#conv || this.#agentSpeaking(conv)) return
    if (conv.gated) this.#scheduleUngate(conv)
    if (conv.ending) { this.#maybeFinishEnding(conv); return }
    this.#flushSays(conv)
    this.#maybeRotate(conv)
  }

  /**
   * 让它正在说的话停下：先清掉没放完的声音（拿到实际放出的毫秒数），回合制的模型再告诉服务器停在了哪儿。
   * 它没在说话时什么都不做。同一句话只处理一次。
   */
  async #cutSpeech(conv, why, itemId = null) {
    if (conv !== this.#conv || !this.#agentSpeaking(conv)) return
    const item = itemId != null && itemId !== '' ? String(itemId) : conv.currentItem
    if (item && conv.interrupted.has(item)) return
    if (item) conv.interrupted.add(item)
    conv.agentGenerating = false
    // 外壳上这句字幕定稿（念到一半被打断的，就停在最后一版）
    const lastText = item ? conv.agentTexts.get(item) : null
    if (item) conv.agentTexts.delete(item)
    if (lastText) this.#caption(conv, item, lastText, true)
    const cleared = [...conv.streams.keys()]
    const queuedMs = item && conv.streams.has(item) ? msOf(conv.streams.get(item).bytes, conv.rates?.outputRate ?? 24000) : 0
    let played = null
    if (cleared.length && this.#audio) {
      try { played = await this.#audio.clear() } catch (err) { this.#log(`清掉声音失败：${err?.message ?? err}`) }
    }
    for (const key of cleared) {
      const s = conv.streams.get(key)
      if (s?.timer != null) this.#clearTimeout(s.timer)
      conv.streams.delete(key)
    }
    if (cleared.length) this.#noteSilence(conv)
    // 没在放（clear 回 null）说明已经全放完了
    const playedMs = played && Number.isFinite(played.ms) ? played.ms : queuedMs
    // 回合制的模型要告诉服务器停在了哪儿（截断它记下的这一句）；真全双工的模型自己管收不收声，只清本机的声音
    const tellServer = !this.#fullDuplex(conv)
    if (tellServer && conv === this.#conv && conv.session) {
      try { conv.session.interrupt({ playedMs, ...(item ? { itemId: item } : {}) }) } catch (err) { this.#log(`interrupt 失败：${err?.message ?? err}`) }
    }
    this.#tracer.event('voice.interrupt', { why, itemId: item ?? null, playedMs, ...(tellServer ? {} : { duplex: true }) })
    this.#afterAgentQuiet(conv)
  }

  // ───────────── 没有回声消除时暂时不听 ─────────────

  #needGate(conv) {
    const st = this.#audioStatus
    if (!st || st.aec !== false) return false
    if ((conv?.session?.profile ?? conv?.profile)?.capabilities?.serverAec) return false
    return st.route === 'speaker' || st.route === 'unknown' || st.route == null
  }

  #gate(conv) {
    this.#clearTimer(conv, 'ungate')
    if (conv.gated) return
    conv.gated = true
    try { this.#audio?.setGated(true) } catch {}
    this.#sendVoiceState()
  }

  #scheduleUngate(conv) {
    if (!conv.gated || conv.timers.ungate) return
    conv.timers.ungate = this.#timer(() => {
      conv.timers.ungate = null
      if (conv === this.#conv && (conv.quiet ? conv.streams.size === 0 : !this.#agentSpeaking(conv))) this.#ungate(conv)
    }, this.#opts.gateReleaseMs)
  }

  #ungate(conv) {
    this.#clearTimer(conv, 'ungate')
    if (!conv.gated) return
    conv.gated = false
    try { this.#audio?.setGated(false) } catch {}
    if (conv === this.#conv) this.#sendVoiceState()
    if (conv.halfHeard) this.#askAgain(conv)
  }

  /** 没听全：上一条字幕请他再说一遍，不念（念出来又要关麦）。刚提示过的不再提示。 */
  #askAgain(conv) {
    conv.halfHeard = false
    if (conv !== this.#conv || !conv.live || conv.muted || conv.ending) return
    this.#tracer.event('voice.clipped')
    if (this.#now() - conv.lastAskedAgainAt < 1000) return
    conv.lastAskedAgainAt = this.#now()
    this.#toShell({ type: 'caption', text: CLIPPED_TEXT, final: true, spoken: false })
  }

  #onEarSource(conv, { source, why = 'unreachable' }) {
    const trouble = source === 'local' ? why : null
    if (trouble === this.#earTrouble) return // 音频进程重启、重连之后还是老样子
    this.#earTrouble = trouble
    this.#tracer.event('voice.source', { source, ...(trouble ? { why } : {}) })
    const profile = this.#profileOf(conv)
    this.#log(trouble ? `听写换成本机的（${why}）` : `听写换回 ${profile.session?.name ?? profile.id}`)
    this.#toShell({ type: 'caption', text: trouble ? troubleText(why, profile) : earBackText(profile), final: true, spoken: false })
  }

  /** 麦克风、屏幕用不了时告诉用户一声：只上字幕，不念，也不告诉语音模型（它会接着念出来）。一次对话里同一条只说一次。返回这次说了没有。 */
  #hintOnce(conv, text) {
    if (conv !== this.#conv || conv.ending || conv.hinted.has(text)) return false
    conv.hinted.add(text)
    this.#toShell({ type: 'caption', text, final: true, spoken: false })
    return true
  }

  // ───────────── 委托、停、结束 ─────────────

  #onDelegate(conv, p) {
    const session = conv.session
    const id = p.id ?? null
    const request = String(p.request ?? '').trim()
    const mode = p.mode === 'guide' ? 'guide' : 'act'
    this.#touch(conv)
    const resolve = (result) => {
      try { session.resolve(id, result) } catch (err) { this.#log(`回应委托失败：${err?.message ?? err}`) }
    }
    const turnId = p.turnId != null && p.turnId !== '' ? String(p.turnId) : null
    const now = this.#now()
    if (!request) {
      resolve({ status: 'rejected', text: REJECTED_EMPTY_TEXT })
      this.#tracer.event('voice.delegate', { id, mode, request: '', accepted: false, reason: 'empty', busy: this.#busy() })
      return
    }
    if (this.#echoes(conv, { turnId, request })) {
      resolve({ status: 'accepted', text: ACCEPTED_HEEDED_TEXT })
      this.#tracer.event('voice.delegate', { id, turnId, mode, request: request.slice(0, 500), accepted: true, busy: this.#busy(), matched: turnId ?? true })
      return
    }
    // 边听边做：这一句多半已经由我们交出去了，先看是不是它。放在确认之前：做得快，它交来时常常已经在等确认了，
    // 那不是“说好当确认”，不用再提醒一遍
    if (conv.flow) {
      if (isStopSaid(request)) {
        resolve({ status: 'accepted', text: ACCEPTED_STOPPED_TEXT })
        // 手上没有事就没有什么可停的，也不能当成一件事交过去
        if (this.#busy() || conv.flow.engaged) this.#modelStop(conv, 'delegate', request)
        return
      }
      const mine = conv.flow.claim({ turnId, request, mode })
      if (mine) {
        const text = mine.heeded ? ACCEPTED_HEEDED_TEXT : mine.dead ? ACCEPTED_STOPPED_TEXT : mine.done ? ACCEPTED_DONE_TEXT : ACCEPTED_EARLY_TEXT
        resolve({ status: 'accepted', text })
        this.#tracer.event('voice.delegate', { id, turnId, mode, request: request.slice(0, 500), accepted: true, busy: this.#busy(), matched: mine.id ?? true })
        return
      }
    }
    // 对不上哪一句（多半是转写听岔了，它听对了）：“别说话了”“先别点”、确认卡上的“不要”照办，不能当成一件事去做
    const heeded = this.#heed(conv, request, turnId, 'delegate')
    if (heeded?.whole) {
      resolve({ status: 'accepted', text: ACCEPTED_HEEDED_TEXT })
      return
    }
    if (!heeded && this.#confirming()) {
      // 确认只认外壳的 confirm_result：说“好”不算（别人的声音、视频里的声音都可能说“好”）。
      // 拒绝不带文字（有的连接器会把拒绝的文字念出来），要说的话用 say 说一遍
      resolve({ status: 'rejected' })
      this.#speak(conv, CONFIRM_ON_SCREEN_TEXT, null, { verbatim: true })
      this.#tracer.event('voice.delegate', { id, mode, request: request.slice(0, 500), accepted: false, reason: 'confirming', busy: this.#busy() })
      return
    }
    if (this.#calledToStop(request)) {
      // 它把“停”当成了一件事交过来：照停
      resolve({ status: 'accepted', text: '已经停下了。' })
      this.#voiceStop(conv, 'delegate', request)
      return
    }
    // 抢跑：这一句已经交出去了，只回 accepted；还在等判定的那一句作废（交来的这句照常交出去）
    const early = matchEarly(conv.early, { turnId, request, now })
    if (early) {
      early.state = 'matched'
      resolve({ status: 'accepted', text: ACCEPTED_TEXT })
      this.#tracer.event('voice.delegate', { id, turnId, mode, request: request.slice(0, 500), accepted: true, busy: this.#busy(), matched: early.turnId ?? true })
      return
    }
    for (const e of conv.early) {
      if (e.state === 'judging' && (turnId ? e.turnId === turnId || e.turnId == null : true)) {
        e.state = 'superseded'
        try { e.ctl?.abort(new Error('delegated')) } catch {}
      }
    }
    resolve({ status: 'accepted', text: ACCEPTED_TEXT })
    const text = intentText(request, this.#originalOf(conv, turnId), now)
    conv.delegations++
    conv.lastRequest = request
    conv.lastDelegateAt = this.#now()
    this.#remember(conv, '交给后台', request)
    this.#tracer.event('voice.delegate', { id, mode, request: request.slice(0, 500), ...(text !== request ? { text: text.slice(0, 700) } : {}), accepted: true, busy: this.#busy() })
    // 边听边做时它交来的事也带编号，另起一个：文字是它改写过的，和用户那句的对不上
    const own = conv.flow && mode === 'act' ? conv.flow.makeId() : null
    conv.flow?.handedByModel(request)
    this.#forwardDelegation(conv, text, mode, request, own) // 已经回了 accepted，对话中途结束了也照样交
  }

  /**
   * 以外壳的名义发 summon 和 intent，一句一句按顺序；回显给外壳的只是模型整理出的那一句（不带“（原话：……）”）。
   * 和这件事一起到的（它上一句、他这一句的定稿）先给外壳，再发这两条。
   */
  #forwardDelegation(conv, text, mode, echo = text, turnId = null) {
    const rest = caughtUp()
    conv.chain = conv.chain.then(() => rest).then(() => {
      this.#up({ type: 'summon' })
      this.#up(normalizeShellMessage({ type: 'intent', text, final: true, mode, source: 'voice', ...(turnId ? { turnId } : {}) }))
      this.#toShell({ type: 'voice_intent', text: echo, mode })
    }).catch((err) => this.#log(`交给会话出错：${err?.message ?? err}`))
  }

  /**
   * 停：立刻以外壳的名义发 stop（不等模型），再清掉还没放完的声音。
   * 同一次“停”常来两遍（用户原话一遍、模型的 stop 一遍）：stopDebounceMs 之内、中间没有交过新的事，只发一次。
   * hands：只停手（“先别点”），正在说的让它说完。
   */
  #voiceStop(conv, origin, text = null, { partial = false, hands = false } = {}) {
    const now = this.#now()
    if (now - conv.lastStopAt < this.#opts.stopDebounceMs && conv.lastDelegateAt < conv.lastStopAt) return
    conv.lastStopAt = now
    this.#touch(conv)
    const busy = this.#busy()
    this.#up(normalizeShellMessage({ type: 'stop', source: 'voice' }))
    this.#tracer.event('voice.stop', { origin, ...(text ? { text: text.slice(0, 100) } : {}), busy, ...(partial ? { partial: true } : {}), ...(hands ? { hands: true } : {}) })
    if (!hands) void this.#cutSpeech(conv, 'stop')
  }

  /** 聊完了：等它把道别说完再结束（最多等 endDrainMs）；这期间不再上送麦克风。 */
  #onEndRequest(conv, origin) {
    if (conv.ending) return
    const now = this.#now()
    conv.ending = { origin, graceUntil: origin === 'phrase' ? now + this.#opts.endGraceMs : now }
    for (const item of conv.sayQueue.splice(0)) if (item.fallback) this.#toShell(item.fallback)
    conv.timers.endDrain = this.#timer(() => { conv.timers.endDrain = null; void this.#endWith(conv, 'agent') },
      (origin === 'phrase' ? this.#opts.endGraceMs : 0) + this.#opts.endDrainMs)
    this.#maybeFinishEnding(conv)
  }

  /**
   * 他对它说了再见，它该道个别、调 end_conversation。真 MOSS 上五次里有三次，服务器在它出声之前就把这次回应撤了：没道别，
   * 也没结束，麦克风一直开着。等一会儿没动静就替它道别、结束。他又开口了就不算。
   */
  #onFarewell(conv, said) {
    if (conv.ending) return
    this.#clearTimer(conv, 'farewell')
    conv.farewell = { said, at: this.#now() }
    conv.timers.farewell = this.#timer(() => { conv.timers.farewell = null; this.#bidFarewell(conv) }, this.#opts.farewellMs)
  }

  #bidFarewell(conv) {
    const { said, at } = conv.farewell
    this.#forgetFarewell(conv)
    if (conv !== this.#conv || conv.ending) return
    const silent = conv.lastAgentAt < at
    this.#tracer.event('voice.farewell', { silent })
    if (silent && !conv.quiet) this.#speak(conv, farewellText(said), null, { verbatim: true })
    this.#onEndRequest(conv, silent && !conv.quiet ? 'phrase' : 'tool') // 'phrase'：给它时间把这一句说出来
  }

  #forgetFarewell(conv) {
    conv.farewell = null
    this.#clearTimer(conv, 'farewell')
  }

  #maybeFinishEnding(conv) {
    if (!conv.ending || conv !== this.#conv || this.#agentSpeaking(conv)) return
    const wait = conv.ending.graceUntil - this.#now()
    if (wait > 0) {
      if (!conv.timers.endGrace) conv.timers.endGrace = this.#timer(() => { conv.timers.endGrace = null; this.#maybeFinishEnding(conv) }, wait)
      return
    }
    void this.#endWith(conv, 'agent')
  }

  // ───────────── 回灌：说给用户、只让它知道 ─────────────

  #note(conv, text) {
    const session = conv.session
    const full = noteText(text)
    if (!session || conv.reconnecting || !full) return
    this.#tracer.event('voice.note', { text: String(text).slice(0, 500) })
    try {
      const r = session.note({ text: full })
      if (r && typeof r.then === 'function') r.then(null, (err) => this.#log(`note 失败：${err?.message ?? err}`))
    } catch (err) {
      this.#log(`note 失败：${err?.message ?? err}`)
    }
  }

  /**
   * 边听边做一秒能做两三步，用户往往还在说：步骤不一条一条塞给它，攒一会儿只给最新的一条，用户说话时先不给。
   * 只为它被问到“做到哪了”时答得上；事情做完了，没给出去的就不用给了。
   */
  #noteStep(conv, text) {
    conv.stepNote = text
    if (conv.timers.stepNote) return
    conv.timers.stepNote = this.#timer(() => {
      conv.timers.stepNote = null
      const latest = conv.stepNote
      if (!latest || conv !== this.#conv || !this.#busy()) { conv.stepNote = null; return }
      if (conv.userSpeaking) { this.#noteStep(conv, latest); return }
      conv.stepNote = null
      this.#note(conv, latest)
    }, this.#opts.stepNoteMs)
  }

  /**
   * 让它说一句（结果、问题、需要用户做的事）。fallback 是说不出去时原样发给外壳的消息（规划模型的字幕）；onScreen 是屏幕上已经写着了，
   * 念的这一句不上字幕。
   */
  #speak(conv, text, fallback = null, { progress = false, verbatim = false, about = null, onScreen = false } = {}) {
    const t = String(text ?? '').trim()
    if (!t) return
    // 只会照念的，叫它“用不超过 15 个字说……”会把这句指令念出来
    const literal = about !== null && this.#profileOf(conv)?.capabilities?.rephrases === false
    const item = {
      text: literal ? LOOK_AT_SCREEN_TEXT : t, shown: about ?? t, fallback, at: this.#now(), progress, verbatim: verbatim || literal, onScreen,
    }
    this.#remember(conv, '后台', item.shown)
    if (conv.quiet) { this.#showInstead(conv, item); return }
    conv.sayQueue.push(item)
    this.#flushSays(conv)
  }

  /**
   * 停嘴的时候要说的一句：写在气泡里（外壳已经写了的不用），再告诉它一声，用户接着问时它答得上。进度不写，胶囊上本来就有正在做的
   * 那一步。
   */
  #showInstead(conv, item) {
    if (item.progress) return
    // 完成卡、确认卡说的是同一件事，让卡片先到：平时也是先出卡片，再听到这一句
    if (!item.onScreen) queueMicrotask(() => this.#toShell(item.fallback ?? { type: 'caption', text: item.shown, final: true }))
    this.#note(conv, `${item.shown}（用户让你先别出声，这句已经写在屏幕上了，不用念）`)
  }

  /** 什么时候算安静：null 表示有人在说话（等事件），否则是可以开口的时刻。 */
  #quietAt(conv) {
    if (conv.userSpeaking || this.#agentSpeaking(conv)) return null
    // 留一小会儿给它自己开口。它本来要开口、没让它说的，就轮到我们了，不用再等
    const ours = conv.reply?.hushed && conv.reply.at >= conv.lastUserStopAt
    let at = conv.lastUserStopAt + (ours ? 0 : this.#opts.replyGapMs)
    if (conv.awaitingSayReply) at = Math.max(at, conv.lastSayAt + this.#opts.sayReplyMs)
    // 这句话还没定稿、刚刚还有新字：他还没说完（只是停顿了一下）
    if (conv.flow) at = Math.max(at, conv.flow.talkingUntil)
    return at
  }

  #scheduleFlush(conv, ms) {
    if (!conv.sayQueue.length && !conv.rotateDue) return
    this.#clearTimer(conv, 'flush')
    conv.timers.flush = this.#timer(() => { conv.timers.flush = null; this.#flushSays(conv); this.#maybeRotate(conv) }, ms)
  }

  #flushSays(conv, { force = false } = {}) {
    if (conv !== this.#conv || !conv.sayQueue.length) return
    const session = conv.session
    if (!session || conv.reconnecting || conv.ending) {
      // 说不出去：原样显示（只有字幕需要；确认卡、完成卡、做不到卡片本来就照常发给外壳了）
      this.#clearTimer(conv, 'sayHold')
      for (const item of conv.sayQueue.splice(0)) if (item.fallback) this.#toShell(item.fallback)
      return
    }
    const now = this.#now()
    // 边听边做时用户一句话可以说十几秒：压久了也不插他的话，等他停
    if (force && conv.flow && conv.userSpeaking && now < conv.flow.talkingUntil) {
      conv.timers.sayHold = this.#timer(() => { conv.timers.sayHold = null; this.#flushSays(conv, { force: true }) }, 1000)
      return
    }
    if (!force) {
      const at = this.#quietAt(conv)
      if (at === null && !conv.sayQueue.every((i) => i.progress) && this.#cutReply(conv)) return // 掐掉之后会再来
      if (at === null || at > now) {
        if (at !== null) this.#scheduleFlush(conv, at - now)
        if (!conv.timers.sayHold) {
          const waited = now - conv.sayQueue[0].at
          conv.timers.sayHold = this.#timer(() => { conv.timers.sayHold = null; this.#flushSays(conv, { force: true }) }, Math.max(0, this.#opts.sayHoldMs - waited))
        }
        return
      }
    }
    this.#clearTimer(conv, 'sayHold')
    this.#clearTimer(conv, 'flush')
    const items = conv.sayQueue.splice(0)
    if (!conv.flow && !this.#alongside) { this.#sayItems(conv, session, items, now, force); return }
    // 有的是照念的短句，有的是“用不超过 15 个字说……”这样的指令：分开说，指令不能跟着照念出来
    const exact = items.filter((i) => i.verbatim)
    const told = items.filter((i) => !i.verbatim)
    if (exact.length) this.#sayItems(conv, session, exact, now, force)
    if (told.length) this.#sayItems(conv, session, told, now, force)
  }

  /** 把这几条合成一句交给模型说。 */
  #sayItems(conv, session, items, now, force) {
    // 要一字不差地念的（确认的问话、做不到的原因、带数字的结果）：几条一起说时整段都按原样念。
    // 连接器真会照念（档案 capabilities.verbatim）时不加前缀，免得把“【后台·说给用户】”也念出来
    const verbatim = items.some((i) => i.verbatim)
    const plain = verbatim && this.#profileOf(conv)?.capabilities?.verbatim === true
    const full = plain ? items.map((i) => i.text).join('\n') : speakText(items.map((i) => i.text))
    this.#tracer.event('voice.say', {
      text: items.map((i) => i.text).join('\n').slice(0, 500), count: items.length,
      ...(verbatim ? { verbatim: true } : {}), ...(force ? { forced: true } : {}), ...(items.every((i) => i.progress) ? { progress: true } : {}),
    })
    conv.lastSayAt = now
    conv.awaitingSayReply = true
    conv.told.push({ at: now, onScreen: items.every((i) => i.onScreen) })
    this.#touch(conv)
    const fallback = (err) => {
      this.#log(`say 失败：${err?.message ?? err}`)
      this.#tracer.event('voice.error', { phase: 'say', message: describeError(err) })
      for (const i of items) if (i.fallback) this.#toShell(i.fallback)
    }
    try {
      const r = session.say({ text: full, ...(verbatim ? { verbatim: true } : {}) })
      if (r && typeof r.then === 'function') r.then(null, fallback)
    } catch (err) {
      fallback(err)
    }
  }

  // ───────────── 音频进程 ─────────────

  #ensureAudio() {
    if (this.#audio) return this.#audio
    if (typeof this.#createAudio !== 'function') throw new Error('没有配置音频进程')
    const audio = this.#createAudio()
    if (!audio || typeof audio.start !== 'function') throw new Error('音频端口不对')
    this.#audio = audio
    const on = (type, fn) => {
      try {
        const off = audio.on?.(type, (p) => {
          if (this.#audio !== audio) return
          try { fn(p ?? {}) } catch (err) { this.#log(`处理音频事件 ${type} 出错：${err?.message ?? err}`) }
        })
        if (typeof off === 'function') this.#audioOffs.push(off)
      } catch {}
    }
    on('frame', (p) => this.#onFrame(p))
    on('level', (p) => this.#onLevel(p))
    on('played', (p) => this.#onPlayed(p))
    on('status', (p) => this.#onAudioStatus(p))
    on('ear', (p) => this.#onEar(p))
    on('heard', (p) => this.#onHeard(p))
    on('speaking', (p) => { if (this.#conv?.live) this.#conv.session?.speaking?.(p.speaking === true) })
    on('clipped', () => this.#onClipped())
    on('silent', () => this.#onSilent())
    on('exit', (p) => this.#onAudioExit(audio, p))
    return audio
  }

  /** 本机听写开好了没有。开不了：记一笔，只用转写；只听不说的没有转写可用，见 #listen。 */
  #onEar({ state, detail = null }) {
    const conv = this.#conv
    const message = String(detail ?? '').slice(0, 200)
    if (state !== 'ok') { // 音频进程重启过也会再报一次 ok；段号接着数、跳一个，中间少听了一段看得出来
      this.#log(`本机听写开不了${conv?.local ? '' : '，只用语音模型的转写'}${message ? `：${message}` : ''}`)
      this.#tracer.event('voice.error', { phase: 'ear', ...(message ? { message } : {}) })
    }
    if (!conv?.local) return
    conv.ear = { state, detail: message }
    if (conv.onEar) conv.onEar(conv.ear)
    else if (!conv.live) return
    else if (state === 'ok') conv.session?.speaking(false) // 重启过：开口的那一声不会再有“停下”
    else this.#reopen(conv, 'ear')
  }

  /** 本机听写听到了一段。没有上送麦克风的时候（静音、重连中）听到的不算：语音模型那边没有对应的话。 */
  #onHeard({ n, text, final, silenceMs }) {
    const conv = this.#conv
    if (!conv?.flow || !conv.live || conv.muted || conv.reconnecting || conv.ending || !Number.isInteger(n)) return
    const piece = { n, text: String(text ?? ''), final: final === true, silenceMs: Number.isFinite(silenceMs) ? Math.max(0, silenceMs) : 0 }
    if (conv.local) conv.session?.heard(piece) // 整理成一句一句的，再从 user_text 回来
    else conv.flow.heard(piece)
  }

  /** 没有回声消除时，它说完、恢复听的那一刻，用户的话已经说了一半。剩下的音频进程没送来，关麦之前听到的那几个字也不作数。 */
  #onClipped() {
    const conv = this.#conv
    if (!conv?.live || conv.muted || conv.ending) return
    conv.flow?.clipped()
    this.#askAgain(conv)
  }

  /** 麦克风开着，收到的一直全是 0。不结束对话：他可能是自己按了静音，有声音了照常听。 */
  #onSilent() {
    if (this.#conv && this.#hintOnce(this.#conv, SILENT_TEXT)) this.#tracer.event('voice.silent')
  }

  /** 结束音频进程：麦克风一定关了。 */
  async #dropAudio() {
    const audio = this.#audio
    this.#detachAudio()
    if (audio) await callNow(() => audio.dispose?.()).catch((err) => this.#log(`音频进程没收好：${err?.message ?? err}`))
  }

  #detachAudio() {
    for (const off of this.#audioOffs) { try { off() } catch {} }
    this.#audioOffs = []
    this.#audio = null
  }

  #onFrame({ pcm }) {
    const conv = this.#conv
    if (!conv?.live || !conv.session || conv.reconnecting || conv.muted || conv.gated || conv.ending || !pcm) return
    try { conv.session.appendAudio(pcm) } catch (err) { this.#log(`上送麦克风失败：${err?.message ?? err}`) }
  }

  #onLevel({ input, output }) {
    if (!this.#conv?.live) return
    if (!this.#levels.take()) return
    this.#toShell({ type: 'voice_level', input: clamp01(input), output: clamp01(output) })
  }

  #onAudioStatus(status) {
    this.#audioStatus = status ?? null
    const conv = this.#conv
    if (!conv?.audioStarted) return
    if (status?.mic && status.mic !== 'ok') {
      this.#tracer.event('voice.error', { phase: 'mic', code: status.mic })
      if (conv.local && status.mic !== 'denied') this.#reopen(conv, 'mic') // 拔掉了、被占着：等它回来
      else void this.#endWith(conv, 'error', micError(status))
      return
    }
    if (conv.gated && !this.#needGate(conv)) this.#ungate(conv)
    else if (!conv.gated && conv.streams.size && this.#needGate(conv)) this.#gate(conv)
  }

  #onAudioExit(audio, p) {
    this.#detachAudio()
    this.#log(`音频进程退出了（code ${p?.code ?? '?'}${p?.signal ? `，signal ${p.signal}` : ''}）`)
    this.#tracer.event('voice.error', { phase: 'audio', code: p?.code ?? null, signal: p?.signal ?? null })
    void callNow(() => audio.dispose?.()).catch(() => {})
    if (this.#conv?.local) this.#reopen(this.#conv, 'exit')
    else if (this.#conv) void this.#end('error', { error: endError('audio') })
  }

  // ───────────── 计时 ─────────────

  #timer(fn, ms) {
    const h = this.#setTimeout(() => {
      try { fn() } catch (err) { this.#log(`语音前台计时器出错：${err?.message ?? err}`) }
    }, Math.max(0, ms))
    h?.unref?.()
    return h
  }

  #clearTimer(conv, key) {
    const h = conv.timers[key]
    if (h != null) this.#clearTimeout(h)
    conv.timers[key] = null
  }

  #sleep(ms) {
    return new Promise((resolve) => { this.#timer(resolve, ms) })
  }
}

export function createVoiceFront(deps) {
  return new VoiceFront(deps)
}
