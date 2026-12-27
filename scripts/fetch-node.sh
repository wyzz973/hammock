#!/usr/bin/env bash
# 取应用要带的那一版 Node（packaging/node.lock 锁定的），核对校验值和官网的签名，放到 app/.build/node/<版本>/。
# 要联网，只连 nodejs.org。取过了就不再取。
#
#   scripts/fetch-node.sh           取来，打印放在哪儿
#   scripts/fetch-node.sh --path    只打印在哪儿；还没取就以 1 退出，不联网
set -euo pipefail
source "$(dirname "$0")/lib/common.sh"

VERSION="$(node_lock version)" FILE="$(node_lock file)" SHA256="$(node_lock sha256)"
[[ -n "$VERSION" && -n "$FILE" && ${#SHA256} -eq 64 ]] || die "packaging/node.lock 里要有 version、file、sha256 三行。"
DEST="$(fetched_node)"

if [[ -x "$DEST/bin/node" && -f "$DEST/LICENSE" ]]; then echo "$DEST"; exit 0; fi
case "${1:-}" in
  "") ;;
  --path) die "还没取 Node ${VERSION}。先跑 scripts/fetch-node.sh" ;;
  *) sed -n '2,6p' "$0"; exit 2 ;;
esac

mkdir -p "$(dirname "$DEST")"
WORK="$(mktemp -d "$(dirname "$DEST")/.fetch.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT

echo "从 nodejs.org 取 $FILE …" >&2
curl --fail --location --proto '=https' --tlsv1.2 --silent --show-error \
  --output "$WORK/$FILE" "https://nodejs.org/dist/v$VERSION/$FILE"
GOT="$(shasum -a 256 "$WORK/$FILE" | cut -d' ' -f1)"
[[ "$GOT" == "$SHA256" ]] || die "校验值对不上，没有留下。锁定的是 ${SHA256}，取来的是 ${GOT}。"

tar -xJf "$WORK/$FILE" -C "$WORK" --strip-components 1 "${FILE%.tar.xz}/bin/node" "${FILE%.tar.xz}/LICENSE"
codesign --verify --strict -R '=anchor apple generic and certificate leaf[subject.OU] = "HX7739G8FX"' "$WORK/bin/node" \
  || die "取来的 Node 不是 Node.js 基金会签的，没有留下。"

rm -f "$WORK/$FILE"
chmod 755 "$WORK"
rm -rf "$DEST"
mv "$WORK" "$DEST"
echo "$DEST"
