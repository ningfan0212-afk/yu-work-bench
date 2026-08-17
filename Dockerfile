FROM node:22-alpine
WORKDIR /app

# Runtime tools:
# - curl: crawler fallback
# - libarchive-tools: bsdtar for docx(zip) unpack/repack
# - libreoffice: cloud docx -> PDF preview
# - font-noto-cjk/font-wqy-zenhei: Chinese glyphs for LibreOffice PDF export
RUN apk add --no-cache curl libarchive-tools libreoffice poppler-utils fontconfig font-noto-cjk font-wqy-zenhei
COPY docker/fonts-chinese.conf /etc/fonts/conf.d/64-workbench-chinese-fonts.conf
RUN fc-cache -f

# 零依赖 Node 服务：仅复制运行所需文件
# @cloudbase/node-sdk 供数据持久化镜像（CloudBase 文档库），本地/沙箱无 node_modules 时自动降级纯本地 JSON
COPY package.json ./
RUN npm install --omit=dev
COPY version.json ./
COPY server ./server
COPY index.html ./
COPY css ./css
COPY js ./js
COPY assets ./assets

# CloudBase 云托管注入 PORT（默认 3000），服务监听该端口
ENV PORT=3000
EXPOSE 3000

CMD ["node", "server/index.js"]
