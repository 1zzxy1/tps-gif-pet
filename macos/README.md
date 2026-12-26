# `macos/` 使用与编译说明

<p align="center">
  <img src="preview.gif" alt="随音频转动尾巴，但速度过快转起来的极其猫" width="320" /><br/>
  <sub>随音频转动尾巴，但速度过快转起来的极其猫.gif</sub>
</p>

## 文件说明

```text
macos/
├── install.sh          # 一键部署 Sidecar (--sidecar-only) + 编译并启动悬浮小窗
├── build.sh            # 编译生成 TpsGifPetWidget.app（零外部依赖）
├── main.swift          # AppKit 无边框透明置顶窗、拖拽、托盘菜单与空闲节流
├── AudioReactive.swift # Core Audio Process Tap 实时音频律动分析
└── widget.html         # 透明悬浮窗 Canvas GIF 变速渲染与交互
```

## 权限与日常开关

- **系统音频权限**：首次启动或开启「待机音乐律动」时，macOS 会弹出「仅系统音频录制」授权框（不涉及录屏与麦克风），点击允许即可；后续也可通过菜单栏 **✨ -> 系统音频权限设置…** 调整。
- **顶部菜单栏 ✨ / 右键挂件**：支持随时开关「待机音乐律动」、切换灵敏度（柔和 / 标准 / 激进）、切换皮肤、调整尺寸、隐藏或退出挂件。
- **聚焦搜索启动**：将编译出的 `macos/TpsGifPetWidget.app` 复制到 `/Applications/` 即可用 Spotlight 启动。
- **仅重新编译**：
  ```bash
  ./macos/build.sh
  open macos/TpsGifPetWidget.app
  ```
