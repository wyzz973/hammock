#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
NATIVE_BIN="$ROOT/dsh-native/.build-macos/release/dsh-cua-native"
ICON_SRC="$ROOT/dsh-native/cua-macos/DSHComputerUse.icns"
APP_DIR="$ROOT/dsh-native/bin/Skydive.app"
BUNDLE_ID="ai.skydive.rs"

if [[ ! -x "$NATIVE_BIN" ]]; then
  echo "Missing $NATIVE_BIN — run swift build first" >&2
  exit 1
fi

# Atomic replacement so macOS does not cache stale vnode signatures
STAGING="$(mktemp -d "$ROOT/dsh-native/bin/.Skydive.app.XXXXXX")"
trap 'rm -rf "$STAGING"' EXIT

STAGE_APP="$STAGING/Skydive.app"
mkdir -p "$STAGE_APP/Contents/MacOS" "$STAGE_APP/Contents/Resources"

cp "$NATIVE_BIN" "$STAGE_APP/Contents/MacOS/dsh-cua-native"
chmod +x "$STAGE_APP/Contents/MacOS/dsh-cua-native"
cp "$ICON_SRC" "$STAGE_APP/Contents/Resources/DSHComputerUse.icns"

cat > "$STAGE_APP/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>CFBundleIdentifier</key>
    <string>${BUNDLE_ID}</string>
    <key>CFBundleExecutable</key>
    <string>dsh-cua-native</string>
    <key>CFBundleName</key>
    <string>Skydive</string>
    <key>CFBundleDisplayName</key>
    <string>Skydive</string>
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
    <key>LSUIElement</key>
    <true/>
</dict>
</plist>
EOF

rm -rf "$APP_DIR"
mv "$STAGE_APP" "$APP_DIR"

echo "Staged unsigned bundle at $APP_DIR"
