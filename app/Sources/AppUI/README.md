# AppUI：引导和设置两扇窗

只管界面：不起主机、不读设置文件、不自己去问系统。设置从 `SettingsModel` 来，权限和打开链接从 `Outside` 来；换成假的，就能不上屏地画图、跑测试。

## 哪些文件放哪儿

| 目录 | 是什么 |
|---|---|
| `Onboarding/` | 引导：走到哪一屏（`OnboardingFlow`）、每一屏（`Steps/`）、最后试一句（`Trying`）、语音识别和麦克风（`Hearing/`）、带他去授权（`Giving/`，设置窗口也用） |
| `Settings/` | 设置：六页，一页一个文件；换模型和语音（`Picking`）、添加和编辑服务商的几张小窗、录快捷键（`KeyRecorder`）、只有它要向系统要的（`SettingsOutside`） |
| `Theme/` `Parts/` `Stage/` `Model/` `Windows/` | 两扇窗共用。改之前先看另一扇窗怎么用的 |

只有一扇窗用得着的零件，放进那扇窗自己的目录。引导每一屏的每一种样子都在 `Tests/AppUITests/Samples/GuideShot.swift` 里，用假的门把真的流程走到那儿；`AppUIShots` 照它出图。

## 搭一页

```swift
Page("通用") {
    CardGroup {
        Row("执行时保持屏幕常亮") {
            Switch("执行时保持屏幕常亮", isOn: now.settings.screenKeepAwake.using) { model.change(.screenKeepAwake($0)) }
                .off(now.settings.screenKeepAwake.from == .env)
        }
    }
}

StepPage("设置语音", dots: StepDots(.hear, done: flow.given), back: flow.back) { 中间的东西 } buttons: {
    LinkButton("跳过") { … }
    GoButton("继续") { … }
}
```

`model.change` 马上返回，画面先变；没改成会自己变回去，窗口底下说一句；要重启主机的它会叫。页面都不用管。

添加服务商用 `model.connecting(.model, to: "deepseek")`，放进 `@State`：填 `key`、`fields`（`neededFields` 说要哪几格）、`needsModel` 是真的还要填 `model`；看 `ready` 和 `phase`，叫 `tryAndSave`（先测，通过了再存）、`cancel`；页面走了叫 `forget`，把密钥清掉。

能选的模型显示 `choice.name`，别用 `label`：里面有给开发的人看的说明。一样东西现在用不用得上看 `ready`，不能只看 `why`。

`StepPage` 的标题底下没有放说明的地方：看不懂先改画面和控件。只有数据发给谁、怎样中断这两种写成 `Facts`（一样一行，前面一个小图标），出错和下一步写成 `StateLine` 或 `Hint`。每一屏都给 `back`，它也是 Esc；“跳过”会记下来，不占快捷键。

设置的每一行默认只有标签和控件，页标题和卡片下面都不写说明。`Row` 的第二个参数只留给三种话：数据发给谁；会删除、花钱、中断的后果；出错怎么办。可选的、没验证过的用 `badge:`，密钥尾号和地址用 `aside:`。文案照 `docs/dev/writing.md`。

设置里换模型、换语音都走 `Picking`，别直接 `model.change`：没密钥的它先弹出来填；会多发给谁的，先问主机改了以后的 `sees`（`SettingsModel.propose`）、问他一句，点了头才真的存；不答应、没答就关窗，什么都没写过。

## 零件

