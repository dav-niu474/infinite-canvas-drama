/**
 * 供应商配置中心类型：一个供应商配置一次（baseURL + Key），
 * 模型自动拉取归类、勾选启用、每用途一个默认模型；路由选「供应商 + 模型」。
 */
import type { Purpose } from "./catalog";

/** 实例上的一个模型（拉取/模板/手动），enabled 由用户勾选 */
export interface ProviderModel {
  id: string;
  label?: string;
  purposes: Purpose[];
  enabled: boolean;
  source: "remote" | "template" | "manual";
  unitPrice?: number;
  unit?: string;
  note?: string;
}

export interface ProviderInstance {
  id: string;
  /** 供应商模板 id（合并后：sensenova/openai/gemini/minimax…） */
  templateId: string;
  /** 兼容旧字段：主适配器；执行时按用途从模板 adapters 解析 */
  adapterId: string;
  name: string;
  channel: string;
  group: string;
  /** Key 只存服务端，任何响应脱敏为 hasKey；一个 Key 供全部用途 */
  apiKey: string;
  baseUrl?: string;
  /** 兼容旧字段：默认文本模型（= defaultModels.text ?? 第一个启用模型） */
  model?: string;
  /** 全部模型清单（拉取后归类，用户勾选 enabled） */
  models: ProviderModel[];
  /** 每用途默认模型 id */
  defaultModels: Partial<Record<Purpose, string>>;
  /** 派生：有启用模型的用途 */
  purposes: Purpose[];
  script: string;
  enabled: boolean;
  unitPriceOverride?: number;
  concurrency: number;
  ratePerMinute: number;
  timeoutMs?: number;
  maxRetries?: number;
  createdAt: string;
  updatedAt: string;
  lastTest?: { at: string; ok: boolean; message: string; latencyMs?: number; modelCount?: number };
  lastModelsSyncAt?: string;
}

export type SanitizedInstance = Omit<ProviderInstance, "apiKey"> & { hasKey: boolean };

export type FallbackPolicy = "never" | "on_retryable" | "on_any_except_moderation_auth";

export interface RouteTarget {
  instanceId: string;
  model?: string;
}

export interface PurposeRoute {
  purpose: Purpose;
  /** 主供应商实例 id；null=未配置（执行时明确报错，引导去供应商配置页） */
  primaryInstanceId: string | null;
  /** 主供应商选用的模型（缺省用实例该用途默认模型） */
  model?: string;
  /** 备用链「供应商 + 模型」 */
  fallbacks: RouteTarget[];
  /** 兼容旧字段，与 fallbacks 同步 */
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
  costEstimate: number;
  costActual: number;
  costSource: "provider" | "estimated";
  inputTokens?: number;
  outputTokens?: number;
  characters?: number;
  quantity?: number;
  errorCode?: string;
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
    purpose, primaryInstanceId: null, fallbacks: [], fallbackInstanceIds: [], fallbackPolicy: "never",
  });
  return { text: mk("text"), image: mk("image"), video: mk("video"), voice: mk("voice") };
}
