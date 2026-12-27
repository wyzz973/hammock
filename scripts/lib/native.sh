# 编四样原生程序：启动器（app/）、驱动（driver/）、外壳（shell/）、音频进程（audio/，见 scripts/build-audio.sh）。
# 每样该记着什么最低系统、什么 SDK 版本写在 macho.mjs，编完都要对一遍：不要换成 Xcode 工程或者别的编法，那样会一起变。

# swift_build <包目录> <产品> <中间产物目录> [swift build 的别的参数…]
# 编译的过程写到 stderr，stdout 只有一行：编好的可执行文件在哪儿。
# HAMMOCK_WARNINGS_AS_ERRORS=1：有告警就算没编过，CI 里开着。平时不开：别人的编译器新一版，多说几句不该拦着
swift_build() {
  local package="$1" product="$2" scratch="$3"
  shift 3
  [[ -z "${HAMMOCK_WARNINGS_AS_ERRORS:-}" ]] || set -- "$@" -Xswiftc -warnings-as-errors
  # 环境里带着 SDKROOT 时，有的工具链会把它当成“用哪一版 SDK 编的”记进程序里
  env -u SDKROOT swift build -c release --package-path "$package" --product "$product" --scratch-path "$scratch" "$@" >&2
  [[ -x "$scratch/release/$product" ]] || die "没有编出 $scratch/release/$product"
  echo "$scratch/release/$product"
}

# 只有启动器写明 SDK：不写的话 swift 只把最低系统记进去，设置和引导的窗口会是老系统的样子
build_launcher() {
  local sdk
  sdk="$(xcrun --sdk macosx --show-sdk-path)"
  swift_build "$ROOT/app" Hammock "$1" -Xswiftc -Xclang-linker -Xswiftc -isysroot -Xswiftc -Xclang-linker -Xswiftc "$sdk"
}
build_driver() { local scratch="$1"; shift; swift_build "$ROOT/driver" hammock-driver "$scratch" "$@"; }
build_shell() { swift_build "$ROOT/shell" hammock-shell "$1"; }

# is_stale <编好的> <包目录>：源码比编好的新吗？改了忘了编，打出来的包里就是旧的，而且没有任何提示。
is_stale() { [[ -n "$(find "$2/Sources" "$2/Package.swift" -type f -newer "$1" -print -quit 2>/dev/null)" ]]; }

# 链接时记下的库搜索路径里有 Xcode 自己的目录。别人的电脑上没有，也用不着：swift 的库系统都带着。
drop_toolchain_rpaths() {
  local path
  /usr/bin/otool -l "$1" | sed -n 's/^ *path \(.*\.xctoolchain.*\) (offset [0-9]*)$/\1/p' | while IFS= read -r path; do
    /usr/bin/install_name_tool -delete_rpath "$path" "$1" 2>/dev/null || die "去不掉 $1 里的库搜索路径 $path"
  done
}
