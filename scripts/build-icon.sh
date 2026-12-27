#!/usr/bin/env bash
# 把一张 1024×1024 的 PNG 做成应用图标（.icns），只用系统自带的 sips 和 iconutil。
#
#   scripts/build-icon.sh <放哪儿.icns> [图]      图缺省是设计稿里的 docs/ux/setup/icon.png
set -euo pipefail
source "$(dirname "$0")/lib/common.sh"

DEST="${1:-}"
SRC="${2:-$ROOT/docs/ux/setup/icon.png}"
[[ -n "$DEST" ]] || { sed -n '2,4p' "$0"; exit 2; }
[[ -f "$SRC" ]] || die "没有图标的原图：$SRC"
[[ "$(sips -g pixelWidth -g pixelHeight "$SRC" | awk '/pixel/{printf "%s ", $2}')" == "1024 1024 " ]] || die "图标的原图要 1024×1024：$SRC"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
SET="$WORK/AppIcon.iconset"
mkdir "$SET"
for size in 16 32 128 256 512; do
  sips -z "$size" "$size" "$SRC" --out "$SET/icon_${size}x${size}.png" >/dev/null
  sips -z $((size * 2)) $((size * 2)) "$SRC" --out "$SET/icon_${size}x${size}@2x.png" >/dev/null
done
iconutil -c icns -o "$DEST" "$SET"
