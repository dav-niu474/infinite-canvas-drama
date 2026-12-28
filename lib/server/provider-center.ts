/**
 * 供应商配置中心：实例 CRUD（五层）+ 连通性测试 + 模型清单拉取 + 用途路由解析。
 * - 内置 mock 实例恒存在（id="mock"，显式选择才用，永不静默降档）。
 * - 旧版 providerSecrets（按 adapterId 存 Key）自动映射为同 id 实例，兼容既有配置。
 * - 路由解析：purpose → 主实例 + 备用链；备用切换策略可配，切换必记录（usage 事件）。
 */
import { uid } from "../types";
import { getAdapter } from "./adapters/index";
import type { FetchLike } from "./adapters/types";
import { PURPOSES, templateById, type Purpose } from "./catalog";
import { isProviderError, ProviderError } from "./errors";
import type {
  FallbackPolicy, ProviderInstance, PurposeRoute, RoutingConfig, SanitizedInstance,
} from "./provider-types";
import { readDb, updateDb, type Db } from "./store";

function codedError(code: string, message: string, status: number): Error {
  return Object.assign(new Error(message), { code, status });
}

export function mockInstance(): ProviderInstance {
  const now = new Date().toISOString();
  return {
    id: "mock", templateId: "mock", adapterId: "mock", name: "Mock 演示生成器",
    channel: "本地", group: "default", apiKey: "", purposes: [...PURPOSES],
    script: "builtin:mock", enabled: true, model: "mock-v1",
    concurrency: 8, ratePerMinute: 0, createdAt: now, updatedAt: now,
  };
}

/** 全部实例 = 内置 mock + 配置实例 + 旧 providerSecrets 映射（同 id 以新实例为准） */
export function allInstances(db: Db): ProviderInstance[] {
  const map = new Map<string, ProviderInstance>();
  map.set("mock", mockInstance());
  for (const [adapterId, secret] of Object.entries(db.providerSecrets)) {
    if (adapterId === "mock") continue;
    const tpl = templateById(adapterId);
    map.set(adapterId, {
      id: adapterId, templateId: tpl?.id ?? adapterId, adapterId,
      name: secret.name ?? tpl?.name ?? adapterId,
      channel: secret.channel ?? tpl?.channel ?? "", group: secret.group ?? "default",
      apiKey: secret.apiKey ?? "", baseUrl: secret.baseUrl ?? tpl?.defaultBaseUrl,
      model: secret.model ?? tpl?.models[0]?.id,
      purposes: secret.purposes ?? tpl?.purposes ?? [],
      script: secret.script ?? `builtin:${adapterId}`,
      enabled: secret.enabled ?? true, concurrency: 2, ratePerMinute: 0,
      createdAt: "", updatedAt: "",
    });
  }
  for (const inst of db.providerInstances) map.set(inst.id, inst);
  return [...map.values()];
}

export function sanitizeInstance(inst: ProviderInstance): SanitizedInstance {
  const { apiKey, ...rest } = inst;
  return { ...rest, hasKey: !!apiKey };
}

export async function listInstances(): Promise<SanitizedInstance[]> {
  const db = await readDb();
  return allInstances(db).map(sanitizeInstance);
}

export async function getInstanceRaw(id: string): Promise<ProviderInstance | null> {
  const db = await readDb();
  return allInstances(db).find((i) => i.id === id) ?? null;
}

export interface InstanceInput {
  id?: string; templateId: string; name?: string; channel?: string; group?: string;
  apiKey?: string; clearKey?: boolean; baseUrl?: string; model?: string;
  purposes?: Purpose[]; script?: string; enabled?: boolean;
  unitPriceOverride?: number | null; concurrency?: number; ratePerMinute?: number;
  timeoutMs?: number; maxRetries?: number;
}

