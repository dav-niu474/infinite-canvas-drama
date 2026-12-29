# infinite-canvas-drama 服务接口（API）

无限画布短剧台的 REST API：项目 / 集 / 节点 / 连线 / 资产 / 确认门 / 质量门 /
报价 / 生成任务 / take / 账本 / 供应商配置 / 导入导出。前端页面（`app/page.tsx`）
全部经 `lib/api-client.ts` 调用本接口；第三方脚本、Agent 工具也可直接调用。

机器可读规格见 [`openapi.yaml`](openapi.yaml)（OpenAPI 3.1，覆盖全部端点与主要 schema）。

## 通用约定

- **Base URL**：同源 `/api`（本地默认 `http://localhost:3000/api`）。
- **成功响应**：统一 `{ "data": ... }` 包装；创建类返回 `201`，其余 `200`。
  例外：`GET .../export` 与 `GET .../export/srt` 是文件下载，返回裸 JSON / 裸文本
  （带 `Content-Disposition: attachment`），不走 `{data}` 包装。
- **错误响应**：统一 `{ "error": { "code": "...", "message": "..." } }`，
  HTTP 状态码见下方错误码表。`message` 是可直接展示给用户的人话。
- **请求体**：JSON；空 body 按 `{}` 处理；非法 JSON 返回 `400 invalid_json`。
  顶层数组 body 按 `{ items: [...] }` 处理（供应商批量保存可用）。
- **鉴权**：登录会话 cookie（`icd_session`，httpOnly、HMAC 签名、7 天过期）。
  除 `/api/auth/*` 与 `/api/health` 外全部端点需登录，未登录 `401 unauthorized`；
  项目按用户隔离（他人项目一律 404），供应商/路由/用量/引擎配置仅管理员（403）。
  管理员 `dada` 由 `ICD_ADMIN_PASSWORD` 预置并接管演示项目，账号由管理员分配，
  公开注册默认关（`ICD_ALLOW_REGISTER=true` 开放）。
  供应商 API Key 只存服务端，**任何响应都不回显 Key**（`apiKey` 恒为 `""`，`hasKey` 表示是否已配置）。
- **Auth 端点**：`POST /api/auth/register` `{username,password}`（201+Set-Cookie）、
  `POST /api/auth/login`、`POST /api/auth/logout`、`GET /api/auth/me`（未登录 `user:null`）、
  `GET/POST /api/auth/users`（管理员分配账号）、`POST /api/auth/change-password`（改自己的密码）。
- **数据持久化**：JSON 文件（默认 `./data/db.json`，可用环境变量 `ICD_DATA_DIR` 改目录），
  原子写（tmp + rename）+ 串行写队列。空库首次启动自动种子载入演示集《渡口》
  （项目 id `demo-dukou`）。服务重启时处于 `running` 的任务会被标记
  `failed` + `error.code="interrupted"`（可重试），数据不丢。
- **执行类端点与 `wait`**：`approve` / `generate` / `tasks/[id]/retry` /
  `tasks/retry-failed` 接受 `wait: boolean`。`wait=true` 等任务跑完再返回终态；
  默认 `wait=false` 立即返回 `queued/running` 任务，调用方轮询
  `GET /api/tasks/[id]` 或 `GET /api/projects/[id]/tasks?batchId=` 直到终态
  （`succeeded` / `failed` / `cancelled`）。前端轮询间隔 700ms，
  `lib/api-client.ts` 提供 `waitForTask` / `waitForProjectTasks` 封装。

## 端点一览

