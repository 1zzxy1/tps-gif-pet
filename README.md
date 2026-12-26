# TPS 变速 GIF 挂件 (`tps-gif-pet`)

[![License: MIT](https://img.shields.io/badge/License-MIT-purple.svg)](LICENSE)

一个**完全独立**的 Google Antigravity 插件：在**对话输入框侧面**（而非整个客户端窗口边缘）吸附一张透明背景变速 GIF，实时读取生成速度（`tok/s`）动态调节播放倍率。**零外部 npm 依赖、零依赖其他第三方插件**，并使用独立标记块与 `gemini-neko-cockpit`、`custom_theme`、汉化补丁无损共存。

## 核心特性

- **100% 独立 TPS 采集（`src/ls_telemetry.js`）**
  - 直连 Antigravity 本地 `LanguageServerService`（优先环境变量 `ANTIGRAVITY_LS_ADDRESS` / `ANTIGRAVITY_CSRF_TOKEN`，自动回退扫描 `~/.gemini/antigravity/daemon/hub_*.json`）；
  - 调用 `GetAllCascadeTrajectories` 与 `GetCascadeTrajectoryGeneratorMetadata`，基于 `responseOutputTokens / streamingDuration` 中位数采样计算准确 `tok/s`，避免推理模型思考 token 导致虚高；
  - 默认 `source: "builtin"`（零外部插件依赖），也可选切换至 `auto`、`neko-cockpit` 或 `gemini-pulse`。
- **100% 独立 Electron 挂载（`hud/` + `src/asar_patcher.js`）**
  - 使用独立标记块 `TPS_GIF_PET_MAIN_BEGIN/END` 与 `TPS_GIF_PET_PRELOAD_BEGIN/END` 注入 `app.asar` 的 `dist/main.js` 和 `dist/preload.js`，自动生成备份并执行 SHA-256 完整性与共存校验；
  - 挂件经原生 Electron IPC（`tps-gif:*`）直接与主进程通信；
  - 内置原生 Sidecar 控制台 `sidecar://tps-gif-pet/tps-gif/ui.html`，与对话挂件共享同一份配置和自定义 GIF。
- **贴心视觉与吸附细节**
  - **精确贴边**：自动检测 GIF 各帧朝向输入框一侧的透明留白中位数并在定位时扣除（镜像态同步适配），可见像素紧贴对话输入框边框；
  - **左侧自动镜像**：吸附在对话框左侧时默认自动水平镜像（`autoFlipLeft: true`），拖动跨过中线即时翻转；
  - **跨窗口统一大小**：严格保持设置的 `sizePx`，窄分屏时不静默缩成迷你尺寸，而是抬升到输入框上方角落；
  - **底角磁吸**：拖动靠近 `offsetYPx = 0` 自动吸平，右键菜单提供「贴紧当前侧底角」一键归位。
- **玩法与彩蛋**
  - 空闲默认按**最低速度播放**（`idleMode: "min"`，`0.5×`），工作时按 `sqrt` / `linear` / `log` / `quad` 曲线随 `tok/s` 平滑加速；
  - **待机连续点击 2 次及以上**会叠加播放加速并加速旋转，弹出漫画气泡对话框（默认 **`干嘛。。。`**），停手后自动减速回正；
  - 支持在设置面板与 Sidecar 控制台中**内置 5 套皮肤一键切换（Gemini 猫娘 / DeepSeek 鲸鱼娘 / GPT 龙娘 / GLM 狐娘 / 四人同步）**、**自定义气泡台词（每行一条，连击轮换）**、开关旋转、上传自定义 GIF（最大 12 MiB）并一键恢复默认；
  - **macOS 配套独立悬浮窗 & 待机音频律动（`macos/`）**：免修改 `Antigravity.app`（不破坏 macOS 签名与 `ElectronAsarIntegrity`），原生透明置顶悬浮窗直连 Sidecar，并支持在 AI 闲置待机时通过 macOS 14.2+ Core Audio Process Tap 监听系统音频输出——一般音乐随节奏平滑变速、高燃/Hardcore 音乐触发整只高速旋转（AI 开始输出时自动切回 `tok/s`）。

## 环境要求

- Google Antigravity 桌面客户端
- Node.js 18+（推荐 Node 20/22/24）

## 安装与卸载

```powershell
# 1. 克隆仓库
git clone https://github.com/KurekouYuki/tps-gif-pet.git
cd tps-gif-pet

# 2. 部署并安装补丁（也可直接双击 双击安装挂件补丁.bat）
node setup.cjs
# 若 Antigravity 正在运行导致 app.asar 被占用，会生成 app.asar.tps-gif-staged；
# 完全退出 Antigravity 后双击 双击安装挂件补丁.bat 即可完成写入并重启。

# 3. 查看状态
node setup.cjs --check

# 4. 一键卸载（保留其他插件补丁不受影响）
node setup.cjs --uninstall
# 或双击 双击卸载挂件补丁.bat
# 如需同时删除插件目录：
node setup.cjs --uninstall --remove-files
```

> 提示：Antigravity 客户端更新覆盖 `app.asar` 后，重新运行一次 `双击安装挂件补丁.bat` 即可恢复。

### macOS 安装（免改 `app.asar` + 待机音乐律动）

<p align="center">
  <img src="macos/preview.gif" alt="随音频转动尾巴，但速度过快转起来的极其猫" width="320" /><br/>
  <sub>随音频转动尾巴，但速度过快转起来的极其猫.gif</sub>
</p>

```bash
chmod +x macos/install.sh
./macos/install.sh
```

详细说明与权限指引见 [`macos/README.md`](macos/README.md)。

## 自测

```powershell
node test/verify.mjs
```

## 目录结构

```text
tps-gif-pet/
├── plugin.json                 # Antigravity 插件清单
├── setup.cjs                   # 独立安装 / ASAR 补丁 / 卸载脚本
├── 双击安装挂件补丁.bat         # Windows 一键安装入口
├── 双击卸载挂件补丁.bat         # Windows 一键卸载入口
├── assets/
│   ├── default.gif             # 默认 Gemini 猫娘 GIF
│   ├── logo.png                # 插件图标
│   └── skins/                  # 内置皮肤（deepseek / gpt / glm / all4）
├── src/
│   ├── asar_patcher.js         # 零依赖 ASAR 读写与完整性校验器
│   ├── speed_core.js           # 共享调速曲线 / 配置 / 台词清洗核心
│   └── ls_telemetry.js         # 独立 Antigravity LanguageServer TPS 采集
├── hud/
│   ├── main_bridge.js          # Electron 主进程 IPC 桥
│   └── preload_widget.js       # 独立预加载渲染挂件（含 ImageDecoder + LZW 回退）
├── sidecars/tps-gif/
│   ├── sidecar.json            # Sidecar AUX_PANE 配置
│   ├── server.mjs              # Sidecar HTTP 服务
│   └── ui.html                 # 实时预览与控制面板
├── macos/
│   ├── README.md               # macOS 独立悬浮窗与待机音频律动说明
│   ├── preview.gif             # macOS 悬浮窗待机音频律动预览图
│   ├── install.sh              # macOS 一键部署 Sidecar + 编译启动脚本
│   ├── build.sh                # 原生 Swift 悬浮窗打包脚本
│   ├── main.swift              # AppKit 透明置顶悬浮窗与菜单栏控制
│   ├── AudioReactive.swift     # Core Audio Process Tap 待机音乐律动分析
│   └── widget.html             # 独立悬浮窗渲染页面
└── test/verify.mjs             # 自动化校验脚本
```

## 致谢与说明

- 插件的 `LanguageServerService` 采集思路与无损 `app.asar` 分隔块补丁模式参考了 [antigravity-observer](https://github.com/yunjuanyunshu114-byte/antigravity-observer) 等社区插件实践（本仓库为独立实现，未捆绑第三方源码）。
- 默认内置素材 `assets/default.gif` 由用户自行提供，仅供个人学习与娱乐展示使用。

## License

[MIT](LICENSE)
