/**
 * 各模块共用的规范类型。会话、模型适配层、语音前台、外壳、音频进程之间交换的数据，形态都写在这里；
 * 驱动的方法在 docs/dev/screen.md 第 2 节。
 *
 * 这个文件由架构负责人维护。实现模块需要改动它时，先提出来，不要各自扩展。架构背景见 docs/ARCHITECTURE.md。
 */

// ───────────────────────── 会话状态 ─────────────────────────

/**
 * 会话状态（外壳 state 消息的 state）：
 *   idle        待命
 *   listening   在听用户说话，或者在等用户回答。不会自己继续，等用户的下一句话
 *   planning    在等模型（含看屏幕）
 *   acting      正在动手。这一步收不回来、在等用户点确认卡，也是这个
 *   yielded     停下了，进度留着：用户自己动了键鼠、缺系统权限、出了可以再试的错（见 state 消息的 pause）
 *   stopped     急停之后短暂停留，然后回到 idle
 */

// ───────────────────────── 模型适配层 ─────────────────────────

/**
 * 能力档案，每个模型一份（host/models/profiles/*.json）。
 * 档案 JSON 里以下划线开头的字段（例如 _evidence、_measured）是依据说明，由加载器剥掉。
 *
 * @typedef {Object} ModelProfile
 * @property {string} id                 例如 "gpt-6.1-terra"
 * @property {string} label
 * @property {string} vendor             例如 "openai"、"xai"、"deepseek"
 * @property {string} provider           凭据来源的名字，由 host/models/providers.mjs 解析成地址和密钥
 * @property {'openai-chat'|'openai-responses'|'anthropic-messages'|'gemini'} connector
 * @property {string} model              发给接口的模型名
 * @property {Object} capabilities
 * @property {boolean} capabilities.vision
 * @property {'none'|'switchable'|'always'} capabilities.thinking
 *                                       none：没有思考；switchable：思考可以关掉；always：思考关不掉，只能调档位
 * @property {'view-px'|'norm-1000'|'norm-1'} capabilities.coordSpace   模型输出坐标用的约定
 * @property {Object} [tuning]           { thinking: 'off'|'low'|'default', precise?: boolean, thinkTokens?: number, flowThinking?, flowBody?, flowHedgeMs?, extraBody?, eye? }
 *                                       precise：它写的位置量过，准：照着点，不另外请人细看
 *                                       thinkTokens：输出上限里含思考、思考又关不掉的，另外给思考留这么多
 *                                       flowThinking：要先想一想的时候用的档位；flowBody：不想的时候另外带的请求字段
 *                                       flowHedgeMs：这么久还没开口就再发一份一样的，先到的算数；extraBody：每次都带的请求字段
 *                                       eye：它写的位置有多准（host/screen/match.mjs）
 * @property {Object} [limits]           等它多久，毫秒，盖过缺省的：{ firstEventMs, stallMs, roundMs, spotMs, routeMs }
 * @property {Object[]} [alternatives]   同一个模型还能从哪几家走，按先后：走第一家配好了密钥的（本条自己写的那家排在最前）。
 *                                       每条必须有 provider，另外只许写 connector、vendor、model、tuning、tier，没写的同上；tuning 里写 null 是去掉那一项
 * @property {'tuned'|'runs'|'degraded'|'untested'} tier   untested：照文档写的，没有用真密钥跑过；没量过快慢，等得久一些
 */

/** 能力档案里 capabilities.thinking 的取值。 */
export const THINKING_MODES = Object.freeze(['none', 'switchable', 'always'])

// ───────────────────────── 外壳 ─────────────────────────

