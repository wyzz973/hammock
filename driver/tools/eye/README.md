# eye：离线量准头

读一张 PNG，把驱动的 `screenText`、`shapesAt`、`findLike` 会给的东西用 JSON 说出来。和驱动编的是同一份源码，不碰屏幕，不要权限。

```sh
driver/tools/eye/build.sh <输出目录>                    # 编出 <输出目录>/eye，不要放进仓库
<输出目录>/eye 图.png                                   # 整张认字
<输出目录>/eye 图.png --at 812,40 --at 300.5,221        # 再加上这几个点附近的图形
<输出目录>/eye 图.png --no-text --at 812,40 --radius 60 # 只看图形
```

- 位置都是屏幕点；`--scale` 是一点几个像素，缺省 2。回来的字段和驱动的协议一样，见 [docs/dev/screen.md](../../../docs/dev/screen.md) 第 2 节。
- 一次量很多张，或者照样子找：用 `--batch`，一行一个 JSON，写法在 `main.swift` 的开头。
- 准头测试（`bench/aim/run.mjs`）用它认字：编好以后加 `--eye <输出目录>/eye`，或者设 `HAMMOCK_EYE`。
