# 打包

| 文件 | 装什么 |
|---|---|
| `product.json` | 名字、版本、标识、最低系统，只写在这一处 |
| `node.lock` | 应用里带哪一版 Node，和它的校验值 |
| `driver/Info.plist` | 驱动的名片。名字、标识、版本、最低系统打包时照 `product.json` 填 |
| `entitlements/` | 应用里几样程序的权限声明，只留必须的。要纯 ASCII，不写注释 |
| `release-notes.md` | 发布页上那段说明的底稿：怎么装、第一次打开被拦下来怎么过、怎么更新 |

## 怎么打

包只有一种，自己用的和给别人的差在严不严：

| | 给别人 | 自己用 |
|---|---|---|
| 怎么打 | `scripts/release.sh`（打好应用，再做安装映像） | `scripts/build-app.sh --trial` |
| 证书 | 一定要有 | 没有就用临时签名 |
| Node | 锁定的那一版 | `PATH` 里的也行（24.5 以上） |

`scripts/release.sh --trial` 是把给别人的那一遍先试走一次。别的都一样：外面带进来的环境变量只收列明的几个；驱动从包里直接起（`Info.plist` 的 `DriverInPlace`），权限都记在应用名下；每样程序都开强化运行时；Node 重新签过，只留跑 JavaScript 必须的权限。

`app/tools/check-bundle.mjs` 照这些核对，先验签名，过了才跑包里的启动器和 Node；打包的最后一步会自动跑它；单独跑用 `scripts/build-app.sh --check [应用]`；`--trial` 打出来的，查的时候也加上 `--trial`，不然 Node 不是锁定的那一版就算没过。

## 最低系统和 SDK 版本是钉死的

怎么编见[开发文档](../docs/dev/README.md#编)。`scripts/build-all.sh` 编完会核对记进每个程序里的最低系统和 SDK 版本。
这两个数会改变系统对待它们的方式：只有启动器用当前的 SDK（它有标准窗口，要当前系统的样子），另外三样钉在量过的那个值上（`scripts/lib/macho.mjs`）。这三样的值在各自的 `Package.swift` 里写明，用哪一版 Xcode 编都一样。所以不要换成 Xcode 工程，也不要随手改 `Package.swift` 里的这两个数。

## 签名

`scripts/lib/signing.sh` 自己挑一档：

1. 设了 `HAMMOCK_SIGN_IDENTITY`：用钥匙串里那张苹果发的 Developer ID 证书。
2. 有自己生成的证书就用它：`scripts/setup-signing.sh` 建一张，放在 `~/.hammock-keys/`。
3. 都没有，用临时签名：能跑，但每重编一次系统就当成新程序，权限要重新给。

系统按“标识 + 证书”记权限。**这张证书丢了或者换了，所有用户更新之后都要重新给一遍权限**，建好就备份 `~/.hammock-keys/`，口令另外记。

现在没有 Developer ID，别人第一次打开会被系统拦下，弹出来的窗口上只有“完成”和“移到废纸篓”，要点“完成”，再去“系统设置 › 隐私与安全性”最下面点“仍要打开”。安装映像的窗口最下面有一行写着去哪儿放行，用上正式证书后会自己消失；[README](../README.md#安装) 和 `release-notes.md` 里写着完整的步骤，那时要手动去掉。
有了证书还要补三步，现在没有写：给安装映像签名、公证、把公证的凭据钉在映像上。

## 已知的限制：别的程序能借到录屏

包里的驱动和 Node 单独拿出来也能起，而系统把它们的录屏算在 Hammock 名下。用户给了 Hammock 录屏以后，同一个用户的别的程序可以自己起驱动（口令是它自己给的，起它的也是它自己，两道门都过得去），或者拿包里的 Node 跑自己的脚本，借这份授权截屏。“控制电脑”借不到，那一项认的是驱动自己。这是照系统的授权日志看出来的，没有拿真的授权试过。

补的办法是签名时带上系统的启动限制：写明谁能当它的上级，别人来起，系统当场杀掉。现在没有做：证书是自己签的，也没有在真机上走过一遍，写错一处，用户第一次打开就起不来。有了 Developer ID 再做，在 `scripts/build-app.sh` 签名那一段：

1. 先签 Node，`codesign --launch-constraint-parent` 写启动器的标识和团队号。启动器的签名封着 Node，所以这里写不了启动器的 cdhash；只写标识又不够，别人签一个同名的就能过，要靠团队号。
2. 再签驱动，它的上级写两种都行：刚签好的 Node（写 cdhash），和驱动自己（写标识和团队号）。驱动查权限时会另起一个短命的自己（`PermissionProbe`）。
3. `app/tools/check-bundle.mjs` 的 `checkNode` 是直接跑包里的 Node 的，加了限制它一定起不来，要换个办法试。
4. `codesign --validate-constraint` 查写得对不对。然后在一台没装过的 Mac 上从引导走到做成第一件事，再装一次更新，看还起不起得来。

## 发一版

1. 改 `product.json`：`version` 改成新的，`build` 加一。装好的应用靠 `build` 判断有没有新版本。
2. 第一次发之前：填上 `repository`（仓库的网址），跑 `scripts/setup-signing.sh` 和 `scripts/fetch-node.sh`。
3. 全部提交，工作区干净。
4. `scripts/release.sh --notes 更新说明.txt`。它在一份干净的代码上跑测试、编译、打包、检查、做安装映像，产物放在 `dist/release/<版本>/`，然后停下，不上传。
5. 照它最后打印的几步：在另一台 Mac 上试装，打标签，把 DMG、`latest.json`、`SHA256SUMS` 传到 GitHub 的发布页，说明照 `release-notes.md` 写。

装新的一版要先从菜单栏退出旧的，开着的时候访达换不掉它。

`latest.json` 这个名字不能改：应用按 `<仓库>/releases/latest/download/latest.json` 找新版本。

换 Node 的版本：改 `node.lock` 的三行，跑 `scripts/fetch-node.sh`，再跑全部主机测试。

## 卸载

先从菜单栏退出应用。`scripts/uninstall.sh` 列出会移走什么，加 `--move` 才移到废纸篓，应用还开着就停下，什么都不动；设置和填过的密钥要另加 `--settings`，只移应用自己写的那几份。用户自己写的 `secrets.env` 从来不动。改名以前的那个应用不在里面，要另外加 `--skydive`：先列清单，移之前再问一次。

没有仓库的人怎么卸，写在 [使用指南](../docs/guide/README.md#更新和卸载)。
