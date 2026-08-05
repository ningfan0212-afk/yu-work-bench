"""在 Windows 任务计划程序里注册小鱼崽工作台服务（开机登录时启动）。
pywin32 Schedule.Service COM 接口实现。
"""
import sys
import win32com.client

TASK_NAME = '小鱼崽工作台Server'
PYTHONW = r'D:\workbuddy存储\2026-08-03-14-56-29\.venv\Scripts\pythonw.exe'
LAUNCHER = r'D:\workbuddy存储\2026-08-03-14-56-29\scripts\launcher.py'
WORKDIR = r'D:\workbuddy存储\2026-08-03-14-56-29\server'
ARG = '"' + LAUNCHER + '" --port 8100 --spawn-only'


def main():
    scheduler = win32com.client.Dispatch('Schedule.Service')
    scheduler.Connect()
    root = scheduler.GetFolder('\\')

    task_def = scheduler.NewTask(0)
    task_def.RegistrationInfo.Description = '小鱼崽工作台 Node 后端服务（开机自启）'
    task_def.RegistrationInfo.Author = 'xiaoyu-zai'

    # Triggers: AtLogon。Create() 即追加到集合（不要显式 Add）
    triggers = task_def.Triggers
    logon = triggers.Create(9)  # 9 = TASK_TRIGGER_LOGON
    logon.Id = 'LogonTrigger'

    # Actions: Execute pythonw launcher.py。Create() 即追加
    actions = task_def.Actions
    act = actions.Create(0)  # 0 = TASK_ACTION_EXEC
    act.Path = PYTHONW
    act.Arguments = ARG
    act.WorkingDirectory = WORKDIR

    # Settings
    settings = task_def.Settings
    settings.DisallowStartIfOnBatteries = False
    settings.StopIfGoingOnBatteries = False
    settings.RestartCount = 999
    settings.RestartInterval = 'PT1M'  # 至少 1 分钟
    settings.ExecutionTimeLimit = 'PT0S'
    settings.MultipleInstances = 3
    settings.StartWhenAvailable = True
    settings.AllowDemandStart = True
    settings.Enabled = True

    try:
        root.DeleteTask(TASK_NAME, 0)
    except Exception:
        pass
    try:
        root.RegisterTaskDefinition(
            TASK_NAME, task_def, 6,
            '', '', 1, '',
        )
        print('OK_REGISTERED', TASK_NAME)
    except Exception as e:
        print('FAIL:', e)
        sys.exit(1)


if __name__ == '__main__':
    main()
