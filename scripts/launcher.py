"""小鱼崽工作台 自愈式启动器（被 desktop.lnk / 任务计划程序调用）
- 检查指定端口是否已被占用（已占用则跳过启动）
- 否则用 DETACHED_PROCESS 子进程标志拉起 node 服务，stdout/stderr 落到日志文件
- 等待端口可连（最长 12s）
- 用默认浏览器打开 URL

参数：
    --port 8100
    --node "C:\\Users\\fanni\\.workbuddy\\binaries\\node\\versions\\22.22.2\\node.exe"
    --workdir "D:\\workbuddy\\存储\\2026-08-03-14-56-29\\server"
    --logdir "D:\\workbuddy\\存储\\2026-08-03-14-56-29\\server"
    --url http://127.0.0.1:8100/
    --spawn-only: 只负责启动（不开浏览器），供任务计划程序专用
"""
import argparse
import os
import socket
import subprocess
import sys
import time
import webbrowser
from pathlib import Path


def port_in_use(port: int, host: str = '127.0.0.1') -> bool:
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    s.settimeout(0.5)
    try:
        return s.connect_ex((host, port)) == 0
    finally:
        s.close()


def wait_until_port_open(port: int, host: str = '127.0.0.1', timeout_s: int = 12) -> bool:
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        if port_in_use(port, host):
            return True
        time.sleep(0.5)
    return False


def spawn_detached(node: str, workdir: str, logdir: str) -> int:
    Path(logdir).mkdir(parents=True, exist_ok=True)
    out_log = open(os.path.join(logdir, '_wb.out.log'), 'ab', buffering=0)
    err_log = open(os.path.join(logdir, '_wb.err.log'), 'ab', buffering=0)
    flags = 0x00000008 | 0x00000020  # DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP
    p = subprocess.Popen(
        [node, 'index.js'],
        cwd=workdir,
        stdin=subprocess.DEVNULL,
        stdout=out_log,
        stderr=err_log,
        creationflags=flags,
        close_fds=True,
    )
    return p.pid


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--port', type=int, default=8100)
    ap.add_argument('--node', default=r'C:\Users\fanni\.workbuddy\binaries\node\versions\22.22.2\node.exe')
    ap.add_argument('--workdir', default=r'D:\workbuddy存储\2026-08-03-14-56-29\server')
    ap.add_argument('--logdir', default=r'D:\workbuddy存储\2026-08-03-14-56-29\server')
    ap.add_argument('--url', default='http://127.0.0.1:8100/')
    ap.add_argument('--spawn-only', action='store_true', help='只负责启动服务，不打开浏览器')
    args = ap.parse_args()

    if port_in_use(args.port):
        print(f'[launcher] port {args.port} already in use -> skip spawn')
    else:
        print(f'[launcher] starting node server in {args.workdir}...')
        pid = spawn_detached(args.node, args.workdir, args.logdir)
        print(f'[launcher] spawned pid={pid}')

    # 即便已经起好，也等待端口就绪，避免边缘情况（端口刚放出来但 server 还没 listen）
    if not wait_until_port_open(args.port, timeout_s=12):
        print(f'[launcher] WARN: port {args.port} not ready after 12s')
        if not args.spawn_only:
            print('[launcher] still opening browser as requested')
    else:
        print(f'[launcher] port {args.port} ready')

    if args.spawn_only:
        return

    webbrowser.open(args.url)
    print(f'[launcher] opened {args.url}')


if __name__ == '__main__':
    main()
