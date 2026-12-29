import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { classifyModelPurposes, templateById } from "@/lib/server/catalog";
import { migrateProviderInstances } from "@/lib/server/provider-migrate";
import {
  createInstance, deleteInstance, resolveRoute, setRouting,
  syncInstanceModels, testDraftConnection, testInstance, updateInstance,
} from "@/lib/server/provider-center";
import { defaultRouting, type ProviderInstance } from "@/lib/server/provider-types";
import { __resetStoreForTests, readDb, updateDb } from "@/lib/server/store";
import { setupAdminCookie } from "./auth-helper";

let dataDir: string;
beforeAll(async () => {
  dataDir = mkdtempSync(path.join(tmpdir(), "icd-once-"));
  process.env.ICD_DATA_DIR = dataDir;
  await __resetStoreForTests();
  await setupAdminCookie();
});
afterAll(async () => {
  await __resetStoreForTests();
  rmSync(dataDir, { recursive: true, force: true });
  delete process.env.ICD_DATA_DIR;
});

describe("模型用途自动归类", () => {
  it("SenseNova 文本/生图、TTS、视频模型各归其位", () => {
    const sn = templateById("sensenova");
    expect(classifyModelPurposes("sensenova-6.9-flash", sn)).toEqual(["text"]);
    expect(classifyModelPurposes("sensenova-u1.6-lite", sn)).toEqual(["image"]);
    expect(classifyModelPurposes("some-new-u1-pro", sn)).toEqual(["image"]);
    expect(classifyModelPurposes("gpt-4o-mini-tts", templateById("openai"))).toEqual(["voice"]);
    expect(classifyModelPurposes("gpt-image-2", templateById("openai"))).toEqual(["image"]);
    expect(classifyModelPurposes("unknown-model-x", templateById("seedance"))).toEqual(["video"]);
  });
});

describe("一个供应商配置一次", () => {
  it("SenseNova 单实例同时供文本与图片，路由选供应商+模型", async () => {
    const created = await createInstance({
      templateId: "sensenova", name: "SenseNova主", apiKey: "sk-test",
    });
    // 未拉取前模型列表为空，不预置模板模型
    expect(created.models).toEqual([]);
    expect(created.purposes).toEqual([]);
    const inst = await updateInstance(created.id, {
      templateId: "sensenova",
      models: [
        { id: "sensenova-6.9-flash", purposes: ["text"], enabled: true, source: "remote" },
        { id: "sensenova-6.8-flash-lite", purposes: ["text"], enabled: true, source: "remote" },
        { id: "sensenova-u1.6-lite", purposes: ["image"], enabled: true, source: "remote" },
        { id: "sensenova-u1.5-lite", purposes: ["image"], enabled: true, source: "remote" },
      ],
    });
    expect(inst.purposes).toEqual(["text", "image"]);
    expect(inst.defaultModels.text).toBe("sensenova-6.9-flash");
    expect(inst.defaultModels.image).toBe("sensenova-u1.6-lite");
    expect(JSON.stringify(inst)).not.toContain("sk-test");

    await setRouting({
      text: { primaryInstanceId: inst.id, model: "sensenova-6.8-flash-lite" },
      image: { primaryInstanceId: inst.id, model: "sensenova-u1.5-lite" },
    });
    const db = await readDb();
    const text = resolveRoute(db, "text").targets[0];
    const image = resolveRoute(db, "image").targets[0];
    expect(text.adapterId).toBe("openai-text");
    expect(text.model).toBe("sensenova-6.8-flash-lite");
    expect(image.adapterId).toBe("openai-image");
    expect(image.model).toBe("sensenova-u1.5-lite");
    expect(text.instance.id).toBe(image.instance.id);

    // 路由选未启用/不存在模型明确拒绝
    await expect(setRouting({ text: { primaryInstanceId: inst.id, model: "nope" } }))
      .rejects.toThrow(/不在.*已启用的text模型/);
    await deleteInstance(inst.id);
  });

  it("拉取模型归类合并、保留勾选、取消勾选后默认自动顺延", async () => {
    const inst = await createInstance({ templateId: "sensenova", name: "拉取测试", apiKey: "sk-x" });
    const fetchFn = async (url: string, init?: RequestInit) => {
      expect(url).toBe("https://token.sensenova.cn/v1/models");
      expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer sk-x");
      return Response.json({ data: [
        { id: "sensenova-6.9-flash" }, { id: "sensenova-u1.6-lite" },
        { id: "brand-new-chat" }, { id: "brand-new-image-v2" },
      ] });
    };
    const synced = await syncInstanceModels(inst.id, { fetchFn: fetchFn as never });
    const byId = new Map(synced.models.map((m) => [m.id, m]));
    expect(byId.get("brand-new-chat")?.purposes).toEqual(["text"]);
    expect(byId.get("brand-new-image-v2")?.purposes).toEqual(["image"]);
    expect(byId.get("brand-new-chat")?.source).toBe("remote");
    // 模板预置但清单未返回：不进列表
    expect(byId.has("glm-5.2")).toBe(false);
    expect(synced.models.every((m) => m.source === "remote")).toBe(true);
    expect(synced.lastModelsSyncAt).toBeTruthy();

    const unchecked = synced.models.map((m) =>
      m.id === "sensenova-6.9-flash" ? { ...m, enabled: false } : m);
    const updated = await updateInstance(inst.id, { templateId: "sensenova", models: unchecked });
    expect(updated.defaultModels.text).toBe("brand-new-chat");
    await deleteInstance(inst.id);
  });

  it("草稿测试连通：成功给耗时/模型数，失败给明确原因，Key 不落盘", async () => {
    const okFetch = async () => Response.json({ data: [
      { id: "sensenova-6.9-flash" }, { id: "sensenova-u1.6-lite" },
    ] });
    const ok = await testDraftConnection(
      { templateId: "sensenova", apiKey: "sk-draft" }, { fetchFn: okFetch as never });
    expect(ok.ok).toBe(true);
    expect(ok.modelCount).toBe(2);
    expect(ok.latencyMs).toBeGreaterThanOrEqual(0);
    expect(ok.models?.find((m) => m.id === "sensenova-u1.6-lite")?.purposes).toEqual(["image"]);

    const badFetch = async () => new Response("invalid api key", { status: 401 });
    const bad = await testDraftConnection(
      { templateId: "sensenova", apiKey: "sk-bad" }, { fetchFn: badFetch as never });
    expect(bad.ok).toBe(false);
    expect(bad.message).toMatch(/鉴权失败 HTTP 401/);

    const noKey = await testDraftConnection({ templateId: "sensenova", apiKey: "" });
    expect(noKey.ok).toBe(false);
    expect(noKey.message).toContain("未填写 API Key");

    const db = await readDb();
    expect(JSON.stringify(db)).not.toContain("sk-draft");
  });

  it("实例测试连通同步模型并写回 lastTest（含耗时与模型数）", async () => {
    const inst = await createInstance({ templateId: "sensenova", name: "测连通", apiKey: "sk-y" });
    const fetchFn = async () => Response.json({ data: [
      { id: "sensenova-6.9-flash" }, { id: "sensenova-u1-fast" },
    ] });
    const r = await testInstance(inst.id, { fetchFn: fetchFn as never });
    expect(r.ok).toBe(true);
    expect(r.modelCount).toBeGreaterThanOrEqual(2);
    const db = await readDb();
    const saved = db.providerInstances.find((i) => i.id === inst.id);
    expect(saved?.lastTest?.ok).toBe(true);
    expect(saved?.lastTest?.modelCount).toBe(r.modelCount);
    await deleteInstance(inst.id);
  });
});

