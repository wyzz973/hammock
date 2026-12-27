<div align="center">

<img src="docs/ux/readme/icon.png" width="112" alt="Hammock 图标">

# Hammock

**用语音操作 Mac**

说出要做的事，Hammock 读取屏幕内容，用鼠标和键盘完成操作。

[![CI](https://github.com/wyzz973/hammock/actions/workflows/ci.yml/badge.svg)](https://github.com/wyzz973/hammock/actions/workflows/ci.yml)
[![macOS 26+](https://img.shields.io/badge/macOS-26%2B-17333C?logo=apple&logoColor=white)](#安装)
[![Apple 芯片](https://img.shields.io/badge/Apple_Silicon-arm64-43AEEE)](#安装)
[![MIT](https://img.shields.io/badge/license-MIT-35CDA9)](LICENSE)

**简体中文** | [English](README.en.md)

[安装](#安装) | [使用指南](docs/guide/README.md) | [隐私](docs/guide/privacy.md) | [服务商](docs/guide/providers.md) | [架构](docs/ARCHITECTURE.md) | [参与开发](CONTRIBUTING.md)

<img src="docs/ux/readme/demo.webp" width="840" alt="说“把留存最高的渠道标出来，再导出 PDF”：前半句说完时表格里的一行已被标黄，整句说完后鼠标点了“导出 PDF”">

<sub>界面示意动画，网页内容为虚构</sub>

</div>

## 特性

<table>
<tr>
<td width="50%" valign="top">
<img src="docs/ux/readme/draw.webp" alt="网页上的荧光笔、下划线、箭头和标签">
<h3>在屏幕上标注</h3>
提出问题，答案直接圈在、画在屏幕上，或以字幕显示。默认不播放声音。
</td>
<td width="50%" valign="top">
<img src="docs/ux/readme/confirm.webp" alt="确认卡片：要发送这封邮件吗？">
<h3>重要操作先确认</h3>
发送、删除、付款等无法撤销的操作，只有点按或按键确认后才会执行，语音无效。
</td>
</tr>
<tr>
<td width="50%" valign="top">
<img src="docs/ux/readme/models.webp" alt="设置中的模型页：主模型、视觉模型、备用模型和已添加的服务商">
<h3>自选模型</h3>
使用自己的 API 密钥，连接 DeepSeek、OpenAI、Anthropic、Google、xAI 等服务商，或任何兼容 OpenAI 接口的地址。
</td>
<td width="50%" valign="top">
<img src="docs/ux/readme/privacy.webp" alt="设置中的隐私页：每种数据发送给谁、什么时候发送">
<h3>数据去向可查</h3>
Hammock 没有自己的服务器。发送什么、发给谁、何时发送，在设置中逐项列出。
</td>
</tr>
</table>

- **边说边执行**：一句话还没说完，前半句已经开始执行。
- **随时停止**：说“停”，连按两次 Esc，或点按鼠标、按任意键。
- **三种模型分开选择**：语音识别、多模态模型和全双工实时语音各自设置，语音识别也可以完全在本机进行。
- **不需要应用适配**：读取整个屏幕，直接操作系统的鼠标和键盘。密码框和系统授权窗口除外。

## 安装

需要 Apple 芯片的 Mac、macOS 26 或更新版本，以及一个 AI 模型的 API 密钥。

> [!NOTE]
> 当前版本为 0.1.1，处于早期阶段，还没有发布安装包，请先从源码构建。

### 从源码构建

需要 Xcode 26 或更新版本，以及 Node 24.5 或更新版本。Node 使用官网或 nvm 安装的版本，Homebrew 安装的无法打包进应用。没有其他依赖。

```bash
git clone https://github.com/wyzz973/hammock.git
cd hammock
scripts/build-all.sh            # 编译
scripts/build-app.sh --trial    # 打包为 dist/Hammock.app
```

将 `dist/Hammock.app` 拖到“应用程序”，打开后按提示完成设置。

macOS 按签名证书记录授权。如需在重新编译后保留授权，先运行一次 `scripts/setup-signing.sh`，创建一张仅供本机使用的证书。

<details>
<summary><b>使用安装包</b>（发布后）</summary>

<br>

1. 在 [Releases](https://github.com/wyzz973/hammock/releases) 下载 `Hammock-<版本>.dmg`，双击打开，将 Hammock 拖到“应用程序”。
2. 从“应用程序”打开 Hammock。应用没有苹果的开发者证书，首次打开会被系统拦截：
   1. 在系统弹出的窗口中点“完成”，**别点“移到废纸篓”**。
   2. 打开“系统设置 › 隐私与安全性”，在最下面 Hammock 那一行点“仍要打开”。
   3. 在确认窗口中再次选择打开，用触控 ID 或密码确认。

更新时，先在菜单栏图标的菜单中选“退出 Hammock”，再将新版本拖到“应用程序”，选“替换”。

</details>

## 使用

打开 Hammock 后，屏幕顶部显示胶囊，此时即可说话。

| 目的 | 示例或操作 |
|---|---|
| 执行任务 | “打开备忘录，新建一条，写上周五交房租” |
| 询问屏幕内容 | “这一页讲了什么”“怎么导出” |
| 等待屏幕变化 | “他回信了告诉我” |
| 输入文字指令 | <kbd>⌃</kbd> <kbd>⇧</kbd> <kbd>空格</kbd> |
| 停止 | 说“停”，或连按两次 <kbd>Esc</kbd> |
| 静音 | 点胶囊上的麦克风 |
| 设置、隐藏、退出 | 点胶囊上的“⋯”，或点菜单栏图标 |

> [!IMPORTANT]
> 麦克风开启时，听到的每句话都会请求模型，由服务商计费，旁人说的话也包括在内。不使用时请静音。详见[费用](docs/guide/README.md#费用)。

首次设置、费用、常见问题、更新和卸载，见[使用指南](docs/guide/README.md)。

## 工作原理

![启动器、主机、外壳、音频进程和驱动之间的关系](docs/diagrams/processes.svg)

启动器带起主机，主机连接模型，并管理外壳、音频进程和驱动。模型决定点击什么，具体位置由本机识别屏幕后确定；每次操作前再核对一次落点。

| 目录 | 内容 | 语言 |
|---|---|---|
| [`app/`](app/README.md) | 启动器、首次设置和设置窗口 | Swift |
| [`shell/`](shell/README.md) | 胶囊、字幕、确认卡和屏幕标注 | Swift |
| [`audio/`](audio/README.md) | 收音和本机语音识别 | Swift |
| [`driver/`](driver/README.md) | 截取屏幕、操作鼠标和键盘 | Swift |
| [`host/`](host/README.md) | 语音、模型、执行循环和确认规则，没有第三方依赖 | JavaScript |
| [`bench/`](bench/README.md) | 模拟桌面、点击精度和语音识别的测量 | JavaScript |

设计细节见[架构文档](docs/ARCHITECTURE.md)。

## 当前状态

| 项目 | 结果 | 测试条件 |
|---|---|---|
| 任务完成率 | 49 / 55 | 从未见过的任务，首次运行；真实模型，模拟桌面 |
| 点击命中率 | 153 / 158 | 14 个真实网站的截图 |
| 语音识别字准确率 | 98.8% | 32 句合成普通话，MOSS |

以上结果尚未在日常使用的真实桌面上大规模验证，多数服务商只按官方文档接入，还没有用真实密钥测试。使用前请阅读[已知限制](docs/guide/limitations.md)，完整数据见[实测记录](docs/dev/measurements.md)。

界面目前只有简体中文。

## 参与开发

欢迎提交问题和改进。用真实密钥测试一个[未实测的服务商](docs/guide/providers.md)并反馈结果，是目前最有用的贡献。

- [参与开发](CONTRIBUTING.md)：环境、测试和提交规则
- [安全问题](SECURITY.md)：请私下报告，不要公开提交
- [更新日志](CHANGELOG.md)

## 致谢

Hammock 的想法来自 OpenAI 的 Skydive，只参考了公开资料，与 OpenAI 没有关系。部分代码改编自以下开源项目：

- [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 和 [Cua](https://github.com/trycua/cua)：macOS 驱动
- [MiniSkydive](https://github.com/MiG-NJU/MiniSkydive)：屏幕采集、键鼠节奏、屏幕标注和逐行执行

具体文件和许可证见[第三方声明](THIRD_PARTY_NOTICES.md)。

## 许可证

[MIT](LICENSE)。来自其他项目的部分遵循各自的许可证。
