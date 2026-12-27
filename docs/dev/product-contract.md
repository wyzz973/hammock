# 应用、设置和权限的约定

启动器、主机、设置命令之间怎么说话，用户的文件怎么存，都在这里。代码注释按节号引用它，**节号不许变**。怎么改见第 9 节。

看屏幕、动手、听的规则不在这里，在 [screen.md](screen.md)。

## 1. 名字和标识只有一处

`packaging/product.json` 是唯一的来源：

```json
{ "name": "Hammock", "version": "0.1.0", "build": 1,
  "bundleIds": { "app": "io.github.wyzz973.hammock", "driver": "io.github.wyzz973.hammock.driver", "shell": "io.github.wyzz973.hammock.shell",
    "audio": "io.github.wyzz973.hammock.audio", "node": "io.github.wyzz973.hammock.node" },
  "minimumSystem": "26.0", "repository": "" }
```

- 包只有一种，自己用的和给别人的是同一套名字和标识。
- 代码里不许写死产品名；实时对话的提示词里它自称什么，也从这里取。
- 主机读它用 `host/core/product.mjs`，按相对路径 `../../packaging/product.json`；打包时原样放到 `Resources/packaging/`，两处相对位置相同。
- 启动器从自己的 `Info.plist` 读名字和版本，由打包脚本写进去；它给主机的环境里带 `HAMMOCK_PRODUCT_NAME`，外壳和音频从这里取，没有就用 `Hammock`。
- `HAMMOCK_*` 变量名、`~/.config/hammock/`、`~/.local/state/hammock/`、`@hammock ` 行首、消息里的字段名都是内部约定。

## 2. 三种模型

| 种类 | 干什么 | 档案 | 写在哪个键 |
|---|---|---|---|
| 听写 | 把说的话变成字 | `host/voice/profiles/`，`capabilities.speaks` 为 false | `voiceProfile` |
| 基础模型 | 看屏幕、动手 | `host/models/profiles/` | `screenProfile`、`screenCarefulProfile`、`screenStandbyProfile` |
| 实时对话 | 边听边说 | `host/voice/profiles/`，`speaks` 不为 false | `voiceProfile` |

听写和实时对话二选一（设置的“语音”页：语音识别、实时语音、关闭），所以共用 `voiceProfile` 一个键。基础模型始终要有。听写和对话的规矩在第 8 节。

## 3. 用户的文件

都在 `~/.config/hammock/`（`HAMMOCK_CONFIG_DIR` 可以换），0600，目录 0700：

| 文件 | 谁写 | 装什么 |
|---|---|---|
| `config.json` | 设置命令 | 第 5 节的键 |
| `models.json` | 设置命令 | 用户自己接的服务和模型，不含密钥 |
| `credentials.json` | 设置命令 | 设置里填的密钥 |
| `secrets.env` | 用户自己 | 手写的密钥，一行一个 `名字=值`。只读，永远不写、不删 |
| `shell.json` | 外壳 | 快捷键、要不要动画、胶囊摆在哪。别处只读 |

**怎么写。** 先写同目录的临时文件再改名；写成以后另存一份同样的 `<文件>.bak`（是“最后写成的那份”，不是改之前那份：不让删掉的密钥、改掉的选择借备份回来）；手改过的，下次读到它是好的，备份也跟着换成新的；**只动要改的键**，不认识的键原样留；不把缺省值和环境变量里的密钥写进去。原文件不是合法 JSON 时拒绝写，返回 `settings_broken`，不覆盖。是链接的，换它指到的那份。`shell.json` 由外壳写，也是先写临时文件再改名、只动自己的键，不留 `.bak`；它和目录的权限放宽了的，写的时候顺手收紧。

**读坏了。** 先用 `.bak`；没有就用缺省值，但凡是“发给谁”的都从严（`voiceProfile` 当 `on-device`，细看和顶班当 `off`），并且报出来。文件不存在不算坏，用缺省值。

**密钥先用谁。** `credentials.json`，然后环境变量，最后 `secrets.env`。后两处的变量名一样，每一家叫什么写在 `host/models/vendors.json` 的 `env`。两个例外：

- DeepSeek：`config.json` 里的 `api_key`、`base_url` 排在环境变量前面，不看 `secrets.env`。
- 自己搭的反代：地址是 `HAMMOCK_PROXY_BASE_URL`，密钥是 `HAMMOCK_PROXY_KEY_A`（上面的 xAI）和 `HAMMOCK_PROXY_KEY_B`（上面的 OpenAI）。只能手写，设置窗口里没有这一家。

