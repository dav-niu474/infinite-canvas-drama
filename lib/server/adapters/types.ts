/**
 * 服务端供应商适配器统一接口。
 * 注意与 lib/providers.ts 里前端 Mock 骨架的同名 ProviderAdapter 是两套：
 * 那边是 (Project, Node) 领域入参，这边是协议无关的 (kind, prompt) 入参，
 * 由路由层把节点编译成 prompt/references 后调用。集成时请别名导入避免混淆。
 */

export type AdapterKind = "text" | "image" | "video" | "voice";

export interface GenerateInput {
  kind: AdapterKind;
  prompt: string;
  /** 覆盖 config.model 与适配器默认模型 */
  model?: string;
  /** 协议专属参数透传（如 temperature、duration、voice、size）；保留字段以显式入参为准 */
  params?: Record<string, unknown>;
  /** 参考素材 URL（图片首帧/角色参考等）或 data URI，按协议映射 */
  references?: string[];
  /** 幂等键：透传给支持 Idempotency-Key 头的供应商，重试不重复计费/建任务 */
  idempotencyKey: string;
  signal?: AbortSignal;
}

export interface GenerateUsage {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  characters?: number;
  [key: string]: unknown;
}

export interface GenerateOutput {
  /** 资产 URL，或 data URI，或 data 描述（如 MiniMax TTS 的 hex 字节描述，原文在 raw） */
  output: string;
  /** 元。无可靠价目表时不编造，留空由报价层按单价估算 */
  costEstimate?: number;
  model: string;
  raw?: unknown;
  usage?: GenerateUsage;
}

/** 可注入的 fetch（单测 mock / 代理），签名与全局 fetch 兼容的子集 */
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface AdapterConfig {
  apiKey: string;
  /** 渠道网关地址；不填用各协议官方默认地址 */
  baseUrl?: string;
  /** 覆盖适配器默认模型（input.model 优先级更高） */
  model?: string;
  fetchFn?: FetchLike;
  /** 单次 HTTP 请求超时，默认 60s */
  timeoutMs?: number;
  /** 可重试错误的重试次数（不含首次），默认 2 */
  maxRetries?: number;
  /** 指数退避基数毫秒，默认 500（500 → 1000 → 2000…） */
  retryBaseMs?: number;
  /** 视频轮询间隔毫秒，默认 5000 */
  pollIntervalMs?: number;
  /** 视频轮询总超时毫秒，默认 10 分钟 */
  pollTimeoutMs?: number;
  /** 可注入 sleep（单测免等待） */
  sleepFn?: (ms: number) => Promise<void>;
}

export interface ProviderAdapter {
  id: string;
  kinds: AdapterKind[];
  defaultModel: string;
  generate(input: GenerateInput, config: AdapterConfig): Promise<GenerateOutput>;
}

/** buildXxxRequest 纯函数的产物：可直接断言 URL/头/body，也可交给 fetchWithRetry */
export interface BuiltRequest {
  url: string;
  method: "GET" | "POST";
  headers: Record<string, string>;
  body?: string;
}
