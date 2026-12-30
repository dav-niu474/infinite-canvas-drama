# 登录与注册（邮箱 / GitHub / Google）

三种方式并存，项目按账号隔离，管理员 `dada`（`ICD_ADMIN_PASSWORD` 预置）保留：

1. **邮箱注册 + 邮箱密码登录**：注册默认开放，邮箱唯一校验，密码 PBKDF2 哈希存储。登录框可填邮箱或用户名（旧账号 `dada` 继续可用）。昵称可选，不填用邮箱前缀。
2. **GitHub 一键登录/注册**：首次授权自动建号；邮箱已验证且与现有账号同邮箱时绑定到该账号，不重复建号。
3. **Google 一键登录/注册**：同上（邮箱须 `email_verified` 才绑定）。

关闭公开注册：给 Worker 加环境变量 `ICD_ALLOW_REGISTER=false`（邮箱注册与 OAuth 新建号都会被拒，已有账号登录不受影响）。

OAuth 一键登录用户没有密码，只能走一键登录；登录后可在「账号」页直接设置密码，之后也能邮箱登录。

## 一键登录需要先建 OAuth App（一次性）

未配置时登录页按钮显示「GitHub 未配置 / Google 未配置」并禁用，邮箱登录不受影响。配置好下面的 Secrets 并重新部署后按钮自动可用。

线上域名以实际部署为准（当前 `https://infinite-canvas-drama.davuniu474.workers.dev`），回调地址必须是：

- GitHub：`https://infinite-canvas-drama.davuniu474.workers.dev/api/auth/oauth/github/callback`
- Google：`https://infinite-canvas-drama.davuniu474.workers.dev/api/auth/oauth/google/callback`

绑了自定义域名就把域名换成自定义域名；若回调域名与访问域名不一致，再加环境变量 `APP_BASE_URL=https://你的域名`。

### GitHub

1. 打开 https://github.com/settings/developers → **OAuth Apps** → **New OAuth App**。
2. Application name 随便填（如「无限画布短剧台」）；Homepage URL 填站点首页；**Authorization callback URL** 填上面的 GitHub 回调地址。
3. 创建后拿到 **Client ID**，点 **Generate a new client secret** 拿到 **Client Secret**（只显示一次，立刻存好）。
4. 填到仓库 Secrets（见下）：`OAUTH_GITHUB_CLIENT_ID`、`OAUTH_GITHUB_CLIENT_SECRET`。

### Google

1. 打开 https://console.cloud.google.com/apis/credentials ，先在「OAuth 同意屏幕」填应用名与支持邮箱（外部用户类型；发布前测试用户需加入名单，发布后所有人可用）。
2. 「创建凭据」→ **OAuth 客户端 ID** → 应用类型选 **Web 应用**。
3. **已授权的重定向 URI** 添加上面的 Google 回调地址。
4. 拿到 **客户端 ID / 客户端密钥**，填到仓库 Secrets：`OAUTH_GOOGLE_CLIENT_ID`、`OAUTH_GOOGLE_CLIENT_SECRET`。

## Secrets 填哪里

GitHub 仓库 → Settings → Secrets and variables → Actions → New repository secret，逐个添加：

| Secret | 用途 |
| --- | --- |
| `OAUTH_GITHUB_CLIENT_ID` / `OAUTH_GITHUB_CLIENT_SECRET` | GitHub 一键登录（可选，成对填） |
| `OAUTH_GOOGLE_CLIENT_ID` / `OAUTH_GOOGLE_CLIENT_SECRET` | Google 一键登录（可选，成对填） |

（GitHub Secrets 禁止 `GITHUB_` 前缀，故四项统一 `OAUTH_` 前缀；旧名仅本地/Worker 环境兼容读取，仓库 Secrets 请用新名。）部署流水线会把已填的这四项随代码上传为 Worker secret；填好后手动 Run workflow 或再推一次代码即可生效。本地开发则写进 `.env.local` 同名变量，回调地址换成 `http://localhost:3000/api/auth/oauth/github/callback` 等（OAuth App 里可另建一个本地用的）。

## 安全说明

- 授权跳转带签名 `state` cookie 校验，防 CSRF；`next` 只允许站内相对路径，防开放重定向。
- 邮箱未验证的 OAuth 账号不会绑定到已有同邮箱账号，冲突时明确报错，防冒用他人邮箱。
- 会话仍是 httpOnly 签名 cookie（7 天）；`SESSION_SECRET` 改动会让全部会话失效。