### 健康与项目

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/health` | 服务状态、项目数、按状态统计的任务数 |
| GET | `/api/projects` | 项目列表（脱敏，含完整 nodes/edges/episodes） |
| POST | `/api/projects` | 建项目：`{title, meta?, novel?}` 建空白骨架；传完整项目对象（含 `nodes`/`edges`）按导入处理，id 冲突自动换新 id。`201` |
| POST | `/api/projects/import` | 导入项目包：接受 export 原始包 `{kind, project}`、`{data:{...}}` 或裸 Project；id 冲突换新 id 不覆盖；包内任何 apiKey 一律剥离。`201` |
| GET | `/api/projects/{id}` | 项目详情（脱敏） |
| PATCH | `/api/projects/{id}` | 改 `title` / `meta`（部分合并，`meta.episodes` 变化同步集列表）/ `novel`。providers 不可经此修改 |
| DELETE | `/api/projects/{id}` | 删项目（连带删其任务）。返回 `{deleted:true, id}` |

### 集（episodes）

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/projects/{id}/episodes` | 集列表（按 index 排序；缺失时按 `meta.episodes` 自动补骨架，ep1 关联现有全部节点） |
| POST | `/api/projects/{id}/episodes` | 新增一集 `{index?, title?, status?, synopsis?, nodeIds?, id?}`；不传 index 接在最大集号之后；index 已存在返回 `409 conflict`；`meta.episodes` 同步抬升。`201` |
| GET | `/api/projects/{id}/episodes/{epId}` | 集详情，附带本集 `nodes` 全量 |
| PATCH | `/api/projects/{id}/episodes/{epId}` | 改 `title` / `status` / `synopsis` / `nodeIds` |

`Episode.status`：`empty` | `skeleton` | `in-progress` | `completed`。

### 节点与连线

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/projects/{id}/nodes` | 节点列表 |
| POST | `/api/projects/{id}/nodes` | 加节点 `{type, title?, data?, lane?, position?, episodeId?, id?, status?, model?, providerId?}`；type 非法 `400 invalid_node_type`；id 已存在 `409 conflict`；带 `episodeId` 时挂到该集。`201` |
| GET | `/api/projects/{id}/nodes/{nodeId}` | 节点详情 |
| PATCH | `/api/projects/{id}/nodes/{nodeId}` | 改 `data`（默认合并，`replaceData:true` 整体替换）/ `title` / `status` / `position` / `lane` / `model` / `providerId`。资产类节点（character/scene/prop）data 或 title 真变更时，服务端自动把下游已完成节点标 `stale` 并写 `staleReason` |
| DELETE | `/api/projects/{id}/nodes/{nodeId}` | 删节点，连带删相关连线与集内引用 |
| GET | `/api/projects/{id}/edges` | 连线列表 |
| POST | `/api/projects/{id}/edges` | 连线 `{source, target, role?, payload?, id?}`，role 默认 `upstream`；同 source/target/role 重复连返回已有边（幂等）；节点不存在 `400 bad_request`；role 非法 `400 invalid_role`。`201` |
| DELETE | `/api/projects/{id}/edges?edgeId={edgeId}` | 删连线（缺 edgeId 返回 `400 bad_request`） |

节点 `type`：`source` 小说源 / `outline` 大纲 / `character` 角色 / `scene` 场景 /
`prop` 道具 / `script` 剧本 / `staging` 站位 / `segment` 分镜段 / `image` 图片 /
`video` 视频 / `voice` 配音 / `editor` 剪辑 / `qc` QC / `text` 文本 / `group` 组。

节点 `status`：`idle` | `waiting` | `queued` | `running` | `completed` | `error` | `stale`。

连线 `role`（类型化引用）：`beat-claim` 节拍认领 / `character-ref` 角色参考 /
`scene-ref` 场景参考 / `prop-ref` 道具参考 / `first-frame` 首帧 / `last-frame` 尾帧 /
`voice` 音色 / `blocking` 走位 / `upstream` 上游素材 / `structure` 结构引用。

泳道 `lane`：`adapt` 改编 / `assets` 资产 / `script` 剧本 / `staging` 站位 /
`storyboard` 分镜 / `film` 成片（建节点不传 lane 时按 type 自动归位）。

### 资产、确认门、质量门

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/projects/{id}/assets` | 资产库：character/scene/prop 节点 + `version`（锚点版本）/ `anchor` / `variants` / `takeCount` / `activeTake` / `downstreamCount` |
| GET | `/api/projects/{id}/confirm-gates` | 确认门列表（skeleton 骨架拍板 / anchor 锚点确认 / quote 报价批准 / final-review 成片复核） |
| POST | `/api/projects/{id}/confirm-gates` | 设置确认门 `{gateId, approved}`（也接受 `{id, approved}`；approved 省略时取反）；批准写 `approvedAt`、取消清除；返回全部门列表。gateId 非法 `400 invalid_gate`。报价批准时 quote 门会被 approve 端点自动置已批准 |
| POST | `/api/projects/{id}/gates` | 跑 60 道质量门（O大纲14/C角色6/A美术8/S剧本10/T站位8/B分镜14，每条含编号 no/名称/定位 nodeId+field/修复建议 fix），结果写回各节点 `gateResults`；返回 `{results, passed, failed, allPassed}` |
| GET | `/api/projects/{id}/gates` | 同 POST（兼容只读调用，同样会写回 gateResults） |

