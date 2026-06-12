# 绿茵神算 · 2026 世界杯 AI 预测 — 零依赖 Node 服务镜像
# 服务端只读 skill.md 作 system prompt 调 DeepSeek，无 npm 依赖。
#
# 构建上下文必须是仓库根目录（要同时打包 skill.md + web/），故通过 compose 构建：
#   docker compose build          # 见 ../docker-compose.yml
# 或手动指定 -f 与上下文：
#   docker build -f docker/Dockerfile -t yuanyuexiang/worldcup:v1 .

FROM node:20-alpine

WORKDIR /app

# server.js 通过 ../skill.md 读取约束文档，故必须保留 skill.md + web/ 的相对结构。
# COPY 路径相对「构建上下文」（仓库根），与本 Dockerfile 所在目录无关。
# --chown 让内置 node 用户拥有文件，从而能写入 web/feedback.log。
COPY --chown=node:node skill.md ./skill.md
COPY --chown=node:node data ./data
COPY --chown=node:node web ./web

ENV NODE_ENV=production \
    PORT=3000

EXPOSE 3000

USER node

# 探活首页接口（alpine 的 node20 自带全局 fetch）
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/stats').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "web/server.js"]
