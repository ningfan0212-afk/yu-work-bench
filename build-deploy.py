#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""打包小鱼崽工作台为 CloudBase 云托管部署 zip（上传前自动排除本地/临时/敏感文件）。"""
import os
import zipfile

ROOT = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(ROOT, "personal-workbench-deploy.zip")

# 整目录排除（本地环境/数据/缓存/版本控制）
EXCLUDE_DIRS = {".venv", ".workbuddy", ".git", "node_modules", "__pycache__", "data", "scripts"}
# 点文件只保留这两个（docker 构建上下文有用）
KEEP_FILES = {".dockerignore", ".gitignore"}
# 明确的临时/调试文件
SKIP_NAMES = {
    "_chk.mjs", "_err.txt", "._chk.mjs", "._err.txt", "_desk.txt",
    "._wb.err.log", "server.out.log", "server.err.log",
    "build-deploy.py",  # 打包脚本本身不进部署包
}
# 后缀排除
EXCLUDE_EXT = {".zip", ".log", ".cmd", ".bat", ".lnk", ".pyc"}


def allowed(full):
    rel = os.path.relpath(full, ROOT)
    parts = rel.split(os.sep)
    for p in parts[:-1]:
        if p in EXCLUDE_DIRS:
            return False
    name = parts[-1]
    if name in SKIP_NAMES:
        return False
    if name in KEEP_FILES:
        return True
    if name.startswith(".") and name not in KEEP_FILES:
        return False  # 其他隐藏文件（含 .env）一律排除
    if name.startswith("_"):  # 临时/自检脚本
        return False
    if len(name) == 1:  # 调试残留的单字符垃圾文件
        return False
    ext = os.path.splitext(name)[1].lower()
    if ext in EXCLUDE_EXT:
        return False
    return True


files = []
for dirpath, dirnames, filenames in os.walk(ROOT):
    dirnames[:] = [d for d in dirnames if d not in EXCLUDE_DIRS]
    for fn in filenames:
        full = os.path.join(dirpath, fn)
        if allowed(full):
            files.append(full)

files.sort()
if os.path.exists(OUT):
    os.remove(OUT)
with zipfile.ZipFile(OUT, "w", zipfile.ZIP_DEFLATED) as z:
    for full in files:
        z.write(full, os.path.relpath(full, ROOT))

print(f"PACKAGED {len(files)} files -> {OUT}")
print(f"SIZE {os.path.getsize(OUT)} bytes")
print("--- entries ---")
for f in files:
    print(os.path.relpath(f, ROOT))