在设置里填的密钥只发给目录里的官方地址，不和别处写的地址混用。

`credentials.json`：

```json
{ "version": 1, "keys": { "deepseek": { "key": "…" }, "c_7f3a": { "key": "…" } } }
```

放在哪：设了 `HAMMOCK_CONFIG_DIR` 就在那里；否则设了 `HAMMOCK_SECRETS_FILE` 就和那个文件同一个目录（测试靠它和本机隔开）；否则在缺省目录。自己填地址的服务，那一条另存一个 `baseUrl`，和 `models.json` 现在的地址对不上就不给密钥。

`models.json`：

```json
{ "version": 1,
  "connections": { "openai": { "vendor": "openai" }, "c_7f3a": { "vendor": "compatible", "name": "我的服务", "baseUrl": "http://localhost:11434/v1" } },
  "models": [ { "id": "m_1", "kind": "model", "connection": "c_7f3a", "model": "qwen3-vl:32b", "label": "Qwen3-VL", "capabilities": {}, "tuning": {}, "limits": {}, "probed": {} } ] }
```

- `kind`：`model`（基础）、`ear`（听写）、`live`（实时对话）。同一家的密钥三种共用。
- 自己加的模型编号 `m_` 开头，可以直接写进第 2 节那几个键；自己填地址的连接编号 `c_` 开头。
- 厂商要的额外几格放 `connections` 里的 `fields`，例如 `{ "workspace": "llm-…" }`。目录里 `vendors[].fields` 每项是 `{ id, name, hint, url, kinds }`：叫什么、怎么说、去哪儿看、哪几种模型才要。
- 用户点“测试”“测试连接”通过的，记在 `connections[编号].probed`：`{ "ear": { "型号": "日期" }, "live": { … } }`，试了哪个型号就记哪个。
- 用户自己接的听写和对话，试出来的差别放 `tuning`（怎么发）和 `limits`（多快、多大），不加新字段。
- 内置厂商的地址用目录里的，不许在这里改写；要换地址就另接一个 `compatible`。**改了地址，旧密钥作废，要重新填**，不能把旧密钥发到新地址。
- 自己填的地址，`http://` 只收这台电脑和局域网里的；公网上的要用 `https://`，不然密钥和他说的话会明文过去。手写在 `models.json` 里的也一样。

**把改名以前的设置带过来。** 这个应用改过名，改名以前的设置在 `~/.config/skydive/`。新目录里 `config.json`、`secrets.env` 都没有，旧目录里至少有其中一份，`status` 就多一项 `importable: true`（只看在不在，带不带得了要动手才知道）；设了 `HAMMOCK_CONFIG_DIR` 或 `HAMMOCK_SECRETS_FILE` 的没有。`{"op":"import"}` 把它们带过来：

- `models.json`、`credentials.json`、`shell.json`、`config.json`、`secrets.env` 里有的几份，照这个先后原样拷，权限 0600，不覆盖新目录里已经有的。带不了的（下一条），和 `config.json`、`models.json`、`credentials.json` 里解不开的，那一份不带，别的照带，回应的 `left` 里写明；拷到一半出错，就一份都不留。`app-permissions.json` 现在没有代码读它，只是一起带着。`config.json` 没带成、密钥带来了的，不知道他选过把声音发给谁，和读坏了一样从严：新的 `config.json` 里只写 `voiceProfile` 是 `on-device`，别家照样列着能选。
- 目录、文件是链接的，跟着走到底，在新目录里存成普通文件。最后落到的要是他自己的普通文件、不超过 1 MB，不然不带；拷的时候被换掉的，整次不算，报 `not_saved`。原来那几份一点不动，连“上次打开”的时间也不动；链接指到另一块盘上的，只有“上次打开”可能会变。
- 引导第一屏有得带的时候才问，缺省勾上。去掉勾点了“开始设置”，就在引导记录的 `skipped` 里记 `import`，以后不再问。有没带成的，第一屏说少了什么、为什么，按钮变成“继续”，点了才往下走；新目录里 `config.json`、`secrets.env` 还是都没有的，这时也记 `import`。
- 拷到一半被强行结束、留下的半份（`.import-` 开头），下次由设置命令清掉。

## 4. 设置命令

