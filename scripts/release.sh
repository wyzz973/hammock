#!/usr/bin/env bash
# 从头到尾打一份给别人用的：取出提交过的代码 → 跑测试 → 编译 → 打包 → 检查 → 安装映像 → latest.json 和校验值。
# 停在“产物做好了”：不上传、不打标签、不推送，后面要人做的事最后会列出来。
#
#   scripts/release.sh [--notes 文件]     正式的一份，放在 dist/release/<版本>/
#   scripts/release.sh --trial            先试一遍：用工作区现在的样子，没有证书、Node 不是锁定的那一版也行，跳过测试。不能给别人
#   --out 目录                            换个地方放
set -euo pipefail
source "$(dirname "$0")/lib/common.sh"
source "$ROOT/scripts/lib/signing.sh"

TRIAL="" NOTES="" OUT=""
while (( $# )); do
  case "$1" in
    --trial) TRIAL=1; shift ;;
    --notes) [[ -f "${2:-}" ]] || die "没有这个文件：${2:-}"; NOTES="$(cd "$(dirname "$2")" && pwd)/$(basename "$2")"; shift 2 ;;
    --out) [[ -n "${2:-}" ]] || die "--out 后面要写目录"; OUT="$2"; shift 2 ;;
    *) sed -n '2,7p' "$0"; exit 2 ;;
  esac
done
NAME="$(product name)" VERSION="$(product version)" REPOSITORY="$(product repository)"
LABEL="$VERSION${TRIAL:+-trial}"
OUT="${OUT:-$ROOT/dist/release/$LABEL}"
COMMIT="$(git -C "$ROOT" rev-parse HEAD)"

# ───────── 先把缺的一次说完 ─────────

missing=()
NODE="${HAMMOCK_NODE:-$(fetched_node)/bin/node}"
if [[ -n "$TRIAL" ]]; then
  [[ -x "$NODE" ]] || NODE="$(command -v node)"
else
  [[ -z "$(git -C "$ROOT" status --porcelain)" ]] || missing+=("工作区要干净：有没提交的改动，打出来的就对不上任何一个提交。")
  [[ -x "$NODE" ]] || missing+=("锁定的那一版 Node（$(node_lock version)）。先跑 scripts/fetch-node.sh。")
  [[ -n "${HAMMOCK_SIGN_IDENTITY:-}" || -f "$SIGNING_KEYS/signing.env" ]] || missing+=("签名用的证书。跑一次 scripts/setup-signing.sh。")
  [[ -n "$REPOSITORY" ]] || missing+=("packaging/product.json 的 repository：仓库的网址，更新提醒要靠它找到新版本。")
  [[ -z "$(git -C "$ROOT" tag -l "v$VERSION")" ]] || missing+=("新的版本号：v${VERSION} 已经发过了。改 packaging/product.json 里的 version，build 也加一。")
fi
[[ ! -e "$OUT" ]] || missing+=("一个空位置：${OUT} 已经在了。先挪走，或者用 --out 换一个。")
if (( ${#missing[@]} )); then
  echo "还缺这些，补齐再跑：" >&2
  printf -- '- %s\n' "${missing[@]}" >&2
  exit 1
fi
export HAMMOCK_NODE="$NODE"

# ───────── 在取出来的那一份里做，不碰工作区 ─────────

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
SRC="$WORK/src"
mkdir "$SRC"
if [[ -n "$TRIAL" ]]; then
  # 删掉了、还没提交的文件，git 照样列出来
  (cd "$ROOT" && git ls-files -co --exclude-standard -z | while IFS= read -r -d '' file; do if [[ -e "$file" ]]; then printf '%s\0' "$file"; fi; done | tar --null -T - -cf -) | tar -xf - -C "$SRC"
else
  git -C "$ROOT" archive HEAD | tar -xf - -C "$SRC"
fi

if [[ -z "$TRIAL" ]]; then
  echo "── 跑测试"
  # 取出来的那一份不是 git 仓库，查仓库的那一组在这里跑：工作区是干净的，看到的就是要发的那些
  "$ROOT/scripts/test.sh" repo
  PATH="$(dirname "$NODE"):$PATH" "$SRC/scripts/test.sh"
fi
echo "── 编译"
"$SRC/scripts/build-all.sh" --out "$WORK/native"
echo "── 打包"
"$SRC/scripts/build-app.sh" ${TRIAL:+--trial} --native "$WORK/native" --out "$WORK/app"
echo "── 做安装映像"
"$SRC/scripts/build-dmg.sh" "$WORK/app/$NAME.app" "$WORK"

mkdir -p "$OUT/dSYM"
DMG="$OUT/$NAME-$LABEL.dmg"
mv "$WORK/$NAME-$VERSION.dmg" "$DMG"
run_node "$SRC/scripts/lib/latest.mjs" "$DMG" "$COMMIT" ${NOTES:+"$NOTES"} > "$OUT/latest.json"
(cd "$OUT" && shasum -a 256 "$(basename "$DMG")" latest.json > SHA256SUMS)
# 发出去的程序去掉了符号。留着这几份，别人发来的崩溃报告才对得上源码；里面有本机的路径，不要上传
find "$WORK/native/build" -maxdepth 6 -name '*.dSYM' -type d -prune -exec cp -R {} "$OUT/dSYM/" \;

echo
echo "产物做好了，在 $OUT"
(cd "$OUT" && du -h "$(basename "$DMG")" latest.json SHA256SUMS | sed 's/^/  /')
if [[ -n "$TRIAL" ]]; then
  echo "这是试打的一份，不要给别人。"
  exit 0
fi
cat <<END
没有上传，也没有打标签。接下来要你做：
  1. 在另一台没装过的 Mac 上用浏览器下载安装映像，从拖进“应用程序”走到做成第一件事。
  2. 打标签：git tag v$VERSION $COMMIT && git push origin v$VERSION
  3. 在 $REPOSITORY/releases/new 选这个标签，传上 $(basename "$DMG")、latest.json、SHA256SUMS 三个文件。
     latest.json 的名字不能改：装好的应用按“最新一版里的 latest.json”找新版本。
     说明照 packaging/release-notes.md 写。第一次打开会被系统拦下来，点“完成”、别点“移到废纸篓”、去哪儿点“仍要打开”，这几句一定要在。
  4. 把 $OUT 整个存好：dSYM 以后读崩溃报告要用。
END
[[ -n "$NOTES" ]] || echo "这次没有写更新说明（--notes 文件），latest.json 里是空的。"
