import { PRICES } from "../providers";
import type { CanvasNode, ConfirmGateId, NodeVersion, Project } from "../types";
import { fingerprint, uid } from "../types";
import { getAdapter } from "./adapters";
import { badRequest, conflict, notFound } from "./http";
import { readDb, updateDb, type Db } from "./store";

/**
 * 局部重生成：候选不落库（无状态返回，accept 时由客户端带回 candidate），
 * accept 才替换局部字段、写版本历史、下游标 stale、确认门回退、费用入账。
 * 图片先报价：scope=image 且未 confirmQuote 时只返回 quote，不调用生图适配器。
 */

export type RegenMode = "direct" | "instructed";

export interface RegenCandidate {
  id: string;
  projectId: string;
  nodeId: string;
  scope: string;
  /** data 内路径，如 ["hooks"] / ["beats",2] */
  path: (string | number)[];
  oldValue: unknown;
  newValue: unknown;
  instruction?: string;
  mode: RegenMode;
  providerId: string;
  model: string;
  /** accept 时入账金额（元） */
  cost: number;
  baseRevision: number;
  createdAt: string;
}

export interface RegenQuote {
  kind: "image";
  model: string;
  spec: string;
  unitPrice: number;
  quantity: number;
  total: number;
  currency: "CNY";
}

const clone = <T,>(v: T): T => (v === undefined ? v : structuredClone(v));

function getPath(data: Record<string, unknown>, path: (string | number)[]): unknown {
  let cur: unknown = data;
  for (const k of path) {
    if (cur === null || typeof cur !== "object") return undefined;
    cur = (cur as Record<string | number, unknown>)[k];
  }
  return cur;
}
function setPath(data: Record<string, unknown>, path: (string | number)[], value: unknown): void {
  let cur: Record<string | number, unknown> = data;
  for (let i = 0; i < path.length - 1; i++) {
    const k = path[i];
    if (cur[k] === null || typeof cur[k] !== "object") cur[k] = typeof path[i + 1] === "number" ? [] : {};
    cur = cur[k] as Record<string | number, unknown>;
  }
  cur[path[path.length - 1]] = value;
}

/** scope → data 路径。支持索引后缀：beat.2 / dialogue.1 / shot.0 */
export function resolveScope(node: CanvasNode, scopeRaw: string): { scope: string; path: (string | number)[]; kind: "text" | "image" } {
  const scope = String(scopeRaw || "").trim();
  if (!scope) throw badRequest("缺少 scope（局部范围）", "invalid_scope");
  const idxMatch = scope.match(/^(beat|dialogue|shot)[.:](\d+)$/);
  if (idxMatch) {
    const [, base, i] = idxMatch;
    const field = base === "beat" ? "beats" : base === "dialogue" ? (node.type === "voice" ? "lines" : "beats") : "shots";
    return { scope, path: [field, Number(i)], kind: "text" };
  }
  const map: Record<string, (string | number)[]> = {
    "outline.adaptation": ["adaptation"], adaptation: ["adaptation"],
    "outline.characters": ["characters"], characters: ["characters"],
    "outline.shuangdian": ["hooks"], shuangdian: ["hooks"], "outline.hooks": ["hooks"], hooks: ["hooks"],
    "outline.episodeSynopsis": ["episodeSynopsis"], "outline.synopsis": ["episodeSynopsis"], synopsis: ["episodeSynopsis"],
    "outline.assetList": ["assetList"], assetList: ["assetList"],
    hook: ["hook"], suspense: ["suspense"],
    character: ["profile"], setting: [node.type === "scene" ? "anchors" : node.type === "prop" ? "variants" : "profile"],
    profile: ["profile"], voicePrompt: ["voicePrompt"],
    beat: ["beats"], beats: ["beats"],
    dialogue: [node.type === "voice" ? "lines" : "beats"],
    shot: ["shots"], shots: ["shots"],
    blocking: ["blockingSentence"], staging: ["placements"],
    soundscape: ["soundscape"], music: ["music"],
  };
  if (scope === "image" || scope.endsWith(".image")) {
    const field = node.type === "character" ? "anchor" : node.type === "scene" ? "emptyShot"
      : node.type === "prop" ? "whiteBg" : "image";
    return { scope, path: [field], kind: "image" };
  }
  if (map[scope]) return { scope, path: map[scope], kind: "text" };
  // 通用点路径：data 内已存在才允许，防任意写
  const parts = scope.split(".").map((p) => (/^\d+$/.test(p) ? Number(p) : p));
  if (getPath(node.data, parts) !== undefined) return { scope, path: parts, kind: "text" };
  throw badRequest(`未知 scope "${scope}"，可用如 outline.shuangdian / hook / character / setting / beat / dialogue / shot / image`, "invalid_scope");
}

