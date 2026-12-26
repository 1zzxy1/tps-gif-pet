# macOS 独立透明悬浮窗 & 待机音频律动 (`macos/`)

<p align="center">
  <img src="preview.gif" alt="随音频转动尾巴，但速度过快转起来的极其猫" width="320" /><br/>
  <sub>随音频转动尾巴，但速度过快转起来的极其猫.gif</sub>
</p>

在 macOS 上，`/Applications/Antigravity.app` 默认开启了 `ElectronAsarIntegrity`（SHA-256 校验）与 Apple Hardened Runtime 公证签名，直接修补 `app.asar` 会破坏签名并导致客户端无法启动。

本目录提供一个**零外部依赖、不改动 `Antigravity.app`** 的 macOS 原生配套方案：
- 使用 `node setup.cjs --sidecar-only` 安装原生 Antigravity Sidecar 插件；
- 使用 Swift + AppKit + WKWebView 编译一个轻量透明置顶悬浮窗（`TpsGifPetWidget.app`，体积 ~240 KB），与 Sidecar 控制台共享同一份配置、5 套皮肤与自定义 GIF；
- **待机系统音频律动**（无需安装 BlackHole 等虚拟声卡）：在 Antigravity 闲置待机时，通过 macOS 14.2+ 原生 `CoreAudio` Process Tap 实时监听系统音频输出，纯内存计算节奏强度（不录音、不存盘）：
  - **AI 工作中**：自动优先跟随实时 `tok/s` 变速；
  - **待机静音**：回到默认待机速度，并启用空闲节流降低 CPU 占用；
  - **待机一般音乐**：随音乐强弱平滑调节 GIF 播放速度（`♪ 舒缓` / `♫ 律动`），不旋转；
  - **待机高燃 / Hardcore**：低频底鼓与高能音墙达标时飙升倍率并触发整只高速旋转（`⚡ 高燃`），缓下来后自动减速回正。

## 环境要求

- macOS 14.2 及以上（需 Core Audio Process Tap API）
- Xcode Command Line Tools（提供 `swiftc`，可用 `xcode-select --install` 安装）
- Node.js 18+

## 一键安装与启动

```bash
chmod +x macos/install.sh
./macos/install.sh
```

脚本会自动完成：
1. 以 `--sidecar-only` 模式部署插件至 `~/.gemini/config/plugins/tps-gif-pet/`；
2. 编译生成 `macos/TpsGifPetWidget.app`（支持从仓库 `assets/logo.png` 生成应用图标）；
3. 启动悬浮小窗并在顶部系统菜单栏显示 ✨ 图标。

> 如希望平时通过 Spotlight（`⌘ + Space`）启动，可将 `macos/TpsGifPetWidget.app` 复制到 `/Applications/`。

## 权限与开关说明

- **系统音频权限**：首次启动或开启「待机音乐律动」时，macOS 会弹出「仅系统音频录制」授权提示（不涉及录屏也不碰麦克风），点击允许即可；也可在顶部菜单栏 ✨ -> **系统音频权限设置…** 中随时调整。
- **日常控制**：点击顶部菜单栏 ✨ 图标或右键挂件，可切换：
  - 5 套内置皮肤 / 挂件尺寸 / 水平镜像 / 速度角标 / 始终置顶
  - 待机音乐律动开关 & 灵敏度（柔和 / 标准 / 激进）
  - 隐藏或显示挂件 / 归位到右下角 / 在浏览器打开完整控制台 / 退出挂件
- **纯手动重新编译**：
  ```bash
  ./macos/build.sh
  open macos/TpsGifPetWidget.app
  ```
