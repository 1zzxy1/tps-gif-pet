<p align="center">
  <img src="macos/preview.gif" alt="随音频转动尾巴，但速度过快转起来的极其猫" width="320" /><br/>
  <sub>随音频转动尾巴，但速度过快转起来的极其猫.gif</sub>
</p>

# TPS 变速 GIF 挂件 — macOS 独立悬浮窗 & 待机音频律动版

[![License: MIT](https://img.shields.io/badge/License-MIT-purple.svg)](LICENSE)

基于 [KurekouYuki/tps-gif-pet](https://github.com/KurekouYuki/tps-gif-pet) 的 macOS 增强 Fork。原版的核心功能（TPS 采集、5 套内置皮肤、自定义 GIF / 台词、Sidecar 控制台及 Windows `app.asar` 补丁安装）请直接参阅 [原仓库 README](https://github.com/KurekouYuki/tps-gif-pet#readme)。

## 本 Fork 新增特性（`macos/`）

- **macOS 免改 `app.asar` 原生透明置顶悬浮窗（`TpsGifPetWidget.app`）**
  - 不触碰 `/Applications/Antigravity.app`（避免破坏 macOS `ElectronAsarIntegrity` 校验与公证签名），通过 `node setup.cjs --sidecar-only` 直连原生 Sidecar；
  - Swift + AppKit + WKWebView 原生编译（零外部依赖、体积 ~240 KB），无边框真透明、跨桌面/全屏置顶、自由拖动记忆位置、点击不抢夺输入框焦点；
  - 与 Antigravity Sidecar 实时共享皮肤、尺寸、镜像、台词与自定义 GIF。
- **待机系统音频律动（免虚拟声卡）**
  - 利用 macOS 14.2+ 原生 `CoreAudio` Process Tap 监听系统音频输出，纯内存实时分析（不录音、不存盘），无需安装 BlackHole；
  - **AI 工作中**：自动优先跟随实时 `tok/s` 变速；
  - **AI 闲置待机**：静音时休眠节流回默认待机速；一般音乐随节奏平滑变速（`♪ 舒缓` / `♫ 律动`）；遇到 Hardcore 等高燃重鼓音墙时自动飙速并**整只高速旋转**（`⚡ 高燃`），缓下来后平滑回正；
  - 顶部菜单栏 **✨** 图标支持一键开关律动、切换灵敏度（柔和 / 标准 / 激进）、切换皮肤、调整尺寸与隐藏退出。

## 快速安装（macOS 14.2+）

需要 Xcode Command Line Tools（`swiftc`）与 Node.js 18+：

```bash
git clone https://github.com/1zzxy1/tps-gif-pet.git
cd tps-gif-pet
chmod +x macos/install.sh
./macos/install.sh
```

> 首次开启「待机音乐律动」时，请允许 macOS 弹出的 **「仅系统音频录制」** 权限。更多操作与手动编译说明见 [`macos/README.md`](macos/README.md)。

## License

[MIT](LICENSE)
