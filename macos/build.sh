#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
APP_NAME="TpsGifPetWidget"
APP_BUNDLE="${SCRIPT_DIR}/${APP_NAME}.app"
CONTENTS="${APP_BUNDLE}/Contents"
MACOS_DIR="${CONTENTS}/MacOS"
RES_DIR="${CONTENTS}/Resources"

LOGO_SRC="${REPO_ROOT}/assets/logo.png"
if [ ! -f "${LOGO_SRC}" ]; then
  LOGO_SRC="${HOME}/.gemini/config/plugins/tps-gif-pet/assets/logo.png"
fi

rm -rf "${APP_BUNDLE}"
mkdir -p "${MACOS_DIR}" "${RES_DIR}"

# Compile native Swift binary (CoreAudio Process Tap, zero external dependencies)
swiftc \
  -O \
  -framework AppKit \
  -framework WebKit \
  -framework Foundation \
  -framework CoreAudio \
  "${SCRIPT_DIR}/AudioReactive.swift" \
  "${SCRIPT_DIR}/main.swift" \
  -o "${MACOS_DIR}/${APP_NAME}"

cp "${SCRIPT_DIR}/widget.html" "${RES_DIR}/widget.html"

# Build AppIcon.icns from plugin logo if available
if [ -f "${LOGO_SRC}" ] && command -v sips >/dev/null 2>&1 && command -v iconutil >/dev/null 2>&1; then
  ICONSET_DIR="$(mktemp -d)/AppIcon.iconset"
  mkdir -p "${ICONSET_DIR}"
  for sz in 16 32 128 256 512; do
    sips -z "${sz}" "${sz}" "${LOGO_SRC}" --out "${ICONSET_DIR}/icon_${sz}x${sz}.png" >/dev/null 2>&1 || true
    sz2=$((sz * 2))
    sips -z "${sz2}" "${sz2}" "${LOGO_SRC}" --out "${ICONSET_DIR}/icon_${sz}x${sz}@2x.png" >/dev/null 2>&1 || true
  done
  iconutil -c icns "${ICONSET_DIR}" -o "${RES_DIR}/AppIcon.icns" >/dev/null 2>&1 || true
  rm -rf "$(dirname "${ICONSET_DIR}")"
fi

cat > "${CONTENTS}/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>zh_CN</string>
  <key>CFBundleDisplayName</key>
  <string>TPS GIF 挂件</string>
  <key>CFBundleExecutable</key>
  <string>TpsGifPetWidget</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>CFBundleIdentifier</key>
  <string>com.tps-gif-pet.macos-widget</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>TpsGifPetWidget</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>1.0.0</string>
  <key>CFBundleVersion</key>
  <string>1</string>
  <key>LSMinimumSystemVersion</key>
  <string>14.2</string>
  <key>LSUIElement</key>
  <true/>
  <key>NSAudioCaptureUsageDescription</key>
  <string>用于在待机时读取系统音频输出节奏，驱动 GIF 挂件随音乐快慢变速与高燃旋转（仅实时内存分析，不录音也不保存）。</string>
  <key>NSAppTransportSecurity</key>
  <dict>
    <key>NSAllowsLocalNetworking</key>
    <true/>
  </dict>
</dict>
</plist>
PLIST

codesign --force --deep --sign - "${APP_BUNDLE}" >/dev/null 2>&1 || true
echo "Built: ${APP_BUNDLE}"
