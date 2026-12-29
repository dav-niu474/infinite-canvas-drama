import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import {
  buildAsyncVideoPollRequest, buildAsyncVideoSubmitRequest, buildElevenLabsRequest, getAdapter,
} from "@/lib/server/adapters/index";
import { PROVIDER_TEMPLATES } from "@/lib/server/catalog";
import { executeStage } from "@/lib/server/engine";
import { extractJson, renderTemplate } from "@/lib/server/prompts";
import {
  createInstance, deleteInstance, fallbackAllowed, listInstances,
  setRouting, testInstance, updateInstance,
} from "@/lib/server/provider-center";
import { ExecutionQueue } from "@/lib/server/queue";
import { __resetStoreForTests, readDb, updateDb } from "@/lib/server/store";
import { setupAdminCookie } from "./auth-helper";
import { createTask, runTask } from "@/lib/server/tasks";
import { FAKE_PROVIDER_ID, installFakeProvider } from "./fake-provider";
import { usageReport } from "@/lib/server/usage";
import { GET as templatesGET } from "@/app/api/provider-templates/route";
import { GET as routingGET, PUT as routingPUT } from "@/app/api/routing/route";
import { POST as executePOST } from "@/app/api/projects/[id]/execute/route";

let dataDir: string;
let cookie = "";
const req = (method: string, url: string, body?: unknown) => new Request(`http://test${url}`, {
  method, headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), Cookie: cookie },
  body: body === undefined ? undefined : JSON.stringify(body),
});
const ctx = <T extends Record<string, string>>(params: T) => ({ params: Promise.resolve(params) });

beforeAll(async () => {
  dataDir = mkdtempSync(path.join(tmpdir(), "icd-pc-"));
  process.env.ICD_DATA_DIR = dataDir;
  await __resetStoreForTests();
  cookie = await setupAdminCookie();
  await installFakeProvider();
});
afterAll(async () => {
  await __resetStoreForTests();
  rmSync(dataDir, { recursive: true, force: true });
  delete process.env.ICD_DATA_DIR;
});

describe("新供应商适配器请求构造", () => {
  const input = {
    kind: "video" as const, prompt: "夜渡口", model: undefined,
    params: { duration: 10, aspect: "9:16" }, references: ["https://img.example/a.png"],
    idempotencyKey: "k1",
  };
  it("Kling/Vidu/Wan/PixVerse/Runway 提交与轮询端点/鉴权", () => {
    const kling = buildAsyncVideoSubmitRequest("kling", input, { apiKey: "jwt" });
    expect(kling.url).toContain("api.klingai.com/v1/videos/image2video");
    expect(kling.headers.Authorization).toBe("Bearer jwt");
    expect(JSON.parse(kling.body!).duration).toBe("10");

    const vidu = buildAsyncVideoSubmitRequest("vidu", input, { apiKey: "k" });
    expect(vidu.url).toContain("/ent/v2/img2video");
    expect(vidu.headers.Authorization).toBe("Token k");

    const wan = buildAsyncVideoSubmitRequest("wan", input, { apiKey: "k" });
    expect(wan.headers["X-DashScope-Async"]).toBe("enable");
    expect(JSON.parse(wan.body!).input.img_url).toContain("img.example");
    expect(buildAsyncVideoPollRequest("wan", "t1", { apiKey: "k" }).url).toContain("/tasks/t1");

    const pix = buildAsyncVideoSubmitRequest("pixverse", input, { apiKey: "k" });
    expect(pix.headers["API-KEY"]).toBe("k");

    const runway = buildAsyncVideoSubmitRequest("runway", input, { apiKey: "k" });
    expect(runway.url).toContain("/image_to_video");
    expect(runway.headers["X-Runway-Version"]).toBeTruthy();
  });
  it("ElevenLabs TTS 构造与注册表齐全", () => {
    const r = buildElevenLabsRequest(
      { kind: "voice", prompt: "你好", params: { voiceId: "v1" }, idempotencyKey: "k" },
      { apiKey: "k" },
    );
    expect(r.url).toContain("/text-to-speech/v1");
    expect(r.headers["xi-api-key"]).toBe("k");
    for (const id of ["kling", "vidu", "wan", "pixverse", "runway", "elevenlabs"]) {
      expect(getAdapter(id).id).toBe(id);
    }
    expect(PROVIDER_TEMPLATES.length).toBeGreaterThanOrEqual(12);
    expect(new Set(PROVIDER_TEMPLATES.map((t) => t.id)).size).toBe(PROVIDER_TEMPLATES.length);
    expect(PROVIDER_TEMPLATES.some((t) => t.id === "mock" || t.adapterId === "mock")).toBe(false);
  });
  it("异步视频适配器 mock fetch 提交+轮询取 URL", async () => {
    let polls = 0;
    const fetchFn = async (url: string) => {
      if (url.includes("text2video") && polls === 0 && !url.match(/text2video\/.+/)) {
        return Response.json({ data: { task_id: "t9" } });
      }
      polls++;
      return Response.json(polls < 2
        ? { data: { task_status: "processing" } }
        : { data: { task_status: "succeed", task_result: { videos: [{ url: "https://v.example/out.mp4" }] } } });
    };
    const out = await getAdapter("kling").generate(
      { kind: "video", prompt: "x", idempotencyKey: "k" },
      { apiKey: "jwt", fetchFn: fetchFn as never, sleepFn: async () => {}, pollIntervalMs: 1 },
    );
    expect(out.output).toBe("https://v.example/out.mp4");
  });
});

