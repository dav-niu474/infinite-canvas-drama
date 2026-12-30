import { compileSegment } from "../compiler";
import { PRICES } from "../providers";
import type { CanvasNode, Project, Quote } from "../types";
import { fingerprint, uid } from "../types";
import { getAdapter } from "./adapters/index";
import type { GenerateOutput } from "./adapters/types";
import type { Purpose } from "./catalog";
import { isProviderError, missingKeyError } from "./errors";
import {
  adapterIdForPurpose, allInstances, assertInstanceReady, fallbackAllowed, modelForPurpose, resolveRoute,
} from "./provider-center";
import type { ProviderInstance, UsageEvent } from "./provider-types";
import { estimateCost, reconcileCost } from "./pricing";
import { executionQueue } from "./queue";
import {
  getProjectRaw, getProviderSecret, getTask, insertTaskIfAbsent,
  listTasks, readDb, updateDb, updateTask,
} from "./store";

/**
 * 任务系统：持久化任务 + 幂等创建 + 异步执行适配器。
 * - 成功写 take（不可变快照）+ ledger 账 + 节点 completed，三者同一次落盘。
 * - 失败按 ProviderError 分类记录（code/message/retryable），不虚拟生成。
 * - 断线恢复：任务状态全在 db.json，GET 查询即可；服务重启时 running 由 store 标 interrupted。
 */

export type TaskStatus = "queued" | "running" | "succeeded" | "failed" | "cancelled";
export type TaskKind = "text" | "image" | "video" | "voice";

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
  /** 报价行小计 / 单节点估算，适配器无可靠价目时按此入账 */
  costEstimate?: number;
  cancelRequested?: boolean;
  /** 执行引擎阶段（outline/script/video…）与用途路由标记 */
  stage?: string;
  routePurpose?: Purpose;
  instanceId?: string;
  fallbackAttempts?: { instanceId: string; errorCode: string; message: string }[];
  usage?: Record<string, unknown>;
  /** 内部：当前执行令牌，取消后迟到的完成回调凭此丢弃 */
  runId?: string;
  error?: { code: string; message: string; retryable: boolean };
  result?: { output: string; cost: number; model: string; prompt: string; instanceId?: string; costSource?: string };
  createdAt: string;
  updatedAt: string;
}

function codedError(code: string, message: string, status: number): Error {
  return Object.assign(new Error(message), { code, status });
}

export function kindForNode(node: CanvasNode): TaskKind {
  switch (node.type) {
    case "segment": case "video": return "video";
    case "voice": return "voice";
    case "image": case "character": case "scene": case "prop": return "image";
    default: return "text";
  }
}

export function estimateNodeCost(node: CanvasNode): number {
  if (node.type === "segment" || node.type === "video") {
    return +(Number(node.data.duration ?? 0) * PRICES.videoPerSecond).toFixed(2);
  }
  if (node.type === "voice") {
    const chars = ((node.data.lines as { text: string }[]) ?? [])
      .reduce((s, l) => s + (l.text?.length ?? 0), 0);
    return +(chars * PRICES.voicePerChar).toFixed(2);
  }
  return 0;
}

/** 节点 → 协议无关 prompt + 参考素材（分镜走双协议编译器） */
export function buildNodePrompt(
  project: Project, node: CanvasNode, providerId: string,
): { prompt: string; references: string[] } {
  const byId = new Map(project.nodes.map((n) => [n.id, n]));
  const references = project.edges
    .filter((e) => e.target === node.id && ["character-ref", "scene-ref", "prop-ref", "first-frame", "last-frame"].includes(e.role))
    .map((e) => {
      const src = byId.get(e.source);
      const take = src && src.activeTakeIndex >= 0 ? src.takes[src.activeTakeIndex] : undefined;
      return take?.output ?? src?.title ?? e.source;
    });
  const custom = ["customPrompt", "anchorPrompt", "scenePrompt", "propPrompt", "voicePromptText"]
    .map((k) => node.data[k]).find((v) => typeof v === "string" && v.trim());
  if (typeof custom === "string") return { prompt: custom, references };
  if (node.type === "segment") {
    const compiled = compileSegment(project, node, providerId === "minimax-h3" ? "minimax-h3" : "seedance");
    return { prompt: compiled.prompt, references };
  }
  if (node.type === "voice") {
    const lines = (node.data.lines as { speaker?: string; text: string }[]) ?? [];
    return { prompt: lines.map((l) => (l.speaker ? `${l.speaker}：${l.text}` : l.text)).join("\n") || node.title, references };
  }
  const dataPrompt = typeof node.data.prompt === "string" ? node.data.prompt : "";
  const profile = [node.data.profile, node.data.anchor, node.data.emptyShot, node.data.whiteBg]
    .filter((v) => typeof v === "string" && v).join("；");
  return { prompt: dataPrompt || profile || node.title, references };
}

