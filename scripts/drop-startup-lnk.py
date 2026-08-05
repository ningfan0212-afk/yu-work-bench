"""在 Windows 启动文件夹放一个隐藏窗口的小鱼崽服务自启链接。
这样开机登录后，Windows 自动跑这个 .lnk -> launcher.py --spawn-only，
无需 schtasks。

也会重新尝试注册 schtasks 作主路径（启动文件夹作 fallback）。
"""
import os
import sys
import win32com.client

STARTUP = os.path.join(
    os.environ.get('APPDATA', r'C:\Users\fanni\AppData\Roaming'),
    r'Microsoft\Windows\Start Menu\Programs\Startup'
)
STARTUP_LNK = os.path.join(STARTUP, '小鱼崽工作台-开机自启.lnk')
LAUNCHER = r'D:\workbuddy存储\2026-08-03-14-56-29\scripts\launcher.py'
PYTHON = r'D:\workbuddy存储\2026-08-03-14-56-29\.venv\Scripts\pythonw.exe'
PROJ = r'D:\workbuddy存储\2026-08-03-14-56-29'


def make_shortcut(target, args, workdir, link_path):
    shell = win32com.client.Dispatch('WScript.Shell')
    sc = shell.CreateShortcut(link_path)
    sc.TargetPath = target
    sc.Arguments = args
    sc.WorkingDirectory = workdir
    sc.WindowStyle = 7  # minimized
    sc.IconLocation = os.path.join(PROJ, 'assets', 'fish.ico') + ',0'
    sc.Description = '小鱼崽工作台 后端服务自动启动（开机登录时）'
    sc.Save()
    return link_path


def main():
    if not os.path.isdir(STARTUP):
        print('STARTUP_NOT_FOUND:', STARTUP)
        sys.exit(1)
    # 如果没有 pythonw.exe 就用 python.exe
    target_py = PYTHON if os.path.isfile(PYTHON) else PYTHON.replace('pythonw.exe', 'python.exe')
    # 用 cmd /c 包装，避免直接 .lnk -> .py 关联失效
    cmd = r'C:\Windows\System32\cmd.exe'
    arg = f'/c ""{target_py}" "{LAUNCHER}" --port 8100 --spawn-only"'
    path = make_shortcut(cmd, arg, PROJ, STARTUP_LNK)
    print('STARTUP_LNK:', path, 'exists=', os.path.isfile(path),
          'size=', os.path.getsize(path) if os.path.isfile(path) else 0)


if __name__ == '__main__':
    main()