function findNode(db: Db, nodeId: string, projectId?: string): { project: Project; node: CanvasNode } {
  const hits: { project: Project; node: CanvasNode }[] = [];
  for (const project of db.projects) {
    if (projectId && project.id !== projectId) continue;
    const node = project.nodes.find((n) => n.id === nodeId);
    if (node) hits.push({ project, node });
  }
  if (!hits.length) throw notFound("节点");
  if (hits.length > 1) throw conflict(`节点 id ${nodeId} 在多个项目中存在，请传 projectId`, "ambiguous_node");
  return hits[0];
}

const GATE_ORDER: ConfirmGateId[] = ["skeleton", "anchor", "quote", "final-review"];
function gateFrom(node: CanvasNode, scope: string): ConfirmGateId {
  if (["source", "outline", "text", "group"].includes(node.type) || /^(outline|hook|suspense)/.test(scope)) return "skeleton";
  if (["character", "scene", "prop", "image"].includes(node.type) || scope === "image") return "anchor";
  if (["script", "staging", "segment"].includes(node.type)) return "quote";
  return "final-review";
}
/** 确认门回退：映射门及之后全部变回待确认 */
export function rollbackGates(project: Project, node: CanvasNode, scope: string): ConfirmGateId[] {
  const from = GATE_ORDER.indexOf(gateFrom(node, scope));
  const rolled: ConfirmGateId[] = [];
  for (const g of project.confirmGates) {
    if (GATE_ORDER.indexOf(g.id) >= from && g.approved) {
      g.approved = false; delete g.approvedAt; rolled.push(g.id);
    }
  }
  return rolled;
}

/** 下游全部标 stale（只标不删；running/queued/error 不动） */
export function markAllDownstreamStale(project: Project, nodeId: string, reason: string): string[] {
  const downstream = new Set<string>(); const queue = [nodeId];
  while (queue.length) {
    const cur = queue.shift()!;
    for (const e of project.edges.filter((x) => x.source === cur)) {
      if (!downstream.has(e.target)) { downstream.add(e.target); queue.push(e.target); }
    }
  }
  const marked: string[] = [];
  for (const n of project.nodes) {
    if (downstream.has(n.id) && !["running", "queued", "error"].includes(n.status)) {
      n.status = "stale"; n.staleReason = reason; marked.push(n.id);
    }
  }
  return marked;
}

/* ---------------- Mock 文案：与旧版有差异、呼应意见 ---------------- */
function mockText(node: CanvasNode, scope: string, oldValue: unknown, instruction?: string): unknown {
  const hint = instruction ? `按「${instruction}」调整：` : "";
  const tag = fingerprint(`${node.id}|${scope}|${JSON.stringify(oldValue)}|${instruction ?? ""}|${Date.now()}`).slice(0, 4);
  if (Array.isArray(oldValue)) {
    const arr = clone(oldValue) as unknown[];
    if (arr.length && arr.every((x) => typeof x === "string")) {
      const label = scope.includes("shuangdian") || scope.includes("hooks") ? "爽点强化"
        : scope.includes("characters") ? "人物补充" : scope.includes("asset") ? "资产补充" : "新增一条";
      arr.push(`${label}（${tag}）：${hint}${instruction || "把信息差前置到开场三拍，结尾再翻一层"}`);
      return arr;
    }
    // beats/shots/lines 对象数组：改第一项的文本字段
    if (arr.length && arr[0] && typeof arr[0] === "object") {
      const first = { ...(arr[0] as Record<string, unknown>) };
      const key = ["text", "frame", "where"].find((k) => typeof first[k] === "string") ?? "text";
      first[key] = `${hint}${String(first[key] ?? "")}（新版 ${tag}：节奏收紧，钩子提前）`;
      arr[0] = first;
      return arr;
    }
    return [...arr, `${hint}新版条目 ${tag}`];
  }
  if (oldValue && typeof oldValue === "object") {
    const obj = { ...(oldValue as Record<string, unknown>) };
    const key = ["text", "frame", "where"].find((k) => typeof obj[k] === "string") ?? "text";
    obj[key] = `${hint}${String(obj[key] ?? "")}（新版 ${tag}：${instruction || "情绪更克制，信息差更明确"}）`;
    return obj;
  }
  const old = String(oldValue ?? "");
  if (scope === "hook") return `${hint}冷开场新版（${tag}）：${old}——但这次先给结果、再藏原因，三拍内把悬念钉住`;
  if (scope === "suspense") return `${hint}${old}（新版 ${tag}：答案只露一半，逼观众点下一集）`;
  if (scope.includes("shuangdian")) return `${hint}爽点新版（${tag}）：${old}，间隔压到两集内且每次兑现一半`;
  if (node.type === "character" || scope === "character" || scope === "profile" || scope === "setting")
    return `${hint}${old}；新版细节（${tag}）：${instruction || "服装色调压深一档，标志性小动作固定下来便于一致性锁定"}`;
  return `${hint}${old}（新版 ${tag}：${instruction || "表达更具体、节奏更紧，保留原意但换信息落点"}）`;
}

