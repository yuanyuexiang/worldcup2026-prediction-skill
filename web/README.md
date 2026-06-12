# 绿茵神算 · Web 复刻版

[worldcup.youliaoyun.com](https://worldcup.youliaoyun.com/) 的开源复刻：一个零依赖 Node 服务，把仓库根目录的 [`../skill.md`](../skill.md) 作为 system prompt 喂给 DeepSeek，前端渲染成预测卡片。

## 架构

```
浏览器 (web/public/index.html)
   │  POST /api/predict {teamA, teamB, stage}
   ▼
web/server.js  ──►  DeepSeek /chat/completions
   │                 system = skill.md 全文
   │                 user   = 请预测【stage】A vs B …
   ▼
严格 JSON 预测  ──►  前端渲染比分/概率条/关键先生/解读
```

后端只有一个文件 [`server.js`](server.js)，**零 npm 依赖**（用 Node 内置 `http` + 全局 `fetch`，需 Node ≥ 18，建议 20+）。

### 接口

| 方法 | 路径 | 说明 |
|---|---|---|
| `POST` | `/api/predict` | `{teamA, teamB, stage}` → 已完赛返回实际比分+存档比对（不调 AI）；未完赛调 AI；未配密钥返回 `mock:true` 演示数据 |
| `GET` | `/api/fixtures` | 今日焦点：按当前时间从 `data/schedule.json` 滚动取未完赛的前 4 场 |
| `GET` | `/api/stats` | 神算战绩：已完赛 ∩ 有预测存档，算出胜平负/比分命中率 |
| `POST` | `/api/feedback` | 站内信箱，追加写入 `web/feedback.log` |

### 数据维护（赛程与战绩）

今日焦点会随时间**自动滚动**、完赛后**自动进战绩比对**，靠的是数据文件，而不是写死：

| 文件 | 作用 | 是否进 git |
|---|---|---|
| [`../data/schedule.json`](../data/schedule.json) | **唯一数据源**：每场的 `a`/`b`/`group`/`kickoff`（北京时间 `+08:00`）/可选 `result` | ✅ committed |
| [`../data/predictions.seed.json`](../data/predictions.seed.json) | 已完赛比赛的赛前预测存档（用于战绩比对） | ✅ committed |
| `../data/predictions.json` | 运行时新预测自动落档，与 seed 合并 | ❌ gitignored |

> 逻辑：`今日焦点 = 未补 result 且开球时间临近的前 4 场`；`战绩 = 已补 result 且赛前预测过的场次`。

### 方式一（推荐）：每日自动同步 football-data.org

配置 `FOOTBALL_DATA_TOKEN` 后，服务每 `SYNC_INTERVAL_HOURS` 小时自动：

1. 拉取世界杯赛程/比分（[football-data.org](https://www.football-data.org/) 免费档含 WC，限频 10 次/分钟）
2. 英文队名→中文、写入 `data/schedule.json`（完赛自动回填 `result`）
3. 给前瞻窗口内（`PREDICT_LOOKAHEAD_HOURS`，默认 48h）尚未预测的未完赛场次**自动赛前预测并存档**

这样「赛前预测 → 赛后比对」全自动，无需手动维护。**关键点**：战绩比对依赖赛前就预测过，所以自动同步会主动为临近比赛预生成预测。

```bash
# 1. 注册免费 token：https://www.football-data.org/client/register
# 2. 填进 web/.env 的 FOOTBALL_DATA_TOKEN=
# 3. 先单次同步验证队名映射对得上（不启服务）：
node --env-file=web/.env web/server.js --sync-once
#    日志会打印同步场次数 + 未映射的队名（如有，去 web/lib/teams.js 补别名）
# 4. 正常启动后即按 SYNC_INTERVAL_HOURS 自动同步
```

> 配 token 后 `data/schedule.json` 变为**自动管理**，手动改动会被下次同步覆盖。Docker 部署若要跨重启保留数据，给 `/app/data` 挂卷。免费档比分有延迟（非实时），每日回填正合适。

### 方式二：手动维护 `data/schedule.json`

不配 token 时，`schedule.json` 就是静态数据源，手动维护：

- **加比赛**：往 `matches` 追加一条（北京时间或 UTC 的 `kickoff` 均可），自动进「今日焦点」并按时间排序。
- **录结果**：某场打完补 `"result": "2-1"`（按 `a-b` 顺序），自动移出焦点、进「神算战绩」比对、刷新命中率。
- `id` 用两队 ISO 码排序生成（与主客无关），可用 `node -e "console.log(require('./web/lib/teams').matchId('墨西哥','南非'))"` 算。

## 运行

```bash
# 1. 配置密钥（不会进 git）
cp web/.env.example web/.env
#    用编辑器把 web/.env 里的 DEEPSEEK_API_KEY 改成你自己的 sk-...

# 2. 启动（自动读取 web/.env，需 Node 20.6+ 的 --env-file）
node --env-file=web/.env web/server.js

# 打开 http://localhost:3000
```

不想用 `.env` 文件，也可以直接传环境变量：

```bash
DEEPSEEK_API_KEY=sk-xxxxxx node web/server.js
```

> **没有密钥也能跑**：直接 `node web/server.js`，页面顶部会显示「演示数据」横幅，概率为占位值。配置密钥后即变真实 AI 预测。

## Docker

Dockerfile 在 [`../docker/Dockerfile`](../docker/Dockerfile)。构建上下文是仓库根目录（镜像要同时打包 `skill.md` + `web/`），所以统一用根目录的两个 compose 文件操作，分工如下：

| 文件 | 用途 |
|---|---|
| [`../docker-compose.yml`](../docker-compose.yml) | **构建/打包**镜像，本地也可直接试跑 |
| [`../docker-compose.traefik.yml`](../docker-compose.traefik.yml) | **服务器部署**（Traefik 反代 + HTTPS），只拉镜像不构建 |

### 本地构建 / 试跑（在仓库根目录执行）

```bash
docker compose up --build          # 构建并运行 → http://localhost:3000
# 或拆开：
docker compose build               # 仅构建，tag = yuanyuexiang/worldcup:v1
docker compose push                # 推送镜像（需先 docker login）
```

镜像基于 `node:20-alpine`、零依赖、以非 root 的 `node` 用户运行、带首页健康检查、构建为 `linux/amd64`。镜像名可用 `BACKEND_IMAGE` 覆盖：`BACKEND_IMAGE=yuanyuexiang/worldcup:v2 docker compose build`。

### 服务器部署（Traefik）

服务器上放好 `docker-compose.traefik.yml` 和同目录的 `.env`（含 `DEEPSEEK_API_KEY`、可选 `ARGUS_DOMAIN` 等，见文件头注释），然后：

```bash
docker compose -f docker-compose.traefik.yml pull
docker compose -f docker-compose.traefik.yml up -d
```

容器接入外部网络 `matrix-network`，由 Traefik 按域名 `${ARGUS_DOMAIN}` 路由、回源到容器 3000 端口、自动签发证书。

## 配置项（环境变量）

| 变量 | 默认 | 说明 |
|---|---|---|
| `DEEPSEEK_API_KEY` | （空） | 你的 DeepSeek 密钥；不配则走演示数据 |
| `DEEPSEEK_MODEL` | `deepseek-chat` | 模型名 |
| `DEEPSEEK_BASE_URL` | `https://api.deepseek.com` | 接口地址，换其它 OpenAI 兼容厂商时改这里 |
| `PORT` | `3000` | 监听端口 |

## 安全提示

- **密钥只放在服务端**。本项目的设计就是让浏览器调自己的后端，密钥永远不下发到前端——别把 `sk-` 写进 `index.html`。
- `.env` 与 `feedback.log` 已在 [`../.gitignore`](../.gitignore) 中忽略，不要手动提交。

## 国旗显示

前端会优先加载 `/flags/{iso}.png`，加载失败自动回退到 emoji 国旗（macOS/Linux/iOS 正常显示）。如需在 Windows 上显示清晰国旗，把对应 PNG 放到 `web/public/flags/` 即可（文件名见 `index.html` 里的 `ISO` 映射，如 `mx.png`、`za.png`）。
