# CI/CD 流水线

推送即自动检查、自动部署，不再需要逐次手动授权。

## 流水线构成

| Workflow | 触发 | 做什么 |
|---|---|---|
| `.github/workflows/ci.yml` | push 到 `main`、所有 PR | `npm ci` → lint（tsc）→ test → build |
| `.github/workflows/deploy.yml` | push 到 `main`、Actions 页手动触发 | lint → test → `cf:build`（OpenNext）→ `wrangler deploy` → 健康检查 `/api/health` |

- 部署前门禁与 CI 相同，lint/test 不过不部署。
- 部署并发串行排队，不会互相覆盖。
- 健康检查：200 通过；若站点开了 Basic Auth 门禁且未配密码 Secret，401 视为存活（见下）。

## 一次性配置（仓库管理员做一次）

### 1. 创建 Cloudflare API Token

Cloudflare 控制台 → 右上角头像 → **My Profile → API Tokens → Create Token**：

- 用模板 **Edit Cloudflare Workers**，或自定义权限：
  - Account → Workers Scripts → Edit
  - Account → Workers KV Storage → Edit
  - Account → Account Settings → Read
- Account Resources 选你的账户；Zone Resources 无域名可不选。
- 创建后复制 token（只显示一次），不要贴进聊天或代码。

Account ID 在 Cloudflare 控制台任意域名/Workers 概览页右侧可见，或 `npx wrangler whoami` 查看。

### 2. 填入 GitHub 仓库 Secrets

GitHub 仓库 → **Settings → Secrets and variables → Actions → New repository secret**，添加：

| Secret | 值 |
|---|---|
| `CLOUDFLARE_API_TOKEN` | 上一步的 token |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare Account ID |
| `ICD_BASIC_AUTH_PASSWORD`（可选） | 与 Worker 上同名变量一致时，健康检查做真实 200 校验；不填则 401 视为存活 |

### 3. 验证

往 `main` 推任意提交，或在 **Actions → Deploy to Cloudflare → Run workflow** 手动触发；
跑绿后在 run 摘要里看部署 URL，打开确认是最新版。

## 日常使用

- 改代码 → 推送 `main` → 自动部署上线，约几分钟。
- PR 只跑 CI，不部署。
- 部署失败看 Actions 日志：lint/test 失败先修代码；wrangler 报错多为 token 权限或 KV id 问题（`wrangler.jsonc` 里的 KV namespace id 必须已是真实值，见 `docs/Cloudflare部署.md`）。
- 回滚：Cloudflare 控制台 Workers → infinite-canvas-drama → Deployments 选旧版本回滚，或 revert 提交后推送重新部署。

## 安全说明

- Token 只存 GitHub Secrets，流水线日志不回显；权限只限 Workers/KV，不给 Zone/DNS 等无关权限。
- 应用无登录鉴权、数据库含供应商 Key：线上必须保留访问门禁（Cloudflare Access 或 `ICD_BASIC_AUTH_PASSWORD`），流水线不会移除它。
