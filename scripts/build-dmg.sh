#!/usr/bin/env bash
# 把打好的应用装进安装映像：双击打开是一个窗口，把图标拖到“应用程序”上就装好了。只用系统自带的工具，不弹窗口、不占桌面。
#
#   scripts/build-dmg.sh <应用> [输出目录]      得到 <名字>-<版本>.dmg，缺省放在应用旁边
set -euo pipefail
source "$(dirname "$0")/lib/common.sh"

APP="${1:-}"
[[ -f "$APP/Contents/Info.plist" ]] || { sed -n '2,4p' "$0"; exit 2; }
APP="$(cd "$APP" && pwd)"
OUT="${2:-$(dirname "$APP")}"
mkdir -p "$OUT"
OUT="$(cd "$OUT" && pwd)"

info() { /usr/bin/plutil -extract "$1" raw -o - "$APP/Contents/Info.plist"; }
NAME="$(info CFBundleName)"
DMG="$OUT/$NAME-$(info CFBundleShortVersionString).dmg"
# 卷名不带版本号，窗口的样子是按卷名记的
MOUNT="/Volumes/$NAME"
[[ ! -e "$MOUNT" ]] || die "已经挂着一个 ${MOUNT}。先把它推出，再来。"

WORK="$(mktemp -d)"
MOUNTED=""
# 刚写完的卷，系统会占着它看几秒
eject() { local i; for i in 1 2 3 4 5 6 7 8 9 10; do if diskutil eject "$1" >/dev/null 2>&1; then MOUNTED=""; return 0; fi; sleep 1; done; return 1; }
trap '[[ -z "$MOUNTED" ]] || eject "$MOUNTED" || echo "没能推出 ${MOUNTED}，请自己推出。" >&2; rm -rf "$WORK"' EXIT
# 新系统上每跑一次都劝人换成 diskutil image，别的话只在出错时才要紧
image() { hdiutil "$@" >/dev/null 2>"$WORK/said" || { cat "$WORK/said" >&2; return 1; }; }
window() { env -u SDKROOT xcrun swift -suppress-warnings "$ROOT/scripts/lib/dmg-window.swift" "$@"; }
layout() { run_node "$ROOT/scripts/lib/ds-store.mjs" "$@"; }

# ───────── 里面的东西 ─────────

# 窗口最下面那一行。没有苹果发的证书，别人第一次打开会被系统拦下，写明去哪儿放行；有证书的不写
NOTE="首次打开如被拦截，请前往“系统设置 › 隐私与安全性”，点按“仍要打开”。"
if codesign -dvv "$APP" 2>&1 | grep -q '^Authority=Developer ID Application:'; then NOTE=""; fi

STAGE="$WORK/stage"
mkdir -p "$STAGE/.background"
ditto "$APP" "$STAGE/$NAME.app"
ln -s /Applications "$STAGE/应用程序" # 图标底下写的就是这个名字：链接的名字系统不会翻译
cp "$APP/Contents/Resources/AppIcon.icns" "$STAGE/.VolumeIcon.icns"
window draw "$NOTE" "$WORK"
tiffutil -cathidpicheck "$WORK/background.png" "$WORK/background@2x.png" -out "$STAGE/.background/background.tiff" 2>/dev/null
head -c 16384 /dev/zero > "$STAGE/.DS_Store" # 先占个位置：卷是按内容的大小建的，后面再写就没有地方了

# ───────── 窗口的样子：要挂起来写，背景图的位置里有卷的编号 ─────────

image create -volname "$NAME" -srcfolder "$STAGE" -fs HFS+ -format UDRW "$WORK/draft.dmg"
image attach "$WORK/draft.dmg" -nobrowse -noautoopen -mountpoint "$MOUNT"
MOUNTED="$MOUNT"
PICTURE="$MOUNT/.background/background.tiff"
layout --alias "$PICTURE" > "$WORK/alias"
window bookmark "$WORK/alias" "$PICTURE" "$WORK/bookmark"
layout "$MOUNT" "$NAME.app" "$WORK/bookmark"
xattr -wx com.apple.FinderInfo "0000000000000000040000000000000000000000000000000000000000000000" "$MOUNT" # 用自己的卷图标
rm -rf "$MOUNT/.fseventsd" "$MOUNT/.Trashes"
eject "$MOUNT" || die "推不出 ${MOUNT}。"

rm -f "$DMG"
image convert "$WORK/draft.dmg" -format ULMO -o "$DMG" # 比常用的 UDZO 小三分之一，macOS 10.15 起都认

# ───────── 当一回用户：挂上成品看一遍 ─────────

mkdir "$WORK/look"
image attach "$DMG" -readonly -nobrowse -noautoopen -mountpoint "$WORK/look"
MOUNTED="$WORK/look"
codesign --verify --strict --deep "$MOUNTED/$NAME.app" || die "装进映像之后签名坏了。"
diff -r "$APP" "$MOUNTED/$NAME.app" >/dev/null || die "映像里的应用和原来的不一样。"
[[ "$(readlink "$MOUNTED/应用程序")" == /Applications ]] || die "映像里没有指向“应用程序”的链接。"
window bookmark "$WORK/alias" "$MOUNTED/.background/background.tiff" "$WORK/bookmark.again"
eject "$MOUNTED" || die "推不出 ${MOUNTED}。"

echo "装好了映像：${DMG}（$(du -h "$DMG" | cut -f1 | tr -d ' ')）"