`app/host/settings.mjs`：启动器用包里的 node 起它，一行一个 JSON 进，一行一个 JSON 出，标准输入断了就退。主机没起来也能用。逻辑全在 `host/settings/`。启动器自己从不读第 3 节的文件。

- 请求 `{ "id": 1, "op": "…", … }`，回答 `{ "id": 1, "ok": true, "result": … }` 或 `{ "id": 1, "ok": false, "error": { "code": "…", "message": "…" } }`。`settings_broken` 的 `error` 里多一个 `path`：坏的是哪个文件。
- 过程用 `{ "id": 1, "progress": { "step": "connect"|"key"|"vision"|"words"|"task", "ok": true } }`。
- 密钥只进不出：只回 `hasKey`、`tail`（末 4 位，密钥短于 12 位时不给）、`from`。任何输出、日志、报错里都不许有密钥。
- 先来的先做。`connection.models` 和 `connection.check` 要联网，轮到了就放行，不挡后面的；也只有这两样能取消。

| op | 进 | 出 |
|---|---|---|
| `status` | | 见下 |
| `set` | `patch`：第 5 节能改的键，`null` 是恢复缺省；可以带 `dry` | 新的 `status`，外加 `restart` |
| `connection.save` | `vendor`，`compatible` 时加 `name`、`baseUrl`；`key`、`fields` 可以没有；改已有的带 `connection`；可以带 `dry` | `{ connection, restart }` |
| `connection.remove` | `connection` | `{ restart }`。还有角色用着它，报 `in_use`；密钥是他写在环境变量或 `secrets.env` 里的不删，报 `bad_request` |
| `connection.models` | `connection`，或者 `vendor`、`baseUrl`、`key`、`fields`（还没存的） | `[{ id, vision: true/false/null }]` |
| `connection.check` | 同上，加 `kind`、`model`。`on-device` 也收，只有 `kind: "ear"`，不用 `model` | 基础模型 `{ ok, code, ms, vision, coordSpace, precise }`；听写 `{ ok, code, ms, text }`；对话再加 `taskMs`。有过程 |
| `model.save` | `kind`、`connection`、`model`、`label` | `{ model, restart }` |
| `model.remove` | `model`：`m_` 开头的编号 | `{ restart }`。用着它报 `in_use` |
| `reset` | `what`：`settings`、`keys`，至少一样 | 新的 `status`，`restart` 总是 true。原来的几份移到废纸篓，不直接删；`secrets.env` 不动 |
| `import` | | 新的 `status`；有没带过来的，多一项 `left: [{ file, why: "broken"\|"unreadable" }]`：解不开，或者不是他自己的普通文件、太大。没有能带的报 `bad_request`，没带成报 `not_saved`（第 3 节） |
| `cancel` | `target`：要叫停的那一问的 `id` | 自己带了 `id` 才回；被叫停的那一问报 `cancelled` |

`restart` 是主机要不要重起：前后用到的模型、密钥、地址、设置有一样变了，就是 true。

`"dry": true` 只算不写，回 `{ status }`，是改了以后会有的样子。界面用它先问“会多发给谁”，点了头才真的存；密钥这时候只在内存里。

`status`：

```json
{ "broken": null,
  "vendors": [ { "id": "openai", "name": "OpenAI", "blurb": "…", "kinds": ["model", "ear", "live"], "keyUrl": "…", "keyRequired": true, "verified": null } ],
  "connections": [ { "id": "openai", "vendor": "openai", "name": "OpenAI", "hasKey": true, "tail": "4f2a", "from": "credentials" } ],
  "choices": { "model": [], "ear": [], "live": [] },
  "roles": { "hands": { "value": null, "from": "default", "using": "deepseek-flash", "why": "default" }, "careful": {}, "standby": {} },
  "voice": { "mode": "ear", "value": null, "from": "default", "using": "moss-ear", "why": "default", "locale": "zh-CN", "sound": true, "screen": false },
  "sees": [ { "who": "DeepSeek", "what": "screen", "when": ["always"] } ],
  "settings": { "screenKeepAwake": { "value": null, "from": "default", "using": true } },
  "shell": { "hotkey": null, "reduceMotion": null },
  "importable": true }
```

