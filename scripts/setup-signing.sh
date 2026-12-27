#!/usr/bin/env bash
# 生成签名用的证书，放进它自己的钥匙串，不碰你的登录钥匙串和系统钥匙串。
# 系统按“标识 + 这张证书”认人：有了它，程序重编多少次，给过的权限都还在。已经有了就什么都不做。
#
#   scripts/setup-signing.sh      放在 ~/.hammock-keys/
#
# 口令你来定，不存在硬盘上，签名时要输。只在自己电脑上用、嫌每次都问，就把它写进 ~/.hammock-keys/keychain.pass（只许自己读）。
# 要拿它签给别人的应用，先备份好整个文件夹：用户给过的权限记着它，丢了或者换了，他们更新之后得全部重新给一遍。
set -euo pipefail
source "$(dirname "$0")/lib/common.sh"
source "$ROOT/scripts/lib/signing.sh"

(( $# == 0 )) || { sed -n '2,8p' "$0"; exit 2; }

ENV_FILE="$SIGNING_KEYS/signing.env"
KEYCHAIN="$SIGNING_KEYS/hammock.keychain-db"
CERT_CN="$(product name)"

if [[ -f "$ENV_FILE" && -f "$KEYCHAIN" ]]; then
  # shellcheck disable=SC1090
  source "$ENV_FILE"
  if [[ -n "${CERT_SHA1:-}" ]]; then
    echo "Persistent signing identity already configured:"
    echo "  Keychain : $KEYCHAIN"
    echo "  SHA-1    : $CERT_SHA1"
    exit 0
  fi
fi
# 换一张新的，等于让所有用户重新给一遍权限：旧的还在就不许悄悄盖掉
if [[ -e "$KEYCHAIN" ]]; then die "$KEYCHAIN 已经在了，可是 signing.env 不全。先弄清楚是怎么回事，不要直接重建。"; fi

mkdir -p "$SIGNING_KEYS"
chmod 700 "$SIGNING_KEYS"

TMP_DIR="$(mktemp -d /tmp/hammock-sign.XXXXXX)"
trap 'rm -rf "$TMP_DIR"' EXIT

# 1. Generate a 10-year RSA-2048 self-signed Code Signing certificate.
cat > "$TMP_DIR/cert.cnf" <<END
[req]
distinguished_name = req_dn
x509_extensions = v3_codesign
prompt = no

[req_dn]
CN = ${CERT_CN}
O = ${CERT_CN}

[v3_codesign]
basicConstraints = critical, CA:FALSE
keyUsage = critical, digitalSignature
extendedKeyUsage = critical, codeSigning
subjectKeyIdentifier = hash
END

/usr/bin/openssl req -x509 -newkey rsa:2048 -nodes \
  -keyout "$TMP_DIR/dev.key" \
  -out "$TMP_DIR/dev.crt" \
  -days 3650 \
  -config "$TMP_DIR/cert.cnf" >/dev/null 2>&1

CERT_SHA1="$(/usr/bin/openssl x509 -in "$TMP_DIR/dev.crt" -noout -fingerprint -sha1 | sed 's/.*=//; s/://g' | tr '[:lower:]' '[:upper:]')"

# 2. PKCS#12, with a random password that never leaves this script.
IMPORT_PASS="$(/usr/bin/openssl rand -hex 24)"
umask 077

/usr/bin/openssl pkcs12 -export \
  -inkey "$TMP_DIR/dev.key" \
  -in "$TMP_DIR/dev.crt" \
  -name "$CERT_CN" \
  -passout "pass:$IMPORT_PASS" \
  -out "$TMP_DIR/dev.p12"

# 3. Create a dedicated keychain (never touches the user's login/System keychains).
echo "给这个钥匙串定一个口令（以后签名要输，忘了就只能换证书）："
security create-keychain "$KEYCHAIN"
security set-keychain-settings "$KEYCHAIN"

# 4. Import PKCS#12 and grant non-interactive codesign partition access.
security import "$TMP_DIR/dev.p12" \
  -k "$KEYCHAIN" \
  -P "$IMPORT_PASS" \
  -T /usr/bin/codesign \
  -T /usr/bin/security >/dev/null

echo "再输一次，让 codesign 能用里面的私钥："
security set-key-partition-list -S apple-tool:,apple:,codesign: -s "$KEYCHAIN" >/dev/null

cat > "$ENV_FILE" <<END
KEYCHAIN_PATH="$KEYCHAIN"
CERT_SHA1="$CERT_SHA1"
CERT_CN="$CERT_CN"
END
chmod 600 "$ENV_FILE"

echo "Created persistent macOS signing identity:"
echo "  Keychain : $KEYCHAIN"
echo "  Cert CN  : $CERT_CN"
echo "  SHA-1    : $CERT_SHA1"
echo "现在就把 $SIGNING_KEYS 整个备份到别处，口令另外记好。"
