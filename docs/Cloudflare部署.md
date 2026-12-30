# Cloudflare 部署（Workers + OpenNext）

把无限画布短剧台部署到 Cloudflare Workers。适配已就绪，差的只有你的 CF 账号授权和一个 KV namespace id。

## 方案评估

| 方案 | 结论 |
|---|---|
| **Workers + @opennextjs/cloudflare**（已采用） | Next.js 15 官方推荐路径：SSR/API 路由跑在 Worker，静态资源走 assets 绑定。`open-next.config.ts` + `wrangler.jsonc` 已配好。 |
| Pages + @cloudflare/next-on-pages | 已被 OpenNext 取代且对 Node API 支持更弱，不采用。 |
| 纯静态导出到 Pages | 本应用有 60+ API 路由和服务端任务系统，静态化等于砍掉后端，不采用。 |

版本对齐：Next `^15.5.31`（OpenNext 1.21 的 peer 要求 `>=15.5.31 <16`）、`@opennextjs/cloudflare ^1.21.2`、`wrangler ^4.177.0`，均为 devDependencies。

## 数据层：fs JSON 在 Workers 的限制与对策

原数据层是 `data/db.json` 单文件（原子写 tmp+rename）。Workers **没有持久文件系统**：文件只读、写入不落盘、isolate 随时回收、多 isolate 不共享。所以数据层已抽成后端接口（`lib/server/storage.ts`），整个 Db 仍是单个 JSON 文档，语义不变，只换存放处：

| `ICD_STORAGE` | 后端 | 适用 |
|---|---|---|
| `file`（本地默认） | `ICD_DATA_DIR/db.json` | 本地开发、自托管 |
| **`kv`（Workers 默认，已写入 wrangler.jsonc）** | KV 绑定 `ICD_KV`，key `icd:db:v1` | **线上推荐**。单值上限 25MB，当前 Db 量级远低于此；最终一致性，写入后其他地区短暂读旧值（单人使用无感） |
| `d1` | D1 绑定 `ICD_DB`，表 `icd_kv(k,v)` 单行存 JSON（`migrations/0001_icd_kv.sql`） | 想要强一致、或以后按实体拆表做多用户时。切换：wrangler.jsonc 取消 d1_databases 注释、删 kv_namespaces、`ICD_STORAGE` 改 `d1`，跑迁移 |
| `memory` | 进程内存 | 仅演示/冒烟。数据随 isolate 回收丢失，**不要当正式部署** |

`kv`/`d1` 但绑定缺失时自动降级 `memory` 并在日志打 warn——绝不静默假装持久化。看到 warn 就说明绑定没配好。

注意：Db 文档里含供应商 Key（`providerSecrets`，响应层已脱敏不回显）。KV/D1 里的这份文档是明文，**部署后务必给站点加访问控制**（见下「安全」），不要裸奔公开。

## 部署步骤

```bash
npm install
npx wrangler login                 # 浏览器授权你的 CF 账号（或设置 CLOUDFLARE_API_TOKEN）
npx wrangler kv namespace create ICD_KV
# 把返回的 id 填进 wrangler.jsonc 的 kv_namespaces[0].id（替换 REPLACE_WITH_KV_NAMESPACE_ID）
npm run cf:deploy                  # 构建 OpenNext 产物 + wrangler deploy，含占位 id/未登录拦截
```

部署后冒烟：

```bash
curl https://infinite-canvas-drama.<你的子域>.workers.dev/api/health
```

首次访问空库会自动种子载入演示项目《渡口》。

本地预览 Workers 环境（含 KV 本地模拟）：`npm run cf:preview`；只构建不部署：`npm run cf:build`；上传新版本不切流量：`npm run cf:upload`。

绑定类型生成（改绑定后）：`npm run cf:typegen`。

## 环境变量

| 变量 | 说明 |
|---|---|
| `ICD_STORAGE` | `kv`（wrangler.jsonc vars 已设）/ `d1` / `memory` / `file` |
| `ICD_DATA_DIR` | 仅 `file` 后端，默认 `./data` |
| 供应商 Key | 不走 env，在应用「供应商配置」页填，存进 Db 文档（KV/D1） |
| `SESSION_SECRET` | **必填**，登录会话签名密钥（Worker secret，流水线自动上传）；改它全部会话失效 |
| `ICD_ADMIN_PASSWORD` | **必填**，预置管理员 `dada` 初始密码（Worker secret）；首次启动自动创建，改密后失效 |
| `ICD_ALLOW_REGISTER` | 公开注册默认开（邮箱/GitHub/Google），`false` 关闭 |
| `OAUTH_GITHUB_CLIENT_ID` / `OAUTH_GITHUB_CLIENT_SECRET` | GitHub 一键登录（可选，见 docs/登录与OAuth.md） |
| `OAUTH_GOOGLE_CLIENT_ID` / `OAUTH_GOOGLE_CLIENT_SECRET` | Google 一键登录（可选，见 docs/登录与OAuth.md） |
| `ICD_BASIC_AUTH_PASSWORD` | 可选 Basic Auth 外层门禁，默认关 |

## 安全（重要）

- 应用自带登录系统：管理员 `dada` 由 `ICD_ADMIN_PASSWORD` 预置并接管演示项目《渡口》，
  项目按用户隔离，供应商配置仅管理员，未登录 API 一律 401、页面跳登录页。
  部署后用 `dada` + 初始密码登录，到账号页改密并分配其他账号；邮箱注册默认开放，可一键 GitHub/Google 登录。
- 可选再加一层：`ICD_BASIC_AUTH_PASSWORD`（Basic Auth）或 Cloudflare Access。
- Key 只存服务端存储、接口不回显；普通用户能用已配供应商发起生成（花管理员额度），
  开放注册前想清楚。

## Workers 运行时注意事项

- **任务系统**：队列/并发/限流是 isolate 内存状态。长任务（视频轮询）在单次请求内跑完没问题；请求结束后的后台续跑不保证——断线恢复靠任务状态机（running 标 interrupted 可重试），和自托管行为一致但触发更频繁。量产批次建议仍走自托管，或二期接 Cloudflare Queues + Cron。
- **剪辑 ffmpeg**：Workers 无子进程，剪辑阶段只返回合成计划（`planned`），不假装成片；真合成在本地/自托管跑。
- **CPU/时长限额**：免费档 CPU 时间有限，六阶段 LLM 执行、大纲拆解这类长请求可能超时；付费档（Workers Paid）限额宽松得多。供应商调用本身是网络等待，不吃 CPU。
- **出站请求**：适配器全部走 fetch，Workers 原生支持；个别供应商若对 CF 出口 IP 有风控，需在配置中心换聚合网关。
- **一致性**：KV 最终一致，刚保存立刻在另一地区打开可能读到旧版；单人使用基本无感，介意就切 D1。

## 回滚

`npx wrangler rollback` 回到上一版本；数据在 KV/D1 里不受代码回滚影响。Db 文档格式变更时先在 KV 控制台备份 `icd:db:v1` 的值。

## CI（可选）

GitHub Actions 里设 `CLOUDFLARE_API_TOKEN`（Workers 编辑权限）与 `CLOUDFLARE_ACCOUNT_ID` 两个 secret，流水线跑 `npm ci && npm run cf:deploy` 即可（脚本的 whoami 检查在 token 模式下同样通过）。
