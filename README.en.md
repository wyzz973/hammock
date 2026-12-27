<div align="center">

<img src="docs/ux/readme/icon.png" width="112" alt="Hammock icon">

# Hammock

**Control your Mac by voice**

Say what you need. Hammock reads the screen and gets it done with the mouse and keyboard.

[![CI](https://github.com/wyzz973/hammock/actions/workflows/ci.yml/badge.svg)](https://github.com/wyzz973/hammock/actions/workflows/ci.yml)
[![macOS 26+](https://img.shields.io/badge/macOS-26%2B-17333C?logo=apple&logoColor=white)](#install)
[![Apple silicon](https://img.shields.io/badge/Apple_Silicon-arm64-43AEEE)](#install)
[![MIT](https://img.shields.io/badge/license-MIT-35CDA9)](LICENSE)

[简体中文](README.md) | **English**

[Install](#install) | [How it works](#how-it-works) | [Status](#status) | [Contributing](CONTRIBUTING.md)

<img src="docs/ux/readme/demo.webp" width="840" alt="The user says: highlight the channel with the best retention, then export a PDF. The row is highlighted before the sentence ends, and the export button is clicked once it does.">

<sub>Illustrative animation with fictional page content. The spoken request is "Highlight the channel with the best retention, then export a PDF."</sub>

</div>

> [!NOTE]
> The interface and most of the documentation are in Simplified Chinese only for now.

## Features

<table>
<tr>
<td width="50%" valign="top">
<img src="docs/ux/readme/draw.webp" alt="Highlighter, underline, arrow and labels drawn over a web page">
<h3>Draws on your screen</h3>
Ask a question and the answer is circled or drawn right on the screen, or shown as a caption. Silent by default.
</td>
<td width="50%" valign="top">
<img src="docs/ux/readme/confirm.webp" alt="Confirmation card asking whether to send an email">
<h3>Asks before anything irreversible</h3>
Sending, deleting and paying need a click or a key press from you. Voice can't confirm them.
</td>
</tr>
<tr>
<td width="50%" valign="top">
<img src="docs/ux/readme/models.webp" alt="Model settings with main, vision and backup models">
<h3>Bring your own model</h3>
Use your own API key with DeepSeek, OpenAI, Anthropic, Google, xAI and others, or any OpenAI-compatible endpoint.
</td>
<td width="50%" valign="top">
<img src="docs/ux/readme/privacy.webp" alt="Privacy settings listing each kind of data, its recipient and when it is sent">
<h3>Shows where your data goes</h3>
Hammock has no servers of its own. Settings lists what is sent, to whom, and when.
</td>
</tr>
</table>

- **Starts while you're still talking.** The first half of a sentence is already under way before you finish the second.
- **Easy to stop.** Say "停" (stop), press Esc twice, click the mouse or press any key.
- **Three kinds of models, chosen separately.** Speech recognition, a multimodal model, and full-duplex realtime voice. Speech recognition can also run entirely on your Mac.
- **No app integration needed.** It reads the whole screen and drives the system mouse and keyboard. Password fields and system permission dialogs are off limits.

## Install

You need a Mac with Apple silicon, macOS 26 or later, and an API key for an AI model.

Version 0.1.1 is an early release and there is no installer yet, so build it from source. This takes Xcode 26 and Node 24.5 or later. Install Node from nodejs.org or nvm, because the Homebrew build can't be bundled into the app. There are no other dependencies.

```bash
git clone https://github.com/wyzz973/hammock.git
cd hammock
scripts/build-all.sh            # compile
scripts/build-app.sh --trial    # package as dist/Hammock.app
```

Drag `dist/Hammock.app` to Applications, open it, and follow the setup steps.

macOS ties permissions to the signing certificate. To keep them across rebuilds, run `scripts/setup-signing.sh` once to create a certificate for this Mac only.

> [!IMPORTANT]
> While the microphone is on, every sentence it hears is sent to the model and billed by your provider, including other people's speech. Mute it when you're not using it.

## How it works

The launcher starts a host process. The host talks to the model and manages three helpers: the shell, the audio process and the driver. The model decides what to click, on-device screen recognition works out exactly where, and the target is checked again before each action.

| Directory | What it does | Language |
|---|---|---|
| [`app/`](app/README.md) | Launcher, first-run setup and settings | Swift |
| [`shell/`](shell/README.md) | Capsule, captions, confirmation cards and drawing | Swift |
| [`audio/`](audio/README.md) | Microphone and on-device speech recognition | Swift |
| [`driver/`](driver/README.md) | Screen capture, mouse and keyboard | Swift |
| [`host/`](host/README.md) | Voice, models, the action loop and confirmation rules, with no third-party dependencies | JavaScript |
| [`bench/`](bench/README.md) | Simulated desktop, pointing and speech benchmarks | JavaScript |

See the [architecture document](docs/ARCHITECTURE.md) (Chinese) for details.

## Status

| Measure | Result | Conditions |
|---|---|---|
| Tasks completed | 49 / 55 | Unseen tasks, first run, real model on a simulated desktop |
| Clicks on target | 153 / 158 | Screenshots of 14 real websites |
| Speech recognition, characters correct | 98.8% | 32 sentences of synthetic Mandarin, MOSS |

None of this has been verified at scale on real, everyday desktops, and most providers were added from their official documentation without being tested with a real key. Read the [known limitations](docs/guide/limitations.md) (Chinese) before you rely on it. Full data is in the [measurements](docs/dev/measurements.md) (Chinese).

## Contributing

Issues and pull requests are welcome in Chinese or English. The most useful contribution right now is to try an [untested provider](docs/guide/providers.md) with a real key and report what happened. See [CONTRIBUTING.md](CONTRIBUTING.md), and report security issues privately as described in [SECURITY.md](SECURITY.md).

## Acknowledgements

Hammock was inspired by OpenAI Skydive. It draws only on public material and is not affiliated with OpenAI. Parts of the code are adapted from [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness), [Cua](https://github.com/trycua/cua) and [MiniSkydive](https://github.com/MiG-NJU/MiniSkydive). See the [third-party notices](THIRD_PARTY_NOTICES.md).

## License

[MIT](LICENSE). Code from other projects remains under its own license.
