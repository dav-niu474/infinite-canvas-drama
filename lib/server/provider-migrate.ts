/**
 * 供应商实例规范化与旧数据迁移：
 * - 旧版按用途拆的实例（sensenova-text + sensenova-image 等）同 baseURL+Key 时合并为一个；
 * - 每个实例补齐 models（勾选清单）/ defaultModels（每用途默认）/ purposes（派生）；
 * - 路由备用链补齐 fallbacks「供应商+模型」，引用被合并实例时重映射。
 */
import {
  PURPOSES, canonicalTemplateId, classifyModelPurposes, templateById,
  type ProviderTemplate, type Purpose,
} from "./catalog";
import type { ProviderInstance, ProviderModel, RouteTarget, RoutingConfig } from "./provider-types";

/** 模板已知模型 → 实例模型清单（默认全启用，用户可取消勾选） */
export function seedModelsFromTemplate(tpl: ProviderTemplate): ProviderModel[] {
  return tpl.models.map((m) => ({ ...m, purposes: [...m.purposes], enabled: true, source: "template" as const }));
}

/** 按 models/defaultModels 重算派生字段 purposes 与兼容字段 model */
export function deriveInstanceFields(inst: ProviderInstance): ProviderInstance {
  const enabled = inst.models.filter((m) => m.enabled);
  inst.purposes = PURPOSES.filter((p) => enabled.some((m) => m.purposes.includes(p)));
  for (const p of PURPOSES) {
    const cur = inst.defaultModels[p];
    if (!cur || !enabled.some((m) => m.id === cur && m.purposes.includes(p))) {
      const first = enabled.find((m) => m.purposes.includes(p));
      if (first) inst.defaultModels[p] = first.id; else delete inst.defaultModels[p];
    }
  }
  inst.model = inst.defaultModels.text ?? enabled[0]?.id ?? inst.model;
  return inst;
}

/** 把任意旧实例补齐新字段（不改 id/Key/baseUrl） */
export function normalizeInstance(raw: ProviderInstance): ProviderInstance {
  const inst = raw;
  inst.templateId = canonicalTemplateId(inst.templateId);
  const tpl = templateById(inst.templateId);
  if (!Array.isArray(inst.models) || inst.models.length === 0) {
    inst.models = tpl ? seedModelsFromTemplate(tpl) : [];
    // 旧实例只服务单一用途：只启用该用途模型，其余保留清单但默认不启用，避免误路由
    const oldPurposes = Array.isArray(inst.purposes) && inst.purposes.length ? inst.purposes : null;
    if (oldPurposes && tpl && tpl.purposes.length > oldPurposes.length) {
      for (const m of inst.models) m.enabled = m.purposes.some((p) => oldPurposes.includes(p));
    }
    if (inst.model && !inst.models.some((m) => m.id === inst.model)) {
      inst.models.unshift({
        id: inst.model, purposes: classifyModelPurposes(inst.model, tpl),
        enabled: true, source: "manual",
      });
    }
  } else {
    for (const m of inst.models) {
      if (!Array.isArray(m.purposes) || !m.purposes.length) m.purposes = classifyModelPurposes(m.id, tpl);
      if (m.enabled === undefined) m.enabled = true;
      if (!m.source) m.source = "template";
    }
  }
  if (!inst.defaultModels || typeof inst.defaultModels !== "object") inst.defaultModels = {};
  if (inst.model) {
    for (const p of classifyModelPurposes(inst.model, tpl)) {
      if (!inst.defaultModels[p] && inst.models.some((m) => m.id === inst.model && m.enabled)) {
        inst.defaultModels[p] = inst.model;
      }
    }
  }
  return deriveInstanceFields(inst);
}

/** 执行适配器：按用途从模板解析；模板外/测试适配器回退实例 adapterId */
export function adapterIdForPurpose(inst: ProviderInstance, purpose: Purpose): string {
  const tpl = templateById(inst.templateId);
  const fromTpl = tpl?.adapters[purpose];
  if (fromTpl && (!inst.adapterId || Object.values(tpl!.adapters).includes(inst.adapterId))) return fromTpl;
  return inst.adapterId;
}

