#!/usr/bin/env bash
# 把音频进程 hammock-audio 装到仓库之外，并用固定的证书签名。
#
# 为什么要装到别处：音频进程启动时会让系统把它当成独立的程序，麦克风的系统授权才记在“Hammock”自己名下。
# 可执行文件在“桌面”“文稿”“下载”这类受保护的文件夹里时这一步做不了（从那里以自己的名义启动，系统会先弹
# “访问文件夹”的询问），而仓库常常就放在那里。
# 为什么用固定证书：临时签名（scripts/build-audio.sh 做的那种）每重新编一次，系统就把它当成新程序，麦克风授权要重新问。
#
#   scripts/install-audio.sh            # 编译、拷到 ~/Library/Application Support/Hammock/、签名、打印路径
#   HAMMOCK_AUDIO_DEST=<路径> scripts/install-audio.sh
#
# 之后主机用 HAMMOCK_AUDIO_PATH 指向它（scripts/try-hammock.sh 会自动用装好的这一份）。
# 这个脚本不开麦克风、不出声、不弹授权询问；最后只做一次只读的身份检查。
set -euo pipefail
source "$(dirname "$0")/lib/common.sh"
source "$ROOT/scripts/lib/signing.sh"

DEST="${HAMMOCK_AUDIO_DEST:-$HOME/Library/Application Support/Hammock/hammock-audio}"
ENTITLEMENTS="$ROOT/audio/Support/hammock-audio.entitlements"

case "$DEST" in
  "$HOME/Desktop/"*|"$HOME/Documents/"*|"$HOME/Downloads/"*|"$HOME/Library/Mobile Documents/"*|"$HOME/Library/CloudStorage/"*|/Volumes/*)
    echo "目的地在受保护的文件夹里：${DEST}。换一个位置（例如 ~/Library/Application Support/Hammock/）。" >&2
    exit 2 ;;
esac

BIN="$("$ROOT/scripts/build-audio.sh" | tail -1)"
[[ -x "$BIN" ]] || { echo "没有编出音频进程" >&2; exit 1; }

mkdir -p "$(dirname "$DEST")"
# 先拷成临时文件再改名：正在运行的旧版本不会被原地改写
TMP="$DEST.new.$$"
cp "$BIN" "$TMP"
xattr -c "$TMP" 2>/dev/null || true

signing_setup
sign_code "$(product bundleIds.audio)" "$TMP" --options runtime --entitlements "$ENTITLEMENTS"
if [[ "$SIGN_TIER" == adhoc ]]; then SIGNED="临时签名（每重新编译一次，麦克风授权要重新问；运行 scripts/setup-signing.sh 之后再装一次可以避免）"
else SIGNED="固定的证书（重新编译后麦克风授权仍然有效）"
fi
codesign --verify --strict "$TMP"
codesign -d --entitlements - "$TMP" 2>/dev/null | grep -q "com.apple.security.device.audio-input" || { echo "签名里没有录音权利" >&2; rm -f "$TMP"; exit 1; }
mv -f "$TMP" "$DEST"

echo "装好了：$DEST"
echo "签名：$SIGNED"
# 只读的身份检查：不弹窗、不开设备。selfResponsible 为 true 说明系统把它当成独立的程序。
"$DEST" --identity-check 2>/dev/null | head -5 || true
