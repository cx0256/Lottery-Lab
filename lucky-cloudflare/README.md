# Lottery Lab · Cloudflare 云端后端 (`lucky-cloudflare`)

本目录是 **Lottery Lab** 的可选 Cloudflare Worker + Pages + D1 + Queues 后端（线上服务名：`happy-eight-pocket` / `happy-eight-pocket-pages`），用于为客户端提供：

- **多端 D1 双向云同步**：同步快乐8选号记录、手动开奖修正与竞彩足球方案。
- **竞彩足球两阶段 AI 三档预测后台队列**：依托 Cloudflare Queues 在后台完成多源赛前情报检索与官方 SP 逐关核验（百倍 / 2000倍 / 更高赔率）。
- **每日定时赛果同步**：每天北京时间 `08:30` 自动同步竞彩足球赛果并入库 D1。

## 本地构建与测试

```bash
cd lucky-cloudflare
npm ci
npm run build
npm test
```

或在仓库根目录执行：

```bash
npm run cloud:build
npm run cloud:test
```

## 部署说明

1. 部署前请核对 [wrangler.jsonc](wrangler.jsonc) 与 [cloudflare/pages/wrangler.jsonc](cloudflare/pages/wrangler.jsonc) 中的 Worker、D1 数据库、Queue 队列与 Pages 服务绑定。
2. 在 `lucky-cloudflare/` 目录执行 `npm run deploy`（或根目录 `npm run cloud:deploy`）发布 Worker；首次部署到新 Cloudflare 账号可使用 `npm run setup` 初始化资源。
3. 可通过 `node cloudflare/prepare-app-device.mjs <pages-origin>` 生成长期 64 位设备凭证（保存在被 `.gitignore` 忽略的 `cloudflare/private/device-token.txt`）。

## 在 Lottery Lab 中绑定

打开 **Lottery Lab → 设置 → Cloudflare 云端账本与 AI 引擎同步**，填入 Pages 地址（默认 `https://happy-eight-pocket-pages.pages.dev`）并粘贴一次性启用链接或 64 位设备凭证即可完成绑定与双向同步。