/** 实例在某用途下可用的启用模型 */
export function enabledModelsFor(inst: ProviderInstance, purpose: Purpose): ProviderModel[] {
  return inst.models.filter((m) => m.enabled && m.purposes.includes(purpose));
}

/** 解析某用途实际模型：显式指定 > 路由指定 > 实例默认 > 第一个启用 */
export function modelForPurpose(
  inst: ProviderInstance, purpose: Purpose, explicit?: string,
): string | undefined {
  if (explicit) return explicit;
  return inst.defaultModels[purpose] ?? enabledModelsFor(inst, purpose)[0]?.id;
}

const normBase = (u?: string) => (u ?? "").replace(/\/+$/, "").toLowerCase();

/**
 * 旧实例合并迁移（原地改 db 的 providerInstances + routing），返回是否改动。
 * 合并条件：同供应商模板 + 同 baseURL + 同 Key（非空）。Key 不同则保留两个实例
 * （如两把 SenseNova Key），但模板 id 升级为合并模板、模型清单补齐。
 */
export function migrateProviderInstances(db: {
  providerInstances: ProviderInstance[]; routing: RoutingConfig;
}): boolean {
  let changed = false;
  const before = JSON.stringify([db.providerInstances, db.routing]);
  for (const inst of db.providerInstances) normalizeInstance(inst);

  const groups = new Map<string, ProviderInstance[]>();
  for (const inst of db.providerInstances) {
    if (!inst.apiKey) continue;
    const key = `${inst.templateId}|${normBase(inst.baseUrl)}|${inst.apiKey}`;
    groups.set(key, [...(groups.get(key) ?? []), inst]);
  }
  const remap = new Map<string, string>();
  const removed = new Set<string>();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    // 保留被路由引用最多的，其次最早创建的
    const routed = (id: string) => Object.values(db.routing).filter(
      (r) => r.primaryInstanceId === id || (r.fallbackInstanceIds ?? []).includes(id),
    ).length;
    const keep = [...group].sort((a, b) =>
      routed(b.id) - routed(a.id) || String(a.createdAt).localeCompare(String(b.createdAt)))[0];
    for (const other of group) {
      if (other === keep) continue;
      for (const m of other.models) {
        const existing = keep.models.find((x) => x.id === m.id);
        if (existing) existing.enabled = existing.enabled || m.enabled;
        else keep.models.push({ ...m });
      }
      for (const p of PURPOSES) {
        if (other.defaultModels[p] && !keep.defaultModels[p]) keep.defaultModels[p] = other.defaultModels[p];
      }
      keep.enabled = keep.enabled || other.enabled;
      remap.set(other.id, keep.id);
      removed.add(other.id);
    }
    deriveInstanceFields(keep);
    // 合并后名称去掉旧用途后缀（如「商汤 SenseNova 日日新（文本）」）
    const tpl = templateById(keep.templateId);
    if (tpl && /[（(](文本|生图|图片|视频|配音|TTS)[）)]\s*$/.test(keep.name)) keep.name = tpl.name;
  }
  if (removed.size) db.providerInstances = db.providerInstances.filter((i) => !removed.has(i.id));

  for (const purpose of PURPOSES) {
    const route = db.routing[purpose];
    if (!route) continue;
    if (route.primaryInstanceId && remap.has(route.primaryInstanceId)) {
      route.primaryInstanceId = remap.get(route.primaryInstanceId)!;
    }
    const oldFallbacks = route.fallbacks?.length
      ? route.fallbacks
      : (route.fallbackInstanceIds ?? []).map((instanceId): RouteTarget => ({ instanceId }));
    const seen = new Set<string>();
    route.fallbacks = oldFallbacks
      .map((f) => ({ instanceId: remap.get(f.instanceId) ?? f.instanceId, model: f.model }))
      .filter((f) => f.instanceId !== route.primaryInstanceId && !seen.has(f.instanceId) && seen.add(f.instanceId));
    route.fallbackInstanceIds = route.fallbacks.map((f) => f.instanceId);
  }
  changed = JSON.stringify([db.providerInstances, db.routing]) !== before;
  return changed;
}
