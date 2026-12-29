import { describe, expect, it } from "vitest";
import { demoProject } from "@/lib/demo";
import { runGates, estimateScriptSeconds } from "@/lib/gates";
import { compileSegment, buildSrt } from "@/lib/compiler";
import { buildQuote, executeQuote, markDownstreamStale, totalSpent } from "@/lib/project";
import { testQuoteExecutor } from "./fake-provider";


describe("质量门", () => {
  it("演示集全部过门", () => {
    const results = runGates(demoProject());
    const failed = results.filter((r) => !r.passed);
    expect(failed, JSON.stringify(failed)).toEqual([]);
    expect(results.length).toBeGreaterThanOrEqual(12);
  });
  it("击穿：段时长超 15s 被拦", () => {
    const p = demoProject();
    p.nodes.find((n) => n.type === "segment")!.data.duration = 20;
    expect(runGates(p).some((r) => r.gateId === "segment-max-15" && !r.passed)).toBe(true);
  });
  it("击穿：节拍认领缺拍被点名", () => {
    const p = demoProject();
    p.nodes.filter((n) => n.type === "segment")[2].data.beatRange = [4, 4];
    const r = runGates(p).find((x) => x.gateId === "beat-claim-coverage");
    expect(r?.passed).toBe(false);
  });
  it("击穿：断裂引用与缺图被拦", () => {
    const p = demoProject();
    p.edges.push({ id: "bad", source: "ghost", target: p.nodes[0].id, role: "upstream" });
    delete p.nodes.find((n) => n.type === "character")!.data.anchor;
    const rs = runGates(p);
    expect(rs.find((r) => r.gateId === "id-refs")?.passed).toBe(false);
    expect(rs.find((r) => r.gateId === "asset-images")?.passed).toBe(false);
  });
  it("时长折算：台词 4.5 字/秒、动作 2.5 秒/拍", () => {
    expect(estimateScriptSeconds([{ kind: "action", text: "走" }, { kind: "dialogue", text: "一二三四五六七八九" }]))
      .toBeCloseTo(2.5 + 2);
  });
});

describe("双协议编译器", () => {
  it("同一段编译出两种协议且带参考编号", () => {
    const p = demoProject();
    const seg = p.nodes.find((n) => n.type === "segment")!;
    const a = compileSegment(p, seg, "seedance");
    const b = compileSegment(p, seg, "minimax-h3");
    expect(a.prompt).toContain("Seedance");
    expect(b.prompt).toContain("MiniMax H3");
    expect(a.prompt).toContain("@图1");
    expect(a.references.length).toBeGreaterThanOrEqual(2);
  });
  it("SRT 由台词本生成", () => {
    const srt = buildSrt(demoProject());
    expect(srt).toContain("老周，今夜还渡吗？");
    expect(srt).toContain("-->");
  });
});

describe("报价、幂等与过期传导", () => {
  it("报价逐段列明且合计正确", () => {
    const q = buildQuote(demoProject());
    expect(q.lines.length).toBe(4); // 3 段视频 + 1 配音
    expect(q.total).toBeCloseTo(q.lines.reduce((s, l) => s + l.subtotal, 0));
    expect(q.total).toBeGreaterThan(0);
  });
  it("批准执行生成 take 与账，重复批准不二次扣费", async () => {
    const p = demoProject();
    const q = buildQuote(p);
    const done = await executeQuote(p, q, testQuoteExecutor);
    expect(done.nodes.filter((n) => n.type === "segment").every((n) => n.takes.length === 1)).toBe(true);
    expect(totalSpent(done)).toBeCloseTo(q.total);
    const again = await executeQuote(done, q, testQuoteExecutor);
    expect(totalSpent(again)).toBeCloseTo(q.total);
    expect(again.ledger.length).toBe(done.ledger.length);
  });
  it("改锚点下游标 stale，重跑报价只算受影响批", async () => {
    const p = demoProject();
    const done = await executeQuote(p, buildQuote(p), testQuoteExecutor);
    const heroine = done.nodes.find((n) => n.title.includes("沈青禾"))!;
    const stale = markDownstreamStale(done, heroine.id, "沈青禾锚点 v2→v3");
    const staleSegs = stale.nodes.filter((n) => n.type === "segment" && n.status === "stale");
    expect(staleSegs.length).toBe(3);
    expect(staleSegs[0].staleReason).toContain("锚点");
    const rq = buildQuote(stale, true);
    expect(rq.lines.every((l) => stale.nodes.find((n) => n.id === l.nodeId)?.status === "stale")).toBe(true);
  });
});
