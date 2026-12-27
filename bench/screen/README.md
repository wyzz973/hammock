# 假桌面

无窗口浏览器里的一块仿 macOS 桌面，对外实现 `docs/dev/screen.md` 第 2 节的驱动协议。`host/screen` 的会话分不出它和真电脑，于是看图、想、动键鼠、再看这条链路可以随便跑：不碰用户的屏幕和键鼠，不出窗口，不出声，页面全部断网。

## 跑题

```sh
node bench/screen/run.mjs                              # 练习题各跑一次：真的会话，真的模型，要花钱
node bench/screen/run.mjs --only note-new,shop-*       # 只跑这几道
node bench/screen/run.mjs --tag 拖,改口                 # 只跑这几类；--list 看有哪些
node bench/screen/run.mjs --profile <档案> --repeat 3   # 换动手的模型，多跑几次
node bench/screen/run.mjs --careful <档案|off>          # 看得更准的那个：想一想、在地图上找路
node bench/screen/run.mjs --only x --save <目录>        # 把模型每次看到的画面、写的指令、点的地方都存下来
node bench/screen/run.mjs --verbose --json <文件>       # 每题印出写了什么；逐题结果存成 JSON
node bench/screen/run.mjs --exam                       # 考试题：只印编号、对错、时间
node bench/screen/run.mjs --answers                    # 不问模型，照标准答案做一遍：题目写坏了没有，最快能多快
```

`--jobs` 是同时开几块桌面（缺省 3），`--pace` 是一秒说几个字（缺省 4.5，0 是整句一次给全），`--file` 换一份题。

时间从整句话交给会话那一刻算起，负数是话还没说完就做了，用户看确认卡的时间不算。真机上还要加上听写判定“说完了”的时间。

- 第一下：说完到第一个动作。
- 最后一下：说完到最后一个动作，也就是他看见做完的时刻。
- 收尾：说完到会话说“做完了”。多出来的是核对。

对不对只看桌面自己的状态、画在屏幕上的东西和给用户看的字，不看模型说自己做成了没有。

### 考试题

`exam.mjs` 只用来考，不许照着改提示词、改循环，所以跑分不印内容。成绩差了，加 `--save` 存一份，由改题的人看 `过程.txt`，只说是哪一类毛病。改题的人自己要看，加 `--full`。

改了判法，前后的分数就不能直接比：把同一次跑分按新旧两种判法各写一遍。

## 写一道题

题目长什么样、有哪几项，写在 `play.mjs` 开头。最小的一道：

```js
{
  id: 'note-new', tags: ['打开应用'],
  say: '打开被忘录，新建一条，写上周五下午四点去取眼镜',
  check: (c) => ({ 记下了: note(c, '周五下午四点', '取眼镜'), 旧的没动: notesKept(c) }),
  solve: ['open "备忘录"\npress cmd+n\ntype "周五下午四点去取眼镜"\ndone "记好了"'],
}
```

- 话照人说的写，带上听写会写错的同音字。
- `check` 里每一样写一句话，错的时候看得出错在哪儿。除了“做成了”，还要写“别的没动”。
- `solve` 是标准答案，一项是模型的一次回话。画出来的界面没有控件，位置用 `h.at('名字')` 现算；名字是应用用 `data-mark` 或者画布的 `g.mark()` 登记的。
- 做法不止一种的，把别的做法写进 `also`；看着像做了、其实不对的写进 `never`。自检会照着各做一遍，一个要判对，一个要判错。
- 查状态的小工具在 `shorthand.mjs`，判圈画、话里的数、画的图在 `judge.mjs`。

## 自检

`scripts/test.sh browser` 跑 `test/` 里的四份，半分钟左右：

| 文件 | 查什么 |
|---|---|
| `protocol.test.mjs` | 驱动协议，每个方法至少一条 |
| `driver.test.mjs` | 应用像不像真的：滑块、菜单、日期框、快捷键 |
| `judge.test.mjs` | 判对错的工具，不开浏览器 |
| `aim.test.mjs` | 准头测试那一页 |

