#!/usr/bin/env bash
# 装出双击就能用的一整份应用：里面有启动器、主机（host/）、Node、驱动、外壳、音频进程。这个脚本不启动应用。
#
#   scripts/build-app.sh                  打一份能给别人的，放在 dist/Hammock.app。没有证书、Node 不是锁定的那一版就停下
#   scripts/build-app.sh --trial          打一份自己用的：没有证书就用临时签名，Node 用 PATH 里的也行
#   scripts/build-app.sh --check [应用]   只检查已经打好的那份：齐不齐、签名对不对、有没有不该有的内容
#
#   --out 目录      打好的放到这里，不放 dist/
#   --native 目录   启动器、驱动、外壳、音频进程用这里现成的四个（scripts/build-all.sh --out 编的）
#   --adhoc         用临时签名，不碰钥匙串
#
# 不写 --native 时，启动器在这里现编；驱动、外壳、音频进程用编好的，缺哪个会说怎么编。也可以一样一样指定：
#   HAMMOCK_NATIVE_BIN   驱动：Hammock Driver.app、装着它的目录、或者裸的可执行文件。缺省 driver/bin/
#   HAMMOCK_SHELL_PATH   外壳。缺省 shell/.build/release/hammock-shell
#   HAMMOCK_AUDIO_PATH   音频进程。缺省 audio/.build/release/hammock-audio
#   HAMMOCK_NODE         Node，要官网那种只靠系统自带库就能跑的。缺省用 scripts/fetch-node.sh 取来的
#
# 可以重复跑：每次在临时目录里从头装配，检查通过了才换掉旧的。
set -euo pipefail
source "$(dirname "$0")/lib/common.sh"
source "$ROOT/scripts/lib/signing.sh"
source "$ROOT/scripts/lib/native.sh"

CHECK="" OUT="$ROOT/dist" NATIVE="" TRIAL="" GIVEN=""
while (( $# )); do
  case "$1" in
    --check) CHECK=1; shift ;;
    --out) [[ -n "${2:-}" ]] || die "--out 后面要写目录"; mkdir -p "$2"; OUT="$(cd "$2" && pwd)"; shift 2 ;;
    --native) [[ -d "${2:-}" ]] || die "没有这个目录：${2:-}"; NATIVE="$(cd "$2" && pwd)"; shift 2 ;;
    --adhoc) export HAMMOCK_SIGN_TIER=adhoc; shift ;;
    --trial) TRIAL=1; shift ;;
    -*) sed -n '2,18p' "$0"; exit 2 ;;
    *) GIVEN="$1"; shift ;;
  esac
done
NAME="$(product name)"
APP="$OUT/$NAME.app"
CHECKER=("$ROOT/app/tools/check-bundle.mjs" ${TRIAL:+--trial})

NODE="${HAMMOCK_NODE:-}"
if [[ -z "$NODE" && -x "$(fetched_node)/bin/node" ]]; then NODE="$(fetched_node)/bin/node"; fi
if [[ -z "$NODE" && -n "$TRIAL$CHECK" ]]; then NODE="$(command -v node || true)"; fi
[[ -n "$NODE" ]] || die "没有要带进应用的 Node（packaging/node.lock 锁的是 $(node_lock version)）。先跑 scripts/fetch-node.sh；只想打一份自己用就加 --trial。"
NODE="$(realpath "$NODE" 2>/dev/null || true)"
[[ -x "$NODE" ]] || die "找不到 Node。装一个（官网的安装包或 nvm 都行），或者用 HAMMOCK_NODE 指定。"
export HAMMOCK_NODE="$NODE"

if [[ -n "$CHECK" ]]; then exec "$NODE" "${CHECKER[@]}" "${GIVEN:-$APP}"; fi
[[ -z "$GIVEN" ]] || die "不认识：$GIVEN"

# ───────── 要用的东西齐不齐：一次说完，不要让人补一样再跑一次 ─────────

missing=()
HOW="scripts/build-all.sh"

if [[ -n "$NATIVE" ]]; then
  LAUNCHER="$NATIVE/Hammock" DRIVER="$NATIVE/hammock-driver" SHELL_BIN="$NATIVE/hammock-shell" AUDIO_BIN="$NATIVE/hammock-audio"
  [[ -x "$LAUNCHER" ]] || missing+=("启动器（${LAUNCHER}）。这样编：$HOW")
