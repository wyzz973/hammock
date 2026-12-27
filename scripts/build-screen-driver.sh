#!/usr/bin/env bash
# 编出带屏幕流（startScreenStream 等）和合成测试图案的开发版驱动，放到 driver/bin/test-pattern/：
#   build/               编译缓存
#   Hammock Driver.app   签好名的应用，可执行文件在 Contents/MacOS/hammock-driver
# 平时用的那一份（driver/bin/ 里的）不动。
#
# 合成测试图案（source: 'test-pattern'）在这个构建里打开，方便不采集屏幕就把整条链路走通；
# HAMMOCK_SCREEN_TEST_PATTERN=0 时不编进去（和平时用的那一份一样）。
# 包标识和证书也和那一份一样，所以系统授权（屏幕录制、辅助功能）不会因为重新编译而失效。
#
# 用这个驱动跑主机或测试：HAMMOCK_HELPER_PATH="$PWD/driver/bin/test-pattern/Hammock Driver.app/Contents/MacOS/hammock-driver"
set -euo pipefail
source "$(dirname "$0")/lib/common.sh"
source "$ROOT/scripts/lib/signing.sh"
source "$ROOT/scripts/lib/native.sh"

# 没有证书就停下：换成临时签名的话，辅助功能和录屏的授权每次重编都要重给
signing_setup
[[ "$SIGN_TIER" != adhoc ]] || die "没有签名用的证书。先运行 scripts/setup-signing.sh。"

OUT="$ROOT/driver/bin/test-pattern"
APP="$OUT/Hammock Driver.app"

FLAGS=()
[[ "${HAMMOCK_SCREEN_TEST_PATTERN:-1}" == "0" ]] || FLAGS=(-Xswiftc -DHAMMOCK_SCREEN_TEST_PATTERN)

mkdir -p "$OUT"
BIN="$(build_driver "$OUT/build" ${FLAGS[@]+"${FLAGS[@]}"})"

HAMMOCK_NATIVE_BIN="$BIN" HAMMOCK_APP_DIR="$APP" "$ROOT/scripts/stage-driver.sh"
xattr -cr "$APP"
sign_code "$(product bundleIds.driver)" "$APP"
codesign --verify --strict "$APP"

echo "Screen-stream helper: $APP/Contents/MacOS/hammock-driver"