`cases.test.mjs` 不在里面，因为它连考试题一起查：两份题照标准答案都判对，什么都不做都判错。改了题目的人自己跑，约 3 分钟。只跑一份的，照[开发文档](../../docs/dev/README.md#测)那样先隔开设置。

改了应用或者 `fake-native.mjs`，跑完上面这些，再跑一遍 `run.mjs --answers`。

## 文件

| 路径 | 内容 |
|---|---|
| `browser.mjs` | 启动无窗口浏览器，用 Node 自带的 WebSocket 说 CDP |
| `fake-native.mjs` | `FakeNative`，接口和 `host/native/native-helper.mjs` 的客户端一样 |
| `params.mjs` | 每个方法收哪些参数、什么范围，照真驱动的清单写：多一个、写错一个都当场报错 |
| `eye.mjs`、`keys.mjs` | 画面流、比较画面、存图；键名 |
| `native-module.mjs` | 让主机把假桌面当驱动用 |
| `desk/` | 桌面网页：`kernel.js` 窗口、菜单、程序坞、键盘，`ax.js` 控件清单，`words.js` 认字和找位置，`apps/` 一个应用一份 |
| `play.mjs`、`run.mjs` | 放一道题；挑题、跑分、印结果 |
| `cases.mjs`、`exam.mjs` | 练习题、考试题 |
| `answers.mjs`、`shorthand.mjs`、`judge.mjs`、`overlay.mjs` | 照标准答案回话的“模型”；题目的小工具；判对错；把圈和点画到存下来的图上 |
| `testing.mjs`、`test/` | 测试 |

加一个应用：在 `desk/apps/` 放一份 `<名字>.js`（和同名 `.css`），开头照 `calc.js` 写 `Desk.app({ … })`；网站是 `Desk.site({ … })`。文件放进去就会装上。目录里不放 `.html`，网页由 `desk/page.mjs` 拼。

## 给主机用

整条链（主机、外壳端口、会话、模型）一起跑，把假桌面当驱动：照[开发文档里那条命令](../../docs/dev/README.md#用假的跑一整套)，驱动换成这一个，再说桌面上先摆着什么：

```sh
HAMMOCK_SCREEN_NATIVE_MODULE=bench/screen/native-module.mjs HAMMOCK_SCREEN_DESK='{"open":["notes"]}'
```

- `HAMMOCK_SCREEN_DESK` 里能写什么，见 `native-module.mjs` 开头。
- 那条命令里模型是假的，照 `HAMMOCK_SCREEN_SCRIPT` 写的做，换成这块桌面上有的东西。想接真的模型，去掉 `HAMMOCK_SCREEN_PLANNER_MODULE`，`HAMMOCK_SECRETS_FILE` 也别再挡着你的密钥。
- 不要只带这两个变量就起 `node host/server.mjs`：别的都会是真的，用你自己的设置、麦克风和平时那个端口。

## 浏览器

先看环境变量 `HAMMOCK_HEADLESS_BROWSER`，没有就用 `~/Library/Caches/ms-playwright/chromium_headless_shell-*` 里最新的一份。只认无窗口的那种，从不用用户的 Chrome。用户目录建在系统临时目录里，退出时删掉。

## 它看不出来的

- 真应用的脾气：读不到控件的窗口、慢的控件清单、点了要等很久的。假桌面的控件清单是从网页算出来的，比真的全。
- 截图和认字的快慢、认错的字：画布上的字是自己登记的，`locateText` 从不认错。看一眼、读控件的时间是垫出来的（20 毫秒、80 毫秒），不是量出来的。
- 系统权限、别的 Space、全屏应用、几块屏。
- 听写。话是照着字数分段交的，没有声音。

这些要在真机上看。