export async function createInstance(input: InstanceInput): Promise<SanitizedInstance> {
  const tpl = templateById(input.templateId);
  if (!tpl) throw codedError("invalid_template", `未知供应商模板 ${input.templateId}`, 400);
  getAdapter(tpl.adapterId); // 校验适配器存在
  const now = new Date().toISOString();
  const inst: ProviderInstance = {
    id: input.id?.trim() || uid("prov"),
    templateId: tpl.id, adapterId: tpl.adapterId,
    name: input.name?.trim() || tpl.name,
    channel: input.channel ?? tpl.channel, group: input.group?.trim() || "default",
    apiKey: input.apiKey ?? "", baseUrl: input.baseUrl ?? tpl.defaultBaseUrl,
    model: input.model ?? tpl.models[0]?.id,
    purposes: input.purposes?.length ? input.purposes : [...tpl.purposes],
    script: input.script ?? tpl.script, enabled: input.enabled ?? true,
    unitPriceOverride: input.unitPriceOverride ?? undefined,
    concurrency: Math.max(1, input.concurrency ?? 2),
    ratePerMinute: Math.max(0, input.ratePerMinute ?? 0),
    timeoutMs: input.timeoutMs, maxRetries: input.maxRetries,
    createdAt: now, updatedAt: now,
  };
  if (inst.id === "mock") throw codedError("conflict", "mock 为内置实例，不可新建同名", 409);
  return updateDb((db) => {
    if (allInstances(db).some((i) => i.id === inst.id)) {
      throw codedError("conflict", `供应商实例 id 已存在：${inst.id}`, 409);
    }
    db.providerInstances.push(inst);
    return sanitizeInstance(inst);
  });
}

export async function updateInstance(id: string, input: Partial<InstanceInput>): Promise<SanitizedInstance> {
  return updateDb((db) => {
    const existing = allInstances(db).find((i) => i.id === id);
    if (!existing) throw codedError("not_found", "供应商实例不存在", 404);
    if (id === "mock") throw codedError("invalid_state", "内置 Mock 实例不可修改", 409);
    const idx = db.providerInstances.findIndex((i) => i.id === id);
    const base: ProviderInstance = idx >= 0 ? db.providerInstances[idx] : { ...existing };
    const next: ProviderInstance = {
      ...base,
      name: input.name ?? base.name, channel: input.channel ?? base.channel,
      group: input.group ?? base.group,
      apiKey: input.clearKey ? "" : (input.apiKey ? input.apiKey : base.apiKey),
      baseUrl: input.baseUrl !== undefined ? (input.baseUrl || undefined) : base.baseUrl,
      model: input.model !== undefined ? (input.model || undefined) : base.model,
      purposes: input.purposes?.length ? input.purposes : base.purposes,
      script: input.script ?? base.script,
      enabled: input.enabled !== undefined ? !!input.enabled : base.enabled,
      unitPriceOverride: input.unitPriceOverride === null ? undefined
        : (input.unitPriceOverride ?? base.unitPriceOverride),
      concurrency: input.concurrency !== undefined ? Math.max(1, input.concurrency) : base.concurrency,
      ratePerMinute: input.ratePerMinute !== undefined ? Math.max(0, input.ratePerMinute) : base.ratePerMinute,
      timeoutMs: input.timeoutMs ?? base.timeoutMs,
      maxRetries: input.maxRetries ?? base.maxRetries,
      updatedAt: new Date().toISOString(),
    };
    if (idx >= 0) db.providerInstances[idx] = next; else db.providerInstances.push(next);
    // 同步旧 providerSecrets（adapterId 同名时保持旧接口一致）
    if (db.providerSecrets[id] || id === next.adapterId) {
      db.providerSecrets[id] = {
        apiKey: next.apiKey, baseUrl: next.baseUrl, model: next.model, name: next.name,
        channel: next.channel, group: next.group, purposes: next.purposes,
        script: next.script, enabled: next.enabled,
      };
    }
    return sanitizeInstance(next);
  });
}

export async function deleteInstance(id: string): Promise<boolean> {
  if (id === "mock") throw codedError("invalid_state", "内置 Mock 实例不可删除", 409);
  return updateDb((db) => {
    const before = db.providerInstances.length;
    db.providerInstances = db.providerInstances.filter((i) => i.id !== id);
    const hadSecret = id in db.providerSecrets;
    if (hadSecret) delete db.providerSecrets[id];
    // 路由引用清理：主实例被删 → 置空（执行明确报错）；备用链移除
    for (const purpose of PURPOSES) {
      const r = db.routing[purpose];
      if (r.primaryInstanceId === id) r.primaryInstanceId = null;
      r.fallbackInstanceIds = r.fallbackInstanceIds.filter((x) => x !== id);
    }
    return db.providerInstances.length !== before || hadSecret;
  });
}

/* ---------------- 连通性测试 / 模型清单 ---------------- */

export interface TestResult {
  instanceId: string; ok: boolean; mode: "models" | "generate" | "skip";
  message: string; latencyMs: number; models?: string[];
}

