<div align="center">

<img src="public/logo.png" width="96" height="96" alt="duanjuai logo" />

# duanjuai · 无限画布短剧台

**小说进，短剧出。** 一集一画布，把 AI 短剧的全部生产过程摊开看、逐项改、先报价再生成。

[![License: MIT](https://img.shields.io/badge/License-MIT-d8b25e.svg)](LICENSE)
[![Next.js](https://img.shields.io/badge/Next.js-15-101116.svg)](https://nextjs.org)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-101116.svg)](https://www.typescriptlang.org)
[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-f38020.svg)](https://workers.cloudflare.com)

**在线体验：[duanjuai.us.ci](https://duanjuai.us.ci)** · 邮箱注册 / GitHub 一键登录 · 新用户自带唯一案例《长安夜行人》

<img src="docs/product.jpg" width="100%" alt="duanjuai 产品图：《长安夜行人》海报、裴行之角色三视图、长安夜街场景锚点与分镜帧" />

<sub>案例《长安夜行人》：海报 · 角色三视图一致性锚点 · 场景空景锚点 · 分镜帧</sub>

</div>

---

## 产品展示

<img src="docs/show-home.jpg" width="100%" alt="片单首页" />
<sub>片单首页：电影推广式海报卡</sub>

<img src="docs/show-outline.jpg" width="100%" alt="企划案九页" />
<sub>企划案九页：封面到拍板，逐章确认</sub>

<img src="docs/show-canvas.jpg" width="100%" alt="无限画布" />
<sub>无限画布：一集一画布，十阶段节点</sub>

<img src="docs/show-inspector.jpg" width="100%" alt="节点检查器" />
<sub>节点检查器：四格三视图、完整提示词</sub>

<img src="docs/show-episodes.jpg" width="100%" alt="分集生产" />
<sub>分集生产：每集梗概、钩子、悬念</sub>

<img src="docs/show-providers.jpg" width="100%" alt="供应商配置" />
<sub>供应商配置一次：填 Key 拉模型，先报价后生成</sub>

## 这是什么

duanjuai 是一套 **AI 小说到短剧的一站式生产台**。它不把生成藏在黑盒里：

改编大纲、角色 / 场景 / 道具资产、剧本节拍、开场站位、分镜段、视频、配音、剪辑、QC，
全部是画布上可点开、可改、可重生成的节点；连线带类型，改了上游，下游自动标过期；
每一次真实生成先出报价单，批准才花钱；没配置供应商就明确报错，**绝不假生成**。

## 核心能力

| | |
|---|---|
| **一集一画布** | 全屏沉浸画布，十阶段列：大纲 → 角色 → 美术 → 剧本 → 站位 → 分镜 → 生成 → 配音 → 剪辑 → QC。增删节点、拖端口连线、撤销 / 重做、整理布局、小地图。 |
| **企划案九页** | 封面 → 卖点 → 改编 → 人物 → 爽点 → 分集 → 资产 → 风险对标 → 拍板。分页切换、逐章确认、拍板锁定版本，改动升版并标下游影响。 |
| **12 类生产节点** | 小说源 / 大纲 / 角色 / 场景 / 道具 / 剧本 / 站位 / 分镜段 / 视频 / 配音 / 剪辑 / QC。每类详情规格固定：大图、三格指标、来源标注、设定详情、完整提示词、上下游、Take、版本历史。 |
| **角色一致性** | 四格三视图（正面全身 / 正脸大头照 / 90° 侧面 / 背面），点小图切换上方大图、点大图全屏预览；锚点版本锁定后分镜与视频统一引用同一张脸、同一身行头。 |
| **完整提示词** | 每类节点都有全文提示词，可复制、可修改保存、可恢复自动拼装；分镜段是 Seedance + MiniMax H3 双协议。保存后下游标待复核，生成以保存版为准。 |
| **60 道质量门** | 大纲 14 / 角色 6 / 美术 8 / 剧本 10 / 站位 8 / 分镜 14，全部代码化：编号、名称、失败定位到字段、修复建议。错误在便宜阶段拦下。 |
| **先报价后生成** | 报价单逐段列模型 / 规格 / 单价 / 小计与预算对照；用量账逐笔对账；幂等防重复扣费；只重跑过期批次、只续跑失败段。 |
| **视频点击预览** | 视频节点卡与检查器大图有真实视频 URL 时点击播放 / 暂停；未生成明确显示「未生成」，不假播。 |
| **来源标注** | 关键字段标原文写明（附证据）/ 合理推断 / 系统默认，可只看推断项，质量门对账。 |
| **站位编辑** | 俯视图拖拽标记人物位置与朝向，程序生成走位句同步进分镜；识图走真实多模态模型，未配置明确报错。 |

## 生产流程

```text
小说原文
  → 企划五件套（改编说明 / 人物表 / 爽点表 / 分集梗概 / 资产清单）
  → 角色 · 场景 · 道具锚点（三视图 / 空景 / 白底）
  → 剧本节拍流 → 开场站位与走位句
  → 分镜段（认领节拍 · 双协议提示词 · 参考素材）
  → 报价批准 → 视频生成 → 配音 → 剪辑时间线 → QC 质量门
  → 导出项目包 JSON / 字幕 SRT
```

四道确认门由人拍板：**骨架拍板 · 锚点确认 · 报价批准 · 成片复核**。其余交给系统。

## 供应商：只配置一次

一个供应商只填一次 `baseURL + Key`，拉取全部模型、勾选启用、按用途路由：

- 12 个模板：OpenAI / 兼容聚合、Anthropic、Gemini、商汤 SenseNova、Seedance、MiniMax、可灵、Vidu、万相、PixVerse、Runway、ElevenLabs
- 填 Key 后真实拉取 `/models`，按文本 / 图片 / 视频 / 语音归类；**不预置模型列表**
- 测试连通按钮：真实请求，显示成败、耗时、可用模型数与失败原因
- 用途路由选「供应商 + 模型」，主 + 备用切换（审核 / 鉴权失败永不切换，切换留记录）
- Key 只存服务端、响应脱敏；未配置 / 无 Key / 未配路由明确报错并引导配置

> 商汤 SenseNova 的文本与图片已用真实 Key 跑通（一个实例同时供文本与生图）。
> 视频 / 语音适配器已接通请求与轮询，真实调用待逐家实测；剪辑合成目前只生成 ffmpeg 合成计划，不产出成片文件。未接通项在界面里明说，不假装可用。

接入细节见 [docs/接入真实模型.md](docs/接入真实模型.md)。

## 账号

- 邮箱 + 密码注册登录（默认开放，可关）；GitHub 一键登录；Google 一键登录代码已备，填 OAuth 凭据即启用
- 新用户建号只种一个完整案例《长安夜行人》，删光不复活；项目按用户隔离
- 管理员分配账号、改密；供应商配置仅管理员，普通用户只读摘要不阻塞打开项目
- 密码 PBKDF2 哈希，会话 cookie httpOnly 签名过期

配置见 [docs/登录与OAuth.md](docs/登录与OAuth.md)。

## 快速开始

```bash
npm install
npm run dev        # http://localhost:3000
npm test           # 177 项测试：质量门 / 编译器 / 报价幂等 / API / 适配器 / 登录
npm run lint       # tsc --noEmit
npm run build      # 生产构建
npm start          # 生产启动
```

本地未设管理员密码时，注册的第一个用户自动成为管理员。
生成前先去 `/providers` 配置供应商并选好用途路由；未配置时生成会明确报错，不会虚拟产出。

常用环境变量：

| 变量 | 说明 |
|---|---|
| `SESSION_SECRET` | 生产必填，会话签名密钥 |
| `ICD_ADMIN_PASSWORD` | 预置管理员 `dada` 的初始密码（首次启动创建） |
| `ICD_ALLOW_REGISTER` | `false` 关闭公开注册（默认开放） |
| `OAUTH_GITHUB_CLIENT_ID` / `OAUTH_GITHUB_CLIENT_SECRET` | GitHub 一键登录 |
| `OAUTH_GOOGLE_CLIENT_ID` / `OAUTH_GOOGLE_CLIENT_SECRET` | Google 一键登录（可选） |
| `ICD_DATA_DIR` | 本地数据目录，默认 `./data` |
| `ICD_STORAGE` | 存储后端：文件 / KV / D1 / 内存（Cloudflare 部署用） |

## 部署

已适配 **Cloudflare Workers**（OpenNext），线上站 [duanjuai.us.ci](https://duanjuai.us.ci)
由 GitHub Actions 流水线自动部署：推送 `main` → lint / test → 构建 → `wrangler deploy` → 健康检查。

- 部署步骤与限制：[docs/Cloudflare部署.md](docs/Cloudflare部署.md)
- CI/CD 与 Secrets 清单：[docs/CI-CD.md](docs/CI-CD.md)

## 服务接口

完整 REST API，前端经类型化客户端调用：

- [API.md](API.md) — 每端点方法 / 路径 / 参数 / 响应示例 / 错误码 / 幂等与任务状态机
- [openapi.yaml](openapi.yaml) — OpenAPI 3.1，48 路径 72 操作
- 响应统一 `{ data }` / 错误 `{ error: { code, message } }`；生成任务可同步等待或轮询到终态

## 开发规格

界面与功能有统一规格，不想到哪改哪：[docs/开发规格.md](docs/开发规格.md)

- 每页元素白名单、控件位置规则、视觉规范、禁止事项红线
- 12 类节点的详情内容逐项定义
- 流程：核对规格 → Muse 预览 → 确认通过 → 合入上线

## 架构

```text
app/              Next.js App Router 页面 + app/api/* REST 路由
components/       品牌 / 站位编辑器 / 来源标注等组件
lib/types.ts      数据合同：Project → Episode → Node / Take / 报价 / 账
lib/showcase.ts   展示层：海报三视图映射 / 十阶段布局 / 案例《长安夜行人》
lib/gates.ts      60 道质量门校验器
lib/compiler.ts   双协议提示词编译器 + SRT 生成
lib/project.ts    过期传导 / 报价 / 幂等执行 / 用量账
lib/api-client.ts 前端类型化 API 客户端
lib/server/       服务端：存储 / 供应商中心与路由 / 阶段执行引擎 /
                  任务队列（并发 · 限流 · 重试 · 幂等）/ 计价对账 / 各家适配器
tests/            vitest 测试（177 项）
docs/             开发规格 / 接入真实模型 / 登录与 OAuth / Cloudflare 部署 / CI-CD
```

同一份代码两种运行形态：本地自托管（服务端文件持久化）与 Cloudflare Workers（KV 存储）。
Muse 预览版由本仓库代码同步生成，不维护第二份实现。

## 路线图

- 视频 / 语音 / 多模态识图逐家真实调用实测
- 剪辑合成成片、成片抽帧 QC
- 多集量产与批次调度、跨集资产账本
- ComfyUI / 自定义命令通道、MCP Agent 工具集

## 致谢与许可证

独立实现，设计上参考（借设计、不复制代码）：

- [basketikun/infinite-canvas](https://github.com/basketikun/infinite-canvas)（MIT）— 画布交互基线、模型渠道分层
- [nexu-io/opentv](https://github.com/nexu-io/opentv) — 节点即任务、类型化端口、一致性锁
- [eternityspring/shuohao-skills](https://github.com/eternityspring/shuohao-skills)（Apache-2.0）— 小说到短剧流程与质量门逻辑

本仓库以 [MIT 许可证](LICENSE) 发布。