describe("旧实例数据迁移", () => {
  const legacy = (partial: Partial<ProviderInstance>): ProviderInstance => ({
    id: "x", templateId: "sensenova-text", adapterId: "openai-text", name: "商汤 SenseNova 日日新（文本）",
    channel: "官方直连", group: "default", apiKey: "sk-same",
    baseUrl: "https://token.sensenova.cn/v1", purposes: ["text"], script: "builtin:openai-text",
    enabled: true, concurrency: 2, ratePerMinute: 0, createdAt: "2026-01-01", updatedAt: "",
    models: undefined as never, defaultModels: undefined as never, ...partial,
  });

  it("同 baseURL+Key 的文本/生图旧实例合并为一个，路由重映射", () => {
    const routing = defaultRouting();
    routing.text.primaryInstanceId = "sn-text";
    routing.image.primaryInstanceId = "sn-image";
    routing.image.model = "sensenova-u1.6-lite";
    const db = {
      providerInstances: [
        legacy({ id: "sn-text", model: "sensenova-6.9-flash" }),
        legacy({
          id: "sn-image", templateId: "sensenova-image", adapterId: "openai-image",
          name: "商汤 SenseNova 日日新（生图）", purposes: ["image"], model: "sensenova-u1.6-lite",
          createdAt: "2026-01-02",
        }),
        legacy({ id: "sn-other-key", apiKey: "sk-different", model: "sensenova-6.9-flash" }),
      ],
      routing,
    };
    expect(migrateProviderInstances(db)).toBe(true);
    expect(db.providerInstances).toHaveLength(2); // 合并一对，另一把 Key 保留
    const merged = db.providerInstances.find((i) => i.apiKey === "sk-same")!;
    expect(merged.templateId).toBe("sensenova");
    expect(merged.purposes).toEqual(["text", "image"]);
    expect(merged.defaultModels.text).toBe("sensenova-6.9-flash");
    expect(merged.defaultModels.image).toBe("sensenova-u1.6-lite");
    expect(db.routing.text.primaryInstanceId).toBe(merged.id);
    expect(db.routing.image.primaryInstanceId).toBe(merged.id);
    expect(db.routing.image.model).toBe("sensenova-u1.6-lite");
  });

  it("加载时自动迁移并落盘（updateDb 注入旧数据后读回）", async () => {
    await updateDb((db) => {
      db.providerInstances.push(
        legacy({ id: "old-text", model: "sensenova-6.9-flash" }),
        legacy({
          id: "old-image", templateId: "sensenova-image", adapterId: "openai-image",
          purposes: ["image"], model: "sensenova-u1.6-lite",
        }),
      );
      db.routing.image.primaryInstanceId = "old-image";
    });
    await __resetStoreForTests();
    const db = await readDb();
    const sensenova = db.providerInstances.filter((i) => i.templateId === "sensenova");
    expect(sensenova).toHaveLength(1);
    expect(sensenova[0].purposes).toEqual(["text", "image"]);
    expect(db.routing.image.primaryInstanceId).toBe(sensenova[0].id);
  });
});