else
  LAUNCHER="" # 装配之前现编
  DRIVER="${HAMMOCK_NATIVE_BIN:-$ROOT/driver/bin}"
  SHELL_BIN="${HAMMOCK_SHELL_PATH:-$ROOT/shell/.build/release/hammock-shell}"
  AUDIO_BIN="${HAMMOCK_AUDIO_PATH:-$ROOT/audio/.build/release/hammock-audio}"
fi
GIVEN_DRIVER="${DRIVER#"$ROOT"/}"
[[ -d "$DRIVER/Hammock Driver.app" ]] && DRIVER="$DRIVER/Hammock Driver.app"
[[ -d "$DRIVER" ]] && DRIVER="$DRIVER/Contents/MacOS/hammock-driver"
[[ -f "$DRIVER" && -x "$DRIVER" ]] || missing+=("驱动（找的是 ${GIVEN_DRIVER}）。这样编：${HOW}，只编它的话 scripts/build-driver.sh。或者用 HAMMOCK_NATIVE_BIN 指定已经有的一份。")
[[ -x "$SHELL_BIN" ]] || missing+=("外壳（${SHELL_BIN}）。这样编：$HOW")
[[ -x "$AUDIO_BIN" ]] || missing+=("音频进程（${AUDIO_BIN}）。这样编：$HOW")

# Homebrew 之类的 Node 靠自己目录里的动态库，单独拷进包里跑不起来
if /usr/bin/otool -L "$NODE" | tail -n +2 | grep -qvE '^[[:space:]]+(/usr/lib/|/System/)'; then
  missing+=("能单独拷走的 Node：$NODE 要靠别处的动态库。用官网或 nvm 装的那种，HAMMOCK_NODE 指过去。")
fi
NODE_VERSION="$("$NODE" -p process.versions.node)"
node_is_enough "$NODE_VERSION" || missing+=("新一点的 Node：现在的是 ${NODE_VERSION}，主机载不进来，应用一打开就退。要 ${NODE_MINIMUM} 以上。")
if [[ "$NODE_VERSION" != "$(node_lock version)" ]]; then
  if [[ -n "$TRIAL" ]]; then echo "注意：带的是 Node ${NODE_VERSION}，不是锁定的 $(node_lock version)，这一份只能自己用。" >&2
  else missing+=("锁定的那一版 Node（$(node_lock version)），现在是 ${NODE_VERSION}。先跑 scripts/fetch-node.sh。")
  fi
fi
NODE_LICENSE="$(dirname "$(dirname "$NODE")")/LICENSE"
[[ -f "$NODE_LICENSE" ]] || missing+=("Node 的许可证（${NODE_LICENSE}）。官网的压缩包和 nvm 装的都带着，HAMMOCK_NODE 指过去；或者 scripts/fetch-node.sh 取一份。")

