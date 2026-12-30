import type {
  CanvasEdge, CanvasNode, ConfirmGate, Episode, GateResult, LedgerEntry,
  NodeType, NodeVersion, Project, ProviderConfig, Quote, RefRole, Take,
} from "./types";

/**
 * 前端类型化 API 客户端：封装全部 /api 端点。
 * - 成功响应统一 { data }，此处解包后返回 data；
 * - 失败响应统一 { error: { code, message } }，此处抛 ApiError(code/message/status)；
 * - 网络层失败（服务未启动/断网）抛 ApiError code="network_error", status=0，
 *   调用方必须明确提示用户，不得静默回退造假数据。
 * 类型只依赖 lib/types（客户端安全），不 import lib/server/*。
 */

export class ApiError extends Error {
  code: string;
  status: number;
  constructor(code: string, message: string, status = 0) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
  }
}

/* ---------------- 服务端响应类型（与 lib/server 形状对齐，客户端独立声明） ---------------- */

/** 脱敏供应商：apiKey 恒为 ""，hasKey 表示服务端是否已保存 Key */
export type SanitizedProvider = ProviderConfig & {
  hasKey: boolean;
  baseUrl?: string;
  model?: string;
};
export type SanitizedProject = Omit<Project, "providers"> & { providers: SanitizedProvider[] };

export interface HealthInfo {
  status: string;
  time: string;
  projects: number;
  tasks: Record<string, number>;
}

export type TaskStatus = "queued" | "running" | "succeeded" | "failed" | "cancelled";
export type TaskKind = "text" | "image" | "video" | "voice";
export const TERMINAL_TASK_STATUSES: TaskStatus[] = ["succeeded", "failed", "cancelled"];

export interface Task {
  id: string;
  projectId: string;
  nodeId?: string;
  quoteId?: string;
  batchId?: string;
  kind: TaskKind;
  providerId: string;
  status: TaskStatus;
  attempts: number;
  idempotencyKey: string;
  prompt?: string;
  params?: Record<string, unknown>;
  references?: string[];
  model?: string;
  costEstimate?: number;
  cancelRequested?: boolean;
  error?: { code: string; message: string; retryable: boolean };
  result?: { output: string; cost: number; model: string; prompt: string };
  createdAt: string;
  updatedAt: string;
}

export interface StagingResponse {
  nodeId: string;
  staging: import("./staging").StagingData;
  staleNodeIds?: string[];
  model?: string;
  note?: string;
}

export interface GatesResponse {
  results: GateResult[];
  passed: number;
  failed: number;
  allPassed: boolean;
}

export interface LedgerResponse {
  entries: LedgerEntry[];
  totalSpent: number;
  budget: number;
  remaining: number;
}

export type AssetNode = CanvasNode & {
  version: number;
  anchor: string | null;
  variants: unknown[];
  takeCount: number;
  activeTake: Take | null;
  downstreamCount: number;
};

export interface ApproveQuoteResult {
  quote: Quote;
  tasks: Task[];
  alreadyExecuted: boolean;
}

export interface TakesResponse {
  takes: Take[];
  activeTakeIndex: number;
}

export interface ActivateTakeResult {
  nodeId: string;
  activeTakeIndex: number;
  take: Take;
}

export interface RegenCandidate {
  id: string; projectId: string; nodeId: string; scope: string;
  path: (string | number)[]; oldValue: unknown; newValue: unknown;
  instruction?: string; mode: "direct" | "instructed";
  providerId: string; model: string; cost: number; baseRevision: number; createdAt: string;
}
export interface RegenResult {
  requiresQuote: boolean;
  quote: { kind: "image"; model: string; spec: string; unitPrice: number; quantity: number; total: number; currency: "CNY" } | null;
  candidate: RegenCandidate | null; scope: string; oldValue: unknown; projectId: string; nodeId: string;
}
export interface RegenAcceptResult {
  node: CanvasNode; version: NodeVersion; staleNodeIds: string[];
  rolledBackGates: string[]; ledgerEntry: LedgerEntry | null; projectId: string;
}
export interface VersionsResponse { projectId: string; nodeId: string; revision: number; versions: NodeVersion[] }

export interface DeleteResult {
  deleted: boolean;
  id: string;
}

export interface SaveProvidersResult {
  provider: SanitizedProvider | null;
  providers: SanitizedProvider[];
}

