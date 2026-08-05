"""生成小鱼崽工作台桌面快捷方式（与亚马逊运营平台同款样式）。
1. PIL 画鱼 logo → assets/fish.ico（多尺寸）
2. pywin32 WScript.Shell.CreateShortcut → 桌面 小鱼崽工作台.lnk
"""
import os
import sys
from PIL import Image, ImageDraw

ICON_OUT = r'D:\workbuddy存储\2026-08-03-14-56-29\assets\fish.ico'
LNK_OUT = r'C:\Users\fanni\Desktop\小鱼崽工作台.lnk'

# ---------- 1. 画鱼 logo ----------
def make_fish_icon():
    SIZES = [256, 128, 64, 48, 32, 16]
    PANEL = (18, 21, 29, 255)      # #12151d — 卡片底
    PANEL_HI = (35, 42, 54, 255)   # #232a36
    BODY = (99, 102, 241, 255)     # #6366f1
    BODY2 = (139, 92, 246, 255)    # #8b5cf6
    EYE = (8, 10, 16, 255)
    GLINT = (255, 255, 255, 240)
    MOUTH = (8, 10, 16, 255)

    images = []
    for s in SIZES:
        img = Image.new('RGBA', (s, s), (0, 0, 0, 0))
        d = ImageDraw.Draw(img)

        # 圆角矩形面板
        radius = int(s * 0.22)
        d.rounded_rectangle((1, 1, s - 2, s - 2), radius=radius, fill=PANEL)
        if s >= 32:
            d.rounded_rectangle((1, 1, s - 2, s - 2), radius=radius,
                                outline=PANEL_HI, width=max(1, s // 64))

        cx, cy = s / 2, s / 2
        body_rx = s * 0.30
        body_ry = s * 0.20

        # 鱼身（双色叠层）
        d.ellipse((cx - body_rx, cy - body_ry, cx + body_rx, cy + body_ry), fill=BODY)
        d.ellipse((cx - body_rx * 0.85, cy - body_ry * 1.05,
                   cx + body_rx * 0.55, cy + body_ry * 0.4), fill=BODY2)

        # 尾巴（爪形）
        tail = [
            (cx + body_rx * 0.95, cy - body_ry * 0.95),
            (cx + body_rx * 1.65, cy - body_ry * 1.15),
            (cx + body_rx * 1.45, cy),
            (cx + body_rx * 1.85, cy + body_ry * 1.05),
            (cx + body_rx * 0.95, cy + body_ry * 0.85),
        ]
        d.polygon(tail, fill=BODY2)

        # 鱼眼
        eye_x = cx - body_rx * 0.40
        eye_y = cy - body_ry * 0.10
        eye_r = s * 0.05
        d.ellipse((eye_x - eye_r, eye_y - eye_r, eye_x + eye_r, eye_y + eye_r), fill=EYE)
        hr = eye_r * 0.40
        d.ellipse((eye_x - hr * 1.8, eye_y - hr * 2.0,
                   eye_x + hr * 0.6, eye_y - hr * 0.8), fill=GLINT)

        # 微笑
        mouth_box = (cx - body_rx * 0.20, cy + body_ry * 0.05,
                     cx + body_rx * 0.15, cy + body_ry * 0.55)
        d.arc(mouth_box, start=20, end=160, fill=MOUTH, width=max(1, int(s / 96)))

        images.append(img)

    os.makedirs(os.path.dirname(ICON_OUT), exist_ok=True)
    images[0].save(ICON_OUT, format='ICO',
                   sizes=[(s, s) for s in SIZES],
                   append_images=images[1:])
    return ICON_OUT


# ---------- 2. 建 .lnk ----------
def make_shortcut(target, args, workdir, icon_path, desc, link_path):
    import win32com.client
    shell = win32com.client.Dispatch('WScript.Shell')
    shortcut = shell.CreateShortcut(link_path)
    shortcut.Targetpath = target
    shortcut.Arguments = args
    shortcut.WorkingDirectory = workdir
    if icon_path and os.path.isfile(icon_path):
        shortcut.IconLocation = f'{icon_path},0'
    shortcut.Description = desc
    shortcut.WindowStyle = 7  # minimized
    shortcut.Save()
    return link_path


def main():
    icon = make_fish_icon()
    sz = os.path.getsize(icon)
    print(f'[icon] {icon} ({sz} bytes)')

    proj_root = r'D:\workbuddy存储\2026-08-03-14-56-29'
    # 优先用 launch-workbench.cmd（智能启动 + 自动开浏览器），回退到 start-workbench.bat
    target_candidates = [
        os.path.join(proj_root, 'launch-workbench.cmd'),
        os.path.join(proj_root, 'start-workbench.bat'),
    ]
    target = next((t for t in target_candidates if os.path.isfile(t)), target_candidates[0])
    link = make_shortcut(
        target=target,
        args='',
        workdir=proj_root,
        icon_path=icon,
        desc='小鱼崽工作台 本地服务 · 端口 8100 · admin / admin123',
        link_path=LNK_OUT,
    )
    print(f'[lnk ] {link} (exists={os.path.isfile(link)}, size={os.path.getsize(link) if os.path.isfile(link) else 0})')


if __name__ == '__main__':
    main()