function textCost(oldValue: unknown, newValue: unknown, usage?: { totalTokens?: number }): number {
  const tokens = usage?.totalTokens ?? Math.ceil((JSON.stringify(oldValue).length + JSON.stringify(newValue).length) / 2);
  return Math.max(0.01, +(tokens / 1000 * PRICES.textPer1kTokens).toFixed(4));
}

export interface RegenerateInput {
  scope: string; instruction?: string; mode?: RegenMode;
  providerId?: string; model?: string; projectId?: string;
  confirmQuote?: boolean; quoteApproved?: boolean;
}

export async function regenerateCandidate(nodeId: string, input: RegenerateInput) {
  const db = await readDb();
  const { project, node } = findNode(db, nodeId, input.projectId);
  const mode: RegenMode = input.mode ?? (input.instruction ? "instructed" : "direct");
  if (mode === "instructed" && !input.instruction?.trim())
    throw badRequest("mode=instructed 需要 instruction 修改意见", "missing_instruction");
  const { scope, path, kind } = resolveScope(node, input.scope);
  const oldValue = clone(getPath(node.data, path));
  const providerId = input.providerId || "mock";
  const instruction = input.instruction?.trim() || undefined;

  if (kind === "image") {
    const adapter = getAdapter(providerId === "mock" ? "mock" : providerId);
    const quote: RegenQuote = {
      kind: "image", model: input.model || adapter.defaultModel, spec: "1 张 · 资产图",
      unitPrice: PRICES.imagePerImage, quantity: 1, total: PRICES.imagePerImage, currency: "CNY",
    };
    if (!input.confirmQuote && !input.quoteApproved) {
      return { requiresQuote: true as const, quote, candidate: null, scope, oldValue, projectId: project.id, nodeId };
    }
    const secret = db.providerSecrets[providerId];
    const prompt = `短剧资产图重生成：${node.title}。现有设定 ${JSON.stringify(node.data).slice(0, 500)}。${instruction ? `修改意见：${instruction}。` : ""}完整主体不裁切，写实电影感。`;
    const out = await adapter.generate(
      { kind: "image", prompt, model: input.model, idempotencyKey: uid("regen") },
      { apiKey: secret?.apiKey ?? "", baseUrl: secret?.baseUrl, model: secret?.model },
    );
    const candidate: RegenCandidate = {
      id: uid("candidate"), projectId: project.id, nodeId, scope, path, oldValue,
      newValue: out.output, instruction, mode, providerId, model: out.model,
      cost: quote.total, baseRevision: node.revision, createdAt: new Date().toISOString(),
    };
    return { requiresQuote: false as const, quote, candidate, scope, oldValue, projectId: project.id, nodeId };
  }

  let newValue: unknown; let model = "mock-text-v1"; let cost: number;
  if (providerId === "mock") {
    newValue = mockText(node, scope, oldValue, instruction);
    cost = textCost(oldValue, newValue);
  } else {
    const adapter = getAdapter(providerId);
    const secret = db.providerSecrets[providerId];
    const prompt = [
      `你是短剧编剧。只重写下面这一小块内容，其余不动。`,
      `项目《${project.title}》节点「${node.title}」（${node.type}），局部 scope=${scope}。`,
      `旧版：${JSON.stringify(oldValue)}`,
      instruction ? `修改意见：${instruction}` : `同条件再出一版，与旧版有明显差异但不偏离原意。`,
      `只返回替换值本身；旧版是数组/对象就返回同结构 JSON，旧版是字符串就返回纯文本，不要解释。`,
    ].join("\n");
    const out = await adapter.generate(
      { kind: "text", prompt, model: input.model, idempotencyKey: uid("regen") },
      { apiKey: secret?.apiKey ?? "", baseUrl: secret?.baseUrl, model: secret?.model },
    );
    model = out.model;
    if (typeof oldValue === "string") newValue = out.output.trim();
    else {
      try { newValue = JSON.parse(out.output); }
      catch { throw badRequest("LLM 返回的不是合法 JSON，候选已丢弃、未落库", "invalid_llm_output"); }
    }
    cost = textCost(oldValue, newValue, out.usage);
  }
  const candidate: RegenCandidate = {
    id: uid("candidate"), projectId: project.id, nodeId, scope, path, oldValue, newValue,
    instruction, mode, providerId, model, cost, baseRevision: node.revision,
    createdAt: new Date().toISOString(),
  };
  return { requiresQuote: false as const, quote: null, candidate, scope, oldValue, projectId: project.id, nodeId };
}