/**
 * 主机和外壳（shell/ 的 hammock-shell）之间的消息，走标准输入输出，一行一个 JSON。窗口编号一律是字符串。
 * 坐标都是全局屏幕点（原点在主显示器左上角）。画在屏幕上的几种，细节见 docs/dev/screen.md 第 3 节。
 *
 * 主机 → 外壳：
 *   { type: 'state',    state, display?: number, pause?: { reason: 'permission'|'error', message, open? } }
 *                       state 见上面的“会话状态”。display 是在看哪一块屏：亮的是那块屏的边缘
 *                       pause 只在 state 为 yielded 时可能有：停下不是因为用户自己动了键鼠，而是缺一项系统权限（permission）或出了
 *                       可以再试的错（error：模型未响应这类）。message 第一个句号之前是标题（发生了什么），之后是第二行（下一步
 *                       做什么），按钮说得清下一步的就没有第二行。进度都保留。permission 的按钮是
 *                       “打开系统设置”和“取消”：没给权限之前再试多少次都一样，给了会话自己接着做；别的都有“继续”。open 是我们自己的
 *                       设置窗口里的一页（SETTINGS_PAGES）：要去那儿改好才能接着做（缺少密钥、密钥无效、无权使用这个模型，无法连接，
 *                       证书不受信任），按钮是“打开设置”和“取消”。从应用包里起的才有设置窗口，才带 open
 *   { type: 'step',     title }                         当前步骤，不超过 12 个字，用“正在……”开头（docs/UX.md 第 6、11 节）
 *   { type: 'caption',  text, final?, spoken?: boolean }   它说的话。spoken 为 true：这句话正在念或者念过了；false：只给人看，不要念；
 *                       不写：念不念由语音前台定
 *   { type: 'pointer',  x, y, kind: 'move'|'click'|'drag'|'type', rect?: { x, y, w, h }, ms }
 *                       真鼠标正往 (x, y) 走，走 ms 毫秒：外壳让光跟着它，不另画一只。rect 是控件的屏幕矩形
 *   { type: 'confirm',  id, title, reason, facts: [{ label, value }], primary, secondary, timeoutMs }
 *                       title 是一句以“吗？”结尾的问话；reason 写后果，能不能撤回也在里面；facts 只放从界面读到的事实（收件人、主题、
 *                       金额、文件名这类）；primary 写动作本身，secondary 是“取消”，要做的事本身就是取消时写“不”加动作。倒计时走完等于取消
 *   { type: 'confirm_clear', id }
 *   { type: 'done',     summary, quiet?: boolean }      做完了。quiet：话已经用字幕说过了，或者没什么要说的，只打一个轻的勾
 *   { type: 'fail',     message }                       做不到：说明原因。手上的事到此为止，要再试就再说一遍
 *   { type: 'ink',      id, shape: 'circle'|'underline'|'mark'|'box'|'arrow'|'path', rect?, points?, text?, tone?, ttlMs? }   画在屏幕上。
 *                       ttlMs 是多久之后自己化掉（缺省 12000，0 一直留着），tone 是 'cool'|'warm'|'lemon'（缺省 cool，mark 缺省 lemon）。
 *                       前四种用 rect { x, y, w, h }；arrow 用两个点；path 是手绘的线，点可以很多
 *   { type: 'label',    id, x, y, text, rect?, tone?, ttlMs? }  一张标签；rect 是它指着的东西，不压在上面
 *   { type: 'ink_clear', ids? }                          擦掉；不给 ids 就全擦
 *
 *   从应用包里起时才有，由启动器递过来：
 *   { type: 'prefs', hotkey?: string|null, reduceMotion?: true|null }   用户在设置窗口里改的快捷键（"cmd+shift+k"）、减少动画。当场换上，
 *                                                       外壳自己存。没写的不动，null 是恢复缺省（动画的缺省是跟着系统走）
 *   { type: 'capsule', hidden: boolean }                菜单栏的“隐藏胶囊”“显示胶囊”，和再次打开应用（显示）。外壳照办，再用同名的消息报回来
 *
 * 外壳 → 主机：
 *   { type: 'hello',    pid, windowIds: string[] }      外壳启动后先发；windowIds 变化时重发。驱动截图时据此排除外壳的窗口
 *   { type: 'summon' }                                  按快捷键召唤了；语音前台在对话接通、他一开口的时候也发。会话只做准备（连上驱动、
 *                                                       看一眼屏幕），不改状态，不发给模型：等他说完才做，第一句短口令就要多等半秒
 *   { type: 'intent',   text, final: boolean, mode: 'act'|'guide', source: 'text'|'voice', turnId?: string, heard?: string }
 *                       turnId：用户这句话的编号，没说完的和定稿的用同一个。final 为 false 时 text 是从这句话开头到最后一个
 *                       说完的分句；同样的 text 再来一次：他还在说，只是还没说完一段
 *                       heard：同一句话的另一份听写（本机的），和 text 有出入时才带，只给规划模型参考
 *   { type: 'retract',  turnId, reason: 'chat'|'aside'|'dropped' }   这句话不算数：不是要电脑做事、不是对它说的、没听完就断了
 *   { type: 'hold',     turnId }                        用户像是要改口（“等等”“不对”）：先停住手，等这句话接下来怎么说
 *   { type: 'confirm_result', id, decision: 'approve'|'deny' }
 *   { type: 'resume' }                                  接着做：停下留着进度的（yielded）；停下（stop）之后 60 秒之内也算
 *   { type: 'stop',     source: 'button'|'voice' }      停手。没做的全部作废；60 秒之内收到 resume，重新看过屏幕再从停下的地方接着做
 *   { type: 'open_settings' }                           “需要……权限”卡片上的“打开系统设置”：主机打开系统设置里那一页，旁边带一张引导。
 *                                                       缺的是哪一项会话自己记着，不用带；不是停在那张卡上时忽略。只有用户点了才发
 *   { type: 'open',     page?: typeof SETTINGS_PAGES[number] }   我们自己的设置窗口：卡片上的“打开设置”停在 page 这一页，胶囊菜单的
 *                                                       “更换模型…”是 model，“设置…”不带 page（上次停在哪页就是哪页）。主机转告启动器
 *   { type: 'capsule',  hidden: boolean }               胶囊隐藏了、显示了，变一次报一次。藏着不藏着只有外壳说了算，别处都照它报的来。
 *                                                       隐藏时语音前台把麦克风关掉再收起音频进程，显示时恢复隐藏前的聆听状态。
 *                                                       要确认、出错、暂停时胶囊自己出来，也不报：那是临时的，麦克风还关着
 *   { type: 'quit' }                                    胶囊菜单的“退出”。手上有事、确认卡开着时，外壳先发 stop 再发它。主机转告启动器，
 *                                                       由启动器走正常的退出；没有启动器就自己正常退出
 *   { type: 'cancel' }                                  聆听时取消（没有任务在跑）：回到待命
 *   { type: 'dismiss' }                                 “无法完成”卡片上的“关闭”：回到待命
 * 用户自己动了键鼠由驱动报（user.input），不经过外壳。
 *
 * 外壳进程意外退出，主机重起它时带上 --hidden，隐藏着的还隐藏着；主机自己重起，由启动器写在环境变量 HAMMOCK_CAPSULE_HIDDEN 里带回来
 * （live、muted、off：隐藏前在聆听、静音着、没有在听）。启动器退出就不记得了，下次打开胶囊照常显示。
 *
 * 确认卡只认人点的。驱动发出的每个输入事件，kCGEventSourceUserData 里都带标签 0x48414D4D4F434B31（ASCII “HAMMOCK1”），
 * 外壳据此分清是人按的还是我们发的（shell/Sources/ShellCore/Confirm.swift）。
 */

