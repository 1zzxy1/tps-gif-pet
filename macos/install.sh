#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

echo "==> 1/3 安装 Antigravity 原生 Sidecar 插件（不修改 Antigravity.app）"
node "${REPO_ROOT}/setup.cjs" --sidecar-only

# Prefer stable Homebrew node symlink if installed via Homebrew Cellar
SIDECAR_JSON="${HOME}/.gemini/config/plugins/tps-gif-pet/sidecars/tps-gif/sidecar.json"
if [ -f "${SIDECAR_JSON}" ] && [ -x /opt/homebrew/bin/node ]; then
  node -e '
    const fs = require("node:fs");
    const p = process.argv[1];
    const m = JSON.parse(fs.readFileSync(p, "utf8"));
    if (typeof m.command === "string" && m.command.includes("/Cellar/node/")) {
      m.command = "/opt/homebrew/bin/node";
      fs.writeFileSync(p, JSON.stringify(m, null, 2) + "\n", "utf8");
    }
  ' "${SIDECAR_JSON}"
fi

echo "==> 2/3 编译 macOS 原生透明置顶悬浮小窗"
chmod +x "${SCRIPT_DIR}/build.sh"
"${SCRIPT_DIR}/build.sh"

echo "==> 3/3 启动 TpsGifPetWidget.app"
pkill -x TpsGifPetWidget 2>/dev/null || true
sleep 0.3
open "${SCRIPT_DIR}/TpsGifPetWidget.app"

echo ""
echo "安装完成！"
echo "- 悬浮小窗已启动：${SCRIPT_DIR}/TpsGifPetWidget.app"
echo "- 顶部菜单栏 ✨ 图标可切换皮肤、待机音乐律动、灵敏度、置顶/隐藏与退出。"
echo "- 首次开启「待机音乐律动」时，请允许系统的「仅系统音频录制」权限。"
