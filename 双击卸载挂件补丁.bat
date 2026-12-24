@echo off
chcp 65001 >nul
setlocal
echo ============================================================
echo   TPS 变速 GIF 挂件 (v2 独立版) · 一键卸载补丁
echo ============================================================
node "%~dp0setup.cjs" --uninstall --force-kill --relaunch
if errorlevel 1 (
  echo.
  echo [错误] 卸载失败，请查看上方输出。
  pause
  exit /b 1
)
echo.
echo [完成] 已移除 app.asar 中的挂件补丁（保留其他插件补丁不受影响）。
pause