### 报价与生成

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/projects/{id}/quote` | 报价单列表 |
| POST | `/api/projects/{id}/quote` | 出报价单并存入项目 `{onlyStale?}`；只算待生成节点（segment 按秒、voice 按字），`onlyStale=true` 只算 stale 受影响批；同幂等键的 pending 报价直接复用不堆重复单。`201`。批准前不花钱 |
| POST | `/api/projects/{id}/quote/{quoteId}/approve` | 批准报价并执行 `{providerId?, wait?}`，providerId 缺省按用途路由，未配置明确报错。每行建一个任务（`batchId="batch-{quoteId}"`）；返回 `{quote, tasks, alreadyExecuted}`。重复批准幂等不重复扣费；真实 provider 无 Key 在建任务前返回 `400 missing_key`，报价保持 pending |
| POST | `/api/projects/{id}/generate` | 单节点生成 `{nodeId, providerId?, kind?, prompt?, model?, params?, idempotencyKey?, wait?}`；kind 不传按节点类型推导（segment/video→video，voice→voice，image/character/scene/prop→image，其余→text）；prompt 不传由服务端按节点数据编译（分镜走双协议编译器）。同 idempotencyKey 重复调用返回已有任务（`200`，新建 `201`）不重复扣费 |

`Quote.status`：`pending` → `approved` → `executed`（全部任务成功时）/ `rejected`。

### 局部重生成（候选 → 对比 → 接受/回退）

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/api/nodes/{id}/regenerate` | 生成局部新版本**候选（不落库）** `{scope, instruction?, mode?, providerId?, model?, projectId?, confirmQuote?}`。`mode=direct` 同条件再出一版；`mode=instructed` 带一句话意见重写（缺 instruction 返回 `400 missing_instruction`，不传 mode 时有意见自动 instructed）。返回 `{requiresQuote, quote, candidate, scope, oldValue, projectId, nodeId}`，candidate 含 `oldValue/newValue/cost/baseRevision` 供左右对比。文本走真实 LLM 适配器（providerId 缺省按 text 用途路由；未配置/无 Key 明确报错 `route_not_configured`/`missing_key`，引导去供应商配置页）。**图片（scope=image）先报价**：未传 `confirmQuote:true` 只返回 `{requiresQuote:true, quote, candidate:null}` 不调用生图；确认后再调一次才出候选。嵌套别名 `POST /api/projects/{id}/nodes/{nodeId}/regenerate` 等价 |
| POST | `/api/nodes/{id}/regenerate/accept` | 接受候选 `{candidate}`：替换该局部字段、写版本历史、下游全部标 `stale`、对应确认门及之后回退待确认、费用入账（ledger charge）。返回 `{node, version, staleNodeIds, rolledBackGates, ledgerEntry, projectId}`。同一候选重复接受 `409 already_accepted` 不重复扣费；节点 revision 已变 `409 revision_conflict` 需重新生成候选。嵌套别名同上 |
| GET | `/api/nodes/{id}/versions?projectId=` | 版本历史 `{projectId, nodeId, revision, versions[]}`，每条含 scope/before/after/instruction/mode/providerId/model/cost/source |
| POST | `/api/nodes/{id}/versions/rollback` | 回退 `{versionId, projectId?}`：恢复到该版本 `before` 的值，追加一条 `source:"rollback"` 版本，下游标 stale、确认门回退，不收费 |

`scope` 局部范围：大纲五件套 `outline.adaptation` / `outline.characters` / `outline.shuangdian`（爽点表）/ `outline.episodeSynopsis` / `outline.assetList`；`hook` 钩子、`suspense` 悬念；`character`/`setting`/`profile` 角色场景道具设定；`beat`/`beats` 节拍流、`dialogue` 台词、`shot`/`shots` 分镜切，带索引只改一项：`beat.1` / `dialogue.0` / `shot.2`；`image` 资产图（角色锚点/场景空镜/道具白底图，接受时角色 `anchorVersion` +1）；其它 `data` 内已存在的点路径也可。未知 scope `400 invalid_scope`。节点 id 跨项目重名时传 `projectId`，否则 `409 ambiguous_node`。

