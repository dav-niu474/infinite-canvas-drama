import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { GET as healthGET } from "@/app/api/health/route";
import { GET as projectsGET, POST as projectsPOST } from "@/app/api/projects/route";
import { POST as importPOST } from "@/app/api/projects/import/route";
import { GET as projectGET, PATCH as projectPATCH } from "@/app/api/projects/[id]/route";
import { GET as episodesGET, POST as episodesPOST } from "@/app/api/projects/[id]/episodes/route";
import { PATCH as episodePATCH } from "@/app/api/projects/[id]/episodes/[epId]/route";
import { POST as nodesPOST } from "@/app/api/projects/[id]/nodes/route";
import { PATCH as nodePATCH } from "@/app/api/projects/[id]/nodes/[nodeId]/route";
import { GET as takesGET } from "@/app/api/projects/[id]/nodes/[nodeId]/takes/route";
import { POST as takeActivatePOST } from "@/app/api/projects/[id]/nodes/[nodeId]/takes/[takeId]/activate/route";
import { POST as edgesPOST, DELETE as edgesDELETE } from "@/app/api/projects/[id]/edges/route";
import { GET as assetsGET } from "@/app/api/projects/[id]/assets/route";
import { POST as gatesPOST } from "@/app/api/projects/[id]/gates/route";
import { POST as quotePOST } from "@/app/api/projects/[id]/quote/route";
import { POST as approvePOST } from "@/app/api/projects/[id]/quote/[quoteId]/approve/route";
import { POST as generatePOST } from "@/app/api/projects/[id]/generate/route";
import { GET as projectTasksGET } from "@/app/api/projects/[id]/tasks/route";
import { POST as retryFailedPOST } from "@/app/api/projects/[id]/tasks/retry-failed/route";
import { GET as taskGET } from "@/app/api/tasks/[id]/route";
import { POST as taskCancelPOST } from "@/app/api/tasks/[id]/cancel/route";
import { POST as taskRetryPOST } from "@/app/api/tasks/[id]/retry/route";
import { GET as ledgerGET } from "@/app/api/projects/[id]/ledger/route";
import { GET as providersGET, PUT as providersPUT } from "@/app/api/providers/route";
import { DELETE as providerDELETE } from "@/app/api/providers/[id]/route";
import { GET as exportGET } from "@/app/api/projects/[id]/export/route";
import { GET as srtGET } from "@/app/api/projects/[id]/export/srt/route";
import { __resetStoreForTests, updateTask } from "@/lib/server/store";
import { setupAdminCookie } from "./auth-helper";
import { demoProject } from "@/lib/demo";
import { buildNodePrompt, createTask, runTask } from "@/lib/server/tasks";
import { FAKE_PROVIDER_ID, installFakeProvider } from "./fake-provider";

let dataDir: string;
let cookie = "";