export type EpisodeWithNodes = Episode & { nodes: CanvasNode[] };


/* ---------------- 供应商配置中心 / 执行引擎 ---------------- */
export type Purpose = "text" | "image" | "video" | "voice";
export interface ProviderModel {
  id: string; label?: string; purposes: Purpose[]; enabled: boolean;
  source: "remote" | "template" | "manual";
  unitPrice?: number; unit?: string; note?: string;
}
export interface ProviderTemplate {
  id: string; name: string; adapterId: string;
  adapters: Partial<Record<Purpose, string>>;
  channel: string; purposes: Purpose[];
  defaultBaseUrl: string;
  keyUrl: string; keyHint: string; script: string; testMode: "models" | "generate"; note?: string;
}
export interface ProviderInstance {
  id: string; templateId: string; adapterId: string; name: string; channel: string; group: string;
  hasKey: boolean; baseUrl?: string; model?: string;
  models: ProviderModel[]; defaultModels: Partial<Record<Purpose, string>>;
  purposes: Purpose[]; script: string;
  enabled: boolean; unitPriceOverride?: number; concurrency: number; ratePerMinute: number;
  timeoutMs?: number; maxRetries?: number; createdAt: string; updatedAt: string;
  lastTest?: { at: string; ok: boolean; message: string; latencyMs?: number; modelCount?: number };
  lastModelsSyncAt?: string;
}
export interface InstanceInput {
  id?: string; templateId: string; name?: string; channel?: string; group?: string;
  apiKey?: string; clearKey?: boolean; baseUrl?: string; model?: string;
  models?: ProviderModel[]; defaultModels?: Partial<Record<Purpose, string>>;
  purposes?: Purpose[]; script?: string; enabled?: boolean; unitPriceOverride?: number | null;
  concurrency?: number; ratePerMinute?: number; timeoutMs?: number; maxRetries?: number;
}
export interface RouteTarget { instanceId: string; model?: string }
export interface PurposeRoute {
  purpose: Purpose; primaryInstanceId: string | null; model?: string;
  fallbacks: RouteTarget[]; fallbackInstanceIds: string[];
  fallbackPolicy: "never" | "on_retryable" | "on_any_except_moderation_auth";
}
export type RoutingConfig = Record<Purpose, PurposeRoute>;
export interface TestResult { instanceId: string; ok: boolean; mode: string; message: string; latencyMs: number; modelCount?: number; models?: ProviderModel[] }
export interface UsageBucket { key: string; calls: number; succeeded: number; failed: number; costEstimate: number; costActual: number; inputTokens: number; outputTokens: number; characters: number }
export interface UsageReport {
  total: UsageBucket; byInstance: UsageBucket[]; byModel: UsageBucket[];
  byProject: UsageBucket[]; byPurpose: UsageBucket[];
  recent: Record<string, unknown>[];
}
export interface PromptTemplateInfo { stage: string; label: string; template: string; customized: boolean }
export interface StageResult {
  stage: string; label: string; status: "succeeded" | "failed" | "planned"; message: string;
  nodeIds: string[]; taskIds: string[]; costEstimate: number; costActual: number;
  instanceId?: string; model?: string; detail?: unknown;
}
export interface EngineInfo {
  config: { globalConcurrency: number; defaultTimeoutMs: number; defaultMaxRetries: number };
  queue: { globalConcurrency: number; running: number; waiting: number; perInstance: Record<string, unknown> };
}

/* ---------------- 请求入参类型 ---------------- */

export interface CreateProjectInput {
  title?: string;
  meta?: Partial<Project["meta"]>;
  novel?: Project["novel"];
  /** 传完整项目对象（含 nodes/edges）时按导入处理 */
  [key: string]: unknown;
}

export interface UpdateProjectInput {
  title?: string;
  meta?: Partial<Project["meta"]>;
  novel?: Partial<Project["novel"]>;
}

export interface CreateEpisodeInput {
  index?: number;
  title?: string;
  status?: Episode["status"];
  synopsis?: string;
  nodeIds?: string[];
  id?: string;
}

export interface UpdateEpisodeInput {
  title?: string;
  status?: Episode["status"];
  synopsis?: string;
  nodeIds?: string[];
}