确认门回退映射：大纲/钩子/悬念 → `skeleton` 起；资产/图片 → `anchor` 起；剧本/站位/分镜 → `quote` 起；其余 → `final-review`。费用：文本按 token 示意价、图片按张示意价，**accept 时才入账**，丢弃候选不收费。

### 任务

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/projects/{id}/tasks?batchId=&status=` | 项目任务列表，可按 batchId / status 过滤（断线重连后轮询恢复进度） |
| POST | `/api/projects/{id}/tasks/retry-failed` | 只续跑失败段 `{batchId?, wait?}`；succeeded 任务不动、不重复扣费；返回被续跑的任务数组 |
| GET | `/api/tasks/{id}` | 任务详情 |
| POST | `/api/tasks/{id}/cancel` | 取消：queued 直接取消；running 标记取消，适配器返回后迟到结果被丢弃（不写 take、不入账）；终态调用幂等返回现状 |
| POST | `/api/tasks/{id}/retry` | 重试失败任务 `{wait?}`；非 failed 状态返回 `409 invalid_state` |

### take 与账本

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/projects/{id}/nodes/{nodeId}/takes` | `{takes, activeTakeIndex}`；take 是不可变快照（model/providerId/prompt/params/inputFingerprint/output/cost） |
| POST | `/api/projects/{id}/nodes/{nodeId}/takes/{takeId}/activate` | 把指定 take 设为当前启用版本；返回 `{nodeId, activeTakeIndex, take}` |
| GET | `/api/projects/{id}/ledger` | `{entries, totalSpent, budget, remaining}`，entries 为逐笔账（kind: estimate/charge/refund，金额单位元） |

### 供应商配置

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/providers` | 供应商列表（内置目录 + 已配置 + 适配器注册表合并，全部脱敏 `hasKey`，附适配器默认 `model`） |
| PUT | `/api/providers` | 保存配置：单条 `{id, apiKey?, clearKey?, baseUrl?, model?, purposes?, enabled?, name?, channel?, group?, script?}` 或批量 `{providers:[...]}`（也接受 `{items:[...]}` / 顶层数组）。返回 `{provider, providers}`。POST 同 PUT |
| GET | `/api/providers/{id}` | 单个供应商（脱敏） |
| DELETE | `/api/providers/{id}` | 删除供应商配置（含服务端保存的 Key）；内置目录条目删除后仍以未配置状态列出。返回 `{deleted, id}` |

### 导出

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/projects/{id}/export` | 项目包 JSON 下载：`{kind:"infinite-canvas-drama/project", version:1, exportedAt, project}`（脱敏不含 Key），可用 import 导入 |
| GET | `/api/projects/{id}/export/srt` | SRT 字幕下载（由配音节点台词生成） |

## 响应示例

健康检查：

```json
GET /api/health
{ "data": { "status": "ok", "time": "2026-12-28T08:00:00.000Z",
            "projects": 1, "tasks": { "succeeded": 4 } } }
```

出报价单：

```json
POST /api/projects/demo-dukou/quote   { "onlyStale": false }
{ "data": {
  "id": "quote-abc123", "idempotencyKey": "1a2b3c4d",
  "createdAt": "2026-12-28T08:01:00.000Z", "status": "pending", "budget": 60,
  "lines": [
    { "nodeId": "segment-9", "title": "分镜段 1（12s）", "kind": "video",
      "model": "video（按用途路由）", "spec": "12s · 9:16",
      "unitPrice": 0.25, "quantity": 12, "subtotal": 3 }
  ],
  "total": 3 } }
```

批准生成（异步，之后轮询任务）：

```json
POST /api/projects/demo-dukou/quote/quote-abc123/approve
{ "wait": false }
{ "data": {
  "quote": { "id": "quote-abc123", "status": "approved", "...": "..." },
  "tasks": [ { "id": "task-xyz", "projectId": "demo-dukou", "nodeId": "segment-9",
               "quoteId": "quote-abc123", "batchId": "batch-quote-abc123",
               "kind": "video", "providerId": "<实例id>", "status": "queued",
               "attempts": 0, "idempotencyKey": "1a2b3c4d:segment-9",
               "costEstimate": 3, "createdAt": "...", "updatedAt": "..." } ],
  "alreadyExecuted": false } }
```