/** 我们自己的设置窗口有哪几页。 */
export const SETTINGS_PAGES = Object.freeze(['general', 'model', 'voice', 'access', 'privacy', 'about'])

// ───────────────────────── 语音前台 ─────────────────────────

/**
 * 语音前台（host/voice/）把一路听写、或者一个能听能说的实时语音模型接进来：把用户想让电脑做的事交给会话，把结果说出来。
 * 看屏幕和动手是规划模型和驱动的事。说出来的“好”不算确认。
 *
 * 位置：VoiceFront 包住原生外壳端口，夹在它和 ShellHub 之间。对 ShellHub 来说它就是外壳端口。
 *
 *   外壳  ⇄ 标准输入输出 ⇄  VoiceFront  ⇄  ShellHub  ⇄  会话
 *                            ⇅        ⇅
 *        音频进程（AudioPort）        VoiceSession（会话连接器，一个协议族一个）⇄ 厂商的实时接口
 *
 * 声音不经过外壳：收音、消回声、播放在单独的音频进程里（audio/ 的 hammock-audio），外壳只管画面。
 * 这样音频出问题不会带倒胶囊，麦克风的系统授权也落在一个很少重新编译的小程序上。
 * 没有配置语音档案、或者对话没开着时，VoiceFront 原样转发两个方向的消息，行为和没有它时完全一样。
 * 音频只在对话开着时离开本机，只发给档案里那一家；默认不落盘（轨迹只记条数、时长和用量）。
 *
 * ── 语音档案 ──
 * 每个模型一份（host/voice/profiles/*.json），以下划线开头的字段是依据说明，加载时剥掉。
 *
 * @typedef {Object} VoiceProfile
 * @property {string} id                  例如 "qwen-audio-live"
 * @property {string} label
 * @property {string} vendor
 * @property {string} provider            凭据来源的名字，由 host/models/providers.mjs 解析成地址和密钥
 * @property {'openai-realtime'|'delegating-live'|'gemini-live'|'doubao-realtime'|'moss-live'|'on-device'|'cloud-ear'} connector   协议族。
 *                                        后两种只听不说：on-device 是系统自带的听写；cloud-ear 是云端听写，哪一家都是它，差别全写在 session 里
 * @property {string} model               发给接口的模型名
 * @property {{ inputRate: 16000|24000, outputRate: 16000|24000 }} audio     两个方向都是 PCM16 单声道小端
 * @property {Object} capabilities
 * @property {boolean} capabilities.fullDuplex        能边说边听（真全双工），而不是靠语音活动检测切换轮次
 * @property {'native'|'tool'} capabilities.delegation  native：协议里本来就有“交给自己的后端”；tool：靠函数调用实现
 * @property {boolean} capabilities.truncate          打断时要不要客户端告诉服务器“放到哪儿了”
 * @property {boolean} capabilities.serverAec         服务器自己消回声（少数走 WebRTC 的接口才有）
 * @property {boolean} [capabilities.speaks]          false：只听不说（听写），背后没有语音模型；没写就是会说
 * @property {boolean} [capabilities.verbatim]        say 可以要求一字不差地念出来
 * @property {boolean} [capabilities.rephrases]       false：不会挑要紧的说，给它多长就念多长；没写就是会
 * @property {boolean} [capabilities.textOnly]        能只要文字、不生成声音：没开“说出声”的时候，不花出声的钱。没写就是不能
 * @property {'none'|'screen'} [capabilities.vision]  能不能把屏幕画面给它看（缺省 none）
 * @property {'handover'|'transcript'} [dispatch]     什么时候把事情交给会话，见“抢跑”。缺省 handover
 * @property {Object} [session]           { voice?, language?, maxMinutes?, idleCloseSeconds?, dialect?, endpoint?, headers?, query?, errors?, quirks? }。
 *                                        dialect：同一个协议族里照哪一家的说法。headers、query：连接时带的，密钥写成 $key（host/voice/connectors/fill.mjs）。
 *                                        errors：这一家自己的错误代号、状态码是约定里的哪一个，'*' 是没列的都算哪一个。
 *                                        cloud-ear 的另外写着 name（字幕里怎么称呼这一家）和它有哪几条路：live（实时的）、upload（整段的），至少一个，
 *                                        请求长什么样都写在里面
 * @property {'tuned'|'runs'|'untested'} tier         untested：只对照文档和假服务器实现，没有用真实密钥跑过
 * @property {string|null} [verified]     我们用真密钥在整块屏上跑通的日子（2026-12-25），没跑过是 null
 * @property {number} [place]             选的时候先摆出来、排第几；没写的收在“更多”里
 */

