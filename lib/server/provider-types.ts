/** 供应商配置中心类型：五层 = 渠道(模板/实例) → 分组 → Key → 用途 → 调用脚本 */
import type { Purpose } from "./catalog";

export interface ProviderInstance {
  id: string;
  templateId: string;
  adapterId: string;
  name: string;
  /** 渠道名（官方直连/聚合网关/自建网关…） */
  channel: string;
  /** 分组（同一渠道下按 Key/额度分组，如 main/backup/cheap） */
  group: string;
  /** Key 只存服务端 db.json，任何响应脱敏为 hasKey */
  apiKey: string;
  baseUrl?: string;
  /** 默认模型（用途路由可再覆盖） */
  model?: string;
  purposes: Purpose[];
  /** 调用脚本标识 builtin:<adapterId> 或自定义脚本描述（预留扩展） */
  script: string;
  enabled: boolean;
  /** 单价覆盖 CNY（口径同模板 unit），缺省用模板示意价 */
  unitPriceOverride?: number;
  /** 并发上限（队列按实例限流），默认 2 */
  concurrency: number;
  /** 每分钟请求上限，0=不限 */
  ratePerMinute: number;
  timeoutMs?: number;
  maxRetries?: number;
  createdAt: string;
  updatedAt: string;
  lastTest?: { at: string; ok: boolean; message: string; latencyMs?: number };
}

export type SanitizedInstance = Omit<ProviderInstance, "apiKey"> & { hasKey: boolean };

export type FallbackPolicy = "never" | "on_retryable" | "on_any_except_moderation_auth";

export interface PurposeRoute {
  purpose: Purpose;
  /** 主供应商实例 id；null=未配置（执行时明确报错，不静默 Mock） */
  primaryInstanceId: string | null;
  model?: string;
  fallbackInstanceIds: string[];
  fallbackPolicy: FallbackPolicy;
}

export type RoutingConfig = Record<Purpose, PurposeRoute>;

export interface UsageEvent {
  id: string;
  at: string;
  projectId?: string;
  nodeId?: string;
  taskId?: string;
  stage?: string;
  purpose: Purpose;
  instanceId: string;
  templateId?: string;
  adapterId: string;
  model: string;
  status: "succeeded" | "failed";
  /** 预估成本 CNY（报价/单价口径） */
  costEstimate: number;
  /** 实际成本 CNY（适配器回执价目优先，无回执时=预估并标 estimated） */
  costActual: number;
  costSource: "provider" | "estimated";
  inputTokens?: number;
  outputTokens?: number;
  characters?: number;
  quantity?: number;
  errorCode?: string;
  /** 备用切换记录：从哪个实例切过来、为什么（不静默降档） */
  fallbackFrom?: string;
  fallbackReason?: string;
}

export interface EngineConfig {
  globalConcurrency: number;
  defaultTimeoutMs: number;
  defaultMaxRetries: number;
}

export const DEFAULT_ENGINE_CONFIG: EngineConfig = {
  globalConcurrency: 4, defaultTimeoutMs: 120_000, defaultMaxRetries: 2,
};

export function defaultRouting(): RoutingConfig {
  const mk = (purpose: Purpose): PurposeRoute => ({
    purpose, primaryInstanceId: "mock", fallbackInstanceIds: [], fallbackPolicy: "never",
  });
  return { text: mk("text"), image: mk("image"), video: mk("video"), voice: mk("voice") };
}
