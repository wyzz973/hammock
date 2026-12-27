#!/usr/bin/env bash
# 把装在这台电脑上的应用和它留下的东西移到废纸篓。应用打不开的时候也能用。
#
#   scripts/uninstall.sh                    只列出会移走什么，不动手
#   scripts/uninstall.sh --move             移到废纸篓（不是删除，后悔了还能放回去）。先从菜单栏退出应用，还开着就什么都不动
#   scripts/uninstall.sh --move --settings  连设置和填过的密钥一起移走：~/.config/hammock 里应用自己写的那几份
#   scripts/uninstall.sh --skydive …        不管 Hammock，清它改名以前的那个应用（叫 Skydive）和它的目录。--move 之前还会再问一次
#
# 只认自己的：应用和驱动看标识，不看名字；目录里只动列明的那几样，空了才收走目录。你自己写的 secrets.env 从来不动。
#   HAMMOCK_APPLICATIONS   应用装在哪儿，缺省 /Applications
#   HAMMOCK_TRASH          用什么移到废纸篓，缺省是系统自带的 /usr/bin/trash。不按 PATH 找：别家也有叫 trash 的，参数的意思不一样
set -euo pipefail
source "$(dirname "$0")/lib/common.sh"

MOVE="" SETTINGS="" OLD="" AGAIN="scripts/uninstall.sh"
for arg in "$@"; do
  case "$arg" in
    --move) MOVE=1 ;;
    --settings) SETTINGS=1 ;;
    --skydive) OLD=1; AGAIN+=" --skydive" ;;
    *) sed -n '2,11p' "$0"; exit 2 ;;
  esac
done

LIBRARY="$HOME/Library"
if [[ -n "$OLD" ]]; then
  NAME=Skydive APP_ID=ai.skydive.app DRIVER_ID=ai.skydive.rs IDS=(ai.skydive.app ai.skydive.rs ai.skydive.shell dev.skydive.audio ai.skydive.node)
  DRIVERS="$LIBRARY/Application Support/DeepSeek Harness/Computer Use" # 这个目录 DeepSeek Harness 也在用
else
  NAME="$(product name)" APP_ID="$(product bundleIds.app)" DRIVER_ID="$(product bundleIds.driver)" IDS=()
  for part in app driver shell audio node; do IDS+=("$(product "bundleIds.$part")"); done
  DRIVERS="$LIBRARY/Application Support/$NAME/Driver"
fi
LOWER="$(tr '[:upper:]' '[:lower:]' <<<"$NAME")"
CONFIG="$HOME/.config/$LOWER"
signed_as() { codesign -dv "$1" 2>&1 | sed -n 's/^Identifier=//p'; }

apps=() copies=() leftovers=() folders=()
have() { [[ -e "$1" || -L "$1" ]]; }
add() { local path; for path in "$@"; do if have "$path"; then leftovers+=("$path"); fi; done; }

for app in "${HAMMOCK_APPLICATIONS:-/Applications}"/*.app "$HOME"/Applications/*.app; do
  [[ -f "$app/Contents/Info.plist" ]] || continue
  if [[ "$(/usr/bin/plutil -extract CFBundleIdentifier raw -o - "$app/Contents/Info.plist" 2>/dev/null)" == "$APP_ID" ]]; then apps+=("$app"); fi
done

SUPPORT="$LIBRARY/Application Support/$NAME"
add "$SUPPORT/app.lock" "$SUPPORT/first-run.json" "$SUPPORT/updates.json" "$SUPPORT/$LOWER-audio" # 最后一个是 scripts/install-audio.sh 装的
add "$LIBRARY/Caches/$NAME/screenshots"
LOG="$LIBRARY/Logs/$NAME/$LOWER"
add "$LOG.log" "$LOG".[0-9].log # 写满了换下来的叫 hammock.1.log
add "$HOME/.local/state/$LOWER/traces"
# 驱动在应用包里、又不是从包里直接起的，会把自己拷到这里再起，一个版本一份
for copy in "$DRIVERS"/*/; do
  for app in "$copy"*.app; do
    if have "$app" && [[ "$(signed_as "$app")" == "$DRIVER_ID" ]]; then copies+=("${copy%/}"); fi
  done