/**
 * 语音前台用的唯一入口，由 host/voice/index.mjs 提供：
 *
 *   const profiles = await listVoiceProfiles()
 *   const session  = await createVoiceSession(profileId, { instructions, language?, voice?, signal?, WebSocket? })
 *
 * 要给它看屏幕时多给一个选项 video: { fps, maxLongSide, bitrateKbps, keyframeIntervalMs, sampleLongSide?, sampleIntervalMs? }
 * （sample 开头的两项是厂商在服务器上抽帧给模型看的尺寸和间隔，有这个概念的厂商才用）；厂商可以把它们压低，以 session.video 为准。
 *
 * createVoiceSession 在连接建立、会话配置被服务器接受之后才返回；失败时抛错（code：'VOICE_CONFIG'、'VOICE_AUTH'、
 * 'VOICE_CONNECT'、'VOICE_PROTOCOL'），错误信息里不含密钥。WebSocket 选项用来替换全局的 WebSocket（测试用）。
 *
 * VoiceSession（各协议族的连接器都实现成这一种形态；语音前台不知道背后是哪一家）：
 *
 *   session.profile                      VoiceProfile
 *   session.audio                        { inputRate, outputRate }
 *   session.appendAudio(pcm: Buffer)     麦克风帧：PCM16 单声道，audio.inputRate，一帧 20 毫秒
 *   session.setMuted(muted: boolean)     静音。要求显式静音事件的厂商由连接器去发
 *   session.say({ text, verbatim? })            让它把这句话的意思说给用户听（结果、问题、需要用户做的事）。不许添加 text 里没有的内容；
 *                                        verbatim 为 true 且 capabilities.verbatim 时一字不差地念
 *   session.note({ text })               只让它知道，不出声
 *   session.answered?({ text })          可选。在它的对话历史末尾记一句它说过的话，不出声。没让它应声的那一句用它：不记的话，在它看来
 *                                        那句还没人办，下一次轮到它开口会先补交一遍，该答的话反而没答
 *   session.resolve(id, { status: 'accepted'|'rejected', text? })
 *                                        回应一次委托。必须马上回（收到就回，不等事情做完），之后的进展走 say 和 note
 *   session.interrupt({ playedMs?, itemId? })
 *                                        用户开口了：让服务器停下正在说的这一句；capabilities.truncate 为 true 时带上已经放出的毫秒数
 *   session.video                        协商下来的视频参数；档案的 capabilities.vision 为 'none'、或者 createVoiceSession 没给 video 选项时是 null：
 *                                        { codec: 'h264', fps, maxLongSide, bitrateKbps, keyframeIntervalMs }   编码器要照这个配
 *   session.setVideo({ source: 'screen', enabled })     开始或停止给它看屏幕（厂商按这个开关计费，不按有没有帧）
 *   session.appendVideo({ source: 'screen', data: Buffer, keyframe: boolean, captureMs: number })
 *                                        一整帧编码好的画面：H.264，Annex B，关键帧带 SPS/PPS，没有 B 帧。captureMs 是这一帧
 *                                        采集的时刻，和麦克风帧用同一个起点（会话开始时为 0）
 *   session.close(reason?)               → Promise<void>
 *   session.on(type, listener)           → off()
 *
 * 事件：
 *   'user_speech'   { phase: 'start'|'stop' }                         服务器判定用户开始、停止说话
 *   'user_text'     { text, final: boolean, itemId?, turnId? }        用户这句话的文字（累计文本，逐步更新；final 之后不再变）
 *   'user_turn'     { turnId, text, addressed: boolean }              这一句说完了。addressed：模型判定这句话是对它说的、它要回应
 *                                                                     （附和、对旁人说的话是 false）。分不出来的协议不发这个事件
 *   'agent_reply'   { turnId, itemId, withdrawn? }                    它要自己回应用户的这一句了，还没出声（我们让它说的不发）。可选，
 *                                                                     知道的协议才发。上层不想让它开口就 interrupt({ itemId })。
 *                                                                     withdrawn 为 true：服务器又把这次回应撤了，它不会开口了
 *   'agent_speech'  { phase: 'start'|'stop', itemId }                 它开始、结束说一句话（指生成，不是放完）
 *   'agent_audio'   { pcm: Buffer, itemId }                           它的声音：PCM16 单声道，audio.outputRate
 *   'agent_text'    { text, final: boolean, itemId }                  它这句话的文字（累计文本）
 *   'interrupted'   { itemId? }                                       服务器判定它被打断了：还没放的声音作废
 *   'delegate'      { id, request: string, mode: 'act'|'guide', turnId? }   用户想让电脑做的事（或需要看屏幕才能回答的问题）；
 *                                                                     turnId 是引出它的那一句（知道的话）
 *   'stop'          { id? }                                           用户要它停下正在做的事
 *   'end'           { id? }                                           用户表示聊完了
 *   'usage'         { ... }                                           用量，形态随厂商
 *   'error'         { code, message, fatal: boolean }                 fatal 为 true 时连接已经不能用，随后会有 close
 *   'close'         { code?, reason? }
 *
 * 委托在两类协议里的落法（连接器的事，语音前台不关心）：
 *   delegation 'tool'：连接器向厂商声明三个函数——delegate({ request, mode? })、stop()、end_conversation()——
 *     把函数调用翻译成上面三个事件；resolve() 回函数结果；say() 写一条消息并请求一次回应；note() 只写消息。
 *   delegation 'native'：协议自带委托事件和回灌通道（例如 session.delegation.created 与 session.commentary.append），
 *     连接器直接对上；协议里没有“停”和“结束”的，由语音前台从用户的话里兜底。
 * 给模型的说明（instructions）由语音前台统一写，连接器不改写内容，只负责放到协议要求的位置。
 */

