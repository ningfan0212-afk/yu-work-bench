@echo off
REM 小鱼崽工作台 后台 spawn-only 启动（任务计划程序专用，不开浏览器、不阻塞）
REM 任务计划程序 AtLogOn 触发，调用本 cmd 立即退出（node 已 detach）
"D:\workbuddy存储\2026-08-03-14-56-29\.venv\Scripts\python.exe" "D:\workbuddy存储\2026-08-03-14-56-29\scripts\launcher.py" --port 8100 --spawn-only
exit
