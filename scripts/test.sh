#!/usr/bin/env bash
# 一条命令跑全部离线测试：不联网、不花钱、不碰麦克风，也不会在你的桌面上点东西。
#
#   scripts/test.sh                 全跑一遍
#   scripts/test.sh host tools      只跑这几组
#   scripts/test.sh --list          有哪几组
set -euo pipefail
source "$(dirname "$0")/lib/common.sh"
cd "$ROOT"

GROUPS_ALL=(repo tools host bench browser app shell audio driver)
about() {
  case "$1" in
    repo) echo "仓库里有没有不该公开的东西、改名以前的旧名字" ;;
    tools) echo "打包、签名、检查这些脚本" ;;
    host) echo "主机" ;;
    bench) echo "测量台自己的测试" ;;
    browser) echo "准头测试用的假桌面（要 Playwright 的 chrome-headless-shell，约半分钟）" ;;
    app) echo "启动器" ;;
    shell) echo "外壳" ;;
    shell-core) echo "外壳里不沾窗口的那一半，没有桌面的机器上用这个代替 shell" ;;
    audio) echo "音频进程" ;;
    driver) echo "驱动" ;;
    *) return 1 ;;
  esac
}
# 引用到考题的不跑：题目平时跑多了，就不算没见过的了
exam_free() { grep -LE 'exam\.mjs|speech-exam|unseen|music-cases|apps/(music|chores|rooms|nine)' "$@" || true; }
tests_in() { find "$@" -name '*.test.mjs' | sort; }
# 要一个个列：给目录，Node 24 不认；一个都不给，它自己去把整个仓库的都找出来跑，连考题那边的
node_tests() { (( $# )) || die "这一组一份测试都没找到。"; "$NODE_BIN" --test "$@"; }
# 一个包里的几份测试分开跑：较旧的 SwiftPM 把它们放进同一个进程，两份抢一个主线程、改同一个全局的东西，互相搅
swift_tests() {
  local package="$1" dir failed=0
  for dir in "$package"/Tests/*/; do
    [[ -d "$dir" ]] || die "$package 里一份测试都没找到。"
    swift test --package-path "$package" --filter "^$(basename "$dir")\\." || failed=1
  done
  return "$failed"
}
run_group() {
  local files=() file
  case "$1" in
    repo)
      if ! git rev-parse --git-dir >/dev/null 2>&1; then echo "跳过：这里不是 git 仓库"; return 0; fi
      "$NODE_BIN" scripts/check-repo.mjs ;;
    tools) node_tests $(tests_in app/tools driver/tools scripts) ;;
    host) node_tests $(tests_in host app/host) ;;
    bench)
      while IFS= read -r file; do files+=("$file"); done < <(exam_free $(find bench -path bench/e2e -prune -o -path bench/screen -prune -o -name '*.test.mjs' -print | sort))
      node_tests "${files[@]}" ;;
    browser)
      if ! "$NODE_BIN" --input-type=module -e "(await import('$ROOT/bench/screen/browser.mjs')).findBrowser()" 2>/dev/null; then
        echo "跳过：没有 chrome-headless-shell。装一份：npx playwright install chromium --only-shell"
        return 0
      fi
      while IFS= read -r file; do files+=("$file"); done < <(exam_free bench/screen/test/*.test.mjs)
      node_tests "${files[@]}" ;;
    app | shell | audio) swift_tests "$1" ;;
    shell-core) swift test --package-path shell --filter ShellCoreTests ;;
    driver) python3 driver/tests/test_swift.py ;;
  esac
}

CHOSEN=("$@")
if [[ "${1:-}" == --list ]]; then
  for group in "${GROUPS_ALL[@]}" shell-core; do printf '%-12s%s\n' "$group" "$(about "$group")"; done
  exit 0
fi
(( $# )) || CHOSEN=("${GROUPS_ALL[@]}")
for group in "${CHOSEN[@]}"; do about "$group" >/dev/null || die "没有这一组：${group}。有哪几组：scripts/test.sh --list"; done

NODE_BIN="${HAMMOCK_NODE:-$(command -v node || true)}"
[[ -x "$NODE_BIN" ]] || die "找不到 Node。装一个 ${NODE_MINIMUM} 以上的，或者用 HAMMOCK_NODE 指定。"
need_node "$NODE_BIN"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
# 你自己的设置和密钥不许影响结果，测试也不该有机会读到它们；带着开关能动真桌面的那几条也不许被打开。记录也不写进你的目录和仓库
for name in $(compgen -e | grep -E '^(HAMMOCK|SKYDIVE)_|_API_KEY$|_API_ORIGIN$|_BASE_URL$' | grep -vxE 'HAMMOCK_HEADLESS_BROWSER|HAMMOCK_TEST_SLACK' || true); do unset "$name"; done
export HAMMOCK_SECRETS_FILE="$WORK/no-such-file" HAMMOCK_CONFIG_DIR="$WORK/config" HAMMOCK_TRACE_DIR="$WORK/traces"

failed=() lines=()
for group in "${CHOSEN[@]}"; do
  echo
  echo "── ${group}：$(about "$group")"
  began=$SECONDS
  if run_group "$group" 2>&1 | tee "$WORK/$group.log"; then mark="过  "; else mark="没过"; failed+=("$group"); fi
  # node 最后报的数；swift 每份报一次，加起来
  count="$(awk '/^ℹ (tests|pass|fail|skipped) /{n[$2]=$3} END{if ("tests" in n) printf "%s 条，过 %s，没过 %s，跳过 %s", n["tests"], n["pass"], n["fail"], n["skipped"]}' "$WORK/$group.log")"
  [[ -n "$count" ]] || count="$(sed -nE 's/^.*Test run with ([0-9]+) test.*$/\1/p' "$WORK/$group.log" | awk '{n += $1} END{if (NR) print n " 条"}')"
  [[ -n "$count" ]] || count="$(grep -E '^跳过|^看了' "$WORK/$group.log" | tail -1 || true)"
  lines+=("$(printf '%s  %-12s%4s 秒  %s' "$mark" "$group" "$((SECONDS - began))" "$count")")
done

echo
printf '%s\n' "${lines[@]}"
if (( ${#failed[@]} )); then echo "没过的：${failed[*]}"; exit 1; fi
echo "都过了。引用到留作验收的考题的测试没有跑。"
