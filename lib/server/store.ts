import { changanDemoProject, DEFAULT_PROVIDERS } from "../showcase";
import { resolveStorage, __resetStorageForTests } from "./storage";
export { dataDir, dbFilePath } from "./storage";
import { withDefaultSourceTags } from "../source-tags";
import type {
  CanvasNode, Episode, LaneId, NodeType, Project, ProviderConfig,
} from "../types";
import { uid } from "../types";
import type { Task } from "./tasks";
import { migrateProviderInstances } from "./provider-migrate";
import type { UserRecord } from "./auth";
import {
  DEFAULT_ENGINE_CONFIG, defaultRouting,
  type EngineConfig, type ProviderInstance, type RoutingConfig, type UsageEvent,
} from "./provider-types";

/**
 * 数据层：整个 Db 单 JSON 文档持久化，后端见 storage.ts（ICD_STORAGE=file|memory|kv|d1）。
 * - 默认 file：ICD_DATA_DIR/db.json 原子写；Workers 上用 kv/d1，memory 仅降级演示。
 * - 内存缓存 + 串行写队列，updateDb 内抛错回滚。
 * - providerSecrets 只存服务端存储，任何响应都经 sanitize 脱敏（apiKey="" + hasKey）。
 * - 空库时种子载入案例项目《长安夜行人》；加载时把 running 任务标 failed(interrupted, retryable)。
 */

export interface ProviderSecret {
  apiKey: string;
  baseUrl?: string;
  model?: string;
  name?: string;
  channel?: string;
  group?: string;
  purposes?: ProviderConfig["purposes"];
  script?: string;
  enabled?: boolean;
}

export interface Db {
  users: UserRecord[];
  projects: Project[];
  tasks: Task[];
  providerSecrets: Record<string, ProviderSecret>;
  /** 配置中心：供应商实例（多渠道/分组/Key）、用途路由、用量事件、提示词模板覆盖、引擎配置 */
  providerInstances: ProviderInstance[];
  routing: RoutingConfig;
  usageEvents: UsageEvent[];
  promptTemplates: Record<string, string>;
  engineConfig: EngineConfig;
}

export type SanitizedProvider = ProviderConfig & {
  hasKey: boolean;
  baseUrl?: string;
  model?: string;
};
export type SanitizedProject = Omit<Project, "providers"> & { providers: SanitizedProvider[] };

function codedError(code: string, message: string, status: number): Error {
  return Object.assign(new Error(message), { code, status });
}

/* ---------------- episodes ---------------- */

/** 按 meta.episodes 生成集列表：ep1 关联现有 nodes，其余空骨架。已有列表只补缺口。返回是否改动。 */
export function ensureEpisodes(p: Project): boolean {
  const total = Math.max(1, Math.floor(Number(p.meta?.episodes) || 1));
  if (!Array.isArray(p.episodes) || p.episodes.length === 0) {
    const outline = p.nodes.find((n) => n.type === "outline");
    p.episodes = Array.from({ length: total }, (_, i) => ({
      id: `ep${i + 1}`,
      index: i + 1,
      title: `第 ${i + 1} 集`,
      status: i === 0 ? (p.nodes.length ? "in-progress" : "skeleton") : "empty",
      synopsis: i === 0 ? String(outline?.data.episodeSynopsis ?? "") || undefined : undefined,
      nodeIds: i === 0 ? p.nodes.map((n) => n.id) : [],
    } satisfies Episode));
    return true;
  }
  let changed = false;
  const ep1 = p.episodes.find((e) => e.index === 1) ?? p.episodes[0];
  if (ep1 && ep1.nodeIds.length === 0 && p.nodes.length > 0) {
    ep1.nodeIds = p.nodes.map((n) => n.id);
    if (ep1.status === "empty") ep1.status = "in-progress";
    changed = true;
  }
  return changed;
}

