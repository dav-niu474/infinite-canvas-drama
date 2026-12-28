import type { Project, Quote, QuoteLine } from "./types";
import { fingerprint, uid } from "./types";
import { PRICES, adapterFor } from "./providers";

/** 下游过期传导（§4.4）：资产变更 → 依赖节点标 stale 并点名原因，只标记不删除 */
export function markDownstreamStale(p: Project, changedNodeId: string, reason: string): Project {
  const downstream = new Set<string>();
  const queue = [changedNodeId];
  while (queue.length) {
    const cur = queue.shift()!;
    for (const e of p.edges.filter((x) => x.source === cur)) {
      if (!downstream.has(e.target)) { downstream.add(e.target); queue.push(e.target); }
    }
  }
  return {
    ...p, revision: p.revision + 1,
    nodes: p.nodes.map((n) =>
      downstream.has(n.id) && (n.status === "completed" || n.takes.length > 0)
        ? { ...n, status: "stale" as const, staleReason: reason }
        : n),
  };
}

/** 报价单：逐段模型/单价/小计 + 预算对照；只算待生成或 stale 节点（一键重跑只算受影响批） */
export function buildQuote(p: Project, onlyStale = false): Quote {
  const lines: QuoteLine[] = [];
  for (const n of p.nodes) {
    const wanted = onlyStale ? n.status === "stale" : n.status !== "completed";
    if (!wanted) continue;
    if (n.type === "segment") {
      const dur = Number(n.data.duration ?? 0);
      lines.push({ nodeId: n.id, title: n.title, kind: "video", model: "seedance/mock", spec: `${dur}s · ${p.meta.aspect}`, unitPrice: PRICES.videoPerSecond, quantity: dur, subtotal: +(dur * PRICES.videoPerSecond).toFixed(2) });
    } else if (n.type === "voice") {
      const chars = ((n.data.lines as { text: string }[]) ?? []).reduce((s, l) => s + l.text.length, 0);
      lines.push({ nodeId: n.id, title: n.title, kind: "voice", model: "tts/mock", spec: `${chars} 字`, unitPrice: PRICES.voicePerChar, quantity: chars, subtotal: +(chars * PRICES.voicePerChar).toFixed(2) });
    }
  }
  const total = +lines.reduce((s, l) => s + l.subtotal, 0).toFixed(2);
  const idempotencyKey = fingerprint(lines.map((l) => `${l.nodeId}:${l.subtotal}`).join("|") + p.revision);
  return { id: uid("quote"), idempotencyKey, createdAt: new Date().toISOString(), lines, total, budget: p.meta.budget, status: "pending" };
}

/**
 * 批准后执行生成：幂等键防重复扣费——同一报价重复批准直接返回原项目不二次执行。
 * 逐节点生成 → take 不可变快照 + 用量账逐笔。
 */
export async function executeQuote(p: Project, quote: Quote, providerId = "mock"): Promise<Project> {
  if (p.ledger.some((l) => l.idempotencyKey === quote.idempotencyKey && l.kind === "charge")) return p;
  let cur: Project = {
    ...p,
    quotes: [...p.quotes.filter((q) => q.id !== quote.id), { ...quote, status: "executed" }],
    confirmGates: p.confirmGates.map((g) => g.id === "quote" ? { ...g, approved: true, approvedAt: new Date().toISOString() } : g),
  };
  const adapter = adapterFor(cur, providerId);
  for (const line of quote.lines) {
    const node = cur.nodes.find((n) => n.id === line.nodeId);
    if (!node) continue;
    const result = await adapter.generate({ project: cur, node, idempotencyKey: `${quote.idempotencyKey}:${node.id}` });
    cur = {
      ...cur,
      nodes: cur.nodes.map((n) => n.id === node.id ? {
        ...n, status: "completed" as const, staleReason: undefined, lastCost: result.cost,
        takes: [...n.takes, {
          id: uid("take"), createdAt: new Date().toISOString(), model: result.model,
          providerId, prompt: result.prompt, params: { spec: line.spec },
          inputFingerprint: fingerprint(result.prompt), output: result.output, cost: result.cost,
        }],
        activeTakeIndex: n.takes.length, revision: n.revision + 1,
      } : n),
      ledger: [...cur.ledger, {
        id: uid("ledger"), at: new Date().toISOString(), nodeId: node.id, kind: "charge" as const,
        amount: result.cost, note: `${line.title} · ${result.model}`, idempotencyKey: quote.idempotencyKey,
      }],
    };
  }
  // 分镜段生成产出同步到对应视频节点（报价只按分镜段计价，不重复扣费）
  cur = {
    ...cur,
    nodes: cur.nodes.map((n) => {
      if (n.type !== "video") return n;
      const segEdge = cur.edges.find((e) => e.target === n.id && e.role === "upstream");
      const seg = cur.nodes.find((x) => x.id === (segEdge?.source ?? n.data.segmentId));
      const segTake = seg && seg.activeTakeIndex >= 0 ? seg.takes[seg.activeTakeIndex] : undefined;
      if (!seg || seg.status !== "completed" || !segTake) return n;
      if (n.takes.some((t) => t.params?.syncedFrom === seg.id && t.output === segTake.output)) {
        return { ...n, status: "completed" as const, staleReason: undefined };
      }
      return {
        ...n, status: "completed" as const, staleReason: undefined,
        takes: [...n.takes, {
          id: uid("take"), createdAt: new Date().toISOString(), model: segTake.model,
          providerId: segTake.providerId, prompt: segTake.prompt,
          params: { syncedFrom: seg.id }, inputFingerprint: segTake.inputFingerprint,
          output: segTake.output, cost: 0,
        }],
        activeTakeIndex: n.takes.length, revision: n.revision + 1,
      };
    }),
  };
  // 剪辑/QC 在素材齐后标记完成（Mock 合成）
  cur = {
    ...cur,
    nodes: cur.nodes.map((n) =>
      (n.type === "editor" || n.type === "qc") && n.status !== "completed"
        ? { ...n, status: "completed" as const, takes: [...n.takes, { id: uid("take"), createdAt: new Date().toISOString(), model: "mock-ffmpeg", providerId: "mock", prompt: n.title, params: {}, inputFingerprint: fingerprint(n.id), output: n.type === "editor" ? "mock://film/episode-1.mp4" : "QC 报告：四项基础检查通过（Mock）", cost: 0 }], activeTakeIndex: n.takes.length }
        : n),
  };
  return cur;
}

export const totalSpent = (p: Project) =>
  +p.ledger.filter((l) => l.kind === "charge").reduce((s, l) => s + l.amount, 0).toFixed(2);
