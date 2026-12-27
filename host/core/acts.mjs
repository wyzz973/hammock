/**
 * 动作标准：人在电脑上的每一种动作，只在这里规定一次——怎么写、什么意思。
 *
 * 给模型的说明（models/dialects/screen.mjs 的 screenRules）、哪些词算哪个动作（同一个文件的 parseCommand）、动手的（screen/hands.mjs
 * 和 screen/ink.mjs 的 _动作名）、测试面板的项目（host/http/aim/aim.js 的 KINDS）、文档（docs/dev/acts.md）都照这张表；acts.test.mjs 对着表一项一项查，少一处就报错。
 *
 * 只写动作，不写场景：没有“在某某应用里怎么点”。要指着东西的动作，目标都用同一种写法，都走同一条找目标的路（screen/match.mjs）。
 */

/**
 * @typedef {Object} Act
 * @property {string} verb        读成指令之后叫什么；hands.mjs 或者 ink.mjs（说和画的）里有一个同名的 _verb
 * @property {string} write       怎么写
 * @property {string} means       什么意思，给模型看的一句
 * @property {string[]} [words]   写成这些也认
 * @property {Object} [as]        读成指令时带上的（按哪个键、连按几下）
 * @property {boolean} [held]     前面能加修饰键：cmd+click
 */