/** meta.episodes 变化时同步集列表长度（保留已有集，新增为空骨架，超出截断） */
export function syncEpisodeCount(p: Project): void {
  ensureEpisodes(p);
  const total = Math.max(1, Math.floor(Number(p.meta?.episodes) || 1));
  const eps = [...(p.episodes ?? [])].sort((a, b) => a.index - b.index);
  while (eps.length < total) {
    const i = eps.length + 1;
    eps.push({ id: `ep${i}`, index: i, title: `第 ${i} 集`, status: "empty", nodeIds: [] });
  }
  p.episodes = eps.slice(0, total);
}

/* ---------------- 项目规范化 / 脱敏 ---------------- */

export const LANE_BY_TYPE: Record<NodeType, LaneId> = {
  source: "adapt", outline: "adapt",
  character: "assets", scene: "assets", prop: "assets",
  script: "script", staging: "staging", segment: "storyboard",
  image: "storyboard", video: "film", voice: "film",
  editor: "film", qc: "film", text: "adapt", group: "adapt",
};

export function normalizeNode(raw: any, fallbackIndex = 0): CanvasNode {
  const type = (raw?.type ?? "text") as NodeType;
  return {
    id: String(raw?.id || uid("node")),
    type,
    title: String(raw?.title ?? "未命名节点"),
    lane: (raw?.lane as LaneId) || LANE_BY_TYPE[type] || "adapt",
    position: {
      x: Number(raw?.position?.x ?? 40 + (fallbackIndex % 4) * 300),
      y: Number(raw?.position?.y ?? 30 + Math.floor(fallbackIndex / 4) * 210),
    },
    status: raw?.status ?? "idle",
    staleReason: raw?.staleReason,
    model: raw?.model,
    providerId: raw?.providerId,
    data: raw?.data && typeof raw.data === "object" ? raw.data : {},
    takes: Array.isArray(raw?.takes) ? raw.takes : [],
    activeTakeIndex: typeof raw?.activeTakeIndex === "number" ? raw.activeTakeIndex : -1,
    lastCost: Number(raw?.lastCost ?? 0),
    gateResults: Array.isArray(raw?.gateResults) ? raw.gateResults : [],
    versions: Array.isArray(raw?.versions) ? raw.versions : [],
    revision: Number(raw?.revision ?? 1),
  };
}

export function defaultProviders(): ProviderConfig[] {
  return DEFAULT_PROVIDERS.map((p) => ({ ...p, apiKey: "" }));
}

const DEFAULT_GATES: Project["confirmGates"] = [
  { id: "skeleton", label: "骨架拍板", approved: false },
  { id: "anchor", label: "锚点确认", approved: false },
  { id: "quote", label: "报价批准", approved: false },
  { id: "final-review", label: "成片复核", approved: false },
];

/** 把任意输入规范成完整 Project；providers 里的 apiKey 一律剥离（Key 只进 providerSecrets） */
export function normalizeProject(raw: any): Project {
  if (!raw || typeof raw !== "object") throw codedError("bad_request", "项目数据必须是对象", 400);
  const meta = {
    genre: "", episodes: 12, episodeSeconds: 90, aspect: "9:16", style: "", budget: 0,
    ...(raw.meta && typeof raw.meta === "object" ? raw.meta : {}),
  };
  meta.episodes = Math.max(1, Math.floor(Number(meta.episodes) || 1));
  const providers: ProviderConfig[] = (Array.isArray(raw.providers) && raw.providers.length
    ? raw.providers
    : defaultProviders()
  ).filter((p: any) => String(p.id) !== "mock").map((p: any) => ({
    id: String(p.id), name: String(p.name ?? p.id), channel: String(p.channel ?? ""),
    group: String(p.group ?? ""), apiKey: "",
    purposes: Array.isArray(p.purposes) ? p.purposes : [],
    script: String(p.script ?? ""), enabled: !!p.enabled,
  }));
  const project: Project = {
    id: String(raw.id || uid("project")),
    ownerId: typeof raw.ownerId === "string" && raw.ownerId ? raw.ownerId : undefined,
    title: String(raw.title ?? "未命名项目"),
    meta,
    novel: {
      text: String(raw.novel?.text ?? ""),
      chapters: Number(raw.novel?.chapters ?? 0),
    },
    episodes: Array.isArray(raw.episodes) ? raw.episodes : undefined,
    nodes: (Array.isArray(raw.nodes) ? raw.nodes : []).map((n: any, i: number) => normalizeNode(n, i)),
    edges: Array.isArray(raw.edges) ? raw.edges : [],
    confirmGates: Array.isArray(raw.confirmGates) && raw.confirmGates.length
      ? raw.confirmGates : structuredClone(DEFAULT_GATES),
    quotes: Array.isArray(raw.quotes) ? raw.quotes : [],
    ledger: Array.isArray(raw.ledger) ? raw.ledger : [],
    providers,
    revision: Number(raw.revision ?? 1),
  };
  ensureEpisodes(project);
  // 来源标注：骨架模板初稿补默认标注（stated 附原文片段，推断/默认如实标）
  return withDefaultSourceTags(project);
}