真实供应商无 Key（明确报错，不虚拟生成）：

```json
POST /api/projects/demo-dukou/quote/quote-abc123/approve  { "providerId": "seedance" }
HTTP 400
{ "error": { "code": "missing_key",
             "message": "seedance 未配置 API Key：请到供应商配置页填写 Key 并在用途路由中选中" } }
```

任务成功后（`GET /api/tasks/{id}`）：`status:"succeeded"`，
`result:{output, cost, model, prompt}`；同时服务端已在同一次落盘里给节点追加 take、
写 ledger charge、节点置 `completed`。

## 幂等说明

- **报价**：报价单 `idempotencyKey` 由行内容 + 项目 revision 指纹生成；
  同键 pending 报价复用，不堆重复单。
- **批准**：每行任务的幂等键为 `{quote.idempotencyKey}:{nodeId}`；
  重复批准返回已有任务（`alreadyExecuted:true` 或已有 tasks），
  succeeded 任务不重跑、不重复扣费；failed 段用 `retry-failed` 只续跑失败段。
- **单节点生成**：调用方传 `idempotencyKey` 时同键只建一个任务；
  不传则服务端生成随机键（每次调用都是新任务）。建议外部调用方始终传稳定键。
- **入账**：ledger charge 以任务幂等键去重；take 以 `params.taskId` 去重。
- **连线**：同 source/target/role 重复 POST 返回已有边。
- **取消**：对终态任务重复 cancel 幂等返回现状。

## 任务状态机

```
queued ──领取执行──▶ running ──适配器成功──▶ succeeded（写 take + ledger + 节点 completed）
  │                    │
  │                    ├──适配器失败──▶ failed（error:{code,message,retryable}，节点 error）
  │                    │                  │ retry / retry-failed
  │                    │                  └──▶ queued（attempts 在领取时 +1）
  ├──cancel──▶ cancelled
  └──running 时 cancel──▶ cancelled（迟到结果丢弃，不入账）

服务重启时 running ──▶ failed（error.code="interrupted", retryable=true）
```

- 只有 `queued` 任务可被领取执行，防并发重复执行；`attempts` 在领取时 +1。
- 失败按供应商错误分类记录 `error.code`（见下表「任务 error.code」），
  `retryable=true` 仅限 429 / 5xx / 网络 / 超时 / interrupted；
  审核拒绝、鉴权失败、参数错误、缺 Key 重试也不会成功，必须改配置或改内容。
- 报价全部任务 succeeded 后 `quote.status` 自动变 `executed`。

## 供应商配置说明

- **无虚拟生成**：不传 `providerId` 时按用途路由执行，路由未配置明确报错
  `route_not_configured`；显式传 `providerId`（实例或适配器 id）须已配置 Key。
  无 Key / 已禁用 / 未知适配器在建任务前明确报错
  （`missing_key` / `provider_disabled` / `invalid_request`）并引导去供应商配置页。
- **可用适配器 id**（`GET /api/providers` 以服务端注册表为准）：

  | id | 用途 | 默认模型 |
  |---|---|---|
  | `openai-text` | text | `gpt-4o-mini` |
  | `anthropic` | text | `claude-sonnet-4-5` |
  | `gemini-text` | text | `gemini-2.5-flash` |
  | `openai-image` | image | `gpt-image-1` |
  | `gemini-image` | image | `gemini-2.5-flash-image` |
  | `seedance` | video | `doubao-seedance-1-0-pro-250528` |
  | `minimax-h3` | video | `MiniMax-H3` |
  | `minimax-tts` | voice | `speech-02-hd` |
  | `openai-tts` | voice | `gpt-4o-mini-tts` |

  项目内置目录另有 `tts` 占位条目（无对应适配器，生成时传它会报 `invalid_request`，
  配音请用 `minimax-tts` / `openai-tts`）。