if (( ${#missing[@]} )); then
  echo "还缺这些，补齐再跑：" >&2
  printf -- '- %s\n' "${missing[@]}" >&2
  exit 1
fi

note_stale() { if is_stale "$1" "$ROOT/$2"; then echo "注意：$2 的源码比编好的新，装进去的是旧的。要新的先跑 ${HOW}。" >&2; fi; }
note_stale "$DRIVER" driver
note_stale "$SHELL_BIN" shell
note_stale "$AUDIO_BIN" audio
[[ -z "$LAUNCHER" ]] || note_stale "$LAUNCHER" app

# 正在跑的时候换掉文件，系统会发现程序和签名对不上，把它杀掉
if app_is_open "$APP"; then die "$APP 正开着。先从菜单栏退出，再打包。"; fi

signing_setup
if [[ "$SIGN_TIER" == adhoc && -z "${HAMMOCK_SIGN_TIER:-}$TRIAL" ]]; then
  die "还没有签名用的证书。跑一次 scripts/setup-signing.sh；不想要证书就加 --adhoc（用户每次更新都要重新给一遍权限）。"
fi

# ───────── 装配（在临时目录里，不在桌面上：桌面会同步，边写边签容易被插一脚） ─────────

[[ -n "$LAUNCHER" ]] || LAUNCHER="$(build_launcher "$ROOT/app/.build")"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
NEW="$WORK/$NAME.app"
C="$NEW/Contents"
DRIVER_APP="$C/Helpers/Hammock Driver.app"
mkdir -p "$C/MacOS" "$C/Helpers" "$C/Resources/app" "$C/Resources/licenses" "$C/Resources/packaging"

cp "$LAUNCHER" "$C/MacOS/$NAME"
run_node "$ROOT/scripts/lib/info-plist.mjs" app "$ROOT/app/Support/Info.plist" "$C/Info.plist"
"$ROOT/scripts/build-icon.sh" "$C/Resources/AppIcon.icns"

# 主机：只带跑起来要用的。测试、样本、开发小工具都不带，从仓库里起的那个入口也不带
rsync -a --exclude /host/server.mjs --exclude '*.test.mjs' --exclude test/ --exclude testing/ --exclude testing.mjs --exclude fixtures/ --exclude tools/ \
  --exclude '*.md' --exclude .DS_Store "$ROOT/host" "$C/Resources/"
rsync -a --exclude '*.test.mjs' "$ROOT/app/host" "$C/Resources/app/"
cp "$ROOT/packaging/product.json" "$C/Resources/packaging/"

cp "$NODE" "$C/Helpers/node"
cp "$SHELL_BIN" "$C/Helpers/hammock-shell"
cp "$AUDIO_BIN" "$C/Helpers/hammock-audio"
HAMMOCK_NATIVE_BIN="$DRIVER" HAMMOCK_APP_DIR="$DRIVER_APP" HAMMOCK_ICON="$C/Resources/AppIcon.icns" "$ROOT/scripts/stage-driver.sh" >/dev/null
# 编出来的程序里记着每个目标文件的完整路径（带用户名），去掉
OURS=("$C/MacOS/$NAME" "$DRIVER_APP/Contents/MacOS/hammock-driver" "$C/Helpers/hammock-shell" "$C/Helpers/hammock-audio")
/usr/bin/strip -S "${OURS[@]}" 2>/dev/null
for bin in "${OURS[@]}"; do drop_toolchain_rpaths "$bin"; done

cp "$ROOT/driver/LICENSE.deepseek-harness" "$C/Resources/licenses/deepseek-harness.txt"
cp "$ROOT/driver/LICENSE.cua-driver" "$C/Resources/licenses/cua-driver.txt"
cp "$ROOT/driver/LICENSE.computer-use-icon" "$C/Resources/licenses/icon.txt"
cp "$ROOT/shell/LICENSE.miniskydive" "$C/Resources/licenses/miniskydive.txt"
cp "$NODE_LICENSE" "$C/Resources/licenses/node.txt"

# ───────── 签名：从里到外，每样都带强化运行时 ─────────

chmod -R u+w,go-w "$NEW"
xattr -cr "$NEW"

# sign_part <product.json 里的哪一个标识> <路径> [权限声明]
sign_part() {
  local part="$1" path="$2" entitlements="${3:-}"
  if [[ -n "$entitlements" ]]; then
    plain_entitlements "$ROOT/$entitlements" "$WORK/$part.entitlements"
    sign_code "$(product "bundleIds.$part")" "$path" --options runtime --entitlements "$WORK/$part.entitlements"
  else
    sign_code "$(product "bundleIds.$part")" "$path" --options runtime
  fi
}
sign_part driver "$DRIVER_APP" packaging/entitlements/driver.entitlements
sign_part shell "$C/Helpers/hammock-shell"
sign_part audio "$C/Helpers/hammock-audio" audio/Support/hammock-audio.entitlements
# 官网给 Node 的权限太宽，其中一项让同一个用户的别的程序能附着上来读内存，而密钥就在里面。换成自己的签名，只留它跑 JavaScript 必须的
sign_part node "$C/Helpers/node" packaging/entitlements/node.entitlements
sign_part app "$NEW" packaging/entitlements/app.entitlements

# ───────── 检查过了才换上 ─────────

"$NODE" "${CHECKER[@]}" "$NEW" || die "没有换掉旧的 ${APP}。"
mkdir -p "$OUT"
rm -rf "$APP"
mv "$NEW" "$APP"

echo "打好了：${APP}（$(du -sh "$APP" | cut -f1 | tr -d ' ')）"
echo "用之前把它拖到“应用程序”文件夹里再双击：放在桌面上，系统可能多问一次能不能读桌面。"