/**
 * 执行前校验供应商：未知适配器 / 真实供应商无 Key / 已禁用 → 明确错误（400），
 * 不建任务、不扣费、不虚拟生成。
 */
export async function assertProviderReady(providerId: string): Promise<void> {
  const db = await readDb();
  const inst = allInstances(db).find((i) => i.id === providerId);
  if (inst) { assertInstanceReady(inst); return; }
  try {
    getAdapter(providerId);
  } catch (e) {
    throw codedError("invalid_request", e instanceof Error ? e.message : `未知供应商 ${providerId}`, 400);
  }
  const secret = await getProviderSecret(providerId);
  if (!secret?.apiKey) {
    const e = missingKeyError(providerId);
    throw codedError(e.code, e.message, 400);
  }
  if (secret.enabled === false) {
    throw codedError("provider_disabled", `供应商 ${providerId} 已禁用，请先在供应商面板启用`, 400);
  }
}

export interface CreateTaskInput {
  projectId: string;
  nodeId?: string;
  quoteId?: string;
  batchId?: string;
  kind: TaskKind;
  providerId: string;
  prompt?: string;
  params?: Record<string, unknown>;
  references?: string[];
  model?: string;
  costEstimate?: number;
  idempotencyKey?: string;
  stage?: string;
  routePurpose?: Purpose;
}

/** 幂等创建：同 idempotencyKey 返回已有任务（created=false），不重复执行/扣费 */
export async function createTask(input: CreateTaskInput): Promise<{ task: Task; created: boolean }> {
  let prompt = input.prompt;
  let references = input.references;
  let costEstimate = input.costEstimate;
  if (input.nodeId && (prompt === undefined || references === undefined || costEstimate === undefined)) {
    const project = await getProjectRaw(input.projectId);
    if (!project) throw codedError("not_found", "项目不存在", 404);
    const node = project.nodes.find((n) => n.id === input.nodeId);
    if (!node) throw codedError("not_found", "节点不存在", 404);
    const built = buildNodePrompt(project, node, input.providerId);
    prompt = prompt ?? built.prompt;
    references = references ?? built.references;
    costEstimate = costEstimate ?? estimateNodeCost(node);
  }
  const now = new Date().toISOString();
  const task: Task = {
    id: uid("task"),
    projectId: input.projectId,
    nodeId: input.nodeId,
    quoteId: input.quoteId,
    batchId: input.batchId,
    kind: input.kind,
    providerId: input.providerId,
    status: "queued",
    attempts: 0,
    idempotencyKey: input.idempotencyKey || uid("idem"),
    prompt, params: input.params, references,
    model: input.model, costEstimate,
    stage: input.stage, routePurpose: input.routePurpose,
    createdAt: now, updatedAt: now,
  };
  return insertTaskIfAbsent(task);
}

function classifyError(e: unknown): { code: string; message: string; retryable: boolean } {
  if (isProviderError(e)) return { code: e.code, message: e.message, retryable: e.retryable };
  const anyErr = e as { code?: unknown; retryable?: unknown; message?: unknown };
  if (typeof anyErr?.code === "string") {
    return { code: anyErr.code, message: String(anyErr.message ?? anyErr.code), retryable: !!anyErr.retryable };
  }
  return { code: "unknown", message: e instanceof Error ? e.message : String(e), retryable: false };
}


/** 数量口径：video=秒 image=张 voice=字 text=预估token */
export function quantityFor(task: Task): number {
  if (task.kind === "video") return Number(task.params?.duration ?? 0) || 5;
  if (task.kind === "image") return Number(task.params?.count ?? 1);
  if (task.kind === "voice") return (task.prompt ?? "").length;
  return Math.ceil((task.prompt ?? "").length / 1.5);
}

export interface RoutedResult {
  output: GenerateOutput;
  instance: ProviderInstance;
  costEstimate: number;
  costActual: number;
  costSource: "provider" | "estimated";
  usageEvents: UsageEvent[];
  fallbackAttempts: { instanceId: string; errorCode: string; message: string }[];
}

