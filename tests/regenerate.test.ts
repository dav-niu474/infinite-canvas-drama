import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { GET as projectGET } from "@/app/api/projects/[id]/route";
import { POST as confirmPOST } from "@/app/api/projects/[id]/confirm-gates/route";
import { POST as regenPOST } from "@/app/api/nodes/[id]/regenerate/route";
import { POST as acceptPOST } from "@/app/api/nodes/[id]/regenerate/accept/route";
import { GET as versionsGET } from "@/app/api/nodes/[id]/versions/route";
import { POST as rollbackPOST } from "@/app/api/nodes/[id]/versions/rollback/route";
import { POST as nestedRegenPOST } from "@/app/api/projects/[id]/nodes/[nodeId]/regenerate/route";
import { GET as ledgerGET } from "@/app/api/projects/[id]/ledger/route";
import { __resetStoreForTests } from "@/lib/server/store";
import { setupAdminCookie } from "./auth-helper";
import { installFakeProvider } from "./fake-provider";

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
async function data(res: Response, status = 200): Promise<any> {
  const body = await res.json();
  expect(res.status, JSON.stringify(body)).toBe(status);
  return body.data;
}
const PID = "demo-changan";

beforeAll(async () => {
  dataDir = mkdtempSync(path.join(tmpdir(), "icd-regen-test-"));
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

describe("局部重生成", () => {
  it("大纲爽点带意见重生成：候选有差异且呼应意见、不落库；accept 后版本/stale/确认门回退/入账", async () => {
    // 先勾骨架+锚点门，验证 accept 后回退
    await data(await confirmPOST(req("POST", `/api/projects/${PID}/confirm-gates`, { gateId: "skeleton", approved: true }), ctx({ id: PID })));
    await data(await confirmPOST(req("POST", `/api/projects/${PID}/confirm-gates`, { gateId: "anchor", approved: true }), ctx({ id: PID })));
    const before = await data(await projectGET(req("GET", `/api/projects/${PID}`), ctx({ id: PID })));
    const outline = before.nodes.find((n: any) => n.type === "outline");
    const ledgerBefore = await data(await ledgerGET(req("GET", `/api/projects/${PID}/ledger`), ctx({ id: PID })));

    const result = await data(await regenPOST(
      req("POST", `/api/nodes/${outline.id}/regenerate`, { scope: "outline.shuangdian", instruction: "爽点再狠一点", mode: "instructed" }),
      ctx({ id: outline.id }),
    ), 201);
    expect(result.candidate.newValue).not.toEqual(result.candidate.oldValue);
    expect(JSON.stringify(result.candidate.newValue)).toContain("爽点再狠一点");
    expect(result.candidate.cost).toBeGreaterThan(0);
    // 不落库
    const mid = await data(await projectGET(req("GET", `/api/projects/${PID}`), ctx({ id: PID })));
    expect(mid.nodes.find((n: any) => n.id === outline.id).data.hooks).toEqual(outline.data.hooks);
    expect(mid.confirmGates.find((g: any) => g.id === "skeleton").approved).toBe(true);

    const accepted = await data(await acceptPOST(
      req("POST", `/api/nodes/${outline.id}/regenerate/accept`, { candidate: result.candidate }),
      ctx({ id: outline.id }),
    ));
    expect(accepted.node.data.hooks).toEqual(result.candidate.newValue);
    expect(accepted.version.scope).toBe("outline.shuangdian");
    expect(accepted.version.before).toEqual(outline.data.hooks);
    expect(accepted.staleNodeIds.length).toBeGreaterThan(0);
    expect(accepted.rolledBackGates).toContain("skeleton");
    expect(accepted.rolledBackGates).toContain("anchor");
    expect(accepted.ledgerEntry.amount).toBe(result.candidate.cost);
    const ledgerAfter = await data(await ledgerGET(req("GET", `/api/projects/${PID}/ledger`), ctx({ id: PID })));
    expect(ledgerAfter.entries.length).toBe(ledgerBefore.entries.length + 1);

    // 重复 accept 冲突、不重复扣费
    const dup = await acceptPOST(req("POST", `/api/nodes/${outline.id}/regenerate/accept`, { candidate: result.candidate }), ctx({ id: outline.id }));
    expect(dup.status).toBe(409);
    const ledgerDup = await data(await ledgerGET(req("GET", `/api/projects/${PID}/ledger`), ctx({ id: PID })));
    expect(ledgerDup.entries.length).toBe(ledgerAfter.entries.length);

    // 版本历史 + 回退
    const versions = await data(await versionsGET(req("GET", `/api/nodes/${outline.id}/versions`), ctx({ id: outline.id })));
    expect(versions.versions).toHaveLength(1);
    const rolled = await data(await rollbackPOST(
      req("POST", `/api/nodes/${outline.id}/versions/rollback`, { versionId: versions.versions[0].id }),
      ctx({ id: outline.id }),
    ));
    expect(rolled.node.data.hooks).toEqual(outline.data.hooks);
    expect(rolled.version.source).toBe("rollback");
    const versions2 = await data(await versionsGET(req("GET", `/api/nodes/${outline.id}/versions`), ctx({ id: outline.id })));
    expect(versions2.versions).toHaveLength(2);
  });

  it("角色 setting / 钩子 / 节拍索引 / 分镜 shot 局部候选", async () => {
    const project = await data(await projectGET(req("GET", `/api/projects/${PID}`), ctx({ id: PID })));
    const heroine = project.nodes.find((n: any) => n.type === "character");
    const outline = project.nodes.find((n: any) => n.type === "outline");
    const script = project.nodes.find((n: any) => n.type === "script");
    const segment = project.nodes.find((n: any) => n.type === "segment");

    const c = await data(await regenPOST(req("POST", `/api/nodes/${heroine.id}/regenerate`,
      { scope: "character", instruction: "服装换深色" }), ctx({ id: heroine.id })), 201);
    expect(c.candidate.newValue).toContain("服装换深色");
    expect(c.candidate.newValue).not.toBe(c.candidate.oldValue);

    const h = await data(await nestedRegenPOST(req("POST", `/api/projects/${PID}/nodes/${outline.id}/regenerate`,
      { scope: "hook", mode: "direct" }), ctx({ id: PID, nodeId: outline.id })), 201);
    expect(h.candidate.newValue).toContain("冷开场新版");

    const b = await data(await regenPOST(req("POST", `/api/nodes/${script.id}/regenerate`,
      { scope: "beat.1", instruction: "台词更短" }), ctx({ id: script.id })), 201);
    expect(b.candidate.path).toEqual(["beats", 1]);
    expect(b.candidate.newValue.text).toContain("台词更短");

    const s = await data(await regenPOST(req("POST", `/api/nodes/${segment.id}/regenerate`,
      { scope: "shot.0" }), ctx({ id: segment.id })), 201);
    expect(s.candidate.newValue.frame).not.toBe(s.candidate.oldValue.frame);
  });

  it("图片先报价：未确认不生成；确认后候选，accept 更新锚点版本并入账", async () => {
    const project = await data(await projectGET(req("GET", `/api/projects/${PID}`), ctx({ id: PID })));
    const heroine = project.nodes.find((n: any) => n.type === "character");
    const quoted = await data(await regenPOST(req("POST", `/api/nodes/${heroine.id}/regenerate`,
      { scope: "image", instruction: "深色服装" }), ctx({ id: heroine.id })));
    expect(quoted.requiresQuote).toBe(true);
    expect(quoted.candidate).toBeNull();
    expect(quoted.quote.total).toBeGreaterThan(0);

    const result = await data(await regenPOST(req("POST", `/api/nodes/${heroine.id}/regenerate`,
      { scope: "image", instruction: "深色服装", confirmQuote: true }), ctx({ id: heroine.id })), 201);
    expect(result.candidate.newValue).toContain("https://example.com/test-fake/image.png");
    expect(result.candidate.cost).toBe(quoted.quote.total);
    await data(await confirmPOST(req("POST", `/api/projects/${PID}/confirm-gates`, { gateId: "anchor", approved: true }), ctx({ id: PID })));
    const accepted = await data(await acceptPOST(req("POST", `/api/nodes/${heroine.id}/regenerate/accept`,
      { candidate: result.candidate }), ctx({ id: heroine.id })));
    expect(accepted.node.data.anchor).toBe(result.candidate.newValue);
    expect(accepted.node.data.anchorVersion).toBe(heroine.data.anchorVersion + 1);
    expect(accepted.rolledBackGates).toContain("anchor");
  });

  it("错误：未知 scope / instructed 无意见 / 节点不存在 / 真实 LLM 无 Key", async () => {
    const project = await data(await projectGET(req("GET", `/api/projects/${PID}`), ctx({ id: PID })));
    const outline = project.nodes.find((n: any) => n.type === "outline");
    let res = await regenPOST(req("POST", `/api/nodes/${outline.id}/regenerate`, { scope: "nope" }), ctx({ id: outline.id }));
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("invalid_scope");
    res = await regenPOST(req("POST", `/api/nodes/${outline.id}/regenerate`, { scope: "hook", mode: "instructed" }), ctx({ id: outline.id }));
    expect(res.status).toBe(400);
    res = await regenPOST(req("POST", "/api/nodes/nope/regenerate", { scope: "hook" }), ctx({ id: "nope" }));
    expect(res.status).toBe(404);
    res = await regenPOST(req("POST", `/api/nodes/${outline.id}/regenerate`,
      { scope: "hook", providerId: "openai-text" }), ctx({ id: outline.id }));
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("missing_key");
  });
});
