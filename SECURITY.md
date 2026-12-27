# 安全

Hammock 可以读取屏幕，并操作鼠标和键盘。安全问题会优先处理。

## 报告问题

请通过 GitHub 的 [Report a vulnerability](https://github.com/wyzz973/hammock/security/advisories/new) 私下报告，不要公开提交 Issue。

请写明版本、重现步骤和可能的影响。不要附上真实的 API 密钥或私人截图。

目前只修复最新版本。

## 特别关注

- 绕过确认卡片，执行发送、删除、付款等操作
- 网页或文件中的内容让 Hammock 执行用户没有要求的操作
- 泄露 API 密钥、屏幕内容或语音
- 隐藏的应用出现在发送的画面中
- 其他程序借用 Hammock 的系统权限

## 已知问题

授权录屏后，同一台 Mac 上的其他程序可以启动 Hammock 内含的组件来截取屏幕。原因和解决办法见[打包文档](packaging/README.md#已知的限制别的程序能借到录屏)。