/**
 * 按用途路由执行：主实例失败且策略允许时切备用（审核/鉴权/缺Key永不切），
 * 每次尝试都记 usage 事件（失败也记，备用切换带 fallbackFrom 标注，不静默降档）。
 * 无 routePurpose 时 providerId 即实例/适配器 id，单链执行。
 */
export async function executeRouted(task: Task): Promise<RoutedResult> {
  const db = await readDb();
  executionQueue.setGlobalConcurrency(db.engineConfig.globalConcurrency);
  let targets: { instance: ProviderInstance; model?: string; adapterId: string }[];
  let policy: "never" | "on_retryable" | "on_any_except_moderation_auth" = "never";
  if (task.routePurpose) {
    const resolved = resolveRoute(db, task.routePurpose);
    targets = resolved.targets;
    policy = resolved.route.fallbackPolicy;
  } else {
    const inst = allInstances(db).find((i) => i.id === task.providerId);
    if (inst) {
      targets = [{ instance: inst, model: modelForPurpose(inst, task.kind, task.model), adapterId: adapterIdForPurpose(inst, task.kind) }];
    } else {
      const secret = db.providerSecrets[task.providerId];
      const legacy: ProviderInstance = {
        id: task.providerId, templateId: task.providerId, adapterId: task.providerId,
        name: task.providerId, channel: "", group: "default",
        apiKey: secret?.apiKey ?? "", baseUrl: secret?.baseUrl, model: secret?.model,
        models: [], defaultModels: {}, purposes: [task.kind], script: `builtin:${task.providerId}`,
        enabled: secret?.enabled ?? true, concurrency: 2, ratePerMinute: 0,
        createdAt: "", updatedAt: "",
      };
      targets = [{ instance: legacy, model: task.model ?? secret?.model, adapterId: task.providerId }];
    }
  }
  const chain = targets.map((t) => t.instance);
  const usageEvents: UsageEvent[] = [];
  const fallbackAttempts: RoutedResult["fallbackAttempts"] = [];
  let lastError: unknown;
  for (let idx = 0; idx < chain.length; idx++) {
    const inst = chain[idx];
    const adapterId = targets[idx].adapterId;
    const model = task.model ?? targets[idx].model ?? getAdapter(adapterId).defaultModel;
    const estimate = task.costEstimate !== undefined && idx === 0
      ? task.costEstimate
      : estimateCost(inst, model, { purpose: task.kind, quantity: quantityFor(task) });
    try {
      assertInstanceReady(inst, task.kind);
      const output = await executionQueue.run(
        { instanceId: inst.id, concurrency: inst.concurrency, ratePerMinute: inst.ratePerMinute },
        () => getAdapter(adapterId).generate(
          {
            kind: task.kind, prompt: task.prompt ?? "", model,
            params: task.params, references: task.references,
            idempotencyKey: idx === 0 ? task.idempotencyKey : `${task.idempotencyKey}:fb${idx}`,
          },
          {
            apiKey: inst.apiKey, baseUrl: inst.baseUrl, model,
            timeoutMs: inst.timeoutMs ?? db.engineConfig.defaultTimeoutMs,
            maxRetries: inst.maxRetries ?? db.engineConfig.defaultMaxRetries,
          },
        ),
      );
      const { costActual, costSource } = reconcileCost(estimate, output.costEstimate);
      usageEvents.push({
        id: uid("usage"), at: new Date().toISOString(), projectId: task.projectId,
        nodeId: task.nodeId, taskId: task.id, stage: task.stage, purpose: task.kind,
        instanceId: inst.id, templateId: inst.templateId, adapterId,
        model: output.model, status: "succeeded",
        costEstimate: estimate, costActual, costSource,
        inputTokens: output.usage?.inputTokens, outputTokens: output.usage?.outputTokens,
        characters: output.usage?.characters, quantity: quantityFor(task),
        ...(idx > 0 ? { fallbackFrom: chain[0].id, fallbackReason: fallbackAttempts[0]?.message } : {}),
      });
      return { output, instance: inst, costEstimate: estimate, costActual, costSource, usageEvents, fallbackAttempts };
    } catch (e) {
      lastError = e;
      const err = classifyError(e);
      usageEvents.push({
        id: uid("usage"), at: new Date().toISOString(), projectId: task.projectId,
        nodeId: task.nodeId, taskId: task.id, stage: task.stage, purpose: task.kind,
        instanceId: inst.id, templateId: inst.templateId, adapterId,
        model, status: "failed", costEstimate: estimate, costActual: 0,
        costSource: "estimated", quantity: quantityFor(task), errorCode: err.code,
      });
      fallbackAttempts.push({ instanceId: inst.id, errorCode: err.code, message: err.message });
      const hasNext = idx < chain.length - 1;
      if (!hasNext || !fallbackAllowed(policy, err.code, err.retryable)) {
        const wrapped = e instanceof Error ? e : new Error(err.message);
        Object.assign(wrapped, { usageEvents, fallbackAttempts });
        throw wrapped;
      }
    }
  }
  throw lastError;
}

