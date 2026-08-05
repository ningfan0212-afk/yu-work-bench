FROM node:22-alpine
WORKDIR /app

# 零依赖 Node 服务：仅复制运行所需文件
COPY package.json ./
COPY server ./server
COPY index.html ./
COPY css ./css
COPY js ./js
COPY assets ./assets

# CloudBase 云托管注入 PORT（默认 3000），服务监听该端口
ENV PORT=3000
EXPOSE 3000

CMD ["node", "server/index.js"]