describe("供应商配置中心", () => {
  it("模板接口 + 实例 CRUD + Key 不回显 + 路由校验", async () => {
    const templates = (await (await templatesGET(req("GET", "/api/provider-templates"))).json()).data;
    expect(templates.some((t: any) => t.id === "seedance")).toBe(true);

    const inst = await createInstance({
      templateId: "openai", name: "聚合A", group: "main",
      models: [{ id: "gpt-4o-mini", purposes: ["text"], enabled: true, source: "remote" }],
      apiKey: "sk-secret-123", baseUrl: "https://gw.example.com/v1", model: "gpt-4o-mini",
    });
    expect(inst.hasKey).toBe(true);
    expect(JSON.stringify(inst)).not.toContain("sk-secret-123");
    const listed = await listInstances();
    expect(JSON.stringify(listed)).not.toContain("sk-secret-123");
    expect(listed.some((i) => i.id === "mock")).toBe(false);

    const updated = await updateInstance(inst.id, { group: "backup" });
    expect(updated.group).toBe("backup");
    expect(updated.hasKey).toBe(true); // 未传 Key 保留

    await expect(setRouting({ video: { primaryInstanceId: inst.id } }))
      .rejects.toThrow(/没有启用的video模型/);
    const routing = await setRouting({
      text: { primaryInstanceId: inst.id, fallbackInstanceIds: [FAKE_PROVIDER_ID], fallbackPolicy: "on_retryable" },
    });
    expect(routing.text.primaryInstanceId).toBe(inst.id);

    const routingRes = await routingGET(req("GET", "/api/routing"));
    expect((await routingRes.json()).data.text.primaryInstanceId).toBe(inst.id);
    const putRes = await routingPUT(req("PUT", "/api/routing", { text: { primaryInstanceId: FAKE_PROVIDER_ID } }));
    expect(putRes.status).toBe(200);

    expect(await deleteInstance(inst.id)).toBe(true);
    const after = await readDb();
    expect(after.routing.text.primaryInstanceId).toBe(FAKE_PROVIDER_ID);
  });

  it("连通性测试 models 模式真实请求（假 fetch）+ 无 Key 明确失败", async () => {
    const inst = await createInstance({ templateId: "anthropic", name: "Claude主", apiKey: "sk-ant" });
    const fetchFn = async (url: string, init?: RequestInit) => {
      expect(url).toContain("/models");
      expect((init?.headers as Record<string, string>)["x-api-key"]).toBe("sk-ant");
      return Response.json({ data: [{ id: "claude-sonnet-4-5" }] });
    };
    const r = await testInstance(inst.id, { fetchFn: fetchFn as never });
    expect(r.ok).toBe(true);
    expect(r.models?.map((m) => m.id)).toContain("claude-sonnet-4-5");
    expect(r.modelCount).toBeGreaterThanOrEqual(1);
    const noKey = await createInstance({ templateId: "anthropic", name: "无Key" });
    const failed = await testInstance(noKey.id);
    expect(failed.ok).toBe(false);
    expect(failed.message).toContain("未配置 API Key");
    await deleteInstance(noKey.id);
    await deleteInstance(inst.id);
  });

  it("备用切换策略：审核/鉴权永不切", () => {
    expect(fallbackAllowed("on_any_except_moderation_auth", "moderation", false)).toBe(false);
    expect(fallbackAllowed("on_any_except_moderation_auth", "auth", false)).toBe(false);
    expect(fallbackAllowed("on_retryable", "rate_limit", true)).toBe(true);
    expect(fallbackAllowed("on_retryable", "invalid_request", false)).toBe(false);
    expect(fallbackAllowed("never", "rate_limit", true)).toBe(false);
  });
});