| 哪一项 | 是什么 |
|---|---|
| `broken` | null，或者 `[{ file, path, using: "backup"\|"defaults" }]` |
| `vendors[]` | `pick` 是先推荐的内置档案，`fields` 是另外要填的几格（第 3 节）。`verified` 只说基础模型，听写和对话看 `choices[].verified` |
| `connections[]` | `from`：`credentials`、`config.json`、`env`、`secrets.env`。地址不是目录里那一家的，带 `host`（只有主机名） |
| `choices` | 每项 `{ id, label, model, connection, vendor, ready, mine }`；听写和对话另带 `verified`、`more`（收在“更多”里），对话再带 `vision`、`textOnly` |
| `roles` | `hands` 动手、`careful` 细看、`standby` 顶班。`why`：有的时候 `default` `chosen` `auto` `careful_covers`，没有的时候 `off` `no_key` `not_needed` `same` `other_space` `no_vision` `missing`，意思写在 `host/models/roles.mjs`；谁给谁顶班的规则也只有那一份 |
| `voice` | `mode`：`ear`、`live`、`off`。`why`：`default` `chosen` `no_key` `unknown`。密钥有了、还差这一家另外要填的一格时，多一个 `lacking: "no_base"` |
| `sees[]` | 照现在的设置会发给谁。`what`：`screen` 画面、`words` 你说的话（文字）、`audio` 说话的声音、`names` 屏幕上和你说的读音像的几个名字、`progress` 做到哪一步。`when`：`always` 一直、`icons` 找没有字的图标、`routes` 沿着路和线走、`stuck` 卡住了、`hands_down` 动手的用不了、`listening` 你说话的时候。没有密钥、用不了的那一家不写进去；走的不是官方地址的，`who` 写成“OpenAI（经 主机名）” |
| `settings` | 每项 `{ value, from, using }`。`from` 是 `env` 时界面只读 |
| `shell` | 从 `shell.json` 读来的，只给看；怎么改见第 6 节 |
| `importable` | 有得带才有这一项（第 3 节） |

隐私页和换模型时的提醒都用 `sees`，界面不许自己推。

错误代号（两边共用，文案在界面里）：`no_key` 没有密钥；`bad_key` 那一家不认；`no_money` 没有额度了；`region` 所在的地区不开放；`no_access` 账号没开通；`no_model` 没有这个型号；`too_long` 一次发得太多；`no_vision` 看不了图；`no_words` 试听写时一个字没回来；`no_task` 试实时对话时没把事交出来；`ear_missing` `ear_unsupported` 试这台 Mac 的听写时没装、用不了；`offline` 连不上；`certificate` 证书不认；`slow` 等不到回应；`busy` 那边忙或者限流；`down` 那边出故障；`refused` 那边不肯答；`settings_broken` 设置文件读不懂；`not_saved` 文件写不进去，只读或者磁盘满；`in_use` 还在用；`cancelled` 被叫停；`bad_request` 要的不对，或者说不清的，看 message；自己填的地址回的不是模型接口（比如是个网页），也归在这里。

## 5. 设置里能改的键

写在 `config.json` 里。有环境变量的，环境变量优先，设置窗口里那一项就改不动。缺省和怎么读只有一处：`host/settings/choices.mjs`。

**设置窗口能改的十二个：**

| 键 | 环境变量 | 是什么，没写时怎样 |
|---|---|---|
| `screenProfile` | `HAMMOCK_SCREEN_PROFILE` | 动手用哪个模型。缺省 `deepseek-flash`，量过的里面最快 |
| `screenCarefulProfile` | `HAMMOCK_SCREEN_CAREFUL` | 细看：看得更准的那个。没写又配了反代的 OpenAI 密钥就用 `gpt-6.1-terra`，写 `off` 不用 |
| `screenStandbyProfile` | `HAMMOCK_SCREEN_STANDBY` | 顶班：没有细看的那个时，动手的用不了由谁顶上。没写又配了 DeepSeek 的密钥就用 `deepseek-flash`，写 `off` 不换 |
| `voiceProfile` | `HAMMOCK_VOICE_PROFILE` | 听写或者实时对话的档案，自己接的写 `m_` 开头的编号。缺省 `moss-ear`。选了哪家，声音就发给哪家；`on-device` 只用这台 Mac 的听写，声音不出去；`off` 不听 |
| `voiceLocale` | `HAMMOCK_VOICE_LOCALE` | 听哪种话。缺省 `zh-CN` |
| `voiceSound` | | 实时对话出不出声。`true` 出声，要说的全文写在屏幕上、嘴上只说一句短的；`false` 不出声。没写的也出声，只是长短都由它说，字幕写它念的。在设置和引导里第一次选实时对话时写 `false` |
| `screenHiddenApps` | | 不进画面的应用（包标识）。缺省是几个密码管理器和“钥匙串访问” |
| `screenSearchUrl` | `HAMMOCK_SEARCH_URL` | 上网搜用的网址，`%s` 换成要搜的词。缺省用必应 |
| `screenKeepAwake` | `HAMMOCK_KEEP_AWAKE` | 干活、盯着的时候不锁屏。缺省 true；写 `false`（环境变量写 `0`）就照常锁 |
| `systemProxy` | | 连模型服务走系统设置里的代理。缺省 false |
| `systemCertificates` | | 除了 Node 自带的根证书，也认这台 Mac 信任的。缺省 false |
| `checkUpdates` | | 自己去看有没有新版本。缺省 true，只有打包应用看；`repository` 空着就不查。改了不用重起主机 |

