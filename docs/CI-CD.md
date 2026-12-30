# CI/CD 流水线

推送即自动检查、自动部署，不再需要逐次手动授权。

## 流水线构成

| Workflow | 触发 | 做什么 |
|---|---|---|
| `.github/workflows/ci.yml` | push 到 `main`、所有 PR | `npm ci` → lint（tsc）→ test → build |
| `.github/workflows/deploy.yml` | push 到 `main`、Actions 页手动触发 | lint → test → `cf:build`（OpenNext）→ `wrangler deploy` → 健康检查 `/api/health` |

- 部署前门禁与 CI 相同，lint/test 不过不部署。
- 部署并发串行排队，不会互相覆盖。
- 健康检查：`/api/health` 必须 200、未登录访问 `/api/projects` 必须 401（登录门禁生效），两项都过才算部署成功。
- 必填 Secrets 没填齐之前，部署 workflow 只在 run 摘要里提示缺哪个、直接跳过，不报失败、不发失败邮件。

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
| `SESSION_SECRET`（必填） | 登录会话签名密钥：自己定一串长随机字符串（如密码管理器生成 32+ 位）；部署时随代码上传为 Worker secret。不填流水线跳过部署。**改它会让所有已登录会话失效** |
| `ICD_ADMIN_PASSWORD`（必填） | 预置管理员账号 `dada` 的**初始密码**，自己定一个强密码；首次启动自动创建管理员。登录后到「账号」页改密，改后此初始密码失效（再改 Secret 也不会覆盖新密码） |
| `ICD_BASIC_AUTH_PASSWORD`（可选） | Basic Auth 外层门禁密码（用户名 `dada`），默认关；登录系统已是主门禁，想再加一层才填 |

### 3. 验证

往 `main` 推任意提交，或在 **Actions → Deploy to Cloudflare → Run workflow** 手动触发；
跑绿后在 run 摘要里看部署 URL，用管理员账号 `dada` + `ICD_ADMIN_PASSWORD` 初始密码登录，
到顶栏用户名 → 账号页修改密码；给其他人开账号也在账号页「分配账号」。邮箱注册默认开放，可一键 GitHub/Google 登录。

## 日常使用

- 改代码 → 推送 `main` → 自动部署上线，约几分钟。
- PR 只跑 CI，不部署。
- 部署失败看 Actions 日志：lint/test 失败先修代码；wrangler 报错多为 token 权限或 KV id 问题（`wrangler.jsonc` 里的 KV namespace id 必须已是真实值，见 `docs/Cloudflare部署.md`）。
- 回滚：Cloudflare 控制台 Workers → infinite-canvas-drama → Deployments 选旧版本回滚，或 revert 提交后推送重新部署。

## 安全说明

- Token 只存 GitHub Secrets，流水线日志不回显；权限只限 Workers/KV，不给 Zone/DNS 等无关权限。
- 应用自带登录系统：管理员 `dada` 由 `ICD_ADMIN_PASSWORD` 预置并接管演示项目，邮箱注册默认开放（`ICD_ALLOW_REGISTER=false` 可关），支持 GitHub/Google 一键登录（见 docs/登录与OAuth.md）；项目按用户隔离，供应商配置仅管理员。数据库含供应商 Key，未登录 API 一律 401。
- `SESSION_SECRET` 随每次部署上传为 Worker secret；缺失时跳过部署。改它 = 全部会话失效需重新登录。
- 可选外层门禁：填 `ICD_BASIC_AUTH_PASSWORD` 后全站先过 Basic Auth 再登录；不填默认关。
- 公开注册默认开放；确需关闭给 Worker 加环境变量 `ICD_ALLOW_REGISTER=false`。
# deploy trigger 2026-12-30T07:08:32Z
