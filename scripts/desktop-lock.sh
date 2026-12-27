#!/usr/bin/env bash
# 独占真实桌面再运行一条命令。
#
# 多个开发进程同时在桌面上开窗口、点击、输入，会互相干扰，测出来的数字也不可信。
# 凡是会在真实桌面上启动样例应用或派发输入的命令，都用这个脚本包一层：
#
#   scripts/desktop-lock.sh node bench/aim/real.mjs --go
#
# 拿不到锁就排队等；默认最多等 600 秒，可用 HAMMOCK_DESKTOP_LOCK_WAIT 调整。
set -euo pipefail

LOCK_FILE="${HAMMOCK_DESKTOP_LOCK:-/tmp/hammock-desktop-$(id -u).lock}"
WAIT="${HAMMOCK_DESKTOP_LOCK_WAIT:-600}"

if [[ $# -eq 0 ]]; then
  echo "用法：$0 <命令> [参数...]" >&2
  exit 64
fi

exec /usr/bin/lockf -k -t "$WAIT" "$LOCK_FILE" "$@"