/**
 * VoiceFront 的行为（host/voice/front.mjs）。
 *
 * 开关：外壳发 { type:'voice', action:'start' } 时连接语音模型，接通后对话开着；外壳发 stop、模型发 end、
 *   一段时间两边都没出声且没有事情在做（档案的 idleCloseSeconds，缺省 90 秒）、或出了不能恢复的错时结束。
 *   厂商的单次会话上限到了就悄悄重连；连接意外断开时重连，最多两次。
 *
 * 委托：收到 'delegate' 立刻 resolve 'accepted'，以外壳的名义向 ShellHub 发 summon 和 intent（source 'voice'，final true），
 *   并把这句话回显给外壳（voice_intent）。
 *   intent 的文字用模型整理出的那一句；用户刚定稿的原话（最近 10 秒内）和它出入明显时，在后面附上“（原话：……）”，
 *   因为模型转述时可能丢掉名字和数字，而转写也可能听错，两样都给规划模型。
 *   确认卡还在的时候不转发：resolve 'rejected'，并让它告诉用户“需要你在屏幕上点按钮确认”。
 *   确认只认外壳的 confirm_result——说“好”不算，因为别人的声音、视频里的声音都可能说“好”。
 *
 * 抢跑（档案的 dispatch 为 'transcript' 时）：实测有的模型“应一声”很快，“把事情交出来”却要等好几秒
 *   （MOSS-Live-1.1，2026-12-22：话说完 0.4 秒转写定稿、约 1 秒开始应声，委托或函数调用要 3 到 6 秒才到）。手不能等它。
 *   收到 'user_turn' 且 addressed 为 true 时，先问一个只看文字的判定（注入的 judge(text) → 'task'|'chat'，不带任何屏幕内容；
 *   用户一开口就先叫一声 judge.prepare?.()，把连接连好）：
 *     'task'：立刻按“委托”那一条向会话发 summon 和 intent，并记下这一句已经交出去了；之后同一句的 'delegate' 到达时
 *             只 resolve 'accepted'，不再发第二个 intent（按 turnId 对；没有 turnId 时按 10 秒内文字相近对）。
 *     'chat'：什么都不做。之后 'delegate' 真的来了，再照常交出去。
 *   judge 超过 1200 毫秒没有回答按 'chat' 处理（等模型自己交）。实测 deepseek-flash 判一句的中位数约 0.2 秒，
 *   最慢 0.86 秒（2026-12-23）；拿不准的也算 'chat'（没说完的半句不该交出去）。判定用自己的档案
 *   （缺省 deepseek-flash），不跟着规划模型走：走反代的模型一句也赶不上。事情先做完而模型还没交出来时，结果照样用 say 说出去。
 *   dispatch 为 'handover'（缺省）时不抢跑，只认 'delegate'。
 *
 * 边听边做（dispatch 为 'transcript'，并且主机给了 early: true 时；规则见 host/voice/front/clause-dispatch.mjs）：
 *   不等 'user_turn'，从逐步更新的 'user_text' 里一段一段地交。用户一开口就发 summon，让会话先把窗口看好。
 *   每说完一段（逗号、句号，或者“然后”“再”“最后”这类接续词之前），先问 localCommand(text)（会话提供，同步）：本机直接认得出的
 *   不用判定；认不出的问 judge(text, { partial: true, context })。'task' 就发 intent（final false，turnId，text 是已经说完的分句），
 *   之后同一句里新说完的不再问，直接更新。定稿时发 final 为 true 的整句。判成 'chat' 的不发，下一段说完再问一次。
 *   已经交出去、定稿时却不是对它说的（addressed 为 false）、或者断线没听完：发 retract。
 *   还没成句的最后几个字里出现“等等”“不对”这类：立刻发 hold。出现“停”这类：立刻停，不等定稿。
 *   音频进程开了本机听写（ear）时，它比转写走得快：多听到的尾巴接在转写后面一起交，界面上只显示转写（host/voice/hearing/ear.mjs）。
 *   judge 的 context 是 { previous?: string, busy?: boolean }：一分钟内交出去的上一句、手上有没有事在做。
 *
 * 停：收到 'stop'，或者有事情在做时用户定稿的一句话本身就是“停”“停下”“停止”“别动了”“stop”这类，
 *   立刻以外壳的名义发 { type:'stop', source:'voice' }，并清掉还没放完的声音。不等模型反应。
 *   打断它说话不等于撤销已经发出的动作；一秒内两次 Esc 仍然是不经过任何模型的硬停。
 *
 * 回灌（会话发给外壳的消息，VoiceFront 在转发的同时看一眼）：
 *   caption（规划模型要对用户说的话）→ say；对话开着时这条 caption 不再发给外壳，外壳显示的是语音模型真正说出的那句。
 *     需要原样传达的内容（确认的问话、做不到的原因、带数字的结果）用 verbatim，免得它自己添油加醋
 *   confirm → say“需要你确认：<title>”    done → say 结果    fail → say 原因
 *   state 变成 yielded → say 停下的原因    step → note（不出声；胶囊上已经在显示）
 *   屏幕上已经写着全文的，嘴上只说一句短的（host/voice/front/feedback.mjs）
 *   有事在做、而它已经 12 秒没出声：say 一句当前的步骤（“还在做：<step>”）；这种进度播报两次之间至少隔 8 秒。
 *   “开始了”“做完了”只能来自这些回灌，语音模型自己不许凭空说（说明文字里写明）。
 *
 * 重连：新会话只带一段文字摘要（最近几句话、手上正在做的事），不重放任何委托——重放会让同一件事被做两遍。
 *
 * 字幕：'user_text' → 外壳 voice_text；'agent_text' → 外壳 caption（spoken 为 true）。
 *
 * 声音：音频进程的麦克风帧 → session.appendAudio；'agent_audio' → audio.play；一句话的声音发完 → audio.end。
 *   打断分两种，看档案的 capabilities.fullDuplex：
 *     回合制的模型：它正在说话时出现 'user_speech' start，或者收到 'interrupted' → audio.clear()，
 *       拿到实际放出的毫秒数之后调用 session.interrupt({ playedMs })。
 *     真全双工的模型：要不要收声由模型自己判断（你“嗯”一声它不该停），所以 'user_speech' start 不清；
 *       只有收到 'interrupted'、或者本机判定要停（“停”的兜底、用户点了按钮）时才 audio.clear()。
 *   音量（音频进程约每 33 毫秒报一次）转给外壳做动画。
 *
 * 屏幕画面（档案的 capabilities.vision 为 'screen'、并且设置里打开了“对话时给它看屏幕”时）：对话接通后
 *   createVoiceSession 带上 video 选项，按 session.video 启动屏幕画面源（ScreenFeed，见下），session.setVideo 打开，
 *   每一帧转给 session.appendVideo；对话结束、用户在胶囊上关掉、或画面源出错时 setVideo 关闭并停掉画面源。
 *   画面只用来让语音模型看懂用户在看什么、听懂“这个”“这里”，以及直接回答屏幕上的问题；它仍然只出意图，不出动作。
 *   隐私规则（硬性）：只在对话开着并且胶囊上显示“在看屏幕”时发；外壳自己的窗口不进画面；系统处于安全输入状态
 *   （正在输密码）时不发新帧；设置里列出的应用在最前面时不发新帧；画面不落盘。暂停期间外壳 voice 消息的 screen 为 'paused'。
 *
 * 没有回声消除时（音频进程报告 aec 为 false 且声音从扬声器出来）：它说话期间不上送麦克风（audio.setGated(true)，
 *   外壳 voice 消息的 gated 为 true），放完再过 300 毫秒恢复。这时只能点按钮或按 Esc 打断它。
 */

