/**
 * 供应商配置中心：一个供应商配置一次（baseURL + Key），自动拉模型、归类、勾选、
 * 每用途设默认模型；用途路由选「供应商 + 模型」+ 备用链。
 * - 无内置虚拟实例：未配置时执行明确报错，引导去配置页。
 * - 旧版按用途拆的实例同 baseURL+Key 自动合并（provider-migrate），旧 providerSecrets 映射兼容。
 * - 连通测试真实请求 /models（或最小生成），返回成功/失败、耗时、可用模型数与明确原因。
 */
import { uid } from "../types";
import { getAdapter } from "./adapters/index";
import type { FetchLike } from "./adapters/types";
import {
  PURPOSES, canonicalTemplateId, classifyModelPurposes, templateById,
  type ProviderTemplate, type Purpose,
} from "./catalog";
import { isProviderError, ProviderError } from "./errors";
import {
  adapterIdForPurpose, deriveInstanceFields, enabledModelsFor, modelForPurpose,
  normalizeInstance, seedModelsFromTemplate,
} from "./provider-migrate";
import type {
  FallbackPolicy, ProviderInstance, ProviderModel, PurposeRoute, RouteTarget,
  RoutingConfig, SanitizedInstance,
} from "./provider-types";
import { readDb, updateDb, type Db } from "./store";

export { adapterIdForPurpose, enabledModelsFor, modelForPurpose };

function codedError(code: string, message: string, status: number): Error {
  return Object.assign(new Error(message), { code, status });
}

/** 全部实例 = 配置实例 + 旧 providerSecrets 映射（同 id 以新实例为准；历史虚拟实例过滤） */
export function allInstances(db: Db): ProviderInstance[] {
  const map = new Map<string, ProviderInstance>();
  for (const [adapterId, secret] of Object.entries(db.providerSecrets)) {
    if (adapterId === "mock") continue;
    const tpl = templateById(adapterId);
    map.set(adapterId, normalizeInstance({
      id: adapterId, templateId: tpl?.id ?? adapterId, adapterId,
      name: secret.name ?? tpl?.name ?? adapterId,
      channel: secret.channel ?? tpl?.channel ?? "", group: secret.group ?? "default",
      apiKey: secret.apiKey ?? "", baseUrl: secret.baseUrl ?? tpl?.defaultBaseUrl,
      model: secret.model ?? tpl?.models[0]?.id,
      models: [], defaultModels: {},
      purposes: secret.purposes ?? tpl?.purposes ?? [],
      script: secret.script ?? `builtin:${adapterId}`,
      enabled: secret.enabled ?? true, concurrency: 2, ratePerMinute: 0,
      createdAt: "", updatedAt: "",
    }));
  }
  for (const inst of db.providerInstances) {
    if (inst.id !== "mock" && inst.adapterId !== "mock") map.set(inst.id, normalizeInstance(structuredClone(inst)));
  }
  return [...map.values()];
}

export function sanitizeInstance(inst: ProviderInstance): SanitizedInstance {
  const { apiKey, ...rest } = normalizeInstance(structuredClone(inst));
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
  apiKey?: string; clearKey?: boolean; baseUrl?: string;
  /** 兼容旧字段：默认文本模型 */
  model?: string;
  /** 模型勾选清单（id/purposes/enabled）；传了则整体替换并校验默认模型 */
  models?: ProviderModel[];
  defaultModels?: Partial<Record<Purpose, string>>;
  purposes?: Purpose[]; script?: string; enabled?: boolean;
  unitPriceOverride?: number | null; concurrency?: number; ratePerMinute?: number;
  timeoutMs?: number; maxRetries?: number;
}

function validateModels(models: ProviderModel[], tpl?: ProviderTemplate): ProviderModel[] {
  const seen = new Set<string>();
  const out: ProviderModel[] = [];
  for (const m of models) {
    const id = String(m?.id ?? "").trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const purposes = (Array.isArray(m.purposes) && m.purposes.length
      ? m.purposes.filter((p) => PURPOSES.includes(p))
      : classifyModelPurposes(id, tpl));
    out.push({
      id, label: m.label, purposes: purposes.length ? purposes : classifyModelPurposes(id, tpl),
      enabled: m.enabled !== false, source: m.source ?? "manual",
      unitPrice: m.unitPrice, unit: m.unit, note: m.note,
    });
  }
  return out;
}

