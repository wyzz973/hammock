#!/usr/bin/env bash
# 编音频进程 hammock-audio（audio/ 这个 Swift 包），确认可执行文件里嵌着 Info.plist，做本机的临时签名，打印路径。
#
# 临时签名（ad-hoc）的代价：系统按代码哈希认这个程序，每重新编一次，麦克风授权就要重新问一次。
# 所以这个小程序应该很少重新编。要长期保留授权，用 scripts/setup-signing.sh 建的固定证书签（见 audio/README.md）。
#
#   HAMMOCK_AUDIO_BUILD   中间产物和编好的放哪儿，缺省 audio/.build
set -euo pipefail
source "$(dirname "$0")/lib/common.sh"
source "$ROOT/scripts/lib/signing.sh"
source "$ROOT/scripts/lib/native.sh"

PKG="$ROOT/audio"
BUILD="${HAMMOCK_AUDIO_BUILD:-$PKG/.build}"
ENTITLEMENTS="$PKG/Support/hammock-audio.entitlements"
BUNDLE_ID="$(product bundleIds.audio)"

BIN="$(swift_build "$PKG" hammock-audio "$BUILD")"

# 1. Info.plist 段在不在、内容对不对（系统的授权询问靠它显示名字和用途）
PLIST="$(launchctl plist __TEXT,__info_plist "$BIN" 2>/dev/null || true)"
if ! grep -q "\"CFBundleIdentifier\" = \"$BUNDLE_ID\"" <<<"$PLIST"; then
  echo "可执行文件里没有嵌好 Info.plist（__TEXT,__info_plist）：" >&2
  echo "$PLIST" >&2
  exit 1
fi
if ! grep -q '"NSMicrophoneUsageDescription"' <<<"$PLIST"; then
  echo "Info.plist 里缺 NSMicrophoneUsageDescription" >&2
  exit 1
fi

# 2. 临时签名：强化运行时 + 录音权利（强化运行时下没有这一项，麦克风只给静音）
SIGN_TIER=adhoc
sign_code "$BUNDLE_ID" "$BIN" --options runtime --entitlements "$ENTITLEMENTS"
codesign --verify --strict "$BIN"

SIGNATURE="$(codesign -dvvv "$BIN" 2>&1)"
if ! grep -q "Identifier=$BUNDLE_ID" <<<"$SIGNATURE" || ! grep -q "Info.plist entries=" <<<"$SIGNATURE"; then
  echo "签名里没有绑定 Info.plist：" >&2
  echo "$SIGNATURE" >&2
  exit 1
fi
if ! codesign -d --entitlements - "$BIN" 2>/dev/null | grep -q "com.apple.security.device.audio-input"; then
  echo "签名里没有录音权利" >&2
  exit 1
fi

echo "$BIN"