- **保存 Key**：`PUT /api/providers {id, apiKey, enabled:true}`；Key 只存服务端
  数据文件 `providerSecrets`，响应恒脱敏（`apiKey:""` + `hasKey`）。
  `apiKey` 传空字符串 = 保留已有 Key（改模型/开关不必重填）；
  `clearKey:true` 才清除。`baseUrl` 可填渠道网关地址（不填用官方默认）；
  `model` 覆盖适配器默认模型（生成时传的 `model` 优先级更高）。
- **未实测说明**：真实供应商适配器有请求构造 / 响应解析 / 错误分类的单元测试
  （假 fetch），但**尚未用真实 Key 实测**各家线上接口；报价单价为示意价
  （视频 ¥0.25/秒、配音 ¥0.003/字），适配器无可靠价目时按报价估算入账，
  与渠道实际账单可能有出入。接真实 Key 前请先小额试跑并核对回执。

## 环境变量

| 变量 | 说明 |
|---|---|
| `ICD_DATA_DIR` | 数据目录（`db.json` 所在处，含项目/任务/供应商 Key）。默认 `./data`。测试与多实例请各用独立目录 |
| `PORT` | Next.js 监听端口（`npm start` 默认 3000） |

## 错误码表

### HTTP 层 `{error:{code,message}}`

| HTTP | code | 含义 |
|---|---|---|
| 400 | `bad_request` | 参数缺失/不合法（如缺 nodeId、缺 edgeId、连线节点不存在、缺供应商 id） |
| 400 | `invalid_json` | 请求体不是合法 JSON |
| 400 | `invalid_node_type` | 未知节点 type |
| 400 | `invalid_role` | 未知连线 role |
| 400 | `invalid_gate` | 未知确认门 gateId |
| 400 | `invalid_package` | 导入项目包格式不正确 |
| 400 | `invalid_request` | 未知供应商适配器等请求不合法 |
| 400 | `missing_key` | 真实供应商未配置 API Key（不建任务、不扣费、不虚拟生成） |
| 400 | `provider_disabled` | 供应商已禁用 |
| 404 | `not_found` | 项目/集/节点/连线/take/任务/供应商不存在（message 点名哪类） |
| 409 | `conflict` | 集号已存在 / 节点 id 已存在 / 项目 id 已存在（导入与建项目时自动换新 id，不返回此错） |
| 409 | `invalid_state` | 状态不允许该操作（如重试非 failed 任务） |
| 400 | `invalid_scope` / `missing_instruction` / `missing_candidate` / `missing_version` | 局部重生成参数问题 |
| 409 | `already_accepted` / `revision_conflict` / `ambiguous_node` | 候选重复接受 / 节点已被改需重新生成 / 节点 id 跨项目重名需传 projectId |
| 500 | `internal` | 服务器内部错误（message 为异常信息） |

### 任务 `error.code`（任务 failed 时记录，非 HTTP 错误）

| code | retryable | 含义 |
|---|---|---|
| `missing_key` | 否 | 无 Key（通常在建任务前已被 HTTP 层拦截） |
| `auth` | 否 | 供应商鉴权失败（401/403） |
| `rate_limit` | 是 | 触发限流（429） |
| `moderation` | 否 | 内容审核拒绝 |
| `invalid_request` | 否 | 请求被供应商拒绝（其它 4xx）/ 未知适配器 |
| `provider_5xx` | 是 | 供应商服务错误（5xx） |
| `timeout` | 是 | 供应商超时 |
| `network` | 是 | 网络错误 |
| `interrupted` | 是 | 服务重启时任务正在执行 |
| `unknown` | 否 | 未分类错误 |

## 前端客户端

`lib/api-client.ts` 是类型化封装（全部端点方法 + `ApiError{code,message,status}`），
网络失败抛 `code:"network_error"`。页面据此明确报错；localStorage 只作离线缓存
（标注时间、只读），不静默回退造假数据。外部脚本可参考其方法签名调用本 API。

## 供应商配置中心与执行引擎

