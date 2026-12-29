# 无限画布短剧台 · infinite-canvas-drama

小说进、成片出的一集一画布生产台：把 AI 小说改编短剧的全部生产过程——改编大纲、角色/场景/道具资产、剧本节拍、开场站位、分镜段切、视频生成、配音、剪辑字幕、成片 QC——摊在一张无限画布上，节点即任务、连线带类型、生成先报价、改资产自动标过期。

## 快速开始

```bash
npm install
npm run dev     # 打开 http://localhost:3000
npm test        # 质量门 / 编译器 / 报价幂等 / 过期传导 / API / 适配器测试
npm run lint    # tsc --noEmit
npm run build   # 生产构建
npm start       # 生产启动（默认 http://localhost:3000）
```

内置演示集《渡口》第 1 集打开即可看画布、跑质量门、出报价单、导出 JSON/SRT；
生成必须先在供应商配置页（`/providers`）配置供应商（一个供应商填一次 baseURL+Key、拉模型勾选），并在用途路由中选供应商+模型，
未配置时明确报错引导配置，绝不虚拟生成。
页面数据全部走服务端 API（见下「服务接口」），项目/任务/账本/供应商配置持久化在
服务端 JSON 数据文件；浏览器 localStorage 只作离线缓存（API 不可用时明确报错、
标注缓存时间、只读），可导出项目 JSON 整包带走、也可导入项目包。

## MVP 范围（已实现）

- **画布工作台**：一集一画布六泳道（改编/资产/剧本/站位/分镜/成片）；14 类节点（小说源、大纲、角色、场景、道具、剧本、站位、分镜段、图片、视频、配音、剪辑、QC、文本/组）；类型化连线（节拍认领、角色/场景/道具参考、首尾帧、音色、走位、上游素材、结构引用）；平移/滚轮缩放（0.05–5）/框选多选/小地图/连线建边/节点增删改与拖动落位、连线删除（React Flow，全部经 API 保存服务端）；点节点看字段、take 不可变版本与切换启用、stale 过期标记与下游传导；任务列表可取消/重试/只续跑失败段。
- **企划案独立页（Series Bible）**：首页海报卡直达；全幅海报封面（片名/宣传语/主演/指标）→ 卖点三卡 → 五章滚动阅读（改编说明引文+保留/压缩对照、人物海报卡三视图+关系图、爽点全宽曲线爆点标注、分集卡墙点卡进画布、资产墙+成本占比条）→ 风险前置与对标参照 → 拍板区（五件逐件确认+质量门+风险已阅，骨架拍板锁定 v1，锁定后改动升 v2 并标受影响集/重跑预估，版本历史可回退）；每章带批注与局部重生成（带意见重写、新旧对比、用新版才落库）。分集页为纯生产视图（推广横幅+生产总览+分集卡状态/进度/费用）。
- **流程逻辑**：小说导入（章节识别）→ 大纲五件套 → 资产锚点 → 剧本节拍流 → 站位走位句 → 分镜段切与节拍认领 → 视频生成 → 配音 → 剪辑字幕（SRT 导出）→ QC 导出；四道确认门（骨架拍板/锚点确认/报价批准/成片复核）可操作。
- **质量门引擎**：60 道门全部代码化（大纲14/角色6/美术8/剧本10/站位8/分镜14），每道编号+名称、失败定位到节点字段、带修复建议，穿透测试故意构造违规断言被拦（`tests/gates60.test.ts`）。
- **开场站位**：识图（真实多模态模型认 4–20 件能站能坐的东西，未配置明确报错、不推算草稿）→ 俯视平面拖拽排站位（方位按场景东南西北）→ 走位句程序生成 → 保存标下游分镜过期。
- **来源标注**：关键字段标 stated（原文写明，附逐字证据）/inferred（合理推断）/default（系统默认），企划案与检查器徽标呈现、可筛选只看推断项、点击看证据，质量门 C06 对账。
- **生成层**：供应商配置中心（`/providers` 页）：12 个供应商模板（OpenAI/兼容聚合、Anthropic、Gemini、商汤 SenseNova、Seedance、MiniMax、可灵、Vidu、万相、PixVerse、Runway、ElevenLabs），**一个供应商配置一次**（baseURL+Key），自动拉取 `/models` 按文本/图片/视频/语音归类、勾选启用、每用途设默认模型（如 SenseNova 一个实例同时供文本与生图）；表单与卡片均有「测试连通」（真实请求，显示成败/耗时/可用模型数/失败原因）；用途路由选「供应商+模型」主+备用切换（审核/鉴权永不切，切换记录不静默）；用量看板预估 vs 实际对账。旧版按用途拆的实例同 baseURL+Key 自动合并。Key 只存服务端、响应脱敏，未配置明确报错。接入指南：[docs/接入真实模型.md](docs/接入真实模型.md)。
- **执行引擎**：阶段执行器（大纲/角色/美术/剧本/站位/分镜六阶段真实 LLM 调用，shuohao 逻辑提示词模板可编辑；锚点图+三视图派生；视频逐段/配音任务；剪辑 ffmpeg 合成计划；QC 质量门），统一任务队列（全局+实例并发、限流、重试退避、幂等防重复扣费）。
- **成本**：报价单逐段列模型/规格/单价/小计与预算对照，批准后才生成；用量账逐笔；幂等键防重复扣费；一键重跑只算 stale 受影响批、只续跑失败段。
- **服务接口**：完整 REST API（项目/集/节点/连线/资产/确认门/质量门/报价/生成任务/take/账本/供应商/导入导出），前端经类型化客户端 `lib/api-client.ts` 调用，生成任务轮询到终态；详见 [API.md](API.md) 与 [openapi.yaml](openapi.yaml)。