**只能手写的：**

| 键 | 环境变量 | 是什么，没写时怎样 |
|---|---|---|
| `allowedApps` | | 写了就只许动这些应用（包标识），空的什么都不许动。测试用 |
| `voiceScreen` | `HAMMOCK_VOICE_SCREEN` | 实时对话时把屏幕也给那一家看。缺省 false，只有 `capabilities.vision` 是 `screen` 的档案有用；打开了如实写进 `sees` |
| `voiceScreenPauseApps` | | 这些应用在最前面时，上面那条画面暂停。缺省和 `screenHiddenApps` 的一样 |
| `voiceEarly` | `HAMMOCK_VOICE_EARLY` | 实时对话也边听边做：说完的那几段先做。缺省 true |
| `voiceEar` | `HAMMOCK_VOICE_EAR` | 实时对话时同时开这台 Mac 的听写，动手用先听到的那份。缺省 true |
| `voiceJudgeProfile` | `HAMMOCK_JUDGE_PROFILE` | 边听边做时，判断一句话是不是叫它做事用哪个模型。缺省 `deepseek-flash` |

**代理和证书。** 启动器读系统的代理设置，总是用 `HAMMOCK_SYSTEM_PROXY`（一个网址）和 `HAMMOCK_SYSTEM_NO_PROXY`（逗号隔开）带给主机和设置命令，自己不判断开没开。用不用由 `host/core/net.mjs` 决定，在第一次联网之前生效，普通请求和长连接都走。只认管 https 的那一个：系统用的是自动配置脚本，或者只填了 SOCKS 的，不支持，设置页说清楚。启动器起主机时读一次，换了网络、代理变了，要等主机下一次起来才跟着变。

**什么时候生效。** 改完由启动器重起主机，走平时启动的那条路，不做热切换。主机报着 `busy` 时等它做完。

## 6. 启动器和主机之间

**启动器 → 主机**：标准输入，一行一个 JSON。断了，主机跟着退出。

| 消息 | 意思 |
|---|---|
| `{"type":"capsule","hidden":true}` | 菜单里点了隐藏、显示胶囊；应用又被打开一次也是显示。主机原样转给外壳，藏没藏以外壳报回来的为准 |
| `{"type":"voice","action":"mute"}` | 菜单里点了静音；另有 `unmute` 取消静音、`start` 开始聆听（胶囊藏着的先叫出来） |
| `{"type":"prefs","hotkey":"cmd+shift+k","reduceMotion":true}` | 设置窗口改了外壳管的那两样，主机校验后原样转给外壳。没提到的不动，null 是恢复缺省；动画开着发 null，关掉发 true。外壳没在跑时，启动器先把主机起来再发 |
| `{"type":"say","text":"…"}` | 替他说这一句，引导最后一屏用。当成他在胶囊里打的，走同一条路，确认卡照出，胶囊藏着的先叫出来。最长 200 字；手上有事或者没准备好就不接。日志只记收到过，不记内容 |

**主机 → 启动器**：标准输出里 `@hammock ` 开头的行，别的行都是日志。