done
for copy in ${copies[@]+"${copies[@]}"}; do add "$copy" "$copy.lock"; done
folders+=("$DRIVERS" "$SUPPORT" "$LIBRARY/Caches/$NAME" "$LIBRARY/Logs/$NAME" "$HOME/.local/state/$LOWER")
# 系统按标识替应用建的
for id in "${IDS[@]}"; do
  add "$LIBRARY/Caches/$id" "$LIBRARY/HTTPStorages/$id" "$LIBRARY/WebKit/$id" "$LIBRARY/Preferences/$id.plist" "$LIBRARY/Saved Application State/$id.savedState"
done
if [[ -n "$SETTINGS" ]]; then
  # .bak 是备份，.tmp 是写到一半断了电留下的（host/settings/store.mjs），里面一样有密钥
  for name in config models credentials; do for file in "$CONFIG/$name.json" "$CONFIG/$name.json.bak"; do add "$file" "$file".????????.tmp; done; done
  add "$CONFIG/shell.json" "$CONFIG/app-permissions.json"
  # 带旧设置带到一半断了电留下的（host/settings/old-settings.mjs），里面也有密钥。改名以前的那个应用不会有
  if [[ -z "$OLD" ]]; then for desk in "$CONFIG"/.import-??????; do if [[ -d "$desk" && ! -L "$desk" && -O "$desk" ]]; then add "$desk"; fi; done; fi
  folders+=("$CONFIG")
fi

show() { local path; for path in "$@"; do echo "  ${path/#$HOME/~}"; done; }
if (( ${#apps[@]} + ${#leftovers[@]} == 0 )); then
  echo "没有找到装过的 ${NAME}，也没有它留下的东西。"
else
  [[ -n "$MOVE" && -z "$OLD" ]] && echo "移到废纸篓：" || echo "会移到废纸篓的："
  show ${apps[@]+"${apps[@]}"} ${leftovers[@]+"${leftovers[@]}"}
fi
if [[ -z "$SETTINGS" ]] && have "$CONFIG"; then echo "留着不动：${CONFIG/#$HOME/~}（你的设置和密钥）。要一起移走就加上 --settings。"
elif have "$CONFIG/secrets.env"; then echo "留着不动：${CONFIG/#$HOME/~}/secrets.env。它是你自己写的，里面是密钥，不要了就自己删。"
fi

if [[ -n "$MOVE" ]]; then
  for path in ${apps[@]+"${apps[@]}"} ${copies[@]+"${copies[@]}"}; do
    if app_is_open "$path"; then die "${path/#$HOME/~} 正开着，什么都没动。先从菜单栏退出应用，过一会儿再来。"; fi
  done
  if [[ -n "$OLD" ]] && (( ${#apps[@]} + ${#leftovers[@]} )); then
    echo -n "这些是改名以前的 ${NAME} 的。要移到废纸篓就输入 y："
    read -r answer || answer=""
    [[ "$answer" == [yY] ]] || { echo; echo "什么都没动。"; exit 0; }
  fi
  for path in ${apps[@]+"${apps[@]}"} ${leftovers[@]+"${leftovers[@]}"}; do "${HAMMOCK_TRASH:-/usr/bin/trash}" -s "$path" || die "没能移走 ${path}，后面的没有动。"; done
  for folder in "${folders[@]}"; do rmdir "$folder" 2>/dev/null || true; done
  echo "移好了。"
elif (( ${#apps[@]} + ${#leftovers[@]} )); then
  echo "现在只是列出来，什么都没动。要移走：先从菜单栏退出应用，再跑 $AGAIN --move${SETTINGS:+ --settings}"
fi

echo "给过的系统权限要你自己收回（在“终端”里跑，或者去“系统设置 › 隐私与安全性”里关掉）："
for id in "$APP_ID" "$DRIVER_ID" ${OLD:+dev.skydive.audio}; do echo "  tccutil reset All $id"; done
