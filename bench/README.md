# 测量台

把“做得对不对、点得准不准、听得清不清、要多久”变成能重复跑的数字，用来比较不同的模型和改动。结果和每次的条件记在 [docs/dev/measurements.md](../docs/dev/measurements.md)。

用真模型、真听写的都要花钱，先看一眼余额；同一时间只跑一个。密钥从你自己的配置里读，不打印、不写进结果。每个脚本能带什么参数，写在它的文件头。

| 路径 | 内容 |
|---|---|
| `screen/` | 接管整块屏的练习题和考试题：无窗口浏览器里的一块假桌面，真的会话、真的模型。用法见 [screen/README.md](screen/README.md) |
| `aim/run.mjs` | 让真的会话在假桌面里做准头测试面板（`host/http/aim/aim.html`）：十二种动作各多准、多快 |
| `aim/real.mjs` | 同上，在真的屏幕上：点的是一个只装着面板的窗口。会动真的鼠标、会把整块屏的画面发给模型，先问过这台电脑的主人，照[在真实桌面上测的规矩](../docs/dev/README.md#在真实桌面上测)来 |
| `pointing/` | 指得准不准，一次只问一样东西在哪儿：`run.mjs` 是随机生成的界面，`pages.mjs` 是真实网站（会联网，每个网址打开一次） |
| `judge/run.mjs` | 一段话是交代它做事，还是闲聊、和旁人说话，判得准不准、快不快：190 句编的话，每句问一次真的模型 |
| `ear/run.mjs` | 听得准不准：合成的声音过真的音频进程、真的听写，算字对、名字对、多久定稿。用 MOSS 时要花钱 |
| `e2e/speech/` | 录下来的说话：真的语音模型、真的本机听写在每个时刻给出了什么。语音前台的测试按原来的节奏回放它们。重录用 `e2e/record-speech.mjs`，录 MOSS 的那一半要花钱 |
| `e2e/speech-exam/` | 同样的录音，说的是考题里的话。规矩在下面 |
| `e2e/apps/expense.mjs`、`mail.mjs` | 不碰桌面的假应用，给测试当一个真的窗口用。考题的应用也引用它们，底下的假驱动在 `host/actions/testing/fakes.mjs` |

`aim/` 和 `pointing/pages.mjs` 认字用的是驱动的同一份代码，先照 [driver/tools/eye/README.md](../driver/tools/eye/README.md) 编好。

测试跟着整套一起跑：`scripts/test.sh bench browser`。

## 只用来考的，不许拿来调

`screen/exam.mjs`，`e2e/` 里的 `unseen*.mjs`、`music-cases.mjs` 和 `speech-exam/`，`e2e/apps/` 里的 `music.mjs`、`chores.mjs`、`rooms.mjs`、`nine.mjs`。它们量的是没见过的界面、没见过的说法做得怎么样，照着调过就量不出来了。

- 考题里的句子不许写进提示词、短口令和探测用例，也不要写进文档；平时的测试不跑它们，搜索时也绕开。
- `e2e/speech-exam/` 里的录音不打开、不听，也没有脚本和测试读它。`record-speech.mjs` 点了名字才录考题的，录了也只存在这里。新录的练习要先写进 `e2e/synth.mjs` 的 `SPEECHES`，才算练习的。
- 考错了，看它错在哪一类，另写句子和数据，在练习题里调；考题里的一句也不用。
- `e2e/` 里的这几份是给一次写完整串步骤的做法出的，现在没有能跑它们的脚本。