/** 新建空白项目骨架（无节点，episodes 按 meta 生成） */
export function blankProject(input: { title?: string; meta?: Partial<Project["meta"]>; novel?: Project["novel"] }): Project {
  return normalizeProject({
    id: uid("project"),
    title: input.title || "未命名项目",
    meta: input.meta ?? {},
    novel: input.novel ?? { text: "", chapters: 0 },
    nodes: [], edges: [],
  });
}

/**
 * 给新用户种一份自己的案例项目《长安夜行人》完整副本（新 id、ownerId=该用户）。
 * 每位新用户只有一个案例项目，就是这一份；不再种《渡口》。
 * 空库种子 demo-changan 只归首个管理员，后续用户靠这份副本进门即有完整实例数据，
 * 与他人副本互不影响（节点 id 相同无妨，访问校验按项目归属判定）。
 */
export function seedDemoProjectForUser(db: Db, userId: string): Project {
  const demo = normalizeProject({ ...changanDemoProject(), id: uid("project"), ownerId: userId });
  db.projects.push(demo);
  return demo;
}

/**
 * 存量账号自愈：从未种过演示（demoSeededAt 缺失）且名下无项目时补种一份；
 * 已有项目的只补标记。种过之后用户删光项目不会复活。
 */
export async function ensureUserDemoProject(userId: string): Promise<void> {
  const db = await readDb();
  const user = db.users.find((u) => u.id === userId);
  if (!user || user.demoSeededAt) return;
  await updateDb((d) => {
    const u = d.users.find((x) => x.id === userId);
    if (!u || u.demoSeededAt) return;
    if (!d.projects.some((p) => p.ownerId === userId)) seedDemoProjectForUser(d, userId);
    u.demoSeededAt = new Date().toISOString();
  });
}

export function sanitizeProvider(cfg: ProviderConfig, secret?: ProviderSecret): SanitizedProvider {
  return {
    ...cfg,
    name: secret?.name ?? cfg.name,
    channel: secret?.channel ?? cfg.channel,
    group: secret?.group ?? cfg.group,
    purposes: secret?.purposes ?? cfg.purposes,
    script: secret?.script ?? cfg.script,
    enabled: secret?.enabled ?? cfg.enabled,
    apiKey: "",
    hasKey: !!secret?.apiKey,
    baseUrl: secret?.baseUrl,
    model: secret?.model,
  };
}

/** 项目响应脱敏：providers 的 apiKey 置空 + hasKey；只在 providerSecrets 里配置过的供应商也补进列表 */
export function sanitizeProject(p: Project, secrets: Record<string, ProviderSecret>): SanitizedProject {
  const clone = structuredClone(p) as SanitizedProject;
  const seen = new Set<string>();
  clone.providers = (p.providers ?? []).map((cfg) => {
    seen.add(cfg.id);
    return sanitizeProvider(cfg, secrets[cfg.id]);
  });
  for (const [id, secret] of Object.entries(secrets)) {
    if (seen.has(id)) continue;
    clone.providers.push(sanitizeProvider(
      { id, name: secret.name ?? id, channel: secret.channel ?? "", group: secret.group ?? "", apiKey: "", purposes: secret.purposes ?? [], script: secret.script ?? "", enabled: secret.enabled ?? true },
      secret,
    ));
  }
  return clone;
}

