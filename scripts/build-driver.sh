#!/usr/bin/env bash
# 编看整块屏的驱动，包成 driver/bin/Hammock Driver.app 并签名：scripts/build-app.sh 和 scripts/try-hammock.sh 缺省都用这一份。
#
#   HAMMOCK_DRIVER_DIR   换一个目录放。正在被测量的那份不能换，同时在改的构建放到旁边去
#
# 内容没变就不重签：签名里有时间，签一次内容就变一次，系统会把它当成另一份驱动，再问一次能不能看屏幕。
set -euo pipefail
source "$(dirname "$0")/lib/common.sh"
source "$ROOT/scripts/lib/signing.sh"
source "$ROOT/scripts/lib/native.sh"

DIR="${HAMMOCK_DRIVER_DIR:-$ROOT/driver/bin}"
APP="$DIR/Hammock Driver.app"

mkdir -p "$DIR"
BIN="$(build_driver "$DIR/build")"
run_node "$ROOT/scripts/lib/macho.mjs" "driver=$BIN"

signing_setup
KEY="$(cat "$BIN" "$ROOT/packaging/driver/Info.plist" "$ROOT/packaging/product.json" | shasum -a 256 | cut -c1-16)-${CERT_SHA1:-$SIGN_TIER}"
if [[ "$(cat "$DIR/built-from" 2>/dev/null)" == "$KEY" ]] && codesign --verify --strict "$APP" 2>/dev/null; then
  echo "驱动没有变，还用原来签好的那份：$APP"
  exit 0
fi

HAMMOCK_NATIVE_BIN="$BIN" HAMMOCK_APP_DIR="$APP" "$ROOT/scripts/stage-driver.sh" >/dev/null
xattr -cr "$APP"
sign_code "$(product bundleIds.driver)" "$APP"
codesign --verify --strict "$APP"
echo "$KEY" > "$DIR/built-from"
[[ "$SIGN_TIER" != adhoc ]] || echo "用的是临时签名：能用，但每重编一次，辅助功能和录屏的授权都要重新给。先跑 scripts/setup-signing.sh 可以避免。" >&2
echo "编好了驱动：$APP/Contents/MacOS/hammock-driver"