| 消息 | 意思 |
|---|---|
| `{"type":"voice","available":…,"state":…,"muted":…,"reason":…,"code":"ear_missing"}` | 听得怎么样了。`code` 是为什么断的，和第 4 节同一套代号 |
| `{"type":"voice","available":false,"state":"off","reason":"disabled"}` | 用户自己选了不听，不是故障 |
| `{"type":"activity","busy":true}` | 手上有没有事，变了才报 |
| `{"type":"done"}` | 做完了一件事，或者答完了一句 |
| `{"type":"open","page":"model"}` | 用户在卡片上点了“打开设置”，或者在胶囊的菜单里点了“更换模型…”“设置…”。`page`：`general` `model` `voice` `access` `privacy` `about`；没写、不认识的，开在上次看的那一页 |
| `{"type":"capsule","hidden":true,"listening":"live"}` | 胶囊藏起来了、出来了，变一次报一次。`listening` 是藏之前在不在听：`live` `muted` `off`，藏着才有。主机意外没了，启动器把它写进 `HAMMOCK_CAPSULE_HIDDEN` 交给重起的那一份：胶囊接着藏，麦克风不开，叫回来时恢复成那样。只管这一次运行，不存盘 |
| `{"type":"quit"}` | 用户在胶囊的菜单里点了“退出”。启动器走平时的退出，主机跟着收尾；没有启动器的，主机自己收尾退出 |

- 启动器不认识的 `@hammock ` 行：丢掉，日志里只记类型，不记原文。
- `… listening on http://127.0.0.1:端口` 那一行一个字都不能改，启动器靠它知道主机起好了。
- 入口：`host/app/main.mjs` 导出 `start({ launcher, hooks })` 和 `stop()`。从仓库里起用 `host/server.mjs`，调 `start({ hooks: true })`；应用包里是 `app/host/entry.mjs`，调 `start({ launcher, hooks: false })`，换模块的调试钩子一律不认。
- 网页只有“点击精度测试”那几个文件，别的地址一律 404。

**启动器给主机的环境只放行这几样**（`HostLaunch.inherited`）：系统的 `HOME USER LOGNAME PATH SHELL TMPDIR LANG LC_* __CF_USER_TEXT_ENCODING`；偏好的 `HAMMOCK_CONFIG_DIR HAMMOCK_SCREEN_PROFILE HAMMOCK_SCREEN_CAREFUL HAMMOCK_SCREEN_STANDBY HAMMOCK_VOICE_PROFILE HAMMOCK_VOICE_LOCALE HAMMOCK_KEEP_AWAKE HAMMOCK_SEARCH_URL HAMMOCK_PORT`。启动器自己另外写上产品名、三个程序在哪儿、系统的代理、驱动从哪儿起，`HAMMOCK_TRACE_WORDS=0`（轨迹里不记说了什么），和胶囊藏着时的 `HAMMOCK_CAPSULE_HIDDEN`。

## 7. 权限和身份

