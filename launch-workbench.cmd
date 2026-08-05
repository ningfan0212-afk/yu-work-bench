@echo off
REM 小鱼崽工作台 启动器（被桌面 .lnk / 任务计划程序 调用）
REM - 检查 8100：占用则跳过；否则 detach 拉起 node
REM - 等端口就绪（最长 12 秒）
REM - 默认浏览器打开 127.0.0.1:8100
start "" /min "D:\workbuddy存储\2026-08-03-14-56-29\.venv\Scripts\python.exe" "D:\workbuddy存储\2026-08-03-14-56-29\scripts\launcher.py" --port 8100 --url http://127.0.0.1:8100/
exit
