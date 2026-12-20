#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SRC="$ROOT/dsh-native/desktop-shell/main.swift"
ICON_SRC="$ROOT/dsh-native/cua-macos/DSHComputerUse.icns"
APP_DIR="$ROOT/dsh-native/bin/Skydive Desktop.app"

mkdir -p /tmp/skydive-swift-tmp /tmp/skydive-clang-mc
STAGING="$(mktemp -d "$ROOT/dsh-native/bin/.SkydiveDesktop.XXXXXX")"
trap 'rm -rf "$STAGING"' EXIT

STAGE_APP="$STAGING/Skydive Desktop.app"
mkdir -p "$STAGE_APP/Contents/MacOS" "$STAGE_APP/Contents/Resources"

TMPDIR=/tmp/skydive-swift-tmp CLANG_MODULE_CACHE_PATH=/tmp/skydive-clang-mc \
  xcrun swiftc -O -parse-as-library -target arm64-apple-macosx14.0 \
  -module-cache-path /tmp/skydive-clang-mc \
  -framework AppKit -framework WebKit \
  "$SRC" -o "$STAGE_APP/Contents/MacOS/skydive-desktop"

cp "$ICON_SRC" "$STAGE_APP/Contents/Resources/DSHComputerUse.icns"

cat > "$STAGE_APP/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>CFBundleIdentifier</key>
    <string>ai.skydive.desktop</string>
    <key>CFBundleExecutable</key>
    <string>skydive-desktop</string>
    <key>CFBundleName</key>
    <string>DeepSeek Harness</string>
    <key>CFBundleDisplayName</key>
    <string>DeepSeek Harness</string>
    <key>CFBundleIconFile</key>
    <string>DSHComputerUse.icns</string>
    <key>CFBundlePackageType</key>
    <string>APPL</string>
    <key>CFBundleVersion</key>
    <string>1</string>
    <key>CFBundleShortVersionString</key>
    <string>1.0.0</string>
    <key>LSMinimumSystemVersion</key>
    <string>14.0</string>
    <key>NSHighResolutionCapable</key>
    <true/>
    <key>NSAppTransportSecurity</key>
    <dict>
        <key>NSAllowsLocalNetworking</key>
        <true/>
    </dict>
</dict>
</plist>
EOF

rm -rf "$APP_DIR"
mv "$STAGE_APP" "$APP_DIR"
codesign --force --deep --sign - "$APP_DIR" >/dev/null 2>&1 || true

echo "Built $APP_DIR"
