import { afterEach, describe, expect, it } from "vitest";
import {
  D1Storage, KvStorage, MemoryStorage, resolveStorage, __resetStorageForTests,
  type D1Binding, type KvBinding,
} from "@/lib/server/storage";

afterEach(() => {
  delete process.env.ICD_STORAGE;
  __resetStorageForTests();
});

describe("storage backends", () => {
  it("memory roundtrip, empty reads null", async () => {
    const s = new MemoryStorage();
    expect(await s.read()).toBeNull();
    await s.write('{"a":1}');
    expect(await s.read()).toBe('{"a":1}');
  });

  it("kv adapter uses icd:db:v1 key", async () => {
    const map = new Map<string, string>();
    const kv: KvBinding = {
      get: async (k) => map.get(k) ?? null,
      put: async (k, v) => { map.set(k, v); },
    };
    const s = new KvStorage(kv);
    expect(await s.read()).toBeNull();
    await s.write('{"projects":[]}');
    expect(map.get("icd:db:v1")).toBe('{"projects":[]}');
    expect(await s.read()).toBe('{"projects":[]}');
  });

  it("d1 adapter creates table and upserts single row", async () => {
    const rows = new Map<string, string>();
    const sqls: string[] = [];
    const d1 = {
      prepare(sql: string) {
        sqls.push(sql);
        return {
          bind(...values: unknown[]) {
            return {
              first: async () => {
                const v = rows.get(String(values[0]));
                return v === undefined ? null : { v };
              },
              run: async () => { rows.set(String(values[0]), String(values[1])); },
            };
          },
          run: async () => undefined,
        };
      },
    };
    const s = new D1Storage(d1 as unknown as D1Binding);
    expect(await s.read()).toBeNull();
    await s.write('{"v":1}');
    await s.write('{"v":2}');
    expect(await s.read()).toBe('{"v":2}');
    expect(rows.size).toBe(1);
    expect(sqls.some((q) => q.includes("CREATE TABLE IF NOT EXISTS icd_kv"))).toBe(true);
    expect(sqls.some((q) => q.includes("ON CONFLICT(k) DO UPDATE"))).toBe(true);
  });

  it("resolveStorage: default file, memory explicit, kv without binding degrades to memory", async () => {
    expect((await resolveStorage()).kind).toBe("file");
    process.env.ICD_STORAGE = "memory";
    __resetStorageForTests();
    expect((await resolveStorage()).kind).toBe("memory");
    process.env.ICD_STORAGE = "kv";
    __resetStorageForTests();
    // 测试环境无 Cloudflare 绑定：必须降级 memory 并 warn，而不是假装持久化
    expect((await resolveStorage()).kind).toBe("memory");
  });
});
