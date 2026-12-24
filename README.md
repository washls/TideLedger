# 潮迹 · TideLedger

《鸣潮》国服非官方抽卡工具，支持 Windows 和 Android。按卡池查看离保底还差多少抽，按版本回顾五星收获，再用手里的星声和抽卡券估算抽到目标角色与专武的概率。

## 下载与升级

| 平台 | 下载 v1.2.0 | 安装与升级 |
| --- | --- | --- |
| Windows x64 | [免安装 ZIP](https://github.com/washls/TideLedger/releases/download/v1.2.0/TideLedger-v1.2.0-Windows-x64.zip) | 完整解压到可写目录，双击 `潮迹.exe`。升级时先退出旧版，保留原目录中的 `data`。 |
| Android 9 及以上 | [安装 APK](https://github.com/washls/TideLedger/releases/download/v1.2.0/TideLedger-v1.2.0-Android.apk) | 打开 APK，已有旧版时选择「更新」，请勿先卸载。 |

**升级或换设备前，请在「数据管理」中逐个账号备份 JSON。** 电脑和手机各自保存记录，换设备后可导入备份。

## 1.2.0 有哪些变化

- **图鉴更新**　国服预下载开启后，潮迹会尽快发布已核实的角色、武器和投影。缺图时先显示文字，后续补齐。
- **专武关联**　推荐武器、活动试用装备和卡池信息一致后可单独补上专武，相关统计随之更新，原始记录保持不变。
- **从旧版升级**　1.1.1 及更早版本的素材通道停止更新。升级时请保留缓存，在「数据管理 → 素材管理」检查更新，或导入[潮迹签名的 V2 素材包](https://github.com/washls/TideLedger/releases/tag/tide-materials-v2)。原有同步开关继续生效。

## 第一次使用

想先试试？点「查看演示档案」即可离线体验。没有抽卡记录也能直接使用「目标规划」。

- **Windows**　在游戏里打开一次唤取记录，再回到潮迹点「同步记录」。找不到可用链接时，潮迹会尝试云鸣潮。
- **Android**　点「云鸣潮同步」，按提示在库洛官网登录，无需启动云游戏。

官方可查的历史有限，建议定期同步。同步时会自动合并重复记录。请勿公开唤取链接、登录凭据或备份文件。

[Windows 使用说明](docs/使用说明.md) · [安卓使用说明](android/README.md) · [图鉴素材更新](docs/materials/README.md) · [开发说明](docs/开发说明.md) · [版本记录](https://github.com/washls/TideLedger/releases) · [反馈问题](https://github.com/washls/TideLedger/issues/new)

潮迹原创代码采用 [PolyForm Noncommercial 1.0.0](LICENSE)，限非商业使用。游戏名称、商标和美术归库洛游戏及相应权利人所有，详见[素材来源与第三方说明](docs/第三方说明.md)。