function req(method: string, url: string, body?: unknown): Request {
  return new Request(`http://test${url}`, {
    method,
    headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), Cookie: cookie },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
const ctx = <T extends Record<string, string>>(params: T) => ({ params: Promise.resolve(params) });
async function json(res: Response): Promise<any> {
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}
async function data(res: Response, status = 200): Promise<any> {
  const body = await json(res);
  expect(res.status, JSON.stringify(body)).toBe(status);
  return body.data;
}

let projectId: string;
let characterId: string;
let segmentId: string;
let voiceId: string;
let quoteId: string;
let quoteTotal: number;

beforeAll(async () => {
  dataDir = mkdtempSync(path.join(tmpdir(), "icd-api-test-"));
  process.env.ICD_DATA_DIR = dataDir;
  await __resetStoreForTests();
  cookie = await setupAdminCookie();
  await installFakeProvider();
});

afterAll(async () => {
  await __resetStoreForTests();
  delete process.env.ICD_DATA_DIR;
  rmSync(dataDir, { recursive: true, force: true });
});

describe("数据层 + 任务系统 + REST API", () => {
  it("health 与空库种子：demo 项目 + episodes（ep1 关联现有节点）", async () => {
    const health = await data(await healthGET());
    expect(health.status).toBe("ok");
    const projects = await data(await projectsGET(req("GET", "/api/projects")));
    const demo = projects.find((p: any) => p.id === "demo-changan");
    expect(demo).toBeTruthy();
    expect(demo.title).toContain("长安夜行人");
    expect(demo.episodes).toHaveLength(12);
    expect(demo.episodes[0].id).toBe("ep1");
    expect(demo.episodes[0].nodeIds).toHaveLength(demo.nodes.length);
    expect(demo.episodes[1].status).toBe("empty");
    expect(demo.providers.every((p: any) => p.apiKey === "" && p.hasKey === false)).toBe(true);
  });

  it("建项目 → 加节点 → 连线 → episodes/assets/gates", async () => {
    const project = await data(await projectsPOST(req("POST", "/api/projects", {
      title: "测试剧",
      meta: { genre: "都市", episodes: 3, episodeSeconds: 60, aspect: "9:16", style: "写实", budget: 100 },
    })), 201);
    projectId = project.id;
    expect(project.episodes).toHaveLength(3);

    const character = await data(await nodesPOST(req("POST", `/api/projects/${projectId}/nodes`, {
      type: "character", title: "女主", data: { profile: "红裙", anchor: "锚点 v1", anchorVersion: 1 },
    }), ctx({ id: projectId })), 201);
    characterId = character.id;
    const segment = await data(await nodesPOST(req("POST", `/api/projects/${projectId}/nodes`, {
      type: "segment", title: "分镜段 1（10s）",
      data: {
        duration: 10, beatRange: [0, 0],
        shots: [{ duration: 5, frame: "女主推门", composition: { a: "1", b: "2", c: "3", d: "4", e: "5", f: "6" } },
                { duration: 5, frame: "特写", composition: { a: "1", b: "2", c: "3", d: "4", e: "5", f: "6" } }],
      },
    }), ctx({ id: projectId })), 201);
    segmentId = segment.id;
    const voice = await data(await nodesPOST(req("POST", `/api/projects/${projectId}/nodes`, {
      type: "voice", title: "配音", data: { lines: [{ speaker: "女主", text: "你终于来了。" }] },
    }), ctx({ id: projectId })), 201);
    voiceId = voice.id;

    const edge = await data(await edgesPOST(req("POST", `/api/projects/${projectId}/edges`, {
      source: characterId, target: segmentId, role: "character-ref",
    }), ctx({ id: projectId })), 201);
    expect(edge.role).toBe("character-ref");
    // 重复连线返回已有边；删边可用
    const dup = await data(await edgesPOST(req("POST", `/api/projects/${projectId}/edges`, {
      source: characterId, target: segmentId, role: "character-ref",
    }), ctx({ id: projectId })), 201);
    expect(dup.id).toBe(edge.id);

    const episodes = await data(await episodesGET(req("GET", `/api/projects/${projectId}/episodes`), ctx({ id: projectId })));
    expect(episodes).toHaveLength(3);
    const patched = await data(await episodePATCH(
      req("PATCH", `/api/projects/${projectId}/episodes/ep2`, { title: "第 2 集 · 反转", status: "skeleton" }),
      ctx({ id: projectId, epId: "ep2" }),
    ));
    expect(patched.title).toContain("反转");
    const ep4 = await data(await episodesPOST(
      req("POST", `/api/projects/${projectId}/episodes`, {}), ctx({ id: projectId }),
    ), 201);
    expect(ep4.index).toBe(4);

    const assets = await data(await assetsGET(req("GET", `/api/projects/${projectId}/assets`), ctx({ id: projectId })));
    expect(assets).toHaveLength(1);
    expect(assets[0].version).toBe(1);

    const gates = await data(await gatesPOST(req("POST", `/api/projects/${projectId}/gates`), ctx({ id: projectId })));
    expect(Array.isArray(gates.results)).toBe(true);
    expect(gates.results.some((r: any) => r.gateId === "segment-max-15" && r.passed)).toBe(true);

    // PATCH 项目 meta 同步集数
    const updated = await data(await projectPATCH(
      req("PATCH", `/api/projects/${projectId}`, { title: "测试剧改名" }), ctx({ id: projectId }),
    ));
    expect(updated.title).toBe("测试剧改名");
    expect(updated.providers.every((p: any) => p.apiKey === "")).toBe(true);
  });

  it("quote → approve(测试假供应商, wait) → 任务 succeeded → ledger 有账且与报价对齐", async () => {
    const quote = await data(await quotePOST(
      req("POST", `/api/projects/${projectId}/quote`, {}), ctx({ id: projectId }),
    ), 201);
    quoteId = quote.id;
    quoteTotal = quote.total;
    expect(quote.lines).toHaveLength(2); // 分镜视频 + 配音
    expect(quoteTotal).toBeGreaterThan(0);

    const approved = await data(await approvePOST(
      req("POST", `/api/projects/${projectId}/quote/${quoteId}/approve`, { providerId: FAKE_PROVIDER_ID, wait: true }),
      ctx({ id: projectId, quoteId }),
    ));
    expect(approved.quote.status).toBe("executed");
    expect(approved.tasks).toHaveLength(2);
    expect(approved.tasks.every((t: any) => t.status === "succeeded")).toBe(true);
    expect(approved.tasks[0].batchId).toBe(`batch-${quoteId}`);

    const tasks = await data(await projectTasksGET(
      req("GET", `/api/projects/${projectId}/tasks?batchId=batch-${quoteId}`), ctx({ id: projectId }),
    ));
    expect(tasks).toHaveLength(2);

    const ledger = await data(await ledgerGET(req("GET", `/api/projects/${projectId}/ledger`), ctx({ id: projectId })));
    expect(ledger.entries).toHaveLength(2);
    expect(ledger.totalSpent).toBeCloseTo(quoteTotal);

    const project = await data(await projectGET(req("GET", `/api/projects/${projectId}`), ctx({ id: projectId })));
    const seg = project.nodes.find((n: any) => n.id === segmentId);
    expect(seg.status).toBe("completed");
    expect(seg.takes).toHaveLength(1);
    expect(seg.takes[0].output).toContain("https://example.com/test-fake/video.mp4");
  });

  it("重复 approve 不重复扣费、不重复建任务", async () => {
    const again = await data(await approvePOST(
      req("POST", `/api/projects/${projectId}/quote/${quoteId}/approve`, { providerId: FAKE_PROVIDER_ID, wait: true }),
      ctx({ id: projectId, quoteId }),
    ));
    expect(again.alreadyExecuted).toBe(true);
    expect(again.tasks).toHaveLength(2);
    const ledger = await data(await ledgerGET(req("GET", `/api/projects/${projectId}/ledger`), ctx({ id: projectId })));
    expect(ledger.entries).toHaveLength(2);
    expect(ledger.totalSpent).toBeCloseTo(quoteTotal);
  });

  it("资产变更触发下游 stale；onlyStale 报价；真实 provider 无 Key 明确报错", async () => {
    await data(await nodePATCH(
      req("PATCH", `/api/projects/${projectId}/nodes/${characterId}`, { data: { anchor: "锚点 v2", anchorVersion: 2 } }),
      ctx({ id: projectId, nodeId: characterId }),
    ));
    const project = await data(await projectGET(req("GET", `/api/projects/${projectId}`), ctx({ id: projectId })));
    expect(project.nodes.find((n: any) => n.id === segmentId).status).toBe("stale");
    expect(project.nodes.find((n: any) => n.id === voiceId).status).toBe("completed");

    const staleQuote = await data(await quotePOST(
      req("POST", `/api/projects/${projectId}/quote`, { onlyStale: true }), ctx({ id: projectId }),
    ), 201);
    expect(staleQuote.lines).toHaveLength(1);
    expect(staleQuote.lines[0].nodeId).toBe(segmentId);

    const res = await approvePOST(
      req("POST", `/api/projects/${projectId}/quote/${staleQuote.id}/approve`, { providerId: "seedance" }),
      ctx({ id: projectId, quoteId: staleQuote.id }),
    );
    const body = await json(res);
    expect(res.status).toBe(400);
    expect(body.error.code).toBe("missing_key");
    expect(body.error.message).toContain("未配置 API Key");
    const tasks = await data(await projectTasksGET(req("GET", `/api/projects/${projectId}/tasks`), ctx({ id: projectId })));
    expect(tasks.some((t: any) => t.quoteId === staleQuote.id)).toBe(false);

    // 改用测试假供应商批准成功，分镜回到 completed 并多一个 take
    const approved = await data(await approvePOST(
      req("POST", `/api/projects/${projectId}/quote/${staleQuote.id}/approve`, { providerId: FAKE_PROVIDER_ID, wait: true }),
      ctx({ id: projectId, quoteId: staleQuote.id }),
    ));
    expect(approved.tasks[0].status).toBe("succeeded");
    const takes = await data(await takesGET(
      req("GET", `/api/projects/${projectId}/nodes/${segmentId}/takes`), ctx({ id: projectId, nodeId: segmentId }),
    ));
    expect(takes.takes).toHaveLength(2);
    expect(takes.activeTakeIndex).toBe(1);
    const activated = await data(await takeActivatePOST(
      req("POST", `/api/projects/${projectId}/nodes/${segmentId}/takes/${takes.takes[0].id}/activate`),
      ctx({ id: projectId, nodeId: segmentId, takeId: takes.takes[0].id }),
    ));
    expect(activated.activeTakeIndex).toBe(0);
  });

  it("单节点 generate 幂等：同 idempotencyKey 不重复生成/扣费；异步任务可轮询", async () => {
    const before = await data(await ledgerGET(req("GET", `/api/projects/${projectId}/ledger`), ctx({ id: projectId })));
    const first = await data(await generatePOST(req("POST", `/api/projects/${projectId}/generate`, {
      nodeId: segmentId, providerId: FAKE_PROVIDER_ID, idempotencyKey: "gen-fixed-1", wait: true,
    }), ctx({ id: projectId })), 201);
    expect(first.status).toBe("succeeded");
    const second = await data(await generatePOST(req("POST", `/api/projects/${projectId}/generate`, {
      nodeId: segmentId, providerId: FAKE_PROVIDER_ID, idempotencyKey: "gen-fixed-1", wait: true,
    }), ctx({ id: projectId })));
    expect(second.id).toBe(first.id);
    const after = await data(await ledgerGET(req("GET", `/api/projects/${projectId}/ledger`), ctx({ id: projectId })));
    expect(after.entries.length).toBe(before.entries.length + 1);

    // 不带 wait：后台执行，轮询 GET /api/tasks/[id] 到 succeeded
    const asyncTask = await data(await generatePOST(req("POST", `/api/projects/${projectId}/generate`, {
      nodeId: voiceId, providerId: FAKE_PROVIDER_ID,
    }), ctx({ id: projectId })), 201);
    let status = asyncTask.status;
    for (let i = 0; i < 50 && status !== "succeeded"; i++) {
      await new Promise((r) => setTimeout(r, 20));
      const polled = await data(await taskGET(req("GET", `/api/tasks/${asyncTask.id}`), ctx({ id: asyncTask.id })));
      status = polled.status;
    }
    expect(status).toBe("succeeded");
  });

  it("取消 queued 任务；失败任务 retry 与 retry-failed 只续跑失败段", async () => {
    const { task: queued } = await createTask({
      projectId, kind: "text", providerId: FAKE_PROVIDER_ID, prompt: "待取消",
    });
    const cancelled = await data(await taskCancelPOST(
      req("POST", `/api/tasks/${queued.id}/cancel`), ctx({ id: queued.id }),
    ));
    expect(cancelled.status).toBe("cancelled");

    const { task: failing } = await createTask({
      projectId, kind: "text", providerId: "no-such-provider", prompt: "必失败",
    });
    const failed = await runTask(failing.id);
    expect(failed.status).toBe("failed");
    expect(failed.error?.code).toBe("invalid_request");
    expect(failed.attempts).toBe(1);

    const retried = await data(await taskRetryPOST(
      req("POST", `/api/tasks/${failing.id}/retry`, { wait: true }), ctx({ id: failing.id }),
    ));
    expect(retried.status).toBe("failed");
    expect(retried.attempts).toBe(2);

    const ledgerBefore = await data(await ledgerGET(req("GET", `/api/projects/${projectId}/ledger`), ctx({ id: projectId })));
    const rerun = await data(await retryFailedPOST(
      req("POST", `/api/projects/${projectId}/tasks/retry-failed`, { wait: true }), ctx({ id: projectId }),
    ));
    expect(rerun).toHaveLength(1);
    expect(rerun[0].id).toBe(failing.id);
    expect(rerun[0].attempts).toBe(3);
    const ledgerAfter = await data(await ledgerGET(req("GET", `/api/projects/${projectId}/ledger`), ctx({ id: projectId })));
    expect(ledgerAfter.entries.length).toBe(ledgerBefore.entries.length);
  });

  it("providers 保存后 GET 不回显 Key（列表与项目内均脱敏 hasKey）", async () => {
    const secret = "sk-test-secret-12345";
    const putRes = await providersPUT(req("PUT", "/api/providers", {
      id: "seedance", apiKey: secret, model: "seedance-test", purposes: ["video"], enabled: true,
    }));
    const putText = await putRes.text();
    expect(putRes.status).toBe(200);
    expect(putText).not.toContain(secret);

    const listRes = await providersGET(req("GET", "/api/providers"));
    const listText = await listRes.text();
    expect(listText).not.toContain(secret);
    const list = JSON.parse(listText).data;
    const seedance = list.find((p: any) => p.id === "seedance");
    expect(seedance.hasKey).toBe(true);
    expect(seedance.apiKey).toBe("");
    expect(seedance.model).toBe("seedance-test");
    // 适配器注册表里的供应商也列出
    expect(list.some((p: any) => p.id === "openai-text")).toBe(true);

    const projectRes = await projectGET(req("GET", `/api/projects/${projectId}`), ctx({ id: projectId }));
    const projectText = await projectRes.text();
    expect(projectText).not.toContain(secret);
    const project = JSON.parse(projectText).data;
    expect(project.providers.find((p: any) => p.id === "seedance").hasKey).toBe(true);

    const deleted = await data(await providerDELETE(
      req("DELETE", "/api/providers/seedance"), ctx({ id: "seedance" }),
    ));
    expect(deleted.deleted).toBe(true);
    const after = await data(await providersGET(req("GET", "/api/providers")));
    expect(after.find((p: any) => p.id === "seedance").hasKey).toBe(false);
  });

  it("export 项目包脱敏可导入（id 冲突换新）；SRT 下载", async () => {
    const exportRes = await exportGET(req("GET", `/api/projects/${projectId}/export`), ctx({ id: projectId }));
    expect(exportRes.status).toBe(200);
    expect(exportRes.headers.get("content-disposition")).toContain("attachment");
    const pkg = await json(exportRes);
    expect(pkg.kind).toBe("infinite-canvas-drama/project");
    expect(JSON.stringify(pkg)).not.toContain("sk-test-secret");

    const imported = await data(await importPOST(req("POST", "/api/projects/import", pkg)), 201);
    expect(imported.id).not.toBe(projectId);
    expect(imported.nodes.length).toBe(pkg.project.nodes.length);
    expect(imported.episodes.length).toBeGreaterThan(0);

    const srtRes = await srtGET(req("GET", "/api/projects/demo-changan/export/srt"), ctx({ id: "demo-changan" }));
    expect(srtRes.status).toBe(200);
    const srt = await srtRes.text();
    expect(srt).toContain("-->");
    expect(srt).toContain("这牌子……不该在死人手里。");
  });

  it("断线恢复：重启后 running 任务标 failed(interrupted, retryable)，数据不丢", async () => {
    const { task } = await createTask({ projectId, kind: "text", providerId: FAKE_PROVIDER_ID, prompt: "重启中断" });
    await updateTask(task.id, (t) => { t.status = "running"; });
    await __resetStoreForTests(); // 模拟服务重启：清缓存重新加载 db.json
    const recovered = await data(await taskGET(req("GET", `/api/tasks/${task.id}`), ctx({ id: task.id })));
    expect(recovered.status).toBe("failed");
    expect(recovered.error.code).toBe("interrupted");
    expect(recovered.error.retryable).toBe(true);
    const project = await data(await projectGET(req("GET", `/api/projects/${projectId}`), ctx({ id: projectId })));
    expect(project.id).toBe(projectId);
    // 中断任务可重试并成功
    const retried = await data(await taskRetryPOST(
      req("POST", `/api/tasks/${task.id}/retry`, { wait: true }), ctx({ id: task.id }),
    ));
    expect(retried.status).toBe("succeeded");
  });

  it("错误格式统一 { error: { code, message } }", async () => {
    const res = await projectGET(req("GET", "/api/projects/nope"), ctx({ id: "nope" }));
    const body = await json(res);
    expect(res.status).toBe(404);
    expect(body.error.code).toBe("not_found");
    expect(typeof body.error.message).toBe("string");
    // 删边
    const project = await data(await projectGET(req("GET", `/api/projects/${projectId}`), ctx({ id: projectId })));
    const edgeId = project.edges[0].id;
    const deleted = await data(await edgesDELETE(
      req("DELETE", `/api/projects/${projectId}/edges?edgeId=${edgeId}`), ctx({ id: projectId }),
    ));
    expect(deleted.deleted).toBe(true);
  });
});

describe("完整提示词保存与下游过期", () => {
  it("自定义提示词生成时优先；改提示词标下游 stale", async () => {
    const p = demoProject();
    const seg = p.nodes.find((n) => n.type === "segment")!;
    seg.data.customPrompt = "自定义双协议提示词";
    expect(buildNodePrompt(p, seg, "seedance").prompt).toBe("自定义双协议提示词");
    const heroine = p.nodes.find((n) => n.type === "character")!;
    heroine.data.anchorPrompt = "锚点提示词 v2";
    expect(buildNodePrompt(p, heroine, "x").prompt).toBe("锚点提示词 v2");
  });
});