/** 执行单个任务（仅 queued 可领取；已在跑/已完成直接返回现状，防并发重复执行） */
export async function runTask(taskId: string): Promise<Task> {
  const runId = uid("run");
  const claimed = await updateDb((db) => {
    const task = db.tasks.find((t) => t.id === taskId);
    if (!task) throw codedError("not_found", "任务不存在", 404);
    if (task.status !== "queued") return null;
    task.status = "running";
    task.attempts += 1;
    task.runId = runId;
    task.error = undefined;
    task.updatedAt = new Date().toISOString();
    const project = db.projects.find((p) => p.id === task.projectId);
    const node = project?.nodes.find((n) => n.id === task.nodeId);
    if (node) node.status = "running";
    return structuredClone(task);
  });
  if (!claimed) return (await getTask(taskId))!;

  try {
    const routed = await executeRouted(claimed);
    const output = routed.output;
    // 实际成本：适配器回执价目优先，无回执按预估对账（costSource 标注）
    const cost = +routed.costActual.toFixed(2);
    return await updateDb((db) => {
      const task = db.tasks.find((t) => t.id === taskId)!;
      if (task.status === "cancelled" || task.cancelRequested || task.runId !== runId) {
        return structuredClone(task); // 已取消：丢弃迟到结果，不写 take/账
      }
      task.status = "succeeded";
      task.instanceId = routed.instance.id;
      task.fallbackAttempts = routed.fallbackAttempts;
      task.usage = (output.usage ?? {}) as Record<string, unknown>;
      db.usageEvents.push(...routed.usageEvents);
      task.result = { output: output.output, cost, model: output.model, prompt: claimed.prompt ?? "", instanceId: routed.instance.id, costSource: routed.costSource };
      task.error = undefined;
      task.updatedAt = new Date().toISOString();
      const project = db.projects.find((p) => p.id === task.projectId);
      if (project && task.nodeId) {
        const node = project.nodes.find((n) => n.id === task.nodeId);
        if (node) {
          if (!node.takes.some((t) => t.params?.taskId === task.id)) {
            node.takes.push({
              id: uid("take"), createdAt: new Date().toISOString(),
              model: output.model, providerId: task.providerId,
              prompt: claimed.prompt ?? "",
              params: { ...(task.params ?? {}), taskId: task.id, kind: task.kind },
              inputFingerprint: fingerprint(`${claimed.prompt ?? ""}|${(task.references ?? []).join(",")}`),
              output: output.output, cost,
            });
            node.activeTakeIndex = node.takes.length - 1;
          }
          node.status = "completed";
          node.staleReason = undefined;
          node.lastCost = cost;
          node.revision += 1;
          // 分镜段 ↔ 视频节点同步：报价按分镜段计价，生成产出落在对应视频节点（不重复扣费）
          const linked = project.edges
            .filter((e) => e.source === node.id && e.role === "upstream")
            .map((e) => project.nodes.find((n) => n.id === e.target))
            .filter((n) => n?.type === "video");
          if (node.type === "video" && typeof node.data.segmentId === "string") {
            const seg = project.nodes.find((n) => n.id === node.data.segmentId);
            if (seg) linked.push(seg);
          }
          for (const v of linked) {
            if (!v || v.id === node.id) continue;
            if (!v.takes.some((t) => t.params?.taskId === task.id)) {
              v.takes.push({
                id: uid("take"), createdAt: new Date().toISOString(),
                model: output.model, providerId: task.providerId,
                prompt: claimed.prompt ?? "",
                params: { taskId: task.id, kind: task.kind, syncedFrom: node.id },
                inputFingerprint: fingerprint(`${claimed.prompt ?? ""}|synced`),
                output: output.output, cost: 0,
              });
              v.activeTakeIndex = v.takes.length - 1;
            }
            v.status = "completed";
            v.staleReason = undefined;
            v.revision += 1;
          }
        }
        if (!project.ledger.some((l) => l.idempotencyKey === task.idempotencyKey && l.kind === "charge")) {
          project.ledger.push({
            id: uid("ledger"), at: new Date().toISOString(), nodeId: task.nodeId,
            kind: "charge", amount: cost,
            note: `${node?.title ?? task.nodeId} · ${output.model}${routed.fallbackAttempts.length ? `（备用切换自 ${routed.fallbackAttempts[0].instanceId}）` : ""}`,
            idempotencyKey: task.idempotencyKey,
          });
        }
        project.revision += 1;
        if (task.quoteId) {
          const quote = project.quotes.find((q) => q.id === task.quoteId);
          const quoteTasks = db.tasks.filter((t) => t.quoteId === task.quoteId);
          if (quote && quoteTasks.length >= quote.lines.length
            && quoteTasks.every((t) => t.status === "succeeded")) {
            quote.status = "executed";
          }
        }
      }
      return structuredClone(task);
    });
  } catch (e) {
    const error = classifyError(e);
    const extra = e as { usageEvents?: UsageEvent[]; fallbackAttempts?: Task["fallbackAttempts"] };
    return updateDb((db) => {
      const task = db.tasks.find((t) => t.id === taskId)!;
      if (task.status === "cancelled" || task.cancelRequested || task.runId !== runId) {
        return structuredClone(task);
      }
      if (extra.usageEvents?.length) db.usageEvents.push(...extra.usageEvents);
      if (extra.fallbackAttempts?.length) task.fallbackAttempts = extra.fallbackAttempts;
      task.status = "failed";
      task.error = error;
      task.updatedAt = new Date().toISOString();
      const project = db.projects.find((p) => p.id === task.projectId);
      const node = project?.nodes.find((n) => n.id === task.nodeId);
      if (node && node.status === "running") node.status = "error";
      return structuredClone(task);
    });
  }
}