/** 全局供应商列表：内置目录 + 各项目里出现过的 + providerSecrets 里配置过的，全部脱敏 */
export function listProviderConfigs(db: Db): SanitizedProvider[] {
  const catalog = new Map<string, ProviderConfig>();
  for (const p of defaultProviders()) catalog.set(p.id, p);
  for (const project of db.projects) {
    for (const cfg of project.providers ?? []) if (cfg.id !== "mock" && !catalog.has(cfg.id)) catalog.set(cfg.id, { ...cfg, apiKey: "" });
  }
  for (const id of Object.keys(db.providerSecrets)) {
    if (id !== "mock" && !catalog.has(id)) {
      const s = db.providerSecrets[id];
      catalog.set(id, {
        id, name: s.name ?? id, channel: s.channel ?? "", group: s.group ?? "", apiKey: "",
        purposes: s.purposes ?? [], script: s.script ?? "", enabled: s.enabled ?? true,
      });
    }
  }
  return [...catalog.values()].map((cfg) => sanitizeProvider(cfg, db.providerSecrets[cfg.id]));
}

/* ---------------- 持久化核心 ---------------- */

let cache: Db | null = null;
let loading: Promise<Db> | null = null;
let writeQueue: Promise<unknown> = Promise.resolve();

async function writeAtomic(db: Db): Promise<void> {
  const storage = await resolveStorage();
  await storage.write(JSON.stringify(db, null, 2));
}

function seedDb(): Db {
  const demo = normalizeProject(changanDemoProject("demo-changan"));
  return { users: [], projects: [demo], tasks: [], providerSecrets: {}, providerInstances: [], routing: defaultRouting(), usageEvents: [], promptTemplates: {}, engineConfig: { ...DEFAULT_ENGINE_CONFIG } };
}

/** 加载时修复：running 任务标 interrupted 可重试；项目补 episodes；遗留明文 Key 迁入 providerSecrets */
function repairOnLoad(db: Db): boolean {
  let changed = false;
  const now = new Date().toISOString();
  // 历史虚拟供应商已移除：清实例/密钥/路由引用，排队中的虚拟任务明确失败
  if (db.providerInstances.some((i) => i.id === "mock" || i.adapterId === "mock")) {
    db.providerInstances = db.providerInstances.filter((i) => i.id !== "mock" && i.adapterId !== "mock");
    changed = true;
  }
  if ("mock" in db.providerSecrets) { delete db.providerSecrets.mock; changed = true; }
  for (const route of Object.values(db.routing)) {
    if (route.primaryInstanceId === "mock") { route.primaryInstanceId = null; changed = true; }
    route.fallbacks = (route.fallbacks ?? (route.fallbackInstanceIds ?? []).map((instanceId) => ({ instanceId })))
      .filter((f) => f.instanceId !== "mock");
    route.fallbackInstanceIds = route.fallbacks.map((f) => f.instanceId);
  }
  // 旧版按用途拆的供应商实例同 baseURL+Key 合并为一个，补模型清单/默认模型
  if (migrateProviderInstances(db)) changed = true;
  for (const t of db.tasks) {
    if ((t.status === "queued" || t.status === "running") && t.providerId === "mock") {
      t.status = "failed";
      t.error = { code: "route_not_configured", message: "虚拟生成器已移除：请到供应商配置页填写 Key 并在用途路由中选中后重试", retryable: false };
      t.updatedAt = now;
      changed = true;
    }
  }
  for (const t of db.tasks) {
    if (t.status === "running") {
      t.status = "failed";
      t.error = { code: "interrupted", message: "服务重启时任务正在执行，已标记中断，可重试", retryable: true };
      t.updatedAt = now;
      changed = true;
    }
  }
  const firstAdmin = db.users.find((u) => u.role === "admin") ?? db.users[0];
  for (const p of db.projects) {
    if (p.providers?.some((cfg) => cfg.id === "mock")) {
      p.providers = p.providers.filter((cfg) => cfg.id !== "mock");
      changed = true;
    }
    if (!p.ownerId && firstAdmin) { p.ownerId = firstAdmin.id; changed = true; }
    if (ensureEpisodes(p)) changed = true;
    for (const cfg of p.providers ?? []) {
      if (cfg.apiKey) {
        if (!db.providerSecrets[cfg.id]?.apiKey) {
          db.providerSecrets[cfg.id] = { ...db.providerSecrets[cfg.id], apiKey: cfg.apiKey };
        }
        cfg.apiKey = "";
        changed = true;
      }
    }
  }
  return changed;
}

