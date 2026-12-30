import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { ApiError, createApiClient } from "@/lib/api-client";
import { GET as confirmGatesGET, POST as confirmGatesPOST } from "@/app/api/projects/[id]/confirm-gates/route";
import { GET as projectsGET } from "@/app/api/projects/route";
import { __resetStoreForTests } from "@/lib/server/store";
import { setupAdminCookie } from "./auth-helper";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status, headers: { "Content-Type": "application/json" },
  });
}

describe("lib/api-client 类型化封装", () => {
  it("成功解包 {data}，路径/方法/body 正确", async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const client = createApiClient("", (async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return jsonResponse({ data: { id: "q1", total: 3 } }, 201);
    }) as typeof fetch);
    const quote = await client.createQuote("p 1", { onlyStale: true });
    expect(quote).toEqual({ id: "q1", total: 3 });
    expect(calls[0].url).toBe("/api/projects/p%201/quote");
    expect(calls[0].init?.method).toBe("POST");
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ onlyStale: true });
  });

  it("错误 {error:{code,message}} 抛 ApiError 带 code/status", async () => {
    const client = createApiClient("", (async () =>
      jsonResponse({ error: { code: "missing_key", message: "未配置 Key" } }, 400)) as typeof fetch);
    await expect(client.approveQuote("p1", "q1", { providerId: "seedance" }))
      .rejects.toMatchObject({ name: "ApiError", code: "missing_key", status: 400, message: "未配置 Key" });
  });

  it("网络失败抛 ApiError network_error（不静默回退）", async () => {
    const client = createApiClient("", (async () => { throw new TypeError("fetch failed"); }) as typeof fetch);
    const err = await client.listProjects().catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.code).toBe("network_error");
    expect(err.status).toBe(0);
  });

  it("waitForProjectTasks 轮询到终态并回调进度", async () => {
    let n = 0;
    const client = createApiClient("", (async () => {
      n += 1;
      const status = n < 3 ? "running" : "succeeded";
      return jsonResponse({ data: [{ id: "t1", status }] });
    }) as typeof fetch);
    const seen: string[] = [];
    const done = await client.waitForProjectTasks("p1", { batchId: "batch-q1" }, {
      intervalMs: 1, onUpdate: (ts) => seen.push(ts[0].status),
    });
    expect(done[0].status).toBe("succeeded");
    expect(seen).toEqual(["running", "running", "succeeded"]);
  });

  it("export 返回裸文本，错误仍解析 {error}", async () => {
    const okClient = createApiClient("", (async () =>
      new Response("1\n00:00:00,000 --> 00:00:01,000\n台词\n")) as typeof fetch);
    expect(await okClient.exportSrt("p1")).toContain("台词");
    const errClient = createApiClient("", (async () =>
      jsonResponse({ error: { code: "not_found", message: "项目不存在" } }, 404)) as typeof fetch);
    await expect(errClient.exportProject("nope"))
      .rejects.toMatchObject({ code: "not_found", status: 404 });
  });
});

describe("confirm-gates 端点", () => {
  let dataDir: string;
  let cookie = "";
  const ctx = { params: Promise.resolve({ id: "demo-changan" }) };
  const req = (body: unknown) => new Request("http://test/api/projects/demo-changan/confirm-gates", {
    method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie }, body: JSON.stringify(body),
  });
  const getReq = () => new Request("http://test", { headers: { Cookie: cookie } });

  beforeAll(async () => {
    dataDir = mkdtempSync(path.join(tmpdir(), "icd-confirm-gates-test-"));
    process.env.ICD_DATA_DIR = dataDir;
    await __resetStoreForTests();
    cookie = await setupAdminCookie(); // 首个用户=管理员，接管种子 demo 项目
    await projectsGET(getReq());
  });
  afterAll(async () => {
    await __resetStoreForTests();
    delete process.env.ICD_DATA_DIR;
    rmSync(dataDir, { recursive: true, force: true });
  });

  it("GET 列表 → POST 设置 approved 写 approvedAt → 取消清除", async () => {
    const list = (await (await confirmGatesGET(getReq(), ctx)).json()).data;
    expect(list.map((g: any) => g.id)).toEqual(["skeleton", "anchor", "quote", "final-review"]);

    const approved = (await (await confirmGatesPOST(req({ gateId: "skeleton", approved: true }), ctx)).json()).data;
    const skeleton = approved.find((g: any) => g.id === "skeleton");
    expect(skeleton.approved).toBe(true);
    expect(skeleton.approvedAt).toBeTruthy();

    const cancelled = (await (await confirmGatesPOST(req({ gateId: "skeleton", approved: false }), ctx)).json()).data;
    expect(cancelled.find((g: any) => g.id === "skeleton").approved).toBe(false);
    expect(cancelled.find((g: any) => g.id === "skeleton").approvedAt).toBeUndefined();
  });

  it("未知 gateId 返回 invalid_gate，项目不存在 404", async () => {
    const bad = await confirmGatesPOST(req({ gateId: "nope", approved: true }), ctx);
    expect(bad.status).toBe(400);
    expect((await bad.json()).error.code).toBe("invalid_gate");
    const missing = await confirmGatesGET(getReq(),
      { params: Promise.resolve({ id: "no-such" }) });
    expect(missing.status).toBe(404);
  });
});
