# 签名只有这一处。系统按“标识 + 证书”认人：这两样不变，重编多少次、放在哪儿，给过的权限都还在；换一张证书，就全部重来。
#
# 三档，signing_setup 自己挑：
#   developer-id   设了 HAMMOCK_SIGN_IDENTITY：苹果发的 Developer ID 证书在钥匙串里的名字。现在没有这张证书，先留个口子
#   local          本机自己生成的证书，scripts/setup-signing.sh 建的
#   adhoc          没有证书时的临时签名：能跑，但每重编一次系统就当成新程序，权限要重新给
# HAMMOCK_SIGN_TIER=adhoc 是指定用临时签，不碰钥匙串。

# 自己生成的证书放在哪儿
SIGNING_KEYS="$HOME/.hammock-keys"

signing_setup() {
  SIGN_TIER="${HAMMOCK_SIGN_TIER:-}"
  if [[ -z "$SIGN_TIER" ]]; then
    if [[ -n "${HAMMOCK_SIGN_IDENTITY:-}" ]]; then SIGN_TIER=developer-id
    elif [[ -f "$SIGNING_KEYS/signing.env" ]]; then SIGN_TIER=local
    else SIGN_TIER=adhoc
    fi
  fi
  [[ "$SIGN_TIER" == local ]] || return 0
  # shellcheck disable=SC1091
  source "$SIGNING_KEYS/signing.env"
  if [[ -f "$SIGNING_KEYS/keychain.pass" ]]; then security unlock-keychain -p "$(cat "$SIGNING_KEYS/keychain.pass")" "$KEYCHAIN_PATH"
  else security unlock-keychain "$KEYCHAIN_PATH" # 口令没有存在旁边，在这里问
  fi
}

# sign_code <标识> <路径> [codesign 的别的参数…]
sign_code() {
  local id="$1" path="$2"
  shift 2
  case "$SIGN_TIER" in
    # 不写签名要求：缺省的那句按团队认人，证书续期也不影响授权
    developer-id) codesign --force --timestamp --sign "$HAMMOCK_SIGN_IDENTITY" --identifier "$id" "$@" "$path" ;;
    local) codesign --force --keychain "$KEYCHAIN_PATH" --sign "$CERT_SHA1" --identifier "$id" \
             --requirements "=designated => identifier \"$id\" and certificate leaf = H\"$CERT_SHA1\"" "$@" "$path" ;;
    adhoc) codesign --force --sign - --identifier "$id" "$@" "$path" ;;
    *) die "不认识的签名档位：${SIGN_TIER:-（没有先跑 signing_setup）}" ;;
  esac
}

# 签进程序的权限声明不带注释：苹果要求它是纯 ASCII，而我们的源文件里写着中文说明。
#   plain_entitlements <源文件> <去掉注释的放哪儿>
plain_entitlements() { /usr/bin/plutil -convert xml1 -o "$2" "$1"; }
