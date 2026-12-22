<h1 align="center">潮迹 · TideLedger</h1>

<p align="center">《鸣潮》国服唤取记录分析与抽卡规划工具 · 非官方</p>
<p align="center">
  <a href="https://github.com/washls/TideLedger/releases/download/v1.0.2/TideLedger-v1.0.2-Windows-x64.zip"><strong>下载 Windows 免安装版</strong></a>
  · <a href="https://github.com/washls/TideLedger/releases/download/v1.0.2/TideLedger-Android-1.0.0-preview.3.apk"><strong>下载 Android APK</strong></a>
  · <a href="https://github.com/washls/TideLedger/releases">全部版本</a>
</p>

上一个五星用了多少抽？下一位限定角色加专武，手里的星声够不够？潮迹可以按账号保存唤取记录，追踪各池保底，再把当前垫抽带入预算计算。两端都支持离线查看、日夜主题和演示档案。

![潮迹 Windows 唤取总览，显示各卡池保底进度和最近获得的五星](docs/images/home.png)

## 选择版本

| 平台 | 安装包 | 获取记录 | 说明 |
| --- | --- | --- | --- |
| Windows x64 | [v1.0.2 · ZIP](https://github.com/washls/TideLedger/releases/download/v1.0.2/TideLedger-v1.0.2-Windows-x64.zip) | 本机游戏日志优先，未找到可用链接时尝试云鸣潮。也可粘贴唤取链接或导入 JSON | [使用指南](docs/使用说明.md) · [校验值](https://github.com/washls/TideLedger/releases/download/v1.0.2/TideLedger-v1.0.2-Windows-x64.zip.sha256) |
| Android 9 及以上 | [1.0.0-preview.3 · APK](https://github.com/washls/TideLedger/releases/download/v1.0.2/TideLedger-Android-1.0.0-preview.3.apk) | 在手机上通过云鸣潮同步，或导入电脑导出的 JSON 备份 | [使用指南](android/README.md) · [校验值](https://github.com/washls/TideLedger/releases/download/v1.0.2/TideLedger-Android-1.0.0-preview.3.apk.sha256) |

Windows 版未做代码签名。Android 版使用预览证书签名，已通过包校验和手机尺寸模拟测试，尚未完成真机安装与登录验证。升级或换机前请先导出 JSON 备份。

## 第一次使用

1. **打开潮迹**。Windows 请把整个 ZIP 解压到可写目录，双击 `潮迹.exe`。Android 请安装 APK，并保持系统 WebView 为较新版本。想先试用，可以直接点「查看演示档案」。
2. **同步记录**。在电脑上先打开一次游戏内的唤取记录，再点「同步记录」。手机上点「云鸣潮同步」。使用云鸣潮时，如需登录，请在 `mc.kurogames.com` 的官方页面完成，无需启动云游戏。
3. **检查结果**。「本次同步」列出 13 个卡池的结果。显示「0 抽」表示本次可查记录为空，「未刷新」表示获取失败，已有记录会保留。重复同步同一批记录不会重复计数。

官方可查的历史有限。定期同步可以把早期记录留在本机。手机和电脑各自保存档案，换设备时在原设备选择「数据管理 → 备份 JSON」，再到另一台设备导入同一账号的备份。

## 查看与规划

| 唤取总览 | 出金分布 | 目标规划 |
| :---: | :---: | :---: |
| ![手机端的卡池进度](docs/images/android-home.png) | ![选中第 62 抽后显示累计占比](docs/images/android-analysis.png) | ![角色与专武的成功率和星声缺口](docs/images/android-result.png) |

- **唤取总览**按卡池显示当前垫抽、大小保底和最近五星。切换本地档案时不会联网。
- **五星图鉴**支持卡片、进度条和明细表。点角色或武器，从右侧查看历次获取、前置歪掉的角色和总成本。
- **抽卡分析**把头像按每 20 抽分组。点头像或滑动曲线，可以看到在指定抽数内出金的历史占比。图中 11 段完整记录里有 6 段在 62 抽内出金，累计占比为 54.5%。下一次的出金概率单独估算。
- **目标规划**支持 0～6 链、0～5 把专武。填入星声、两类专用券和已有角色武器后，可以查看期望抽数、预算成功率和保底缺口。计算仅含抽卡，不计珊瑚兑换和返还。

<details>
<summary>查看 Windows 五星图鉴与抽卡分析</summary>

![按星级和卡池筛选的五星图鉴](docs/images/gallery.png)

![历史出金分布、每月趋势和未来出金概率](docs/images/analysis.png)

</details>

<details>
<summary>算一笔 0+1 的预算，为什么还差 12,690 星声？</summary>

在演示档案里，角色池已垫 47 抽，处于小保底，武器池已垫 19 抽。目标是一位零链限定角色和一把专武。

| 计算步骤 | 结果 |
| --- | ---: |
| 角色最坏情况，(80 − 47) + 80 | 113 抽 |
| 武器最坏情况，80 − 19 | 61 抽 |
| 合计 174 抽，扣除 10 张浮金波纹和 5 张铸潮波纹 | 159 抽 |
| 159 × 160，减去已有的 12,750 星声 | **还差 12,690 星声** |

按当前预算和社区软保底模型估算，达成目标的概率约为 **60.85%**。

![目标规划中的概率曲线和各档成功率的资源缺口](docs/images/plan.png)

</details>

所有截图均为演示数据。历史不完整时，首段抽数用 `≥` 标示，不计入完整区间均值。小保底胜率排除大保底必出结果。运气百分位来自模型对比，不代表全服排名。[了解统计口径](docs/使用说明.md#看懂统计)

## 存档和隐私

潮迹仅在你发起同步时查询记录。游戏日志在本机解析，记录请求发往库洛服务，项目没有接收个人记录的服务器。

- **Windows** 的记录、备份和官网会话位于程序旁的 `data/`。可在「同步记录」旁的菜单清除所有云端登录状态。
- **Android** 的记录保存在应用私有目录。多个档案共用一个官网会话，可在「数据管理」清除官网登录状态。卸载前请逐个账号备份。
- 两端清除登录状态后都会保留抽卡记录。数据库和导出的 JSON 没有额外加密，请妥善保管。

> [!IMPORTANT]
> 请勿公开运行过的程序目录、游戏日志、唤取链接、验证码、Cookie、JSON 或 CSV。反馈问题时请遮盖 UID 和账号信息。分享统计长图前也请核对物品与日期。

## 常见问题

**云鸣潮没有自动打开唤取记录怎么办？**

在官网选择「工具 → 唤取记录」。Windows 上也可在同步菜单中选择「直接用云鸣潮」。如仍无法获取，可以先导入已有的 JSON 备份。Windows 还提供需要手动翻页的[画面识别入口](docs/使用说明.md)。

**怎样校验安装包？**

下载对应的 `.sha256` 文件，在下载目录用 PowerShell 计算文件的 SHA-256，将结果与校验文件中的第一列比对。只需运行已下载文件对应的命令。

```powershell
Get-FileHash -LiteralPath .\TideLedger-v1.0.2-Windows-x64.zip -Algorithm SHA256
Get-FileHash -LiteralPath .\TideLedger-Android-1.0.0-preview.3.apk -Algorithm SHA256
```

## 开发与反馈

桌面端使用 Electron 和 SQLite，安卓端使用原生 WebView。两端共用 React、TypeScript、ECharts 和抽卡统计引擎。

- [Windows 构建、离线自测与存档格式](docs/开发说明.md)
- [Android 构建、签名与模拟测试](android/README.md#从源码构建)
- [反馈问题](https://github.com/washls/TideLedger/issues/new)时请提供系统版本、潮迹版本、复现步骤和脱敏后的报错信息。

## 许可与致谢

潮迹原创代码采用 [PolyForm Noncommercial License 1.0.0](LICENSE)，限非商业使用。修改和再分发须遵守许可条款。

《鸣潮》的名称、商标及角色和武器素材归各自权利人所有，不在上述许可范围内。