/**
 * 屏幕画面源（host/voice/screen-feed.mjs 的 ScreenFeed）。画面由驱动进程采集和编码（它持有屏幕录制权限），
 * ScreenFeed 自己连一条 helper 的连接去要，不占用会话的驱动连接。语音前台只用这个接口，测试时换成假的。
 *
 *   const feed = new ScreenFeed({ client?, helperPath?, tracer?, onLog? })
 *   await feed.start({ fps, maxLongSide, bitrateKbps, keyframeIntervalMs, excludeWindowIds?, pauseForApps? })
 *                                          → { ok: true, width, height } | { ok: false, code, message }
 *                                          code：'NO_PERMISSION'（没有屏幕录制权限）、'UNSUPPORTED'（helper 太旧）、'ERROR'
 *   feed.requestKeyframe()                 下一帧出关键帧（新连接、重连之后用）
 *   await feed.stop()
 *   feed.on('frame', ({ data: Buffer, keyframe, captureMs, width, height }) => …)   captureMs 从 start 返回那一刻算起
 *   feed.on('state', ({ state: 'live'|'paused'|'ended', reason? }) => …)            paused 的 reason：'secure_input'|'app'
 * 采集的是胶囊所在的那块显示器（缺省 display: 'cursor'，开始那一刻鼠标所在的显示器；胶囊召唤时跟着鼠标走），
 * 排除 excludeWindowIds（外壳 hello 报告的窗口）所在进程的全部窗口——开流之后外壳新建的气泡也不进画面；外壳重启换了进程，
 * 语音前台要重开画面源。画面没有变化时每秒至少补一帧，让对方的解码器不断流。帧不进轨迹，也不进日志。
 * start 成功后先报一次当时的状态；屏幕锁着时系统处于安全输入状态（锁屏的密码框），画面一直是 paused——锁屏时一帧都不发。
 * frame 的监听器返回 Promise 时启用“只留最新一帧”的背压：下游来不及时丢中间的帧，丢了关键帧就向驱动要新的。
 *
 * helper 这边的方法（driver/，协议文件里新增）：
 *   startScreenStream { display?: 'main'|'cursor'|number, windowId?, fps, maxLongSide, bitrateKbps, keyframeIntervalMs,
 *                       excludeWindowIds?, pauseForBundleIds? } → { streamId, width, height, fps, codec: 'h264' }
 *                       给了 windowId 时只采那一个窗口（测试用样例窗口时这样用）
 *   stopScreenStream  { streamId }          requestScreenKeyframe { streamId }
 *   事件 screen.frame { streamId, seq, keyframe, captureMs, data（base64） }   screen.state { streamId, state, reason? }
 */