export async function loadDb(): Promise<Db> {
  if (cache) return cache;
  if (loading) return loading;
  loading = (async () => {
    let db: Db;
    let seeded = false;
    try {
      const storage = await resolveStorage();
      const raw = await storage.read();
      if (raw === null) throw Object.assign(new Error("empty store"), { code: "ENOENT" });
      const parsed = JSON.parse(raw);
      db = {
        users: Array.isArray(parsed.users) ? parsed.users : [],
        projects: Array.isArray(parsed.projects) ? parsed.projects : [],
        tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [],
        providerSecrets: parsed.providerSecrets && typeof parsed.providerSecrets === "object"
          ? parsed.providerSecrets : {},
        providerInstances: Array.isArray(parsed.providerInstances) ? parsed.providerInstances : [],
        routing: parsed.routing && typeof parsed.routing === "object"
          ? { ...defaultRouting(), ...parsed.routing } : defaultRouting(),
        usageEvents: Array.isArray(parsed.usageEvents) ? parsed.usageEvents : [],
        promptTemplates: parsed.promptTemplates && typeof parsed.promptTemplates === "object"
          ? parsed.promptTemplates : {},
        engineConfig: { ...DEFAULT_ENGINE_CONFIG, ...(parsed.engineConfig ?? {}) },
      };
      if (db.projects.length === 0) { db = { ...seedDb(), users: db.users, tasks: db.tasks, providerSecrets: db.providerSecrets, providerInstances: db.providerInstances, routing: db.routing, usageEvents: db.usageEvents, promptTemplates: db.promptTemplates, engineConfig: db.engineConfig }; seeded = true; }
    } catch (e: any) {
      if (e?.code !== "ENOENT" && !(e instanceof SyntaxError)) throw e;
      db = seedDb();
      seeded = true;
    }
    const repaired = repairOnLoad(db);
    cache = db;
    if (seeded || repaired) await writeAtomic(db);
    return db;
  })();
  try {
    return await loading;
  } finally {
    loading = null;
  }
}

/**
 * 串行写事务：fn 在内存 db 上改动，成功后原子落盘；抛错回滚到改动前快照。
 * 注意 fn 内不要再调用 updateDb/readDb（会等队列造成死锁），直接操作传入的 db。
 */
export function updateDb<T>(fn: (db: Db) => T | Promise<T>): Promise<T> {
  const run = writeQueue.then(async () => {
    const db = await loadDb();
    const snapshot = structuredClone(db);
    try {
      const result = await fn(db);
      await writeAtomic(db);
      return result;
    } catch (e) {
      cache = snapshot;
      throw e;
    }
  });
  writeQueue = run.catch(() => undefined);
  return run;
}

/** 读一份深拷贝快照（等写队列排空，保证读到最新已提交状态） */
export async function readDb(): Promise<Db> {
  await writeQueue.catch(() => undefined);
  return structuredClone(await loadDb());
}

export async function flushStore(): Promise<void> {
  await writeQueue.catch(() => undefined);
}

