#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APP_DIR="$ROOT/dsh-native/bin/Skydive.app"
SIGN_ENV="$HOME/.skydive-keys/signing.env"
PASS_FILE="$HOME/.skydive-keys/keychain.pass"
BUNDLE_ID="ai.skydive.rs"

if [[ ! -f "$SIGN_ENV" || ! -f "$PASS_FILE" ]]; then
  echo "Persistent signing identity not found in ~/.skydive-keys. Run scripts/setup-signing.sh first." >&2
  exit 1
fi

source "$SIGN_ENV"
KEYCHAIN_PASS="$(cat "$PASS_FILE")"

security unlock-keychain -p "$KEYCHAIN_PASS" "$KEYCHAIN_PATH"

# Remove extended attributes/quarantine before signing
xattr -cr "$APP_DIR" 2>/dev/null || true

REQ="=designated => identifier \"${BUNDLE_ID}\" and certificate leaf = H\"${CERT_SHA1}\""

codesign --force --deep --keychain "$KEYCHAIN_PATH" \
  --sign "$CERT_SHA1" \
  --requirements "$REQ" \
  "$APP_DIR"

codesign --verify --strict --deep --verbose=2 "$APP_DIR"
echo "Signed $APP_DIR with persistent cert $CERT_SHA1 ($BUNDLE_ID)"
