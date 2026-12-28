/**
 * 数据持久化后端抽象：整个 Db 以单个 JSON 文档读写（与原 db.json 语义一致）。
 *
 * 后端选择（env ICD_STORAGE）：
 * - file（默认）：本地文件 ICD_DATA_DIR/db.json，原子写 tmp+rename。自托管/本地开发。
 * - memory：进程内存。Cloudflare Workers 无持久文件系统时的降级——
 *   数据随 isolate 回收丢失、不同 isolate 不共享，仅适合演示/冒烟，界面与日志会明说。
 * - kv：Cloudflare KV 绑定 ICD_KV，key=icd:db:v1。Workers 推荐默认（单值上限 25MB）。
 * - d1：Cloudflare D1 绑定 ICD_DB，表 icd_kv(k,v) 单行存 JSON 文档（见 migrations/）。
 *   需要查询/多用户隔离时再按实体拆表，接口不变。
 *
 * kv/d1 未绑定或不在 Workers 环境时自动降级 memory 并打 warn，绝不静默假装持久化。
 * node:fs / node:path 只在 file 后端内动态 import，Workers 打包不静态依赖文件系统。
 */

export interface DbStorage {
  kind: "file" | "memory" | "kv" | "d1";
  /** 返回 JSON 文本；无数据返回 null */
  read(): Promise<string | null>;
  write(json: string): Promise<void>;
}

export const DB_KV_KEY = "icd:db:v1";

/* ---------------- file ---------------- */

export function dataDir(): string {
  const env = process.env.ICD_DATA_DIR;
  // 不静态 import node:path：Workers 下仅 file 后端才会走到这里
  if (env) return env.startsWith("/") ? env : `${process.cwd()}/${env}`;
  return `${process.cwd()}/data`;
}
export function dbFilePath(): string {
  return `${dataDir()}/db.json`;
}

export class FileStorage implements DbStorage {
  kind = "file" as const;
  async read(): Promise<string | null> {
    const { promises: fs } = await import("node:fs");
    try {
      return await fs.readFile(dbFilePath(), "utf8");
    } catch (e: any) {
      if (e?.code === "ENOENT") return null;
      throw e;
    }
  }
  async write(json: string): Promise<void> {
    const { promises: fs } = await import("node:fs");
    await fs.mkdir(dataDir(), { recursive: true });
    const tmp = `${dbFilePath()}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
    await fs.writeFile(tmp, json, "utf8");
    await fs.rename(tmp, dbFilePath());
  }
}

/* ---------------- memory（降级） ---------------- */

export class MemoryStorage implements DbStorage {
  kind = "memory" as const;
  private value: string | null = null;
  async read(): Promise<string | null> { return this.value; }
  async write(json: string): Promise<void> { this.value = json; }
}

/* ---------------- Cloudflare KV ---------------- */

export interface KvBinding {
  get(key: string): Promise<string | null>;
  put(key: string, value: string): Promise<void>;
}

export class KvStorage implements DbStorage {
  kind = "kv" as const;
  constructor(private kv: KvBinding, private key = DB_KV_KEY) {}
  async read(): Promise<string | null> { return this.kv.get(this.key); }
  async write(json: string): Promise<void> { await this.kv.put(this.key, json); }
}

/* ---------------- Cloudflare D1 ---------------- */

export interface D1Binding {
  prepare(sql: string): {
    bind(...values: unknown[]): {
      first<T = Record<string, unknown>>(): Promise<T | null>;
      run(): Promise<unknown>;
    };
    run(): Promise<unknown>;
  };
}

export class D1Storage implements DbStorage {
  kind = "d1" as const;
  private ensured = false;
  constructor(private db: D1Binding, private key = DB_KV_KEY) {}
  private async ensureTable(): Promise<void> {
    if (this.ensured) return;
    await this.db.prepare(
      "CREATE TABLE IF NOT EXISTS icd_kv (k TEXT PRIMARY KEY, v TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT (datetime('now')))",
    ).run();
    this.ensured = true;
  }
  async read(): Promise<string | null> {
    await this.ensureTable();
    const row = await this.db.prepare("SELECT v FROM icd_kv WHERE k = ?").bind(this.key)
      .first<{ v: string }>();
    return row?.v ?? null;
  }
  async write(json: string): Promise<void> {
    await this.ensureTable();
    await this.db.prepare(
      "INSERT INTO icd_kv (k, v, updated_at) VALUES (?, ?, datetime('now')) " +
      "ON CONFLICT(k) DO UPDATE SET v = excluded.v, updated_at = excluded.updated_at",
    ).bind(this.key, json).run();
  }
}

/* ---------------- 解析 ---------------- */

let cached: DbStorage | null = null;
let cachedFor: string | null = null;

/** 仅测试用：清后端缓存，下次按当前 env 重新解析 */
export function __resetStorageForTests(): void {
  cached = null;
  cachedFor = null;
}

async function cloudflareEnv(): Promise<Record<string, any> | null> {
  try {
    // 仅 Workers（OpenNext）环境存在；本地/测试 import 成功但取不到 context 时返回 null
    const mod = await import("@opennextjs/cloudflare");
    const ctx = mod.getCloudflareContext?.();
    return (ctx?.env as Record<string, any>) ?? null;
  } catch {
    return null;
  }
}

export async function resolveStorage(): Promise<DbStorage> {
  const wanted = (process.env.ICD_STORAGE || "file").toLowerCase();
  if (cached && cachedFor === wanted) return cached;
  let storage: DbStorage;
  if (wanted === "memory") {
    storage = new MemoryStorage();
  } else if (wanted === "kv" || wanted === "d1") {
    const env = await cloudflareEnv();
    const binding = wanted === "kv" ? env?.ICD_KV : env?.ICD_DB;
    if (binding) {
      storage = wanted === "kv" ? new KvStorage(binding) : new D1Storage(binding);
    } else {
      console.warn(
        `[icd] ICD_STORAGE=${wanted} 但未找到 Cloudflare 绑定 ${wanted === "kv" ? "ICD_KV" : "ICD_DB"}，` +
        "降级为内存存储：数据不持久化、isolate 回收即丢。部署时请按 docs/Cloudflare部署.md 配置绑定。",
      );
      storage = new MemoryStorage();
    }
  } else {
    if (wanted !== "file") console.warn(`[icd] 未知 ICD_STORAGE=${wanted}，按 file 处理`);
    storage = new FileStorage();
  }
  cached = storage;
  cachedFor = wanted;
  return storage;
}