打出来的应用只有一个身份：驱动由主机直接从包里起（`HAMMOCK_DRIVER_IN_PLACE=1`，启动器看 `Info.plist` 的 `DriverInPlace` 决定给不给），权限都记在“应用程序”里看得见的那个应用名下。从仓库里起的没有这个变量，驱动由系统单独打开，权限记在驱动自己名下。为什么这样、什么会弄坏它，见 [app/README.md](../../app/README.md#权限记在谁名下)。

- 直接起时，主机从管道给驱动一个一次性的口令，握手要带上。驱动只认起它的那个主机进程（对端 pid 等于自己的父进程），口令对了也不够。嵌在别的应用包里又没有口令的不开。
- `permissionStatus` 除了两样权限给没给，还回 `control: "all" | "some" | "none"`；请求带 `fresh: true` 时由新起的短命进程来答。直接起时，等授权的地方每 3 秒带 `fresh` 问一次；新进程说给了、驱动自己还说没有，就断开让驱动重起一份再接着做。`control` 是 `some` 时停下来说清楚。
- 权限的名字按系统版本取，只有一处：主机 `host/native/permissions.mjs`，启动器 `AppCore/PermissionNames.swift`，两边的表由一个测试比对。
- 外壳不用任何系统权限。直接起时它也跟着有了，照样不读别的应用：不看窗口标题、焦点和选中的文字。
- 听写坏了分两个代号：`ear_missing`（没装语音组件，能装）、`ear_unsupported`（这台电脑用不了，或者系统听写不支持选的这种语言，要换一种语音服务；设置里分开说）。

**打开以后先做什么。** 引导的记录在 `~/Library/Application Support/Hammock/first-run.json`：`{ "version": 1, "state": "started" | "finished", "skipped": [], "consent": { "at": "…" } }`。引导一打开就写 `started`。旁边的 `updates.json` 记上次看更新是什么时候。

| 有没有记录 | 有没有 `config.json` 或 `secrets.env` | 怎么办 |
|---|---|---|
| `finished` | 不看 | 直接起主机 |
| `finished`，带 `"again": true` | 不看 | 主机照常起，引导也接着出来，停在下一样还没给的。走完过的人点“重新运行设置向导”时写上，走完或关窗就去掉 |
| `started` | 不看 | 接着走引导，主机不起 |
| 没有 | 有 | 走引导，主机不起。权限本来就要给；已经有的设置和密钥在“模型”那一步显示出来，用户点一下确认就过，不用重填 |
| 没有 | 没有 | 从头走引导，主机不起 |

启动器不看这两个文件，表里那一格是说给人看的。走到最后一屏才起主机，在那之前不看屏幕。往外发的只有他点“连接”时的一张小图、一句现合成的“打开日历”；麦克风要在“语音”那一步点了按钮才开，只在这台电脑上量声音有多大，不存、不发。

- 引导的先后：欢迎（有以前的设置就问带不带）、模型、语音、屏幕、控制、设置完成。“模型”和最后一屏跳不过，别的可以跳过。“语音”跳过时存不进设置也照样往下走：这一回主机带 `HAMMOCK_VOICE_PROFILE=off` 起，不开麦克风，到他在设置里改了什么、主机重起为止。先后和规则只写在 `FirstRun.swift`。
- 被系统隔离着跑、或者直接在安装映像里打开时，不起主机，引导只请他先拖到“应用程序”文件夹。
- 改名以前的那个应用（标识 `ai.skydive.app`）开着时，说清楚是哪一份、请用户先退出它，不替用户关：两份应用不能同时听、同时动鼠标。先开 Hammock、后开它的也一样：主机停下，弹同一张提示。他退了，提示自己收起来，主机接着起；等他退的时候，菜单、设置窗口左下角、引导最后一屏都写“请先退出 Skydive”。靠盯着系统的应用名单发现它：它只在菜单栏，系统不给这种应用发启动通知。它留下的 `finished` 不算数。
- 没有引导窗口的包算不合格，除了试打。
- 应用再次被打开（双击、启动台、程序坞）：引导没走完的接着引导；走完的打开设置窗口，同时显示胶囊。引导、设置窗口开着时应用出现在程序坞，有主菜单，⌘, 和 ⌘Q 能用；都关了再消失。
- 拖动授权：引导里把应用图标拖进系统设置的列表。macOS 27.3 起“控制电脑”那一页不收拖动，换成编号步骤。设计在 `docs/ux/setup/`。

## 8. 听写和实时对话

**听写**

- 什么时候算一句、说完没有、喊“停”，永远听本机的；交出去的字用云端的。所以选了云端也要装系统自带的听写。
- 一家云端是一份 JSON 档案（`connector: "cloud-ear"`），有实时的 `live`、整段的 `upload`，至少一个。代码里不按厂商写分支。
- 屏幕上的名字只发给档案里写明收词表的；没有公认写法的绝不塞进 `prompt`。
- 选了云端但用不了：换这台 Mac 自己的，说一句是谁、为什么。
- 先摆出来的是 MOSS、OpenAI、豆包、硅基流动和这台 Mac 自己的（档案里的 `place`），其余收在“更多”里。厂商缺省会把声音或文字留下来的，档案里能关就关（谷歌写 `store: false`），关不了的在厂商说明里写一句。
- 有实时、整段两条路的，测试时两条都试，都通了才算试过。连一次先冻结钱的那条不试，档案里写 `session.live.holdsMoney: true`。

**实时对话**

- 只听、说、转达。看屏幕、动手、确认永远归基础模型那条路。
- 点一下才开始；主机起来时不自己开始。安静 90 秒结束。最长 30 分钟，到了就停（`reason: limit`），说清楚是到时间了，不当出错。
- `voiceSound` 是 false 时不开扬声器、不压低别的应用的声音，话都写在屏幕上；它随口应的“好”“嗯”不写。
- 没有边听边做时，也照原话认“停”“先别说了”；模型随后跟着叫的停算同一声。
- 接不上或者接不回来：说清原因，这一次改用这台 Mac 的听写。没装听写的只出卡片。
- 先摆出来的是 MOSS Live、Gemini Live、GPT-Live、千问 Live，其余收在“更多”里。
- 边听边做的判定只用 `voiceJudgeProfile` 那一家（缺省 DeepSeek），没有它的密钥就等模型自己交。不拿用户选的基础模型顶上：那是每说一段都多花一次钱。
- 确认卡开着时，嘴上说“不要”算拒绝，说“好”不算。

**档案，两种共用**

- 加一家先试能不能只加档案：`session.dialect`（同一族里的哪种说法）、`session.headers`、`session.query`。协议全新才写连接器。怎么加见 [host/voice/README.md](../../host/voice/README.md#加一家)。
- 密钥写成空格子 `$key`，听写和对话用同一份 `host/voice/connectors/fill.mjs` 往里填；没写 `headers` 就是 `Authorization: Bearer $key`。
- `endpoint` 两边一个意思：不带斜杠开头的接在这一家的地址后面，`/` 开头的接在主机后面，只有自带的档案能写完整网址。`//` 开头的不收：密钥会跟着去别的主机。
- 用户自己接的只许写路径，不许写完整网址；没写的能力一律按“不会”算。由 `host/voice/index.mjs` 的 `listUserVoiceProfiles()` 给，不混进 `listVoiceProfiles()`。
- 我们试没试过写在档案的 `verified`（日期），别处不另记一份。没用真密钥在整屏里跑过的是 null，界面不标，实测情况写在 README 的“支持的服务商”。用户自己测试通过的，记日期。
- 试的时候用的那句话，在用户自己的电脑上现合成（`/usr/bin/say -o` 写进临时文件，不出声，用完就删），包里不带录音。合成不了就说清楚。交出来的事不会真的去做。
- `connection.check` 的过程：`ear` 是 `connect` `key` `words`，`live` 是 `connect` `key` `words` `task`。
- 厂商目录 `vendors.json` 里，一家的密钥通用就只有一条（`kinds` 写全）；密钥不通用的（火山方舟和豆包语音）才分成两条。
- 厂商叫什么只写在 `vendors.json` 的 `name` 和听写档案的 `session.name`，两处一样，有测试守着；前台和主机的代码里不出现某一家的名字。
- `sees` 里：边听边做的判定用到哪一家，那一家收到 `words`；实时对话的那一家除了 `audio`，还收到做到哪一步的文字（`progress`）。

## 9. 改这份约定

- 觉得它写错了、做不到，先提出来，不要自己换一种做法。
- 主机那边的实现、启动器那边的解码、这里的字，三处一次改完。
- 有几处测试直接读这份文件：第 4 节列错误代号的那一行，加上第 7 节讲听写坏了的那一行，要和启动器的 `SettingsCode` 一个不多一个不少（`SettingsServiceTests.swift`）。第 7 节的表由 `FirstRunTests.swift` 照抄，改了要两边一起改。

## 10. 目录和名字

```
app/        启动器：菜单栏、引导、设置窗口、主机的入口
shell/      胶囊、字幕、确认卡、屏幕上的画
audio/      声音组件：收音、这台 Mac 的听写、放声
driver/     看屏幕、动鼠标键盘
host/       主机。里面分几层、谁能用谁，见 docs/ARCHITECTURE.md 第 5 节
packaging/  名字、标识、权限声明、发布说明
scripts/    编、测、打包、卸载
bench/      测量台
docs/       文档；设计稿、文章和调研也在这里
```

- 程序叫 `hammock-shell`、`hammock-audio`、`Helpers/Hammock Driver.app`（里面是 `hammock-driver`），套接字和运行目录跟着叫，不和 DeepSeek Harness、改名以前的应用共用。Swift 目标叫 `HammockApp`、`HammockShell`、`HammockDriver`。
- 驱动编出来放 `driver/bin/`，不进版本库。
- **改名以前的名字只留在这几处**：带旧设置过来（第 3 节）；`secrets.env` 里用户自己写的 `SKYDIVE_PROXY_*` 照样认；`scripts/uninstall.sh` 认旧应用的那几个标识；不许新旧两个应用一起开着、也不给模型看旧应用的窗口（`ai.skydive.app`）；别人的项目名、署名。
- `dsh-native/bin/`、`dsh-native/screenshots/`、`dist/Skydive.app` 是用户电脑上可能还在用的旧东西：没有代码指着它们，也不要动。

## 11. 界面上的叫法

叫法和写法照 [writing.md](writing.md)，菜单、设置、引导、胶囊、报错都用它，`NamesTests.swift` 照那张表查。颜色也只有一个意思：选中、正轮到的是薄荷绿，键盘焦点是蓝圈。

启动器自己的窗口（引导、设置）和外壳一样，不给模型看，也不许它动：主机把启动器的包标识并进“隐藏的应用”。它们开在最前面时，照样能去做别的应用里的事。没指明滚哪儿时会滚到它们，不拦：滚动不改任何东西。