## 服务接口

- 文档：[API.md](API.md)（每端点方法/路径/参数/响应示例/错误码表/幂等与任务状态机/供应商配置说明）；
  机器可读规格：[openapi.yaml](openapi.yaml)（OpenAPI 3.1，41 路径 63 操作）。
- 响应统一 `{data}` / 错误 `{error:{code,message}}`；执行类端点
  （approve/generate/retry/retry-failed）传 `wait:true` 等任务跑完，
  否则立即返回任务、轮询 `GET /api/tasks/{id}` 或 `GET /api/projects/{id}/tasks?batchId=`。
- 环境变量 `ICD_DATA_DIR`：数据目录（`db.json` 含项目/任务/供应商 Key），默认 `./data`；
  空库首次启动自动种子演示集；服务重启时 running 任务标 `failed(interrupted)` 可重试。
  例：`ICD_DATA_DIR=/tmp/icd-data npm start`。`PORT` 为监听端口（默认 3000）。
- 生成无虚拟通道：用途路由默认未配置；在 `/providers` 建实例、填 Key 并在路由选中后才真实调用。无 Key/已禁用/未配路由明确报错（`missing_key`/`provider_disabled`/`route_not_configured`）并引导配置，绝不虚拟生成。
- 登录系统：管理员 `dada` 由环境变量 `ICD_ADMIN_PASSWORD` 预置（首次启动自动创建、
  接管演示项目），账号由管理员在账号页分配，公开注册默认关（`ICD_ALLOW_REGISTER=true` 开放）；
  密码 PBKDF2 哈希，会话 cookie httpOnly 签名过期，项目按用户隔离，供应商配置仅管理员。
  `SESSION_SECRET` 生产必填（会话签名），`ICD_BASIC_AUTH_PASSWORD` 可选外层门禁（默认关）。
  本地开发未设 `ICD_ADMIN_PASSWORD` 时可注册首个用户成为管理员。

## 尚未实现（明说）

- 真实供应商适配器已有请求构造/响应解析/错误分类实现与单元测试（假 fetch），
  但**尚未用真实 Key 实测**各家线上接口（Seedance / MiniMax H3 / TTS 等的提交、轮询、回执）；
  无 Key 时生成明确报错、不产出任何文件。报价单价为示意价，
  适配器无可靠价目时按报价估算入账，与渠道实际账单可能有出入。
- 大纲/剧本/分镜 LLM 生成已接执行引擎（未配置文本供应商时明确报错）；真实识图须配置多模态模型并传场景图，填 Key 后按接入文档首跑核对。
- 剪辑台多轨时间线编辑、剪映草稿导出、QC 抽帧比对为占位；ffmpeg 合成为计划接口（本地素材齐备时可执行）。
- 云端账号、团队协作、跨集资产账本 UI、MCP Agent 工具集在二期。

## 架构

```
app/              Next.js App Router 页面（画布工作台三栏）+ app/api/* REST 路由
lib/types.ts      数据合同：Project → Episode 节点/边/take/报价/账
lib/demo.ts       内置演示集（一集全链路种子数据）
lib/gates.ts      质量门校验器 + 时长折算
lib/compiler.ts   双协议提示词编译器 + SRT 生成
lib/providers.ts  报价示意价目（服务端适配器在 lib/server/adapters/）
lib/project.ts    过期传导 / 报价 / 幂等执行 / 用量账
lib/api-client.ts 前端类型化 API 客户端（全部端点 + ApiError + 任务轮询）
lib/server/       服务端：store（持久化）/ catalog+provider-center（配置中心/路由）/
                  engine+prompts（阶段执行/提示词模板）/ queue（并发限流）/
                  pricing+usage（计价对账/用量）/ tasks（任务系统）/ adapters（适配器）
API.md            服务接口文档
openapi.yaml      OpenAPI 3.1 规格
tests/            vitest 测试（核心/API/适配器/api-client）
```

单机与云端同一套代码两种部署是设计目标；MVP 为自托管版（服务端 JSON 文件持久化
`ICD_DATA_DIR` + REST API + JSON 导入导出），
云端版（Postgres/对象存储/任务队列/权限）在路线图二期。

## 路线图

- **二期**：真实供应商接通、多集量产与批次调度、跨集资产账本、剪映草稿、团队协作、MCP 工具集。
- **三期**：资产/模板市场、多语言配音字幕、移动端审批、插件审查。

完整设计方案见仓库外文档《无限画布 AI 小说到短剧一站式平台 · 设计方案》。

## 参考项目致谢与许可证说明

本项目为独立实现，设计上参考了以下开源项目（借设计、不复制代码）：

- [basketikun/infinite-canvas](https://github.com/basketikun/infinite-canvas)（MIT）— 画布交互基线、模型渠道分层。
- [nexu-io/opentv](https://github.com/nexu-io/opentv) — 节点即任务、类型化端口、一致性锁、三视图思路。
- [eternityspring/shuohao-skills](https://github.com/eternityspring/shuohao-skills)（Apache-2.0）— 小说到短剧六阶段流程与质量门逻辑。

本仓库以 MIT 许可证发布，见 [LICENSE](LICENSE)。

## Cloudflare 部署

已适配 Cloudflare Workers（OpenNext）：`npm run cf:deploy`，数据后端 KV/D1/内存/文件可切换（`ICD_STORAGE`）。步骤、限制与安全注意事项见 [docs/Cloudflare部署.md](docs/Cloudflare部署.md)。
