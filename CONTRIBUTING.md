# 参与开发

中文和英文的 Issue、Pull Request 都可以。Issues and pull requests in English are welcome.

## 反馈问题

- **故障**：在 Issue 中选“故障”，写明系统版本、使用的模型和重现步骤。日志可从“设置 › 关于”打开。
- **服务商测试结果**：在 Issue 中选“服务商测试”。成功和失败都有用。
- **安全问题**：不要公开提交，按 [SECURITY.md](SECURITY.md) 私下报告。

提交前请检查截图和日志，不要包含 API 密钥或私人内容。

## 准备环境

需要 Apple 芯片的 Mac、macOS 26、Xcode 26、Node 24.5 或更新版本。

```bash
scripts/build-all.sh            # 编译四个 Swift 程序
scripts/build-app.sh --trial    # 打包为 dist/Hammock.app
scripts/test.sh                 # 运行全部测试
scripts/test.sh host tools      # 只运行指定的组
```

测试不联网、不产生费用、不使用麦克风，也不操作你的桌面。

## 提交改动

较大的改动请先开 Issue 讨论。

1. 从 `main` 建分支，一个 Pull Request 只做一件事。
2. 新代码附带测试。能离线测试的，不依赖网络和真实桌面。
3. 界面文案遵循[文案规范](docs/dev/writing.md)，界面改动附截图。
4. 引用其他项目的代码时，保留其许可证，在文件开头注明出处和修改内容，并写入[第三方声明](THIRD_PARTY_NOTICES.md)。
5. 提交前运行 `scripts/test.sh` 和 `node scripts/check-repo.mjs`。后者检查密钥、邮箱、本机路径和失效的链接。

提交的内容以 [MIT 许可证](LICENSE)发布。

## 从哪里开始

| 想做什么 | 看哪里 |
|---|---|
| 了解整体结构 | [架构](docs/ARCHITECTURE.md) |
| 添加模型、语音识别或实时语音的服务商 | [架构 7.5、7.6 节](docs/ARCHITECTURE.md)、[host/voice/README.md](host/voice/README.md) |
| 编译、测试和调试 | [开发文档](docs/dev/README.md) |
| 修改界面 | [界面规格](docs/UX.md) |
| 打包和发布 | [packaging/README.md](packaging/README.md) |