一个供应商配置一次（baseURL+Key）→ 自动拉模型归类勾选 → 每用途默认模型 →
用途路由选「供应商+模型」+ 阶段执行。旧版按用途拆的实例同 baseURL+Key 自动合并。手把手接入见
[`docs/接入真实模型.md`](docs/接入真实模型.md)，配置页 `/providers`。

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/provider-templates` | 供应商模板 12 个（OpenAI/聚合、Anthropic、Gemini、SenseNova、Seedance、MiniMax、可灵、Vidu、万相、PixVerse、Runway、ElevenLabs）：各用途适配器、默认 baseUrl、已知模型、拿 Key 入口 |
| GET/POST | `/api/provider-instances` | 供应商列表（脱敏 hasKey，含 `models` 勾选清单/`defaultModels`）/ 新建供应商（配置一次）`{templateId,name?,apiKey?,baseUrl?,models?,defaultModels?,enabled?,concurrency?}` |
| GET/PUT/DELETE | `/api/provider-instances/{id}` | 详情/更新（apiKey 空=保留，clearKey=true 清除；`models`/`defaultModels` 保存勾选与默认）/删除（路由引用同步清理） |
| POST | `/api/provider-instances/test-draft` | 配置表单测试连通：`{templateId,baseUrl?,apiKey}` 真实请求 `/models` 不落盘，返回 `{ok,latencyMs,modelCount,models,message}`，失败 message 给明确原因 |
| POST | `/api/provider-instances/{id}/test` | 卡片测试连通：真实请求 `/models` 并同步模型清单（generate 类最小生成可能小额费用），返回成败/耗时/可用模型数/失败原因，结果写回 `lastTest` |
| GET/POST | `/api/provider-instances/{id}/models` | GET 已保存清单（归类+勾选+默认）；POST 真实拉取 `/models` 归类合并保存（保留已有勾选，新模型默认启用） |
| GET/PUT | `/api/routing` | 用途路由：每用途 `{primaryInstanceId,model,fallbacks:[{instanceId,model}],fallbackPolicy}` 选供应商+模型（模型须为该供应商已启用；审核/鉴权/缺 Key 永不切） |
| GET | `/api/usage?projectId=&instanceId=` | 用量聚合：按实例/模型/项目/用途的调用数、预估 vs 实际成本、token/字数 + 最近 50 条事件 |
| GET/PUT | `/api/prompt-templates` | 阶段提示词模板（shuohao 逻辑内置）查看/编辑，`template:null` 恢复默认 |
| GET/PUT | `/api/engine/queue` | 引擎配置（全局并发/默认超时/重试）与队列状态（运行/等待/按实例） |
| POST | `/api/projects/{id}/execute` | 阶段执行 `{stage}` 或全流程 `{pipeline:true,stages?}`。stage：outline/character/art/script/staging/storyboard（文本路由真实 LLM，未配置明确报错）/anchor（锚点+三视图+空景+白底）/video/voice（建任务走队列）/editor（ffmpeg 合成计划）/qc（质量门） |

生成类端点（`generate`/`approve`）不传 `providerId` 时按用途路由执行（默认未配置，
须先在供应商配置页配置供应商并选路由）；传 `providerId` 可为供应商实例 id 或旧适配器 id。任务新增字段：
`stage/routePurpose/instanceId/fallbackAttempts/usage`，结果含 `instanceId/costSource`
（provider=适配器回执价，estimated=按单价预估对账）。

## 开场站位与来源标注

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/projects/{id}/staging` | 读站位：认图物件（4–20，含俯视 plan 坐标/可坐/框）、placements（在不在场/物件/侧别/坐标/坐站/朝向/进场方向）、extras 群演、程序生成走位句、readFrom（image 实认/prompt 草稿） |
| PUT | `/api/projects/{id}/staging` | 保存拖拽站位 `{placements, extras?}`：服务端重算走位句（方位按场景东南西北），下游分镜标过期，返回 `{nodeId, staging, staleNodeIds}` |
| POST | `/api/projects/{id}/staging/recognize` | 认图 `{imageUrl, providerId?, model?}`：真实多模态（text 用途路由或指定实例）须传 imageUrl，未配置明确报错不推算草稿，模型只认图里真有的物件，件数/重名校验不过拒绝落库 |

来源标注挂在节点 `data.sourceTags[]`：`{field,label,kind:stated|inferred|default,evidence,value?}`。
stated 必须附原文逐字证据（质量门 C06 对账），inferred/default 如实标注；企划案与检查器
以徽标呈现、可筛选只看推断项、点击看证据。骨架模板初稿由服务端规范化时补默认标注。
