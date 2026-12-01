# 后端单容器镜像：API + 内嵌调度器（EMBED_WORKER=true）
FROM node:22-alpine

WORKDIR /app

# Render / Docker 平台要求监听 0.0.0.0
ENV HOST=0.0.0.0 \
    TZ=Asia/Shanghai

# 先装依赖再拷源码，利用镜像层缓存
# 运行时依赖 tsx（位于 devDependencies），必须 --include=dev；NODE_ENV 在安装后再设为 production
COPY package.json package-lock.json ./
RUN npm ci --include=dev

ENV NODE_ENV=production

COPY tsconfig.json ./
COPY src ./src
COPY migrations ./migrations

EXPOSE 3000

# tsx 直接运行 TS 源码，无需编译步骤；迁移在 server.ts 启动时自动执行
CMD ["node", "node_modules/tsx/dist/cli.mjs", "src/server.ts"]
