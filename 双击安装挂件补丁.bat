@echo off
chcp 65001 >nul
setlocal
echo ============================================================
echo   TPS 变速 GIF 挂件 (v2 独立版) · 一键安装补丁
echo   提示：将短暂关闭 Antigravity 以写入 app.asar，完成后自动重启
echo ============================================================
node "%~dp0setup.cjs" --force-kill --relaunch
if errorlevel 1 (
  echo.
  echo [错误] 安装失败，请查看上方输出。
  pause
  exit /b 1
)
echo.
echo [完成] 已成功安装并启动 Antigravity！
pause