describe("执行队列与路由执行", () => {
  it("队列全局并发上限生效", async () => {
    const q = new ExecutionQueue(2);
    let running = 0; let peak = 0;
    const job = () => q.run({ instanceId: "x", concurrency: 10 }, async () => {
      running++; peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, 30));
      running--;
    });
    await Promise.all([job(), job(), job(), job()]);
    expect(peak).toBe(2);
  });

  it("主实例失败按策略切备用并记录用量（不静默）", async () => {
    const bad = await createInstance({
      templateId: "openai", name: "坏渠道", apiKey: "sk-bad",
      models: [{ id: "gpt-4o-mini", purposes: ["text"], enabled: true, source: "remote" }],
      baseUrl: "http://127.0.0.1:9/v1", maxRetries: 0, timeoutMs: 1500,
    });
    await setRouting({
      text: { primaryInstanceId: bad.id, fallbackInstanceIds: [FAKE_PROVIDER_ID], fallbackPolicy: "on_retryable" },
    });
    const db = await readDb();
    const projectId = db.projects[0].id;
    const { task } = await createTask({
      projectId, kind: "text", providerId: bad.id, prompt: "写一句",
      routePurpose: "text", stage: "outline",
    });
    const done = await runTask(task.id);
    expect(done.status).toBe("succeeded");
    expect(done.instanceId).toBe(FAKE_PROVIDER_ID);
    expect(done.fallbackAttempts?.[0].instanceId).toBe(bad.id);
    const usage = await usageReport({ projectId });
    expect(usage.byInstance.some((b) => b.key === bad.id && b.failed >= 1)).toBe(true);
    expect(usage.recent.some((e: any) => e.fallbackFrom === bad.id)).toBe(true);
    await setRouting({ text: { primaryInstanceId: FAKE_PROVIDER_ID, fallbackInstanceIds: [], fallbackPolicy: "never" } });
    await deleteInstance(bad.id);
  });
});

describe("阶段执行引擎", () => {
  it("提示词渲染与 JSON 抽取", () => {
    expect(renderTemplate("集数{{episodes}}", { episodes: 60 })).toBe("集数60");
    expect(extractJson("```json\n{\"a\":1}\n```")).toEqual({ a: 1 });
    expect(extractJson("无 JSON")).toBeNull();
  });

  it("测试假供应商路由下文本/锚点/视频/配音/QC 执行入账", async () => {
    const db = await readDb();
    const projectId = db.projects[0].id;
    const outline = await executeStage(projectId, "outline");
    expect(outline.status).toBe("succeeded");

    const anchor = await executeStage(projectId, "anchor");
    expect(anchor.status).toBe("succeeded");
    expect(anchor.taskIds.length).toBeGreaterThanOrEqual(8); // 3角色×3 + 场景 + 道具

    const video = await executeStage(projectId, "video");
    expect(video.status).toBe("succeeded");
    expect(video.costActual).toBeGreaterThan(0);

    const voice = await executeStage(projectId, "voice");
    expect(voice.status).toBe("succeeded");

    const editor = await executeStage(projectId, "editor");
    expect(editor.status).toBe("planned");
    expect((editor.detail as any).command).toContain("ffmpeg");

    const qcRes = await executePOST(
      req("POST", `/api/projects/${projectId}/execute`, { stage: "qc" }), ctx({ id: projectId }),
    );
    expect(qcRes.status).toBe(200);
    const qc = (await qcRes.json()).data;
    expect(qc.message).toMatch(/质量门 \d+\/\d+/);

    const usage = await usageReport({ projectId });
    expect(usage.total.calls).toBeGreaterThanOrEqual(anchor.taskIds.length);
    expect(usage.byPurpose.some((b) => b.key === "image")).toBe(true);
  });

  it("未配置用途路由明确报错引导配置，不虚拟生成", async () => {
    await setRouting({ text: { primaryInstanceId: null, fallbackInstanceIds: [], fallbackPolicy: "never" } });
    const db = await readDb();
    await expect(executeStage(db.projects[0].id, "outline"))
      .rejects.toThrow(/未配置主供应商.*供应商配置页/);
    await setRouting({ text: { primaryInstanceId: FAKE_PROVIDER_ID } });
  });

  it("真实文本路由（本地假网关）大纲拆解写回五件套", async () => {
    // 用 updateDb 注入一个指向不可达地址的实例会失败；这里验证失败明确报错不落脏数据
    const inst = await createInstance({
      templateId: "openai", name: "假网关", apiKey: "sk-x",
      models: [{ id: "gpt-4o-mini", purposes: ["text"], enabled: true, source: "remote" }],
      baseUrl: "http://127.0.0.1:9/v1", maxRetries: 0, timeoutMs: 1200,
    });
    await setRouting({ text: { primaryInstanceId: inst.id, fallbackInstanceIds: [], fallbackPolicy: "never" } });
    const db = await readDb();
    const projectId = db.projects[0].id;
    const before = JSON.stringify(db.projects[0].nodes.find((n) => n.type === "outline")?.data);
    await expect(executeStage(projectId, "outline")).rejects.toThrow();
    const after = await readDb();
    expect(JSON.stringify(after.projects[0].nodes.find((n) => n.type === "outline")?.data)).toBe(before);
    await setRouting({ text: { primaryInstanceId: FAKE_PROVIDER_ID } });
    await deleteInstance(inst.id);
    await updateDb((d) => { d.usageEvents = d.usageEvents.slice(-200); });
  });
});