export interface CreateNodeInput {
  type: NodeType;
  title?: string;
  data?: Record<string, unknown>;
  lane?: CanvasNode["lane"];
  position?: { x: number; y: number };
  episodeId?: string;
  id?: string;
  status?: CanvasNode["status"];
  model?: string;
  providerId?: string;
  /** 撤销恢复删除节点时原样带回 */
  staleReason?: string;
  takes?: CanvasNode["takes"];
  activeTakeIndex?: number;
  lastCost?: number;
  gateResults?: CanvasNode["gateResults"];
  versions?: CanvasNode["versions"];
  revision?: number;
}

export interface UpdateNodeInput {
  /** 默认与现有 data 合并；replaceData=true 时整体替换 */
  data?: Record<string, unknown>;
  replaceData?: boolean;
  title?: string;
  status?: CanvasNode["status"];
  position?: { x: number; y: number };
  lane?: CanvasNode["lane"];
  model?: string;
  providerId?: string;
}

export interface CreateEdgeInput {
  source: string;
  target: string;
  role?: RefRole;
  payload?: Record<string, unknown>;
  id?: string;
}

export interface GenerateInput {
  nodeId: string;
  providerId?: string;
  kind?: TaskKind;
  prompt?: string;
  model?: string;
  params?: Record<string, unknown>;
  idempotencyKey?: string;
  /** true 时等任务跑完再返回；false（默认）立即返回 queued/running 任务，需轮询 */
  wait?: boolean;
}

export interface ProviderInput {
  id: string;
  /** 空字符串/不传 = 保留服务端已有 Key；clearKey=true 才清除 */
  apiKey?: string;
  clearKey?: boolean;
  baseUrl?: string;
  model?: string;
  purposes?: ProviderConfig["purposes"];
  enabled?: boolean;
  name?: string;
  channel?: string;
  group?: string;
  script?: string;
}

export interface PollOptions {
  intervalMs?: number;
  timeoutMs?: number;
  onUpdate?: (tasks: Task[]) => void;
}

/* ---------------- 客户端 ---------------- */

type FetchFn = typeof fetch;

export interface AuthUser {
  id: string; username: string; email: string | null; role: "admin" | "user";
  createdAt: string; avatarUrl: string | null; authProviders: string[];
}
export interface MeInfo {
  user: AuthUser | null; allowRegister: boolean; hasUsers: boolean;
  /** 一键登录是否已配置（未配置时前端按钮禁用并提示） */
  oauth: { github: boolean; google: boolean };
}