/** @type {{title:string, note?:string, acts:Act[]}[]} */
export const ACTS = [
  {
    title: '鼠标', note: '前面都可以加按住的键：cmd+click 多选一个，shift+click 一直选到这儿，option+drag 拖一份复制的，cmd+scroll 放大缩小',
    acts: [
      { verb: 'click', write: 'click <目标>', means: '点一下；要点几下，就写几行', words: ['left_click', 'tap'], as: { button: 'left', count: 1 }, held: true },
      { verb: 'click', write: 'double_click <目标>', means: '连点两下：打开；在字上是选中这个词', words: ['doubleclick', 'dblclick'], as: { button: 'left', count: 2 }, held: true },
      { verb: 'click', write: 'triple_click <目标>', means: '连点三下：选中这一行', words: ['tripleclick'], as: { button: 'left', count: 3 }, held: true },
      { verb: 'click', write: 'right_click <目标>', means: '点右键：出菜单', words: ['rightclick', 'context_click'], as: { button: 'right', count: 1 }, held: true },
      { verb: 'click', write: 'middle_click <目标>', means: '点中键：链接在后台新标签里打开', words: ['middleclick'], as: { button: 'middle', count: 1 }, held: true },
      { verb: 'hold', write: 'hold <目标> <毫秒>', means: '按住不动，到时间松开：长按才出来的、按着才录音的', words: ['long_press', 'longpress', 'press_and_hold', 'click_and_hold'], held: true },
      { verb: 'hover', write: 'hover <目标>', means: '移过去停住，不按', words: ['move', 'move_to', 'mouse_move'], held: true },
      { verb: 'drag', write: 'drag <目标> to <目标>', means: '按住拖过去再松开：搬文件、挪位置、框选、在画布上画线。要拐弯就接着写 to；要先按住一会儿才拖得动的，最后写 hold <毫秒>', words: ['stroke', 'drag_to', 'left_click_drag'], held: true },
      { verb: 'drag', write: 'drag <目标> along <目标> to <目标>', means: '按住，沿着画面上现成的一条线描过去再松开（曲线、虚线、轨道、图形的边）。along 后面写是哪条线，怎么弯不用你写', held: true },
      { verb: 'chase', write: 'chase <上面任一种点法> <目标>', means: '认准这一个的样子，点它；再冒出来和它长得一样的，本机马上照同一种点法接着点，不用回来问你，一会儿没有新的了才回来，如 chase click [气泡] x,y。冒出来一个点一个、把一样的都点掉，用它；要点的已经在画面上了才写；下一个要怎么弄得先看一眼才知道的，不用', words: ['whack'] },
      { verb: 'scroll', write: 'scroll <up|down|left|right> <像素> [<目标>]', means: '滚动，往哪边就是看哪边的内容；一页里分好几块各滚各的，目标写要滚的那一块。像素写 end 是一直滚到头；写 until "<字>" 是一直滚到看见这几个字', words: [], held: true },
      { verb: 'down', write: 'mouse_down <目标>', means: '只按下，不松开：要按着看一眼、再决定拖到哪儿的才用。后面 hover 就是拖着走', words: ['mousedown', 'left_mouse_down'], held: true },
      { verb: 'up', write: 'mouse_up [<目标>]', means: '松开', words: ['mouseup', 'left_mouse_up', 'release'], held: true },
    ],
  },
  {
    title: '键盘',
    acts: [
      { verb: 'type', write: 'type "<文字>"', means: '接着光标往下打字，换行写 \\n', words: ['type_text', 'input', 'write'] },
      { verb: 'press', write: 'press <键> [几下]', means: '按一下键：return、esc、tab、space、delete、up、down、cmd+c、cmd+shift+t；正在放的歌和视频：playpause、next、previous', words: ['key', 'hotkey', 'press_key', 'shortcut'] },
      { verb: 'hold', write: 'hold <键> <毫秒>', means: '按住一个键不放，到时间松开', words: ['hold_key'] },
      { verb: 'fill', write: 'fill <目标> "<文字>"', means: '点进这个输入框，把里面原来的整个换成这些字', words: [] },
      { verb: 'set', write: 'set <目标> <值>', means: '滑块、旋钮一次拖到这个数，画出来的、清单里没有的也行；开关、勾选框写 on 或 off；下拉菜单写要选的那一项', words: ['set_value', 'slide'] },
    ],
  },
  {
    title: '应用和窗口',
    acts: [
      { verb: 'open', write: 'open "<应用名>"', means: '打开应用，或者切到它', words: ['open_app', 'launch'] },
      { verb: 'url', write: 'url "<网址>"', means: '用浏览器打开。只写你确定有的网址', words: ['open_url', 'goto'] },
      { verb: 'search', write: 'search "<要查的>"', means: '上网搜。不知道网址就用它，不要猜', words: ['web_search'] },
      { verb: 'window', write: 'window "<窗口标题>"', means: '切到开着的某个窗口', words: ['use_window'] },
      { verb: 'volume', write: 'volume <0 到 100|up|down|mute|unmute>', means: '这台电脑的音量', words: [] },
    ],
  },
  {
    title: '看',
    acts: [
      { verb: 'wait', write: 'wait <毫秒>', means: '只在看得出还在加载、转圈时用：等画面变，一变就给你看', words: ['sleep'] },
      { verb: 'watch', write: 'watch "<在等什么>"', means: '一直守着画面，一变就给你看，守多久都行。他叫你等着、盯着的用它', words: ['monitor'] },
      { verb: 'zoom', write: 'zoom <目标>', means: '太小看不清，放大这一块再给你看', words: ['observe'] },
    ],
  },
  {
    title: '说和画',
    acts: [
      { verb: 'say', write: 'say "<一句话>"', means: '写成字幕给他看', words: ['reply', 'answer', 'caption', 'ask'] },
      { verb: 'ink', write: 'circle|underline|mark|box <目标> ["<标签>"]', means: '在屏幕上圈出来、划线、涂亮、框住，旁边可以带几个字' },
      { verb: 'ink', write: 'arrow <目标> to <目标> ["<标签>"]', means: '画一个箭头' },
      { verb: 'label', write: 'label <目标> "<字>"', means: '在那儿写几个字' },
      { verb: 'ink', write: 'pen x,y x,y x,y x,y', means: '在屏幕上手绘一条平滑的线给他看，点多一些才圆。要画进画图软件的画布里，用 drag' },
      { verb: 'route', write: 'route <目标> to <目标>', means: '在地图上画出从这儿到那儿怎么走。沿哪几条路、怎么说明，本机来补，你不用再解释' },
      { verb: 'clear', write: 'clear', means: '把画的都擦掉' },
    ],
  },
  {
    title: '收尾',
    acts: [
      { verb: 'pick', write: 'pick <名字>（<凭什么>）、……', means: '他要的是一批里符合条件的那几个时，动手之前先写这一行：一个一个对过，符合的都列出来' },
      { verb: 'done', write: 'done "<做成了什么>"', means: '他要的都好了', words: ['finish'] },
      { verb: 'none', write: 'none', means: '这句不是叫你做事，也不用回答', words: ['noop'] },
    ],
  },
]


/** 给模型看的说明：分好组，一行一样。 */
export function actsText() {
  const pad = (s) => s + ' '.repeat(Math.max(1, 30 - [...s].reduce((n, c) => n + (c.charCodeAt(0) > 0x2e80 ? 2 : 1), 0)))
  return ACTS.map(({ title, note, acts }) => [`${title}${note ? `（${note}）` : ''}：`, ...acts.map((a) => `${pad(a.write)}${a.means}`)].join('\n')).join('\n')
}

/** 没写按多久的，按这么久（毫秒）。 */
export const HOLD_MS = 800
/** 最多按这么久。 */
export const MAX_HOLD_MS = 10_000