export async function runTasks(taskIds: string[]): Promise<Task[]> {
  return Promise.all(taskIds.map((id) => runTask(id)));
}

function kickOff(taskIds: string[], wait?: boolean): Promise<Task[]> | null {
  if (!taskIds.length) return wait ? Promise.resolve([]) : null;
  const running = runTasks(taskIds);
  if (wait) return running;
  running.catch((e) => console.error("[tasks] background run failed", e));
  return null;
}

/** 取消：queued 直接取消；running 标记取消（适配器返回后结果被丢弃，不入账）。终态幂等返回。 */
export async function cancelTask(taskId: string): Promise<Task> {
  return updateDb((db) => {
    const task = db.tasks.find((t) => t.id === taskId);
    if (!task) throw codedError("not_found", "任务不存在", 404);
    if (task.status === "queued" || task.status === "running") {
      task.status = "cancelled";
      task.cancelRequested = true;
      task.updatedAt = new Date().toISOString();
      const project = db.projects.find((p) => p.id === task.projectId);
      const node = project?.nodes.find((n) => n.id === task.nodeId);
      if (node && (node.status === "running" || node.status === "queued")) node.status = "idle";
    }
    return structuredClone(task);
  });
}

/** 重试单个失败任务：failed → queued 并重跑（attempts 在领取执行时 +1） */
export async function retryTask(taskId: string, opts: { wait?: boolean } = {}): Promise<Task> {
  await updateTask(taskId, (task) => {
    if (task.status !== "failed") {
      throw codedError("invalid_state", `只有 failed 任务可重试，当前状态 ${task.status}`, 409);
    }
    task.status = "queued";
    task.error = undefined;
    task.cancelRequested = false;
  });
  const running = kickOff([taskId], opts.wait);
  if (running) return (await running)[0];
  return (await getTask(taskId))!;
}

/** 只续跑失败段：项目内（可按 batchId 过滤）failed 任务重新入队执行，succeeded 不动不重复扣费 */
export async function retryFailedTasks(
  projectId: string,
  opts: { batchId?: string; wait?: boolean } = {},
): Promise<Task[]> {
  const ids = await updateDb((db) => {
    if (!db.projects.some((p) => p.id === projectId)) throw codedError("not_found", "项目不存在", 404);
    const failed = db.tasks.filter((t) =>
      t.projectId === projectId && t.status === "failed"
      && (!opts.batchId || t.batchId === opts.batchId));
    for (const t of failed) {
      t.status = "queued";
      t.error = undefined;
      t.cancelRequested = false;
      t.updatedAt = new Date().toISOString();
    }
    return failed.map((t) => t.id);
  });
  const running = kickOff(ids, opts.wait);
  if (running) return running;
  return listTasks({ projectId, batchId: opts.batchId }).then((all) => all.filter((t) => ids.includes(t.id)));
}

