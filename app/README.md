# app：启动器

双击就能打开的 `Hammock.app`，和把它跟主机接起来的一小段脚本。启动器平时不进程序坞，只在菜单栏放一个图标；另有引导和设置两扇窗，开着的时候出现在程序坞。真正干活的是它起的主机（`host/`），主机再起外壳、音频进程和驱动。

怎么装、怎么用写在[仓库首页](../README.md)。它和主机、和设置命令之间说什么，引导走到哪儿算数，写在[约定](../docs/dev/product-contract.md)第 4、6、7 节。

## 编和测

```sh
scripts/build-app.sh --trial            # 打一份自己用的 dist/Hammock.app（缺哪样会说怎么编）
scripts/build-app.sh --trial --check    # 只检查打好的那份。给别人的那种不写 --trial，查得严
scripts/test.sh app                     # 看护、菜单、引导、设置、权限，和整个启动器开起来走一遍。窗口画在内存里，不上屏；不联外网。四五分钟
scripts/test.sh host tools              # app/host/ 和 app/tools/ 的测试在这两组里
```

`Hammock --plan` 只打印它打算怎么起主机、这一版有没有引导，不起任何东西。`Hammock --probe-permissions` 只打印三样权限给了没有，不弹询问。

## 里面怎么分

- `Sources/AppCore/`：不沾界面的部分。
  - `Supervisor` 看着主机：掉了按 0.5、1、2、5、10、30 秒退避重起，撑过一分钟重新算；改了设置换一个新的，手上有事就等它做完；胶囊藏着的，重起以后还藏着。主机和它起的外壳、音频进程在同一个进程组里，主机无论怎么没的，都先把这一组清掉。
  - `HostLaunch` 给主机哪些环境变量：外面带进来的只放行列明的，没放行的 `HAMMOCK_*` 在日志里记个名字。
  - `FirstRun` 引导要不要走、停在哪一步；`Place` 应用放的地方行不行；`PermissionNames` 权限在这一版系统里叫什么。
  - `Permissions` 三样权限给了没有。录屏那一项每个进程只问得到系统一次，所以起一个短命的自己去问。
  - `SettingsService`、`SettingsStatus` 问设置命令什么、回答长什么样。启动器从不读设置文件，也不碰密钥。
  - `MenuModel` 菜单里有哪几项、各写什么，图标上要不要加一个点；`Updates` 有没有新版本；`SystemProxy` 系统的代理；`LoginItem` 登录时打开。
- `Sources/AppUI/`：引导和设置两扇窗，另有[一份说明](Sources/AppUI/README.md)。
- `Sources/HammockApp/`：应用的进出、菜单栏图标（`Mark` 画的）和菜单、程序坞上的主菜单，把主机和两扇窗接起来。凡是会上屏、会碰系统的都从 `Reach` 拿，测试换成假的。
- `host/`：应用包里主机的入口 `entry.mjs`、和启动器之间的线 `bridge.mjs`、设置命令 `settings.mjs`。它们用的逻辑都在仓库根目录的 `host/`。
- `tools/check-bundle.mjs`：打包的最后一步。发现像密钥的内容只报文件和行号，不打印内容。
- `Support/Info.plist`：名字、标识、版本、最低系统不写在里面，打包时照 `packaging/product.json` 填。

日志在 `~/Library/Logs/Hammock/hammock.log`，只有自己能读，满 5 MB 换一份，留三份旧的。里面只有种类、数字和状态，不记你说的话，落盘之前会把像密钥的东西抹掉。

## 权限记在谁名下

系统按“负责的应用”记权限：一个进程要权限时，找到最初把它带起来的那个应用，按那个应用的**标识加证书**记账。麦克风是音频进程在用，录屏和控制电脑是驱动在用，它们都由主机从包里直接起，主机又是启动器起的，所以三样都记在 `io.github.wyzz973.hammock` 名下，显示为“Hammock”。给过一次，以后重编、换位置都不再问。

几件容易弄坏它的事：

- **驱动要从包里直接起**（`HAMMOCK_DRIVER_IN_PLACE=1`）。不这样起，它会让系统把自己单独打开，录屏和控制电脑就记在驱动自己名下（`io.github.wyzz973.hammock.driver`），要另外给一遍。从仓库里起（`scripts/try-hammock.sh`）走的是那条路。
- **启动器的签名里要有录音那一项**（`packaging/entitlements/app.entitlements`）。麦克风查的是负责的那个应用的签名；带强化运行时又缺这一项，系统会不问就拒绝。
- **音频进程要继承启动器的身份**（`HAMMOCK_AUDIO_INHERIT_IDENTITY=1`）。它缺省会让自己单独负责，那是给在终端里开发用的。
- **应用包签好之后，谁都不能往里写东西。** 主机要写的设置、记录、日志都在用户目录里。
- **证书不能换。** 标识和证书合起来才是同一个应用；没有 `~/.hammock-keys/` 里那张证书，`--trial` 打出来的是临时签名，每重编一次就要重新给一遍权限。

放在桌面、文稿、下载里也能双击，但这几个文件夹受系统保护，可能多问一次能不能读，所以菜单里会建议拖走。头一次看屏幕时，macOS 会另外弹窗问一次要不要继续让它看屏幕；换了新编的驱动、隔一段时间也可能再问。这个只有你自己能答，它碰不到。

## 有没有新版本

发版时和安装包一起放上去一份 `latest.json`（`scripts/lib/latest.mjs`）。应用取的是 `<repository>/releases/latest/download/latest.json`，只拿 `build` 和自己的 `CFBundleVersion` 比；这台电脑的系统比 `minimumSystem` 旧的不提。有新的，菜单里的“检查更新…”就换成“更新到 x…”，点了打开发布页，不下载，也不替换自己。

自己去看的一天最多一次，引导走完以前不看；`packaging/product.json` 的 `repository` 空着，或者设置里关了“自动检查更新”，就不看。