/**
 * 音频进程（audio/ 的 hammock-audio，Swift）和它在主机这边的端口（host/voice/audio-port.mjs）。
 * 由主机在第一次开始对话时启动，标准输入输出，一行一个 JSON；标准错误是日志。
 * 可执行文件的路径：环境变量 HAMMOCK_AUDIO_PATH，缺省 audio/.build/release/hammock-audio。
 *
 * 主机 → 音频进程：
 *   { type: 'start', inputRate, outputRate, frameMs: 20, ear?: { locale: 'zh-CN', endMs: 200 } }
 *                                                            开麦克风（第一次会触发系统的授权询问）、开始上送。
 *                                                            ear：同时开本机听写（系统自带的识别，macOS 26 起，声音不出这台机器）；
 *                                                            停顿满 endMs 毫秒就让这一段定稿。没有 ear 就不开
 *   { type: 'stop' }                                         关麦克风、停播放。进程留着
 *   { type: 'play',  stream: string, seq: number, pcm: string }   排队播放；pcm 是 base64 的 PCM16 单声道，outputRate。
 *                                                            stream 是一句话的编号，seq 从 0 递增
 *   { type: 'end',   stream: string }                        这一句的声音发完了（放完之后回 played，done 为 true）
 *   { type: 'clear', stream?: string }                       立刻停掉还没放完的声音（60 毫秒淡出），回 played，done 为 false
 *   { type: 'mute',  muted: boolean }                        静音：不上送，音量报 0
 *   { type: 'gate',  gated: boolean }                        暂时不听：不上送（没有回声消除、它在说话时）。放开时用户已经说了一半：这一段
 *                                                            剩下的也不上送、不听写，等到一次停顿再开始，并发一条 clipped。
 *                                                            “不要点通过”掐成“点通过”照着做，比没听见糟得多
 *
 * 音频进程 → 主机：
 *   { type: 'hello',  pid, version, identity: 'own'|'inherited' }   identity：系统把它当成独立的程序（麦克风授权记在它自己名下），
 *                                                            还是沿用了启动它的那个应用的身份。可执行文件在桌面、文稿、下载、
 *                                                            云盘这类受保护的文件夹里时只能 inherited（从那里以自己的名义启动，
 *                                                            系统会先弹“访问文件夹”的询问，2026-12-22 撞到过）
 *   { type: 'permission', mic: 'asking' }                   正在等用户回答系统的麦克风询问（端口把 start 的超时从 10 秒放宽到 120 秒）
 *   { type: 'status', mic: 'ok'|'denied'|'unavailable'|'error', aec: boolean,
 *                     route: 'speaker'|'headphones'|'bluetooth'|'unknown', detail?: string }
 *                                                            start 之后报一次；输入输出设备换了、自己换了通路重报
 *   { type: 'audio',  seq: number, pcm: string }             麦克风帧：base64 的 PCM16 单声道，inputRate，一帧 frameMs。
 *                                                            已经消过回声；静音、暂时不听时不发
 *   { type: 'ear',    state: 'ok'|'unavailable', detail?: string }   本机听写开好了没有。start 带了 ear 才报，不耽误 status；
 *                                                            unavailable 也可能中途才来（识别器坏了两次），收音和播放不受影响
 *   { type: 'clipped' }                                      暂时不听放开时，用户那句话已经说了一半，没有上送：提醒他再说一遍
 *   { type: 'silent' }                                       麦克风开着，收到的一直全是 0：打开后满 3 秒一个非零的采样都没有；走语音处理的先换成
 *                                                            不带回声消除的通路再听 3 秒，还是全 0 才报。多半是麦克风被静音，或者选错了设备。
 *                                                            麦克风照常开着，有声音了照常上送。打开一次最多一条，换了设备重新算。
 *   { type: 'heard',  n: number, text: string, final: boolean, silenceMs: number }
 *                                                            本机听写听到的第 n 段（从 0 数，只往上走；作废的一段也占一个编号，
 *                                                            所以会跳号，跳了就是中间少听了一段）到现在为止的全文。
 *                                                            final 为 true：停顿满 endMs，这一段定稿了；说话中间停一下也会定稿，
 *                                                            接着说的算下一段。silenceMs：从最后一个有声音的 20 毫秒到发出这条隔了多久。
 *                                                            它快（话说完约 0.25 秒定稿，MOSS 要 0.55 到 0.74 秒），但是同音字常写错、
 *                                                            很少有逗号：用的地方一律按拼音比，不拿来显示。怎么用见 host/voice/hearing/ear.mjs。
 *                                                            静音、暂时不听时不听写，听到一半的那段作废
 *   { type: 'played', stream: string, ms: number, done: boolean }   这一句实际放出了多少毫秒
 *   { type: 'level',  input: number, output: number }        0 到 1，约每 33 毫秒一次，只在 start 之后发
 *   { type: 'error',  code, message }
 *
 * AudioPort（语音前台只用这个接口，测试时换成假的）：
 *   const audio = new AudioPort({ helperPath?, args?, env?, tracer?, onLog?, spawnImpl? })
 *   await audio.start({ inputRate, outputRate, frameMs, ear? }) → { mic, aec, route, detail? }   mic 不是 'ok' 时不抛错，返回状态
 *   audio.play(stream, pcm: Buffer)        audio.end(stream)
 *   await audio.clear(stream?)             → { stream, ms } | null     被清掉的那一句实际放出的毫秒数；没有在放时是 null
 *   audio.setMuted(muted)                  audio.setGated(gated)
 *   await audio.stop()                     await audio.dispose()        dispose 结束进程
 *   audio.on('frame'|'level'|'played'|'status'|'permission'|'ear'|'heard'|'clipped'|'silent'|'error'|'exit', listener) → off
 *     'frame' { pcm: Buffer, seq }   'level' { input, output }   'played' { stream, ms, done }
 *     'status' { mic, aec, route, detail? }   'permission' { mic: 'asking' }   'error' { code, message }
 *     'ear' { state, detail? }   'heard' { n, text, final, silenceMs }
 *     'exit' { code, signal }（只在放弃重启时发；之后再 start() 会重新试）
 *   clear 一定只回一条 played（done 为 false）：没东西可清时 stream 是空字符串，端口据此返回 null。
 * 音频帧不进轨迹，也不进日志。
 */