/** 仅测试用：清内存缓存，下次访问按当前 ICD_DATA_DIR 重新加载（模拟服务重启） */
export async function __resetStoreForTests(): Promise<void> {
  await flushStore();
  __resetStorageForTests();
  cache = null;
  loading = null;
  writeQueue = Promise.resolve();
}

/* ---------------- CRUD ---------------- */

export async function listProjects(ownerId?: string): Promise<SanitizedProject[]> {
  const db = await readDb();
  return db.projects
    .filter((p) => ownerId === undefined || p.ownerId === ownerId)
    .map((p) => sanitizeProject(p, db.providerSecrets));
}

export async function getProject(id: string): Promise<SanitizedProject | null> {
  const db = await readDb();
  const p = db.projects.find((x) => x.id === id);
  return p ? sanitizeProject(p, db.providerSecrets) : null;
}

/** 内部原始项目（深拷贝，providers.apiKey 在库里恒为空） */
export async function getProjectRaw(id: string): Promise<Project | null> {
  const db = await readDb();
  return db.projects.find((x) => x.id === id) ?? null;
}

export async function insertProject(raw: any, ownerId?: string): Promise<SanitizedProject> {
  const project = normalizeProject(raw);
  if (ownerId) project.ownerId = ownerId;
  return updateDb((db) => {
    if (db.projects.some((p) => p.id === project.id)) {
      throw codedError("conflict", `项目 id 已存在：${project.id}`, 409);
    }
    db.projects.push(project);
    return sanitizeProject(project, db.providerSecrets);
  });
}

export async function updateProject<T>(
  id: string,
  fn: (project: Project, db: Db) => T,
): Promise<T> {
  return updateDb((db) => {
    const project = db.projects.find((p) => p.id === id);
    if (!project) throw codedError("not_found", "项目不存在", 404);
    return fn(project, db);
  });
}

export async function deleteProject(id: string): Promise<boolean> {
  return updateDb((db) => {
    const before = db.projects.length;
    db.projects = db.projects.filter((p) => p.id !== id);
    if (db.projects.length === before) return false;
    db.tasks = db.tasks.filter((t) => t.projectId !== id);
    return true;
  });
}

export async function getTask(id: string): Promise<Task | null> {
  const db = await readDb();
  return db.tasks.find((t) => t.id === id) ?? null;
}

export async function listTasks(filter: { projectId?: string; batchId?: string; status?: string } = {}): Promise<Task[]> {
  const db = await readDb();
  return db.tasks.filter((t) =>
    (!filter.projectId || t.projectId === filter.projectId) &&
    (!filter.batchId || t.batchId === filter.batchId) &&
    (!filter.status || t.status === filter.status));
}

/** 幂等插入：同 idempotencyKey 已存在则返回已有任务（created=false），不重复建 */
export async function insertTaskIfAbsent(task: Task): Promise<{ task: Task; created: boolean }> {
  return updateDb((db) => {
    const existing = db.tasks.find((t) => t.idempotencyKey === task.idempotencyKey);
    if (existing) return { task: structuredClone(existing), created: false };
    db.tasks.push(task);
    return { task: structuredClone(task), created: true };
  });
}

export async function updateTask<T>(id: string, fn: (task: Task, db: Db) => T): Promise<T> {
  return updateDb((db) => {
    const task = db.tasks.find((t) => t.id === id);
    if (!task) throw codedError("not_found", "任务不存在", 404);
    const result = fn(task, db);
    task.updatedAt = new Date().toISOString();
    return result;
  });
}

export async function getProviderSecret(id: string): Promise<ProviderSecret | null> {
  const db = await readDb();
  return db.providerSecrets[id] ?? null;
}

export async function setProviderSecret(id: string, secret: ProviderSecret): Promise<void> {
  await updateDb((db) => { db.providerSecrets[id] = secret; });
}

export async function deleteProviderSecret(id: string): Promise<boolean> {
  return updateDb((db) => {
    if (!(id in db.providerSecrets)) return false;
    delete db.providerSecrets[id];
    return true;
  });
}