| 要什么 | 用什么 |
|---|---|
| 按钮 | `GoButton`（一屏一个，回车按它）、`SmallButton`（`.tint` `.danger`）、`LinkButton`（`.blue` 是链接） |
| 挑一个 | `Tiles`（几块，前面能带图标 `glyphs:`）、`Ways`（并排的卡）、`Popup`（`Part(folded: true)` 收进下一级）、`Choosing`（样子自己画）。方向键走到哪个就挑哪个；挑一下会改设置、弹小窗的只移焦点，空格或回车才挑（`Ways`，和 `Choosing` 的 `strolls:`） |
| 勾不勾 | `CheckTile`：和一列的 `Tiles` 一个样子，左边多一个圈，整块都能点。键盘走到了按空格勾，回车留给往下走的按钮 |
| 开关、填字 | `Switch`、`LineField`（`trailing:` 放框里靠右的链接）、`KeyField`（`tail:` 是存着的末 4 位）；小窗里头一格写 `focused: true`，光标自己过去 |
| 卡片 | `CardGroup` 里放 `Row`，行尾的状态用 `Tag`，名字后面的小标签用 `Badge`；什么数据发给谁是一张表 `FlowTable` |
| 到哪儿了 | `StateLine`（`.wait` `.ok` `.no`）、`Spinner`、`AfterAWhile`、`DoneMark`、`Meter`；引导走到第几步是 `StepDots` |
| 小窗 | `.innerSheet(item) { InnerSheet("添加 OpenAI") { FormLine("API 密钥") { … } } status: { … } buttons: { … } }`；几张轮着出来的外面套一个 `SharedSheet`，换的时候是同一张卡变高变矮 |
| 画出来的 | `Stage`、`CapsuleFace`、`Bead`、`SystemSwitch` 和 `SystemList`（点了真的去打开系统设置的那一页）、`SayLine`、`AppIcon`、`Icon`；带他给权限的浮条是 `Tray`，这里只有样子，摆到屏幕上、跟着系统设置走在 `Onboarding/Giving/` |

字用 `.lettering(.row, Tone.text2)`，颜色用 `Tone`（跟着深浅和对比度变）或 `Dye`（固定的），圆角用 `Round`，动画用 `look.motion(Pace.settle)`，一直动的包一层 `Ticking`，窗口看不见时会停。

选中的、正轮到的（四样进度里现在该给的那一样、浮条上正做的那一步）一律是薄荷绿，外面那一圈用 `Tone.chosen`；蓝圈（`Dye.aquaDeep`）只表示键盘在这儿。

## 念给读屏听

- 一件事做得怎么样，写成 `StateLine`：变成 `.ok`、`.no` 时自己念一次，`.wait` 不念，免得一直打断他。别的样子写的（一条横幅、一行说明）接 `.tells("未能保存", .no)`，规矩一样。
- 换掉一整屏的，标题接 `.landing()`：开着旁白时焦点先落在它上面，从头念起；没开的，标题不占 Tab。`StepPage` 已经接好了。
- 只有画面上看得出来、又没有地方写的，才直接叫 `Aloud.say(…)`。别处不要自己发 Announcement；测试把 `Aloud.say` 换成记一笔。

## 带他去给权限

两扇窗用的是同一个 `Granting`（`Onboarding/Giving/`）：打开系统设置的那一页，旁边浮一条告诉他怎么做（拖进去、打开开关，或者一步一步点 +）；给了，打个勾，把原来的窗口带回来。

设置窗口里已经接好了，页面上叫一声就行：

```swift
SmallButton("打开系统设置", kind: .tint) { around.grant(.control) }
```

隔一会儿问一次、给了念给读屏听、重启主机去用它，都在 `Surroundings.grant` 里；`around.permissions` 会跟着变，`around.granting.permission` 是正带着他给的那一样。他点了浮条上的“返回”、关了系统设置、关了这扇窗，浮条都自己收。只给了几个应用的（`Permissions.control == .some`），步骤会改成先移除再加一次。

测试里：`SettingsScene.open(.access, …, door: door)`，`door.waits = .quick`，`door.finder.windows` 是系统设置开在哪儿，浮条看 `door.bars`。

## 几条规矩

