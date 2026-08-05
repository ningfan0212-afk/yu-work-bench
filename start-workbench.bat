@echo off
REM 小鱼崽工作台 启动脚本（保持窗口打开，便于排错；不要给任务计划程序用）
setlocal
set PORT=8100
cd /d "%~dp0server"
set PYEXE=D:\workbuddy存储\2026-08-03-14-56-29\.venv\Scripts\python.exe
"%PYEXE%" "D:\workbuddy存储\2026-08-03-14-56-29\scripts\launcher.py" --port 8100
REM 如果 launcher 已经成功启动并打开浏览器后立即退出，本窗口也会随之关闭；下面这行只在 spawn 失败时显示
if errorlevel 1 (
  echo Launcher failed. Falling back to foreground node...
  set PORT=8100
  "C:\Users\fanni\.workbuddy\binaries\node\versions\22.22.2\node.exe" index.js
)
endlocal
