#!/usr/bin/env bash
set -euo pipefail

KEYS_DIR="$HOME/.skydive-keys"
KEYCHAIN="$KEYS_DIR/skydive-dev.keychain-db"
PASS_FILE="$KEYS_DIR/keychain.pass"
ENV_FILE="$KEYS_DIR/signing.env"
CERT_CN="Skydive Local Dev"

if [[ -f "$ENV_FILE" && -f "$KEYCHAIN" && -f "$PASS_FILE" ]]; then
  # shellcheck disable=SC1090
  source "$ENV_FILE"
  if [[ -n "${CERT_SHA1:-}" ]]; then
    echo "Persistent signing identity already configured:"
    echo "  Keychain : $KEYCHAIN"
    echo "  SHA-1    : $CERT_SHA1"
    exit 0
  fi
fi

mkdir -p "$KEYS_DIR"
chmod 700 "$KEYS_DIR"

TMP_DIR="$(mktemp -d /tmp/skydive-sign.XXXXXX)"
trap 'rm -rf "$TMP_DIR"' EXIT

# 1. Generate a 10-year RSA-2048 self-signed Code Signing certificate.
cat > "$TMP_DIR/cert.cnf" <<EOF
[req]
distinguished_name = req_dn
x509_extensions = v3_codesign
prompt = no

[req_dn]
CN = ${CERT_CN}
O = Skydive Local Development

[v3_codesign]
basicConstraints = critical, CA:FALSE
keyUsage = critical, digitalSignature
extendedKeyUsage = critical, codeSigning
subjectKeyIdentifier = hash
EOF

/usr/bin/openssl req -x509 -newkey rsa:2048 -nodes \
  -keyout "$TMP_DIR/dev.key" \
  -out "$TMP_DIR/dev.crt" \
  -days 3650 \
  -config "$TMP_DIR/cert.cnf" >/dev/null 2>&1

CERT_SHA1="$(/usr/bin/openssl x509 -in "$TMP_DIR/dev.crt" -noout -fingerprint -sha1 | sed 's/.*=//; s/://g' | tr '[:lower:]' '[:upper:]')"

# 2. Generate random keychain & PKCS#12 password stored owner-only (chmod 600).
KEYCHAIN_PASS="$(/usr/bin/openssl rand -hex 24)"
umask 077
printf '%s\n' "$KEYCHAIN_PASS" > "$PASS_FILE"
chmod 600 "$PASS_FILE"

/usr/bin/openssl pkcs12 -export \
  -inkey "$TMP_DIR/dev.key" \
  -in "$TMP_DIR/dev.crt" \
  -name "$CERT_CN" \
  -passout "pass:$KEYCHAIN_PASS" \
  -out "$TMP_DIR/dev.p12"

# 3. Create dedicated local Keychain (never touches user's login/System keychains).
rm -f "$KEYCHAIN"
security create-keychain -p "$KEYCHAIN_PASS" "$KEYCHAIN"
security set-keychain-settings "$KEYCHAIN"
security unlock-keychain -p "$KEYCHAIN_PASS" "$KEYCHAIN"

# 4. Import PKCS#12 and grant non-interactive codesign partition access.
security import "$TMP_DIR/dev.p12" \
  -k "$KEYCHAIN" \
  -P "$KEYCHAIN_PASS" \
  -T /usr/bin/codesign \
  -T /usr/bin/security >/dev/null

security set-key-partition-list \
  -S apple-tool:,apple:,codesign: \
  -s -k "$KEYCHAIN_PASS" "$KEYCHAIN" >/dev/null

cat > "$ENV_FILE" <<EOF
KEYCHAIN_PATH="$KEYCHAIN"
PASS_FILE="$PASS_FILE"
CERT_SHA1="$CERT_SHA1"
CERT_CN="$CERT_CN"
EOF
chmod 600 "$ENV_FILE"

echo "Created persistent macOS signing identity:"
echo "  Keychain : $KEYCHAIN"
echo "  Cert CN  : $CERT_CN"
echo "  SHA-1    : $CERT_SHA1"
