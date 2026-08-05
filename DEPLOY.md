# 小鱼崽工作台 · 部署到腾讯云 CloudBase

## 架构
零依赖 Node http 后端 + 原生前端，以 **云托管（容器）** 方式运行。
- 镜像入口：`node server/index.js`
- 监听端口：读 `PORT`（CloudBase 注入，默认 3000）
- 数据层：本地 JSON 文件（`server/data/*.json`，首启自动 seed 示例数据）

## 前置
1. 已开通 CloudBase 环境（含「云托管」能力）。
2. 获取环境 ID（控制台 → 环境设置）。

## 方式一：CloudBase CLI 部署（推荐）
```bash
npm i -g @cloudbase/cli
tcb login                 # 浏览器扫码授权
# 云环境 ID 已写入 cloudbaserc.json（fanyakeji-d5g9yhtsee003e5f6），无需修改
tcb framework deploy      # 按 Dockerfile 构建并部署到云托管
```
部署完成后控制台「云托管」里会生成访问域名。

## 方式二：控制台手动部署
1. CloudBase 控制台 → 云托管 → 新建服务。
2. 部署方式选「使用 Dockerfile」或「上传代码包」。
3. 上传本仓库（Dockerfile 已就绪），监听端口填 3000。
4. 等待构建，获取访问域名。

## 必须配置的环境变量（控制台 / 部署配置）
| 变量 | 说明 | 建议 |
|------|------|------|
| `ADMIN_PASSWORD` | 后台管理员密码 | **务必改成强密码**，否则云端默认 `admin123` 裸奔 |
| `SESSION_SECRET` | 令牌签名密钥 | 改成随机长字符串 |
| `ADMIN_USERNAME` | 管理员账号 | 默认 `admin` |
| `PORT` | 监听端口 | 默认 3000（平台注入，无需改） |
| `DATA_DIR` | 数据目录 | 挂持久卷时设 `/data`，否则用容器内默认（重启重置为种子） |

## 数据持久化（重要）
容器本地磁盘在重建/重启后会回到种子数据。生产使用请在云托管控制台：
- 挂「文件存储」卷到容器路径 `/data`；
- 设置环境变量 `DATA_DIR=/data`。
这样 projects / policies / links / ip / tracking / sources 等数据即持久保存。

## 已知限制
- `crawler` 抓取 `*.sz.gov.cn` 在云端网络环境可能受限（与本地一致），属非阻塞功能，不影响其他模块。
- 镜像不含 `server/data`（已在 .dockerignore 排除），首启会自动写入种子数据。
- **冷启动 503 防护**：`cloudbaserc.json` 已设 `minNum: 1`（最小实例数常驻），避免无流量时实例被回收导致 503，这是亚马逊运营平台当初踩过的坑，已对齐规避。
