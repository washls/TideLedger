# 潮迹 Android 预览版

适用于 Android 9 及以上设备。请使用较新的 Android System WebView，建议 Chromium 版本不低于 96。手机端自带图鉴与计算器，首次启动也可以离线使用。

## 安装

1. 在手机上下载 [Android 1.0.0-preview.3 安装包](https://github.com/washls/TideLedger/releases/download/v1.0.2/TideLedger-Android-1.0.0-preview.3.apk)，在文件管理器里点开 APK。可用[同版本校验文件](https://github.com/washls/TideLedger/releases/download/v1.0.2/TideLedger-Android-1.0.0-preview.3.apk.sha256)核对下载内容。
2. 确认安装界面显示「潮迹」。程序包为 `io.github.washls.tideledger`，采用本地预览证书签名，仅声明联网权限。
3. 进入应用后可先选「查看演示档案」浏览四个页面。点「退出演示」回到自己的档案。没有记录也能在底部「规划」直接计算。

点右上角「数据管理」，滑到底部，点版本号旁的 [github.com/washls](https://github.com/washls) 即可打开作者主页。链接不附带账号或抽卡记录。

## 两种导入方式

**云鸣潮同步**　首页点「云鸣潮同步」或「同步记录」。应用会在独立的官网页面中检查会话。需要登录时，请在 mc.kurogames.com 官网完成登录。若没有自动打开，点官网的「工具 → 唤取记录」。无需进游戏或翻页。加载异常可点「重试」或「取消」。查询期间可以取消，未完成的批次不会保存。

查询完成后可查看 13 个卡池各自的结果。未刷新表示本次查询失败，旧记录会保留。0 抽表示接口返回空列表。没有取得可用记录时不写入。手机无法读取 Windows 客户端日志。

**JSON 备份**　电脑版「数据管理 → 备份 JSON」导出一个账号，把文件传到手机。打开手机版「导入 JSON 备份」，已有档案时可从右上角「数据管理」进入。核对掩码 UID 和抽数后确认合并。重复导入不会增加相同记录，同秒物品顺序冲突时会取消整批合并。单文件最多 24 MB，每档最多 20 万抽，所有本地档案及历史快照总计上限 64 MB。

## 查看出金分布

在「分析」里选择卡池，点头像或沿青色曲线滑动，金色圆点会跟随选中的记录。点曲线上的角色或武器卡片可查看详情。每 20 抽分一组，单组超过 6 次可以翻页。统计只计算已知的完整区间，同一抽数的所有记录都计入累计占比。这个比例反映你的历史记录，下一次唤取概率请看下方的「未来出金概率」。

## 多账号和隐私

- 点顶部账号名直接切换本地档案。普通同步若发现官网 UID 不匹配会中止。要换登录账号，请先在「数据管理」清除官网登录状态，再用「切换账号 → 同步其他账号」登录。
- 手机端共用一个云鸣潮登录会话。清除会话不删除本地记录。请勿在聊天或 Issue 中发送验证码、唤取链接、JSON、CSV 或未脱敏截图。
- 导入后有一次历史快照时，「数据管理 → 恢复上一次记录」可以回退。勾选卡池起点前请确认从第一抽开始就没有缺失。
- 记录存放在应用私有目录，未额外加密。卸载、换机或清空应用数据前请为每个账号分别导出 JSON。手机与电脑不会在后台互传记录，可通过 JSON 文件手动合并。
- 只有用户发起官网同步才会访问库洛服务。临时查询链接仅在本次操作中使用。应用没有个人数据接收服务器。

## 从源码构建

在项目根目录使用 Windows、PowerShell 7、JDK 24、Node.js 24、Android SDK Platform 35 和 Build Tools 35.0.0。现有项目已准备本地工具时可直接执行 `./android/build.ps1`。在新环境中安装依赖后给脚本传入 SDK 路径。

```powershell
npm ci --ignore-scripts --no-audit --no-fund
./android/build.ps1 -BuildTools "$env:ANDROID_HOME/build-tools/35.0.0" -Platform "$env:ANDROID_HOME/platforms/android-35/android.jar"
./android/tests/package.ps1 -BuildTools "$env:ANDROID_HOME/build-tools/35.0.0"
```

构建脚本将预览签名密钥保存在当前 Windows 用户的本地应用数据目录下，密码由当前用户的 DPAPI 保护。请妥善保留密钥，以便用相同签名更新。其他电脑新建的预览签名不能覆盖现有安装。加 `-Unsigned` 仅生成对齐后的未签名文件。

测试脚本使用 Chrome 无头模式和独立临时目录，可通过 `CHROME_PATH` 指定浏览器。常规界面测试拦截网络并使用模拟响应。`node android/tests/cloud.mjs` 另行检查公开的官网登录页，不提交登录凭据。

源码许可见 [LICENSE](../LICENSE)，素材权属见[第三方说明](../docs/第三方说明.md)。APK 中的依赖许可和授权文本位于 `assets/licenses`。