/** 单节点生成：建任务并执行（幂等键相同则返回已有任务，不重复扣费） */
export async function createGenerationTask(
  projectId: string,
  input: {
    nodeId: string; providerId?: string; kind?: TaskKind; prompt?: string;
    model?: string; params?: Record<string, unknown>; idempotencyKey?: string; wait?: boolean;
  },
): Promise<{ task: Task; created: boolean }> {
  const project = await getProjectRaw(projectId);
  if (!project) throw codedError("not_found", "项目不存在", 404);
  const node = project.nodes.find((n) => n.id === input.nodeId);
  if (!node) throw codedError("not_found", "节点不存在", 404);
  const kind = input.kind ?? kindForNode(node);
  // 未指定 providerId → 走用途路由；未配置明确报错，引导去供应商配置页
  const providerId = input.providerId || (await readDb()).routing[kind].primaryInstanceId;
  if (!providerId) {
    throw codedError("route_not_configured", `用途「${kind}」未配置主供应商：请到供应商配置页新建实例、填写 Key，并在用途路由中选中`, 400);
  }
  await assertProviderReady(providerId);
  const { task, created } = await createTask({
    projectId, nodeId: node.id, kind, providerId,
    prompt: input.prompt, model: input.model, params: input.params,
    idempotencyKey: input.idempotencyKey,
    routePurpose: input.providerId ? undefined : kind,
  });
  if (task.status === "queued") {
    const running = kickOff([task.id], input.wait);
    if (running) return { task: (await running)[0], created };
  }
  return { task: (await getTask(task.id)) ?? task, created };
}

/**
 * 批准报价：为每行建任务并执行。幂等——重复批准返回已有任务，
 * succeeded 不重跑、不重复扣费；failed 段用 retry-failed 续跑。
 * 真实供应商无 Key 在建任务前明确报错，报价保持 pending。
 */
export async function approveQuote(
  projectId: string,
  quoteId: string,
  opts: { providerId?: string; wait?: boolean } = {},
): Promise<{ quote: Quote; tasks: Task[]; alreadyExecuted: boolean }> {
  const providerId = opts.providerId; // 未指定 → 每行按用途路由
  const project = await getProjectRaw(projectId);
  if (!project) throw codedError("not_found", "项目不存在", 404);
  const quote = project.quotes.find((q) => q.id === quoteId);
  if (!quote) throw codedError("not_found", "报价单不存在", 404);

  const existing = await listTasks({ projectId }).then((all) => all.filter((t) => t.quoteId === quoteId));
  if (quote.status === "executed" && existing.length) {
    return { quote, tasks: existing, alreadyExecuted: true };
  }
  if (quote.lines.length && providerId) await assertProviderReady(providerId);
  if (quote.lines.length && !providerId) {
    const db = await readDb();
    for (const kind of new Set(quote.lines.map((l) => l.kind))) resolveRoute(db, kind);
  }

  const batchId = `batch-${quote.id}`;
  const tasks: Task[] = [];
  for (const line of quote.lines) {
    const { task } = await createTask({
      projectId, nodeId: line.nodeId, quoteId: quote.id, batchId,
      kind: line.kind,
      providerId: providerId ?? (await readDb()).routing[line.kind].primaryInstanceId!,
      costEstimate: line.subtotal,
      idempotencyKey: `${quote.idempotencyKey}:${line.nodeId}`,
      routePurpose: providerId ? undefined : line.kind,
    });
    tasks.push(task);
  }
  await updateDb((db) => {
    const p = db.projects.find((x) => x.id === projectId)!;
    const q = p.quotes.find((x) => x.id === quoteId)!;
    if (q.status === "pending" || q.status === "rejected") q.status = "approved";
    p.confirmGates = p.confirmGates.map((g) =>
      g.id === "quote" ? { ...g, approved: true, approvedAt: new Date().toISOString() } : g);
    if (!q.lines.length) q.status = "executed";
  });

  const queuedIds = tasks.filter((t) => t.status === "queued").map((t) => t.id);
  const running = kickOff(queuedIds, opts.wait);
  if (running) await running;

  const fresh = await getProjectRaw(projectId);
  const freshQuote = fresh!.quotes.find((q) => q.id === quoteId)!;
  const freshTasks = await listTasks({ projectId }).then((all) => all.filter((t) => t.quoteId === quoteId));
  return { quote: freshQuote, tasks: freshTasks, alreadyExecuted: false };
}
