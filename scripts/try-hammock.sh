#!/usr/bin/env bash
# 从仓库里直接起一套来用：接管整台电脑，打开就听，回应画在屏幕上。
#
#   scripts/try-hammock.sh                # 用设置里选的模型，没选过就是 deepseek-flash（量过的里面最快）
#   scripts/try-hammock.sh gpt-6.1-terra  # 这一次换一个模型档案（host/models/profiles/ 下的文件名）
#
# 平时用打好的应用更方便：scripts/build-app.sh --trial，然后双击 dist/Hammock.app。
#
# 怎么用：
#   说话      打开就在听，直接说要做什么，边说它边做。点胶囊上的麦克风静音。
#   打字      ⌃⇧Space，胶囊展开后打字，回车开始。
#   停        说“停”、连按两次 Esc，或者直接动鼠标键盘。之后说“继续”接着做。
#   确认      发送、删除、付款前会出确认卡，点了才做；30 秒不理等于不同意。
#   退出      在这个终端按 Ctrl-C。
#
# 它会看整块屏、动真的鼠标和键盘。发给模型服务的有：你说的话（文字）、整块屏的画面、最前面窗口里的控件。
# 你说话时的声音发给 MOSS 转成文字（有它的密钥时；没有就用系统自带的听写）。不想发：HAMMOCK_VOICE_PROFILE=on-device。
# 几个密码管理器的窗口不进画面。
#
# 设置和密钥跟应用用同一份（~/.config/hammock/）：在设置窗口里填的、环境变量里的、写在 secrets.env 里的，都由主机按次序找
# （docs/dev/product-contract.md 第 3 节）。想另用一套设置，用 HAMMOCK_CONFIG_DIR 指到别的目录。
#
# 环境变量：
#   HAMMOCK_VOICE_PROFILE=off        不听，只打字
#   HAMMOCK_AUDIO_PATH=<可执行文件>   音频进程；缺省用 scripts/install-audio.sh 装好的那一份
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/common.sh
need_node node

PORT="${HAMMOCK_PORT:-3951}"
SHELL_BIN="${HAMMOCK_SHELL_PATH:-$PWD/shell/.build/release/hammock-shell}"
HELPER="${HAMMOCK_HELPER_PATH:-$PWD/driver/bin/Hammock Driver.app/Contents/MacOS/hammock-driver}"

if [[ $# -gt 0 ]]; then
  [[ -f "host/models/profiles/$1.json" ]] || { echo "没有这个模型档案：${1}。可选的有：$(cd host/models/profiles && ls | sed 's/\.json$//' | tr '\n' ' ')" >&2; exit 2; }
  export HAMMOCK_SCREEN_PROFILE="$1"
fi
[[ -x "$HELPER" ]] || { echo "找不到驱动：${HELPER}（先运行 scripts/build-driver.sh）" >&2; exit 2; }
[[ -x "$SHELL_BIN" ]] || { echo "找不到原生外壳：${SHELL_BIN}（先运行 scripts/build-all.sh，或者在 shell/ 里运行 swift build -c release）" >&2; exit 2; }
if lsof -nP -iTCP:"$PORT" -sTCP:LISTEN >/dev/null 2>&1; then
  echo "端口 $PORT 已经被占用：可能上一次试用还开着。先把它退掉，或者用 HAMMOCK_PORT 换一个端口。" >&2
  exit 2
fi

# 这一次用哪个模型、谁来听：主机也是这么挑的
CHOSEN="$(node --input-type=module -e '
import { DEFAULT_SCREEN_PROFILE, choiceOf, voiceProfileFrom } from "./host/settings/choices.mjs"
import { loadConfig } from "./host/settings/store.mjs"
const settings = await loadConfig()
console.log(`${choiceOf("screenProfile", settings).value ?? DEFAULT_SCREEN_PROFILE} ${voiceProfileFrom(settings) ?? "off"}`)
')"
read -r PROFILE VOICE <<< "$CHOSEN"
if [[ "$VOICE" != "off" ]]; then
  # 音频进程要装在仓库之外：仓库在“桌面”下，从这里启动的话麦克风授权会记在启动终端的那个应用名下
  AUDIO_INSTALLED="$HOME/Library/Application Support/Hammock/hammock-audio"
  if [[ -n "${HAMMOCK_AUDIO_PATH:-}" ]]; then AUDIO_BIN="$HAMMOCK_AUDIO_PATH"
  elif [[ -x "$AUDIO_INSTALLED" ]]; then AUDIO_BIN="$AUDIO_INSTALLED"
  else AUDIO_BIN="$PWD/audio/.build/release/hammock-audio"; echo "音频进程还没装到仓库之外（scripts/install-audio.sh）：麦克风授权会记在启动这个终端的应用名下" >&2
  fi
  [[ -x "$AUDIO_BIN" ]] || echo "找不到音频进程：${AUDIO_BIN}（先运行 scripts/install-audio.sh），听不了" >&2
  export HAMMOCK_AUDIO_PATH="$AUDIO_BIN"
fi
echo "接管整台电脑　模型：${PROFILE}　语音：${VOICE}　端口：${PORT}"
echo "打字 ⌃⇧Space；一秒内两次 Esc 急停；在这个终端按 Ctrl-C 退出。量准头的页：http://127.0.0.1:$PORT/aim.html"

export HAMMOCK_SHELL_PATH="$SHELL_BIN"
export HAMMOCK_HELPER_PATH="$HELPER"
export HAMMOCK_PORT="$PORT"
# 桌面锁：试用期间别的工作流（测量台、真机脚本）不会同时往桌面上开窗口、派发输入
exec scripts/desktop-lock.sh node host/server.mjs
