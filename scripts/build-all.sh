#!/usr/bin/env bash
# 从源码把四样原生程序编齐：启动器、驱动、外壳、音频进程，再逐个核对记进去的最低系统和 SDK 版本。
#
#   scripts/build-all.sh                编在各自的包里，scripts/build-app.sh 和 scripts/try-hammock.sh 缺省就从那里拿
#   scripts/build-all.sh --out 目录     四个可执行文件都放到这个目录（给 build-app.sh 的 --native），仓库里现成的一样不动
set -euo pipefail
source "$(dirname "$0")/lib/common.sh"
source "$ROOT/scripts/lib/native.sh"

OUT=""
while (( $# )); do
  case "$1" in
    --out) [[ -n "${2:-}" ]] || die "--out 后面要写目录"; mkdir -p "$2"; OUT="$(cd "$2" && pwd)"; shift 2 ;;
    *) sed -n '2,5p' "$0"; exit 2 ;;
  esac
done

if [[ -n "$OUT" ]]; then
  LAUNCHER="$(build_launcher "$OUT/build/app")"
  DRIVER="$(build_driver "$OUT/build/driver")"
  SHELL_BIN="$(build_shell "$OUT/build/shell")"
  AUDIO="$(HAMMOCK_AUDIO_BUILD="$OUT/build/audio" "$ROOT/scripts/build-audio.sh" | tail -1)"
  for bin in "$LAUNCHER" "$DRIVER" "$SHELL_BIN" "$AUDIO"; do cp "$bin" "$OUT/"; done
else
  LAUNCHER="$(build_launcher "$ROOT/app/.build")"
  "$ROOT/scripts/build-driver.sh"
  DRIVER="${HAMMOCK_DRIVER_DIR:-$ROOT/driver/bin}/Hammock Driver.app/Contents/MacOS/hammock-driver"
  SHELL_BIN="$(build_shell "$ROOT/shell/.build")"
  AUDIO="$("$ROOT/scripts/build-audio.sh" | tail -1)"
fi

run_node "$ROOT/scripts/lib/macho.mjs" "launcher=$LAUNCHER" "driver=$DRIVER" "shell=$SHELL_BIN" "audio=$AUDIO"
echo "四样都编好了，最低系统和 SDK 版本都对。${OUT:+放在 ${OUT}/}"