function modelsUrl(inst: ProviderInstance): { url: string; headers: Record<string, string> } | null {
  const base = (inst.baseUrl ?? "").replace(/\/+$/, "");
  if (!base) return null;
  switch (inst.adapterId) {
    case "anthropic":
      return { url: `${base}/models`, headers: { "x-api-key": inst.apiKey, "anthropic-version": "2023-06-01" } };
    case "gemini-text": case "gemini-image":
      return { url: `${base}/models?key=${encodeURIComponent(inst.apiKey)}`, headers: {} };
    case "elevenlabs":
      return { url: `${base}/models`, headers: { "xi-api-key": inst.apiKey } };
    default:
      return { url: `${base}/models`, headers: { Authorization: `Bearer ${inst.apiKey}` } };
  }
}

export async function fetchRemoteModels(
  inst: ProviderInstance, fetchFn?: FetchLike,
): Promise<string[]> {
  const tpl = templateById(inst.templateId);
  if (inst.adapterId === "mock") return ["mock-v1"];
  const req = modelsUrl(inst);
  if (!req) return tpl?.models.map((m) => m.id) ?? [];
  const doFetch: FetchLike = fetchFn ?? ((i, init) => fetch(i, init));
  const res = await doFetch(req.url, { method: "GET", headers: req.headers });
  const text = await res.text().catch(() => "");
  if (!res.ok) {
    throw new ProviderError(res.status === 401 || res.status === 403 ? "auth" : "unknown",
      `拉取模型清单失败 HTTP ${res.status}：${text.slice(0, 200)}`, { providerId: inst.id, status: res.status });
  }
  try {
    const json = JSON.parse(text) as any;
    const list = json.data ?? json.models ?? [];
    const ids = (Array.isArray(list) ? list : [])
      .map((m: any) => String(m?.id ?? m?.name ?? "").replace(/^models\//, ""))
      .filter(Boolean);
    return ids.length ? ids : (tpl?.models.map((m) => m.id) ?? []);
  } catch {
    return tpl?.models.map((m) => m.id) ?? [];
  }
}

/**
 * 连通性测试：真实发最小请求验 Key。
 * - models 模式：GET 模型清单（不花生成费）；
 * - generate 模式：发最小生成（文本 1 句/视频 1 秒级参数由适配器决定，可能产生小额费用，界面明说）；
 * - Mock：跳过，直接 ok。
 * 结果写回实例 lastTest。
 */
export async function testInstance(
  id: string, opts: { fetchFn?: FetchLike; skipGenerate?: boolean } = {},
): Promise<TestResult> {
  const inst = await getInstanceRaw(id);
  if (!inst) throw codedError("not_found", "供应商实例不存在", 404);
  const tpl = templateById(inst.templateId);
  const mode = tpl?.testMode ?? "models";
  const started = Date.now();
  let result: TestResult;
  try {
    if (mode === "skip" || inst.adapterId === "mock") {
      result = { instanceId: id, ok: true, mode: "skip", message: "Mock 实例无需测试", latencyMs: 0 };
    } else if (!inst.apiKey) {
      result = { instanceId: id, ok: false, mode, message: "未配置 API Key", latencyMs: 0 };
    } else if (mode === "models" || opts.skipGenerate) {
      const models = await fetchRemoteModels(inst, opts.fetchFn);
      result = {
        instanceId: id, ok: true, mode: "models", latencyMs: Date.now() - started,
        message: `连通正常，模型清单 ${models.length} 个`, models: models.slice(0, 50),
      };
    } else {
      const adapter = getAdapter(inst.adapterId);
      const purpose = inst.purposes[0] ?? "text";
      const out = await adapter.generate(
        {
          kind: purpose, prompt: purpose === "voice" ? "测试" : "一只白猫坐在窗边，电影感",
          model: inst.model, params: { duration: 2 }, idempotencyKey: uid("test"),
        },
        { apiKey: inst.apiKey, baseUrl: inst.baseUrl, model: inst.model, fetchFn: opts.fetchFn, maxRetries: 0, timeoutMs: 60_000 },
      );
      result = {
        instanceId: id, ok: true, mode: "generate", latencyMs: Date.now() - started,
        message: `最小生成成功（模型 ${out.model}），Key 有效`,
      };
    }
  } catch (e) {
    result = {
      instanceId: id, ok: false, mode, latencyMs: Date.now() - started,
      message: isProviderError(e) ? `${e.code}: ${e.message}` : (e instanceof Error ? e.message : String(e)),
    };
  }
  await updateDb((db) => {
    const target = db.providerInstances.find((i) => i.id === id);
    if (target) target.lastTest = { at: new Date().toISOString(), ok: result.ok, message: result.message, latencyMs: result.latencyMs };
  }).catch(() => undefined);
  return result;
}

/* ---------------- 用途路由 ---------------- */

export async function getRouting(): Promise<RoutingConfig> {
  const db = await readDb();
  return structuredClone(db.routing);
}

export async function setRouting(input: Partial<Record<Purpose, Partial<PurposeRoute>>>): Promise<RoutingConfig> {
  return updateDb((db) => {
    const instances = allInstances(db);
    for (const purpose of PURPOSES) {
      const patch = input[purpose];
      if (!patch) continue;
      const route = db.routing[purpose];
      if (patch.primaryInstanceId !== undefined) {
        if (patch.primaryInstanceId !== null) {
          const inst = instances.find((i) => i.id === patch.primaryInstanceId);
          if (!inst) throw codedError("invalid_route", `用途 ${purpose} 主实例不存在：${patch.primaryInstanceId}`, 400);
          if (!inst.purposes.includes(purpose)) {
            throw codedError("invalid_route", `实例 ${inst.name} 不支持用途 ${purpose}（支持 ${inst.purposes.join("/")}）`, 400);
          }
        }
        route.primaryInstanceId = patch.primaryInstanceId;
      }
      if (patch.model !== undefined) route.model = patch.model || undefined;
      if (patch.fallbackInstanceIds !== undefined) {
        for (const fid of patch.fallbackInstanceIds) {
          const inst = instances.find((i) => i.id === fid);
          if (!inst) throw codedError("invalid_route", `用途 ${purpose} 备用实例不存在：${fid}`, 400);
          if (!inst.purposes.includes(purpose)) {
            throw codedError("invalid_route", `备用实例 ${inst.name} 不支持用途 ${purpose}`, 400);
          }
        }
        route.fallbackInstanceIds = [...patch.fallbackInstanceIds];
      }
      if (patch.fallbackPolicy !== undefined) route.fallbackPolicy = patch.fallbackPolicy;
    }
    return structuredClone(db.routing);
  });
}

export interface ResolvedRoute {
  route: PurposeRoute;
  /** 主 + 备用（按策略过滤在执行时判断），均为原始实例（含 Key，仅服务端） */
  chain: ProviderInstance[];
}

/** 解析用途路由；未配置/实例缺失/禁用/无 Key 明确报错，绝不静默 Mock */
export function resolveRoute(db: Db, purpose: Purpose): ResolvedRoute {
  const route = db.routing[purpose];
  const instances = allInstances(db);
  const byId = new Map(instances.map((i) => [i.id, i]));
  if (!route?.primaryInstanceId) {
    throw codedError("route_not_configured",
      `用途「${purpose}」未配置主供应商：请到供应商配置页选择，或显式选 Mock`, 400);
  }
  const ids = [route.primaryInstanceId, ...route.fallbackInstanceIds];
  const chain: ProviderInstance[] = [];
  for (const id of ids) {
    const inst = byId.get(id);
    if (!inst) throw codedError("invalid_route", `路由实例不存在：${id}`, 400);
    chain.push(inst);
  }
  assertInstanceReady(chain[0]);
  return { route, chain };
}

export function assertInstanceReady(inst: ProviderInstance): void {
  getAdapter(inst.adapterId);
  if (!inst.enabled) {
    throw codedError("provider_disabled", `供应商实例 ${inst.name} 已禁用，请先启用`, 400);
  }
  if (inst.adapterId !== "mock" && !inst.apiKey) {
    throw codedError("missing_key", `供应商实例 ${inst.name} 未配置 API Key，请在配置页填写`, 400);
  }
}

/** 是否允许因该错误切备用（审核/鉴权默认不切，避免换渠道绕审核） */
export function fallbackAllowed(policy: FallbackPolicy, errorCode: string, retryable: boolean): boolean {
  if (policy === "never") return false;
  if (errorCode === "moderation" || errorCode === "auth" || errorCode === "missing_key") return false;
  if (policy === "on_retryable") return retryable;
  return true; // on_any_except_moderation_auth
}