/**
 * 外壳消息的增补：对话的几条，在外壳和语音前台之间走。声音本身不经过外壳。
 *
 * 主机 → 外壳：
 *   { type: 'voice',  available: boolean, state: 'off'|'connecting'|'live'|'ended', muted?: boolean, gated?: boolean,
 *                     screen?: 'unavailable'|'off'|'on'|'paused', quiet?: boolean, local?: boolean,
 *                     reason?: 'user'|'agent'|'idle'|'limit'|'error', error?: { code, message, open? } }
 *                     quiet：用户让它别出声（“先别说了”，或者点了光珠）。它照样听、照样做，要说的只写在气泡里；
 *                     直到用户让它说（“你说吧”，或者再点一下）或者对话结束。没有 quiet 等于 false。设置里没开“说出声”的，
 *                     connecting 就带着它：从点开的那一刻起就是不出声的
 *                     local：只听不说（听写）。它不出声，也就没有停嘴；也没有“结束”钮，不想让它听就点麦克风。没写照刚才的，
 *                     一开始是 false。实时对话接不上、换成听写顶着时，会在对话中间变成 true，下一次再点开变回 false
 *                     screen：这个语音模型能不能看屏幕、此刻是不是在看。'unavailable' 时外壳不画屏幕钮；
 *                     'on' 时屏幕上必须有看得见的标记（见 docs/UX.md“对话”）；'paused' 是因为隐私规则暂时没在发
 *                     available：配置了语音档案（外壳据此决定画不画麦克风钮）。外壳 hello 之后先发一条。
 *                     state：off 没开；connecting 正在接通（含等用户答系统的麦克风授权）；live 开着；ended 刚结束，
 *                     带 reason。limit 是聊满三十分钟了，它不是出错；reason 为 error 时带 error
 *                     （code：'mic_denied'|'mic_unavailable'|'connect'|'dropped'|'audio'。那一家怎么了，和设置命令用的是同一套代号：
 *                     'no_key'|'bad_key'|'no_money'|'region'|'no_access'|'no_model'|'busy'|'offline'|'certificate'|'down'，bad_key 是填了、那一家不认。
 *                     本机听写开不了还有两种：'ear_missing' 没装听写模型，装上就行；'ear_unsupported' 装了也没用：这台电脑用不了，
 *                     或者系统听写不支持选的这种话，要换一种语音服务）。error.open 和 state 的 pause.open 一样，去设置里改得好的才带
 *                     （host/app/launcher.mjs 的 FIXED_IN）。ended 之后不再另发 off：外壳显示完结束的样子自己回到没开的状态
 *   { type: 'voice_level',  input: number, output: number }   你的音量和它的音量，0 到 1；只在 live 时发，每秒最多 30 条
 *   { type: 'voice_text',   text, final: boolean, turnId?: string }   用户正在说的话（累计文本；final 之后下一句从头开始）。
 *                                                         turnId 是用户哪一句话的编号
 *   { type: 'voice_intent', text, mode: 'act'|'guide', turnId?: string, final?: boolean }   这句话已经交给会话，外壳把它当作刚提交的那句话。
 *                                                         边听边做的带 turnId；final 为 false 表示用户还在说，交的是已经说完的那几段
 *                                                         （每多说完一段再发一次，text 每次给全的）。没有 final 等于 true
 *
 * 外壳 → 主机：
 *   { type: 'voice',   action: 'start'|'stop'|'mute'|'unmute'|'screen_on'|'screen_off'|'quiet_on'|'quiet_off' }
 */