function applyChange(project: Project, node: CanvasNode, scope: string, path: (string | number)[], after: unknown,
  version: Omit<NodeVersion, "id" | "at" | "scope" | "before" | "after">) {
  const before = clone(getPath(node.data, path));
  setPath(node.data, path, clone(after));
  if (scope === "image" && node.type === "character")
    node.data.anchorVersion = Number(node.data.anchorVersion ?? 1) + 1;
  node.revision += 1; project.revision += 1;
  const record: NodeVersion = {
    id: uid("version"), at: new Date().toISOString(), scope, before, after: clone(after), ...version,
  };
  node.versions = [...(node.versions ?? []), record];
  const staleNodeIds = markAllDownstreamStale(project, node.id, `${node.title}「${scope}」已重生成，下游需复核/重跑`);
  const rolledBackGates = rollbackGates(project, node, scope);
  return { record, staleNodeIds, rolledBackGates };
}

export async function acceptCandidate(nodeId: string, body: Record<string, any>) {
  const candidate = (body.candidate ?? body) as RegenCandidate;
  if (!candidate || typeof candidate !== "object" || !candidate.scope || candidate.newValue === undefined)
    throw badRequest("缺少 candidate（先调用 regenerate 取得候选）", "missing_candidate");
  return updateDb((db) => {
    const { project, node } = findNode(db, nodeId, body.projectId ?? candidate.projectId);
    if (candidate.id && project.ledger.some((l) => l.idempotencyKey === `regen:${candidate.id}`))
      throw conflict("该候选已接受过，不重复替换/扣费", "already_accepted");
    if (typeof candidate.baseRevision === "number" && candidate.baseRevision !== node.revision)
      throw conflict(`节点已被修改（revision ${node.revision} ≠ 候选基准 ${candidate.baseRevision}），请重新生成候选`, "revision_conflict");
    const { scope, path } = resolveScope(node, candidate.scope);
    const cost = Math.max(0, Number(candidate.cost ?? 0));
    const { record, staleNodeIds, rolledBackGates } = applyChange(project, node, scope, path, candidate.newValue, {
      instruction: candidate.instruction, mode: candidate.mode, providerId: candidate.providerId,
      model: candidate.model, cost, source: "regenerate", candidateId: candidate.id,
    });
    let ledgerEntry = null;
    if (cost > 0) {
      ledgerEntry = {
        id: uid("ledger"), at: new Date().toISOString(), nodeId, kind: "charge" as const,
        amount: cost, note: `局部重生成 ${node.title} · ${scope} · ${candidate.model ?? candidate.providerId ?? "mock"}`,
        idempotencyKey: `regen:${candidate.id ?? record.id}`,
      };
      project.ledger.push(ledgerEntry);
      node.lastCost = cost;
    }
    return { node: clone(node), version: record, staleNodeIds, rolledBackGates, ledgerEntry, projectId: project.id };
  });
}

export async function listVersions(nodeId: string, projectId?: string) {
  const db = await readDb();
  const { project, node } = findNode(db, nodeId, projectId);
  return { projectId: project.id, nodeId, revision: node.revision, versions: clone(node.versions ?? []) };
}

export async function rollbackVersion(nodeId: string, body: Record<string, any>) {
  const versionId = body.versionId ?? body.toVersionId;
  if (!versionId) throw badRequest("缺少 versionId", "missing_version");
  return updateDb((db) => {
    const { project, node } = findNode(db, nodeId, body.projectId);
    const target = (node.versions ?? []).find((v) => v.id === versionId);
    if (!target) throw notFound("版本");
    const { path } = resolveScope(node, target.scope);
    const { record, staleNodeIds, rolledBackGates } = applyChange(project, node, target.scope, path, target.before, {
      cost: 0, source: "rollback", rolledBackFrom: target.id,
    });
    return { node: clone(node), version: record, staleNodeIds, rolledBackGates, projectId: project.id };
  });
}