export interface ApiClient {
  me(): Promise<MeInfo>;
  /** identifier 可为邮箱或用户名 */
  login(identifier: string, password: string): Promise<{ user: AuthUser }>;
  register(email: string, password: string, username?: string): Promise<{ user: AuthUser }>;
  logout(): Promise<{ loggedOut: boolean }>;
  listUsers(): Promise<AuthUser[]>;
  createUser(username: string, password: string, role?: "admin" | "user"): Promise<{ user: AuthUser }>;
  changePassword(currentPassword: string, newPassword: string): Promise<{ changed: boolean }>;
  health(): Promise<HealthInfo>;
  listProjects(): Promise<SanitizedProject[]>;
  createProject(input: CreateProjectInput | Project): Promise<SanitizedProject>;
  importProject(pkg: unknown): Promise<SanitizedProject>;
  getProject(id: string): Promise<SanitizedProject>;
  updateProject(id: string, input: UpdateProjectInput): Promise<SanitizedProject>;
  deleteProject(id: string): Promise<DeleteResult>;
  listEpisodes(projectId: string): Promise<Episode[]>;
  createEpisode(projectId: string, input?: CreateEpisodeInput): Promise<Episode>;
  getEpisode(projectId: string, epId: string): Promise<EpisodeWithNodes>;
  updateEpisode(projectId: string, epId: string, input: UpdateEpisodeInput): Promise<Episode>;
  listNodes(projectId: string): Promise<CanvasNode[]>;
  createNode(projectId: string, input: CreateNodeInput): Promise<CanvasNode>;
  getNode(projectId: string, nodeId: string): Promise<CanvasNode>;
  updateNode(projectId: string, nodeId: string, input: UpdateNodeInput): Promise<CanvasNode>;
  deleteNode(projectId: string, nodeId: string): Promise<DeleteResult>;
  listEdges(projectId: string): Promise<CanvasEdge[]>;
  createEdge(projectId: string, input: CreateEdgeInput): Promise<CanvasEdge>;
  deleteEdge(projectId: string, edgeId: string): Promise<DeleteResult>;
  listAssets(projectId: string): Promise<AssetNode[]>;
  /** 质量门：POST 跑一遍并把结果写回各节点 gateResults */
  runGates(projectId: string): Promise<GatesResponse>;
  getStaging(projectId: string): Promise<StagingResponse>;
  saveStaging(projectId: string, input: { placements: import("./staging").Placement[]; extras?: { count: number; where: string } }): Promise<StagingResponse>;
  recognizeStaging(projectId: string, input?: { imageUrl?: string; providerId?: string; model?: string }): Promise<StagingResponse>;
  listConfirmGates(projectId: string): Promise<ConfirmGate[]>;
  setConfirmGate(projectId: string, gateId: ConfirmGate["id"], approved: boolean): Promise<ConfirmGate[]>;
  listQuotes(projectId: string): Promise<Quote[]>;
  createQuote(projectId: string, input?: { onlyStale?: boolean }): Promise<Quote>;
  approveQuote(projectId: string, quoteId: string, input?: { providerId?: string; wait?: boolean }): Promise<ApproveQuoteResult>;
  generate(projectId: string, input: GenerateInput): Promise<Task>;
  getTask(taskId: string): Promise<Task>;
  cancelTask(taskId: string): Promise<Task>;
  retryTask(taskId: string, input?: { wait?: boolean }): Promise<Task>;
  listProjectTasks(projectId: string, filter?: { batchId?: string; status?: TaskStatus }): Promise<Task[]>;
  retryFailedTasks(projectId: string, input?: { batchId?: string; wait?: boolean }): Promise<Task[]>;
  listTakes(projectId: string, nodeId: string): Promise<TakesResponse>;
  activateTake(projectId: string, nodeId: string, takeId: string): Promise<ActivateTakeResult>;
  getLedger(projectId: string): Promise<LedgerResponse>;
  /** 局部重生成候选（不落库；图片未 confirmQuote 只回报价） */
  regenerateNode(nodeId: string, input: { scope: string; instruction?: string; mode?: "direct" | "instructed"; providerId?: string; model?: string; projectId?: string; confirmQuote?: boolean }): Promise<RegenResult>;
  acceptRegenerate(nodeId: string, candidate: RegenCandidate): Promise<RegenAcceptResult>;
  listNodeVersions(nodeId: string, projectId?: string): Promise<VersionsResponse>;
  rollbackNodeVersion(nodeId: string, versionId: string, projectId?: string): Promise<RegenAcceptResult>;
  listProviders(): Promise<SanitizedProvider[]>;
  saveProvider(input: ProviderInput): Promise<SaveProvidersResult>;
  saveProviders(inputs: ProviderInput[]): Promise<SaveProvidersResult>;
  getProvider(id: string): Promise<SanitizedProvider>;
  deleteProvider(id: string): Promise<DeleteResult>;
  listProviderTemplates(): Promise<ProviderTemplate[]>;
  listProviderInstances(): Promise<ProviderInstance[]>;
  createProviderInstance(input: InstanceInput): Promise<ProviderInstance>;
  updateProviderInstance(id: string, input: Partial<InstanceInput>): Promise<ProviderInstance>;
  deleteProviderInstance(id: string): Promise<DeleteResult>;
  testProviderInstance(id: string, input?: { skipGenerate?: boolean }): Promise<TestResult>;
  listInstanceModels(id: string): Promise<{ instanceId: string; models: ProviderModel[]; defaultModels: Partial<Record<Purpose, string>> }>;
  syncInstanceModels(id: string): Promise<{ instanceId: string; models: ProviderModel[]; defaultModels: Partial<Record<Purpose, string>>; instance: ProviderInstance }>;
  testDraftConnection(input: { templateId: string; baseUrl?: string; apiKey: string }): Promise<TestResult>;
  getRouting(): Promise<RoutingConfig>;
  setRouting(input: Partial<Record<Purpose, Partial<PurposeRoute>>>): Promise<RoutingConfig>;
  getUsage(filter?: { projectId?: string; instanceId?: string }): Promise<UsageReport>;
  listPromptTemplates(): Promise<PromptTemplateInfo[]>;
  setPromptTemplate(stage: string, template: string | null): Promise<PromptTemplateInfo[]>;
  getEngine(): Promise<EngineInfo>;
  setEngine(input: Partial<EngineInfo["config"]>): Promise<EngineInfo>;
  executeStage(projectId: string, stage: string, input?: { episodeIndex?: number; wait?: boolean }): Promise<StageResult>;
  executePipeline(projectId: string, input?: { episodeIndex?: number; stages?: string[] }): Promise<StageResult[]>;
  /** 项目包 JSON 文本（脱敏，可再 importProject） */
  exportProject(projectId: string): Promise<string>;
  /** SRT 字幕文本 */
  exportSrt(projectId: string): Promise<string>;
  /** 轮询单个任务直到终态（succeeded/failed/cancelled）或超时抛 ApiError(poll_timeout) */
  waitForTask(taskId: string, opts?: PollOptions): Promise<Task>;
  /** 轮询项目任务（可按 batchId / taskIds 过滤）直到全部终态 */
  waitForProjectTasks(
    projectId: string,
    filter?: { batchId?: string; taskIds?: string[] },
    opts?: PollOptions,
  ): Promise<Task[]>;
}

