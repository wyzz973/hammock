#!/bin/sh
# 编离线量准头的小工具：tools/eye/build.sh <输出目录>。编出来的东西不进仓库。
set -eu
out=${1:?用法：tools/eye/build.sh <输出目录>}
here=$(cd "$(dirname "$0")" && pwd)
sources=$here/../../Sources/HammockDriver/Eye # 和驱动编的是同一份：这个目录里的不用驱动别的部分
mkdir -p "$out"
xcrun swiftc -O -swift-version 6 -o "$out/eye" "$here/main.swift" "$sources"/*.swift
echo "$out/eye"