- 他点了一下才冒出来的话（失败、重试），离底下近的接 `.revealed()`：字放大了，可能在一页的外面，自己滚过去让他看见。就地换了一句的，把那句话给它：`.revealed(话)`，换一句滚一次。
- 能按的都包着 `Press`，所以 Tab 走得到、焦点看得见。回车和 Esc 按哪个由 `slot` 定，小窗开着时归小窗。
- 自己原因按不了的写 `.off(…)`，别写 `.disabled(…)`：小窗盖上来时底下整个是 disabled，那时照旧灰着的只有前一种。
- 能按能填的都要有给读屏念的名字，就是构造时的第一个参数。`ReaderTests` 会逐屏查。
- 字放大、少动画、降低透明度、增强对比度都在 `look` 里，别各自去问系统。
- 半透明的、会整块淡入淡出的，影子写 `through: true`，不然影子从底下透出来，发灰。
- 出错怎么说只写在 `Model/Trouble.swift`：发生了什么，下一步做什么；会发给谁只用 `Wording.flows`、`Wording.each` 和 `Wording.leaving`。叫法照 `docs/dev/writing.md` 那张表，`NamesTests` 会查。
- “已连接”只写给这扇窗里真测通过的（设置是 `Picking.tried`，引导是 `Thinking.proven`）；没通过也要存的，写刚测出的错；只是存着密钥的写“已添加”，或者不写。关窗就忘，不另存。
- 名字填进句子里时两边先空一格，整句写完接 `.snug`：名字是中文的，空格自己收掉。
- 写死的话里有引号的，写成 `Text(verbatim: "…")`：不写 verbatim 会当成要翻译的英文来排，引号两边比别处的窄。
- 不用资源包，不写 `#filePath`：安装包只拷可执行文件，里面也不许有家目录的路径。
- 自己的类型别叫 `Section`；胶囊形状写 `Capsule(style: .circular)`。

## 看样子、跑测试

在仓库根目录：

```sh
swift run --package-path app AppUIShots <放图的目录> [图名…]   # 把窗口画成图，深浅各一张；不写图名就全画
swift test --package-path app --filter AppUITests
```

图名看开头：`guide-` 是真的引导窗口（每一屏的每一种样子，名字在 `GuideShot`），`window-settings-` 和 `settings-` 是真的设置窗口、它的每一页每张小窗（`SettingsScene`），`giving-` 是带他给权限的浮条，`parts` 是零件总览，`drag`、`steps` 这几张是浮条摆在系统设置旁边（那扇系统设置是画的），`strip-` 是引导里那块舞台一格一格醒过来，`focus-` 是按着 Tab 走一圈。后面带 `big` `bigger` `solid` `strong` `calm` 的，是开了辅助功能以后的样子；`settings-…+big` 这些和 `focus-` 要点名才画。

假的东西都在 `Tests/AppUITests/Samples/`：

- 现状是 `SampleStatus`，真的设置命令录下来的，怎么重录写在 `FreshStatus.swift` 顶上。设置命令、启动器、“打开链接”在 `FakeSettings.swift`；麦克风、语音识别、系统设置的窗口、浮条在 `FakeDoors.swift`；已装应用、键盘、代理、许可证在 `FakeOwn`。
- `GuideStand` 把它们搭成能从头走到尾的引导，`SettingsScene.open(…)` 搭好一扇设置窗，`TestWindow.open(…)` 把一块界面放进没上屏的真窗口。
- `Finger` 照读屏念的名字去按、去挑菜单（菜单不会弹到屏幕上），`Pretend.press(.tab, in:)` 按键，`Reader.read(_:)` 像读屏那样念一遍。
- 拿 `FakeOutside` 建的窗可以叫 `show()`，它只记一笔；`RoomWindow.present()` 会真的摆到屏幕上，测试和出图里不许叫。用得着主线程的测试写在 `extension Screens { }` 里，一条一条跑。

整个启动器带着真的设置命令走一遍的在 `Tests/AppCoreTests/WholeAppTests.swift`；连主机也是真的、从引导第一屏走到替他把事做完的在 `WholeRoadTests.swift`。