export async function createInstance(input: InstanceInput): Promise<SanitizedInstance> {
  const tpl = templateById(input.templateId);
  if (!tpl) throw codedError("invalid_template", `未知供应商模板 ${input.templateId}`, 400);
  for (const adapterId of Object.values(tpl.adapters)) getAdapter(adapterId!);
  const now = new Date().toISOString();
  const inst: ProviderInstance = normalizeInstance({
    id: input.id?.trim() || uid("prov"),
    templateId: tpl.id, adapterId: tpl.adapterId,
    name: input.name?.trim() || tpl.name,
    channel: input.channel ?? tpl.channel, group: input.group?.trim() || "default",
    apiKey: input.apiKey ?? "", baseUrl: input.baseUrl ?? tpl.defaultBaseUrl,
    model: input.model,
    models: input.models?.length ? validateModels(input.models, tpl) : seedModelsFromTemplate(tpl),
    defaultModels: input.defaultModels ?? {},
    purposes: [], script: input.script ?? tpl.script, enabled: input.enabled ?? true,
    unitPriceOverride: input.unitPriceOverride ?? undefined,
    concurrency: Math.max(1, input.concurrency ?? 2),
    ratePerMinute: Math.max(0, input.ratePerMinute ?? 0),
    timeoutMs: input.timeoutMs, maxRetries: input.maxRetries,
    createdAt: now, updatedAt: now,
  });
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
    const idx = db.providerInstances.findIndex((i) => i.id === id);
    const base: ProviderInstance = normalizeInstance(structuredClone(
      idx >= 0 ? db.providerInstances[idx] : existing));
    const tpl = templateById(base.templateId);
    const next: ProviderInstance = {
      ...base,
      name: input.name ?? base.name, channel: input.channel ?? base.channel,
      group: input.group ?? base.group,
      apiKey: input.clearKey ? "" : (input.apiKey ? input.apiKey : base.apiKey),
      baseUrl: input.baseUrl !== undefined ? (input.baseUrl || undefined) : base.baseUrl,
      models: input.models !== undefined ? validateModels(input.models, tpl) : base.models,
      defaultModels: input.defaultModels !== undefined
        ? { ...base.defaultModels, ...input.defaultModels } : base.defaultModels,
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
    if (input.model !== undefined) {
      next.model = input.model || undefined;
      if (input.model) {
        for (const p of classifyModelPurposes(input.model, tpl)) next.defaultModels[p] = input.model;
      }
    }
    deriveInstanceFields(next);
    if (idx >= 0) db.providerInstances[idx] = next; else db.providerInstances.push(next);
    if (db.providerSecrets[id]) {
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
  return updateDb((db) => {
    const before = db.providerInstances.length;
    db.providerInstances = db.providerInstances.filter((i) => i.id !== id);
    const hadSecret = id in db.providerSecrets;
    if (hadSecret) delete db.providerSecrets[id];
    for (const purpose of PURPOSES) {
      const r = db.routing[purpose];
      if (r.primaryInstanceId === id) { r.primaryInstanceId = null; r.model = undefined; }
      r.fallbacks = (r.fallbacks ?? []).filter((f) => f.instanceId !== id);
      r.fallbackInstanceIds = r.fallbacks.map((f) => f.instanceId);
    }
    return db.providerInstances.length !== before || hadSecret;
  });
}

/* ---------------- 拉取模型 / 连通测试 ---------------- */

export interface TestResult {
  instanceId: string; ok: boolean; mode: "models" | "generate";
  message: string; latencyMs: number;
  /** 可用模型数（models 模式） */
  modelCount?: number;
  models?: ProviderModel[];
}

interface DraftConfig { templateId: string; baseUrl?: string; apiKey: string }

function modelsRequest(cfg: DraftConfig & { adapterId?: string }):
  { url: string; headers: Record<string, string> } | null {
  const tpl = templateById(cfg.templateId);
  const base = (cfg.baseUrl ?? tpl?.defaultBaseUrl ?? "").replace(/\/+$/, "");
  if (!base) return null;
  const tplId = tpl?.id ?? canonicalTemplateId(cfg.templateId);
  if (tplId === "anthropic") {
    return { url: `${base}/models`, headers: { "x-api-key": cfg.apiKey, "anthropic-version": "2023-06-01" } };
  }
  if (tplId === "gemini") {
    return { url: `${base}/models?key=${encodeURIComponent(cfg.apiKey)}`, headers: {} };
  }
  if (tplId === "elevenlabs") {
    return { url: `${base}/models`, headers: { "xi-api-key": cfg.apiKey } };
  }
  return { url: `${base}/models`, headers: { Authorization: `Bearer ${cfg.apiKey}` } };
}

function failureReason(status: number, body: string): string {
  const snippet = body.replace(/\s+/g, " ").slice(0, 160);
  if (status === 401 || status === 403) return `鉴权失败 HTTP ${status}：Key 无效或无权限${snippet ? `（${snippet}）` : ""}`;
  if (status === 404) return `接口不存在 HTTP 404：请核对 baseUrl 是否正确（是否需以 /v1 结尾）${snippet ? `（${snippet}）` : ""}`;
  if (status === 429) return `被限流 HTTP 429：稍后重试或检查额度${snippet ? `（${snippet}）` : ""}`;
  return `请求失败 HTTP ${status}${snippet ? `：${snippet}` : ""}`;
}

/** 真实请求 /models 拉清单并归类；无清单端点的供应商回退模板已知模型（标注 source） */
export async function fetchRemoteModels(
  inst: ProviderInstance, fetchFn?: FetchLike,
): Promise<ProviderModel[]> {
  const tpl = templateById(inst.templateId);
  const req = modelsRequest({ templateId: inst.templateId, baseUrl: inst.baseUrl, apiKey: inst.apiKey });
  if (!req || tpl?.testMode === "generate") {
    return tpl ? seedModelsFromTemplate(tpl) : inst.models;
  }
  const doFetch: FetchLike = fetchFn ?? ((i, init) => fetch(i, init));
  let res: Response;
  try {
    res = await doFetch(req.url, { method: "GET", headers: req.headers });
  } catch (e) {
    throw new ProviderError("network",
      `无法连接 ${req.url}：${e instanceof Error ? e.message : String(e)}（检查 baseUrl 与网络）`,
      { providerId: inst.id });
  }
  const text = await res.text().catch(() => "");
  if (!res.ok) {
    throw new ProviderError(res.status === 401 || res.status === 403 ? "auth" : "unknown",
      failureReason(res.status, text), { providerId: inst.id, status: res.status });
  }
  let ids: string[] = [];
  try {
    const json = JSON.parse(text) as any;
    const list = json.data ?? json.models ?? [];
    ids = (Array.isArray(list) ? list : [])
      .map((m: any) => String(m?.id ?? m?.name ?? "").replace(/^models\//, ""))
      .filter(Boolean);
  } catch { /* 非 JSON 按空清单处理 */ }
  if (!ids.length) return tpl ? seedModelsFromTemplate(tpl) : [];
  const known = new Map((tpl?.models ?? []).map((m) => [m.id, m]));
  return [...new Set(ids)].map((id) => {
    const k = known.get(id);
    return {
      id, label: k?.label, purposes: classifyModelPurposes(id, tpl),
      enabled: true, source: "remote" as const,
      unitPrice: k?.unitPrice, unit: k?.unit, note: k?.note,
    };
  });
}

/**
 * 拉取并保存模型清单：保留用户已有勾选，新模型默认启用，
 * 模板已知但清单未返回的模型保留（source=template，默认不启用以免误选不存在的模型）。
 */
export async function syncInstanceModels(
  id: string, opts: { fetchFn?: FetchLike } = {},
): Promise<SanitizedInstance> {
  const inst = await getInstanceRaw(id);
  if (!inst) throw codedError("not_found", "供应商实例不存在", 404);
  if (!inst.apiKey) throw codedError("missing_key", `供应商 ${inst.name} 未配置 API Key，无法拉取模型`, 400);
  const remote = await fetchRemoteModels(inst, opts.fetchFn);
  return updateDb((db) => {
    const target = db.providerInstances.find((i) => i.id === id);
    const base = normalizeInstance(structuredClone(target ?? inst));
    const prevEnabled = new Map(base.models.map((m) => [m.id, m.enabled]));
    const merged = new Map<string, ProviderModel>();
    for (const m of remote) {
      merged.set(m.id, { ...m, enabled: prevEnabled.get(m.id) ?? true });
    }
    for (const m of base.models) {
      if (!merged.has(m.id)) merged.set(m.id, { ...m, enabled: m.source === "manual" ? m.enabled : false });
    }
    base.models = [...merged.values()];
    base.lastModelsSyncAt = new Date().toISOString();
    base.updatedAt = base.lastModelsSyncAt;
    deriveInstanceFields(base);
    if (target) Object.assign(target, base); else db.providerInstances.push(base);
    return sanitizeInstance(base);
  });
}

async function probeModels(
  cfg: DraftConfig, fetchFn?: FetchLike,
): Promise<{ models: ProviderModel[]; latencyMs: number }> {
  const tpl = templateById(cfg.templateId);
  const fakeInst = {
    id: "draft", templateId: tpl?.id ?? cfg.templateId, adapterId: tpl?.adapterId ?? "",
    baseUrl: cfg.baseUrl ?? tpl?.defaultBaseUrl, apiKey: cfg.apiKey, models: [],
  } as unknown as ProviderInstance;
  const started = Date.now();
  const models = await fetchRemoteModels(fakeInst, fetchFn);
  return { models, latencyMs: Date.now() - started };
}

/**
 * 配置表单「测试连通」：用未保存的草稿（模板+baseUrl+Key）真实请求 /models，
 * 不落盘、不回显 Key。返回成功/失败、耗时、可用模型数与归类清单，失败给明确原因。
 */
export async function testDraftConnection(
  input: DraftConfig, opts: { fetchFn?: FetchLike } = {},
): Promise<TestResult> {
  const tpl = templateById(input.templateId);
  if (!tpl) throw codedError("invalid_template", `未知供应商模板 ${input.templateId}`, 400);
  if (!input.apiKey?.trim()) {
    return { instanceId: "draft", ok: false, mode: "models", message: "未填写 API Key", latencyMs: 0, modelCount: 0 };
  }
  const started = Date.now();
  try {
    if (tpl.testMode === "generate") {
      // 无 /models 清单的视频类供应商：只做轻量探活说明，不发付费生成
      return {
        instanceId: "draft", ok: true, mode: "generate", latencyMs: Date.now() - started,
        modelCount: tpl.models.length, models: seedModelsFromTemplate(tpl),
        message: `${tpl.name} 无模型清单接口，已按模板载入 ${tpl.models.length} 个已知模型；Key 有效性将在首次生成时验证（避免测试产生费用）`,
      };
    }
    const { models, latencyMs } = await probeModels(
      { templateId: tpl.id, baseUrl: input.baseUrl, apiKey: input.apiKey }, opts.fetchFn);
    const byPurpose = PURPOSES
      .map((p) => `${p} ${models.filter((m) => m.purposes.includes(p)).length}`)
      .filter((s) => !s.endsWith(" 0")).join(" · ");
    return {
      instanceId: "draft", ok: true, mode: "models", latencyMs,
      modelCount: models.length, models,
      message: `连通成功，可用模型 ${models.length} 个${byPurpose ? `（${byPurpose}）` : ""}`,
    };
  } catch (e) {
    return {
      instanceId: "draft", ok: false, mode: "models", latencyMs: Date.now() - started, modelCount: 0,
      message: isProviderError(e) ? e.message : (e instanceof Error ? e.message : String(e)),
    };
  }
}

/**
 * 已配置实例「测试连通」：真实请求 /models 并同步模型清单；
 * generate 类供应商发最小生成（可能小额费用）。结果写回 lastTest。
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
    if (!inst.apiKey) {
      result = { instanceId: id, ok: false, mode, message: "未配置 API Key", latencyMs: 0, modelCount: 0 };
    } else if (mode === "models" || opts.skipGenerate) {
      const synced = await syncInstanceModels(id, { fetchFn: opts.fetchFn });
      const models = synced.models;
      result = {
        instanceId: id, ok: true, mode: "models", latencyMs: Date.now() - started,
        modelCount: models.filter((m) => m.enabled).length, models,
        message: `连通成功，模型清单已同步：共 ${models.length} 个，启用 ${models.filter((m) => m.enabled).length} 个`,
      };
    } else {
      const purpose = inst.purposes[0] ?? tpl?.purposes[0] ?? "text";
      const adapter = getAdapter(adapterIdForPurpose(inst, purpose));
      const model = modelForPurpose(inst, purpose);
      const out = await adapter.generate(
        {
          kind: purpose, prompt: purpose === "voice" ? "测试" : "一只白猫坐在窗边，电影感",
          model, params: { duration: 2 }, idempotencyKey: uid("test"),
        },
        { apiKey: inst.apiKey, baseUrl: inst.baseUrl, model, fetchFn: opts.fetchFn, maxRetries: 0, timeoutMs: 60_000 },
      );
      result = {
        instanceId: id, ok: true, mode: "generate", latencyMs: Date.now() - started,
        modelCount: inst.models.filter((m) => m.enabled).length,
        message: `最小生成成功（模型 ${out.model}），Key 有效`,
      };
    }
  } catch (e) {
    result = {
      instanceId: id, ok: false, mode, latencyMs: Date.now() - started, modelCount: 0,
      message: isProviderError(e) ? e.message : (e instanceof Error ? e.message : String(e)),
    };
  }
  await updateDb((db) => {
    const target = db.providerInstances.find((i) => i.id === id);
    if (target) {
      target.lastTest = {
        at: new Date().toISOString(), ok: result.ok, message: result.message,
        latencyMs: result.latencyMs, modelCount: result.modelCount,
      };
    }
  }).catch(() => undefined);
  return result;
}

/* ---------------- 用途路由：选「供应商 + 模型」 ---------------- */

export async function getRouting(): Promise<RoutingConfig> {
  const db = await readDb();
  return structuredClone(db.routing);
}

function assertRouteTarget(
  instances: ProviderInstance[], purpose: Purpose, target: RouteTarget, label: string,
): ProviderInstance {
  const inst = instances.find((i) => i.id === target.instanceId);
  if (!inst) throw codedError("invalid_route", `用途 ${purpose} ${label}供应商不存在：${target.instanceId}`, 400);
  const usable = enabledModelsFor(inst, purpose);
  if (!usable.length) {
    throw codedError("invalid_route",
      `供应商 ${inst.name} 没有启用的${purpose}模型，请先拉取模型并勾选启用`, 400);
  }
  if (target.model && !usable.some((m) => m.id === target.model)) {
    throw codedError("invalid_route",
      `模型 ${target.model} 不在 ${inst.name} 已启用的${purpose}模型中（可用：${usable.map((m) => m.id).join("、")}）`, 400);
  }
  return inst;
}

export async function setRouting(
  input: Partial<Record<Purpose, Partial<PurposeRoute>>>,
): Promise<RoutingConfig> {
  return updateDb((db) => {
    const instances = allInstances(db);
    for (const purpose of PURPOSES) {
      const patch = input[purpose];
      if (!patch) continue;
      const route = db.routing[purpose];
      route.fallbacks = route.fallbacks ?? (route.fallbackInstanceIds ?? [])
        .map((instanceId) => ({ instanceId }));
      if (patch.primaryInstanceId !== undefined || patch.model !== undefined) {
        const primaryId = patch.primaryInstanceId !== undefined
          ? patch.primaryInstanceId : route.primaryInstanceId;
        const model = patch.model !== undefined ? (patch.model || undefined)
          : (patch.primaryInstanceId !== undefined && patch.primaryInstanceId !== route.primaryInstanceId
            ? undefined : route.model);
        if (primaryId !== null && primaryId !== undefined) {
          assertRouteTarget(instances, purpose, { instanceId: primaryId, model }, "主");
        }
        route.primaryInstanceId = primaryId ?? null;
        route.model = primaryId ? model : undefined;
      }
      const fallbackPatch = patch.fallbacks
        ?? (patch.fallbackInstanceIds !== undefined
          ? patch.fallbackInstanceIds.map((instanceId): RouteTarget => ({ instanceId })) : undefined);
      if (fallbackPatch !== undefined) {
        for (const f of fallbackPatch) assertRouteTarget(instances, purpose, f, "备用");
        route.fallbacks = fallbackPatch.map((f) => ({ instanceId: f.instanceId, model: f.model || undefined }));
        route.fallbackInstanceIds = route.fallbacks.map((f) => f.instanceId);
      }
      if (patch.fallbackPolicy !== undefined) route.fallbackPolicy = patch.fallbackPolicy;
    }
    return structuredClone(db.routing);
  });
}

export interface ResolvedTarget {
  instance: ProviderInstance;
  model?: string;
  adapterId: string;
}

export interface ResolvedRoute {
  route: PurposeRoute;
  chain: ProviderInstance[];
  /** 主 + 备用「供应商+模型+适配器」（含 Key，仅服务端） */
  targets: ResolvedTarget[];
}

/** 解析用途路由；未配置/模型未启用/禁用/无 Key 明确报错，引导去供应商配置页 */
export function resolveRoute(db: Db, purpose: Purpose): ResolvedRoute {
  const route = db.routing[purpose];
  const instances = allInstances(db);
  const byId = new Map(instances.map((i) => [i.id, i]));
  if (!route?.primaryInstanceId) {
    throw codedError("route_not_configured",
      `用途「${purpose}」未配置主供应商：请到供应商配置页配置供应商（填 Key 拉模型勾选），并在用途路由中选中供应商+模型`, 400);
  }
  const fallbacks = route.fallbacks?.length ? route.fallbacks
    : (route.fallbackInstanceIds ?? []).map((instanceId): RouteTarget => ({ instanceId }));
  const wanted: RouteTarget[] = [
    { instanceId: route.primaryInstanceId, model: route.model }, ...fallbacks,
  ];
  const targets: ResolvedTarget[] = wanted.map((w) => {
    const inst = byId.get(w.instanceId);
    if (!inst) throw codedError("invalid_route", `路由供应商不存在：${w.instanceId}`, 400);
    return {
      instance: inst,
      model: modelForPurpose(inst, purpose, w.model),
      adapterId: adapterIdForPurpose(inst, purpose),
    };
  });
  assertInstanceReady(targets[0].instance, purpose);
  return { route, chain: targets.map((t) => t.instance), targets };
}

export function assertInstanceReady(inst: ProviderInstance, purpose?: Purpose): void {
  getAdapter(purpose ? adapterIdForPurpose(inst, purpose) : inst.adapterId);
  if (!inst.enabled) {
    throw codedError("provider_disabled", `供应商 ${inst.name} 已禁用，请先启用`, 400);
  }
  if (!inst.apiKey) {
    throw codedError("missing_key", `供应商 ${inst.name} 未配置 API Key，请在配置页填写`, 400);
  }
  if (purpose && !enabledModelsFor(inst, purpose).length) {
    throw codedError("route_not_configured",
      `供应商 ${inst.name} 没有启用的${purpose}模型，请拉取模型并勾选启用`, 400);
  }
}

/** 是否允许因该错误切备用（审核/鉴权默认不切，避免换渠道绕审核） */
export function fallbackAllowed(policy: FallbackPolicy, errorCode: string, retryable: boolean): boolean {
  if (policy === "never") return false;
  if (errorCode === "moderation" || errorCode === "auth" || errorCode === "missing_key") return false;
  if (policy === "on_retryable") return retryable;
  return true;
}
