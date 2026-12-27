#!/usr/bin/env bash
# 把编出来的驱动包成一个 .app，不签名：scripts/build-driver.sh、build-screen-driver.sh 和 build-app.sh 用它，各自接着签。
#
#   HAMMOCK_NATIVE_BIN   要包的可执行文件
#   HAMMOCK_APP_DIR      包好的放哪儿
#   HAMMOCK_ICON         图标（.icns），不写就现做一份
set -euo pipefail
source "$(dirname "$0")/lib/common.sh"

NATIVE_BIN="${HAMMOCK_NATIVE_BIN:-}" APP_DIR="${HAMMOCK_APP_DIR:-}"
[[ -x "$NATIVE_BIN" && -n "$APP_DIR" ]] || die "要写明 HAMMOCK_NATIVE_BIN（编好的驱动）和 HAMMOCK_APP_DIR（包好的放哪儿）。平时用 scripts/build-driver.sh。"

# Atomic replacement so macOS does not cache stale vnode signatures
mkdir -p "$(dirname "$APP_DIR")"
STAGING="$(mktemp -d "$(dirname "$APP_DIR")/.$(basename "$APP_DIR").XXXXXX")"
trap 'rm -rf "$STAGING"' EXIT

STAGE_APP="$STAGING/Hammock Driver.app"
mkdir -p "$STAGE_APP/Contents/MacOS" "$STAGE_APP/Contents/Resources"

cp "$NATIVE_BIN" "$STAGE_APP/Contents/MacOS/hammock-driver"
chmod +x "$STAGE_APP/Contents/MacOS/hammock-driver"
if [[ -n "${HAMMOCK_ICON:-}" ]]; then cp "$HAMMOCK_ICON" "$STAGE_APP/Contents/Resources/AppIcon.icns"
else "$ROOT/scripts/build-icon.sh" "$STAGE_APP/Contents/Resources/AppIcon.icns"
fi
run_node "$ROOT/scripts/lib/info-plist.mjs" driver "$ROOT/packaging/driver/Info.plist" "$STAGE_APP/Contents/Info.plist"

rm -rf "$APP_DIR"
mv "$STAGE_APP" "$APP_DIR"

echo "Staged unsigned bundle at $APP_DIR"