export function createApiClient(baseUrl = "", fetchFn: FetchFn = (...a) => fetch(...a)): ApiClient {
  const enc = encodeURIComponent;

  async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await fetchFn(`${baseUrl}${path}`, {
        method,
        headers: body === undefined ? undefined : { "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
        cache: "no-store",
      });
    } catch (e) {
      throw new ApiError(
        "network_error",
        `无法连接服务接口 ${method} ${path}：${e instanceof Error ? e.message : String(e)}（请确认服务已启动）`,
        0,
      );
    }
    const text = await res.text().catch(() => "");
    let parsed: unknown = null;
    if (text) {
      try { parsed = JSON.parse(text); } catch { /* 非 JSON 响应按错误处理 */ }
    }
    if (!res.ok) {
      // 会话过期/未登录：跳登录页（auth 端点本身除外，避免登录页死循环）
      if (res.status === 401 && typeof window !== "undefined" && !path.startsWith("/api/auth/")) {
        window.location.href = `/login?next=${encodeURIComponent(window.location.pathname)}`;
      }
      const err = (parsed as { error?: { code?: string; message?: string } } | null)?.error;
      throw new ApiError(
        err?.code ?? `http_${res.status}`,
        err?.message ?? `接口 ${method} ${path} 返回 HTTP ${res.status}${text ? `：${text.slice(0, 200)}` : ""}`,
        res.status,
      );
    }
    if (parsed && typeof parsed === "object" && "data" in parsed) {
      return (parsed as { data: T }).data;
    }
    return parsed as T;
  }

  /** 下载类端点（export / srt）返回裸文本，不走 {data} 包装；错误仍是 {error} */
  async function requestText(path: string): Promise<string> {
    let res: Response;
    try {
      res = await fetchFn(`${baseUrl}${path}`, { cache: "no-store" });
    } catch (e) {
      throw new ApiError("network_error", `无法连接服务接口 GET ${path}：${e instanceof Error ? e.message : String(e)}`, 0);
    }
    const text = await res.text().catch(() => "");
    if (!res.ok) {
      let code = `http_${res.status}`;
      let message = `接口 GET ${path} 返回 HTTP ${res.status}`;
      try {
        const err = (JSON.parse(text) as { error?: { code?: string; message?: string } }).error;
        if (err?.code) code = err.code;
        if (err?.message) message = err.message;
      } catch { /* 保持默认 */ }
      throw new ApiError(code, message, res.status);
    }
    return text;
  }

  const client: ApiClient = {
    health: () => request("GET", "/api/health"),
    me: () => request("GET", "/api/auth/me"),
    login: (identifier, password) => request("POST", "/api/auth/login", { identifier, password }),
    register: (email, password, username) =>
      request("POST", "/api/auth/register", { email, password, ...(username ? { username } : {}) }),
    logout: () => request("POST", "/api/auth/logout"),
    listUsers: () => request("GET", "/api/auth/users"),
    createUser: (username, password, role) => request("POST", "/api/auth/users", { username, password, role }),
    changePassword: (currentPassword, newPassword) =>
      request("POST", "/api/auth/change-password", { currentPassword, newPassword }),
    listProjects: () => request("GET", "/api/projects"),
    createProject: (input) => request("POST", "/api/projects", input),
    importProject: (pkg) => request("POST", "/api/projects/import", pkg),
    getProject: (id) => request("GET", `/api/projects/${enc(id)}`),
    updateProject: (id, input) => request("PATCH", `/api/projects/${enc(id)}`, input),
    deleteProject: (id) => request("DELETE", `/api/projects/${enc(id)}`),

    listEpisodes: (pid) => request("GET", `/api/projects/${enc(pid)}/episodes`),
    createEpisode: (pid, input = {}) => request("POST", `/api/projects/${enc(pid)}/episodes`, input),
    getEpisode: (pid, epId) => request("GET", `/api/projects/${enc(pid)}/episodes/${enc(epId)}`),
    updateEpisode: (pid, epId, input) => request("PATCH", `/api/projects/${enc(pid)}/episodes/${enc(epId)}`, input),

    listNodes: (pid) => request("GET", `/api/projects/${enc(pid)}/nodes`),
    createNode: (pid, input) => request("POST", `/api/projects/${enc(pid)}/nodes`, input),
    getNode: (pid, nodeId) => request("GET", `/api/projects/${enc(pid)}/nodes/${enc(nodeId)}`),
    updateNode: (pid, nodeId, input) => request("PATCH", `/api/projects/${enc(pid)}/nodes/${enc(nodeId)}`, input),
    deleteNode: (pid, nodeId) => request("DELETE", `/api/projects/${enc(pid)}/nodes/${enc(nodeId)}`),

    listEdges: (pid) => request("GET", `/api/projects/${enc(pid)}/edges`),
    createEdge: (pid, input) => request("POST", `/api/projects/${enc(pid)}/edges`, input),
    deleteEdge: (pid, edgeId) => request("DELETE", `/api/projects/${enc(pid)}/edges?edgeId=${enc(edgeId)}`),

    listAssets: (pid) => request("GET", `/api/projects/${enc(pid)}/assets`),
    runGates: (pid) => request("POST", `/api/projects/${enc(pid)}/gates`, {}),
    getStaging: (pid) => request("GET", `/api/projects/${enc(pid)}/staging`),
    saveStaging: (pid, input) => request("PUT", `/api/projects/${enc(pid)}/staging`, input),
    recognizeStaging: (pid, input = {}) => request("POST", `/api/projects/${enc(pid)}/staging/recognize`, input),
    listConfirmGates: (pid) => request("GET", `/api/projects/${enc(pid)}/confirm-gates`),
    setConfirmGate: (pid, gateId, approved) =>
      request("POST", `/api/projects/${enc(pid)}/confirm-gates`, { gateId, approved }),

    listQuotes: (pid) => request("GET", `/api/projects/${enc(pid)}/quote`),
    createQuote: (pid, input = {}) => request("POST", `/api/projects/${enc(pid)}/quote`, input),
    approveQuote: (pid, quoteId, input = {}) =>
      request("POST", `/api/projects/${enc(pid)}/quote/${enc(quoteId)}/approve`, input),
    generate: (pid, input) => request("POST", `/api/projects/${enc(pid)}/generate`, input),

    getTask: (taskId) => request("GET", `/api/tasks/${enc(taskId)}`),
    cancelTask: (taskId) => request("POST", `/api/tasks/${enc(taskId)}/cancel`, {}),
    retryTask: (taskId, input = {}) => request("POST", `/api/tasks/${enc(taskId)}/retry`, input),
    listProjectTasks: (pid, filter = {}) => {
      const q = new URLSearchParams();
      if (filter.batchId) q.set("batchId", filter.batchId);
      if (filter.status) q.set("status", filter.status);
      const qs = q.toString();
      return request("GET", `/api/projects/${enc(pid)}/tasks${qs ? `?${qs}` : ""}`);
    },
    retryFailedTasks: (pid, input = {}) => request("POST", `/api/projects/${enc(pid)}/tasks/retry-failed`, input),

    listTakes: (pid, nodeId) => request("GET", `/api/projects/${enc(pid)}/nodes/${enc(nodeId)}/takes`),
    activateTake: (pid, nodeId, takeId) =>
      request("POST", `/api/projects/${enc(pid)}/nodes/${enc(nodeId)}/takes/${enc(takeId)}/activate`, {}),

    getLedger: (pid) => request("GET", `/api/projects/${enc(pid)}/ledger`),
    regenerateNode: (nodeId, input) => request("POST", `/api/nodes/${enc(nodeId)}/regenerate`, input),
    acceptRegenerate: (nodeId, candidate) => request("POST", `/api/nodes/${enc(nodeId)}/regenerate/accept`, { candidate }),
    listNodeVersions: (nodeId, projectId) =>
      request("GET", `/api/nodes/${enc(nodeId)}/versions${projectId ? `?projectId=${enc(projectId)}` : ""}`),
    rollbackNodeVersion: (nodeId, versionId, projectId) =>
      request("POST", `/api/nodes/${enc(nodeId)}/versions/rollback`, { versionId, projectId }),

    listProviders: () => request("GET", "/api/providers"),
    saveProvider: (input) => request("PUT", "/api/providers", input),
    saveProviders: (inputs) => request("PUT", "/api/providers", { providers: inputs }),
    getProvider: (id) => request("GET", `/api/providers/${enc(id)}`),
    deleteProvider: (id) => request("DELETE", `/api/providers/${enc(id)}`),
    listProviderTemplates: () => request("GET", "/api/provider-templates"),
    listProviderInstances: () => request("GET", "/api/provider-instances"),
    createProviderInstance: (input) => request("POST", "/api/provider-instances", input),
    updateProviderInstance: (id, input) => request("PUT", `/api/provider-instances/${enc(id)}`, input),
    deleteProviderInstance: (id) => request("DELETE", `/api/provider-instances/${enc(id)}`),
    testProviderInstance: (id, input = {}) => request("POST", `/api/provider-instances/${enc(id)}/test`, input),
    listInstanceModels: (id) => request("GET", `/api/provider-instances/${enc(id)}/models`),
    syncInstanceModels: (id) => request("POST", `/api/provider-instances/${enc(id)}/models`),
    testDraftConnection: (input) => request("POST", "/api/provider-instances/test-draft", input),
    getRouting: () => request("GET", "/api/routing"),
    setRouting: (input) => request("PUT", "/api/routing", input),
    getUsage: (filter = {}) => {
      const q = new URLSearchParams();
      if (filter.projectId) q.set("projectId", filter.projectId);
      if (filter.instanceId) q.set("instanceId", filter.instanceId);
      const qs = q.toString();
      return request("GET", `/api/usage${qs ? `?${qs}` : ""}`);
    },
    listPromptTemplates: () => request("GET", "/api/prompt-templates"),
    setPromptTemplate: (stage, template) => request("PUT", "/api/prompt-templates", { stage, template }),
    getEngine: () => request("GET", "/api/engine/queue"),
    setEngine: (input) => request("PUT", "/api/engine/queue", input),
    executeStage: (pid, stage, input = {}) => request("POST", `/api/projects/${enc(pid)}/execute`, { stage, ...input }),
    executePipeline: (pid, input = {}) => request("POST", `/api/projects/${enc(pid)}/execute`, { pipeline: true, ...input }),

    exportProject: (pid) => requestText(`/api/projects/${enc(pid)}/export`),
    exportSrt: (pid) => requestText(`/api/projects/${enc(pid)}/export/srt`),

    async waitForTask(taskId, opts = {}) {
      const tasks = await poll(
        async () => [await client.getTask(taskId)],
        opts,
      );
      return tasks[0];
    },

    async waitForProjectTasks(projectId, filter = {}, opts = {}) {
      return poll(async () => {
        const all = await client.listProjectTasks(projectId, { batchId: filter.batchId });
        return filter.taskIds?.length ? all.filter((t) => filter.taskIds!.includes(t.id)) : all;
      }, opts);
    },
  };

  async function poll(fetchTasks: () => Promise<Task[]>, opts: PollOptions): Promise<Task[]> {
    const intervalMs = opts.intervalMs ?? 800;
    const timeoutMs = opts.timeoutMs ?? 10 * 60 * 1000;
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const tasks = await fetchTasks();
      opts.onUpdate?.(tasks);
      if (tasks.every((t) => TERMINAL_TASK_STATUSES.includes(t.status))) return tasks;
      if (Date.now() >= deadline) {
        throw new ApiError(
          "poll_timeout",
          `任务轮询超时（${Math.round(timeoutMs / 1000)}s）：${tasks.filter((t) => !TERMINAL_TASK_STATUSES.includes(t.status)).length} 个任务未到终态，可稍后在任务列表查看或重试`,
          0,
        );
      }
      await new Promise((r) => setTimeout(r, intervalMs));
    }
  }

  return client;
}

/** 同源默认客户端（页面直接用） */
export const api = createApiClient();
