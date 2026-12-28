/** 用量统计：按供应商实例/模型/项目/用途聚合预估 vs 实际成本 */
import { readDb } from "./store";
import type { UsageEvent } from "./provider-types";

export interface UsageBucket {
  key: string;
  calls: number;
  succeeded: number;
  failed: number;
  costEstimate: number;
  costActual: number;
  inputTokens: number;
  outputTokens: number;
  characters: number;
}

export interface UsageReport {
  total: UsageBucket;
  byInstance: UsageBucket[];
  byModel: UsageBucket[];
  byProject: UsageBucket[];
  byPurpose: UsageBucket[];
  recent: UsageEvent[];
}

function bucketize(events: UsageEvent[], keyOf: (e: UsageEvent) => string): UsageBucket[] {
  const map = new Map<string, UsageBucket>();
  for (const e of events) {
    const key = keyOf(e);
    const b = map.get(key) ?? {
      key, calls: 0, succeeded: 0, failed: 0, costEstimate: 0, costActual: 0,
      inputTokens: 0, outputTokens: 0, characters: 0,
    };
    b.calls++;
    if (e.status === "succeeded") b.succeeded++; else b.failed++;
    b.costEstimate = +(b.costEstimate + e.costEstimate).toFixed(4);
    b.costActual = +(b.costActual + e.costActual).toFixed(4);
    b.inputTokens += e.inputTokens ?? 0;
    b.outputTokens += e.outputTokens ?? 0;
    b.characters += e.characters ?? 0;
    map.set(key, b);
  }
  return [...map.values()].sort((a, b) => b.costActual - a.costActual);
}

export async function usageReport(filter: { projectId?: string; instanceId?: string } = {}): Promise<UsageReport> {
  const db = await readDb();
  const events = db.usageEvents.filter((e) =>
    (!filter.projectId || e.projectId === filter.projectId) &&
    (!filter.instanceId || e.instanceId === filter.instanceId));
  const total = bucketize(events, () => "total")[0] ?? {
    key: "total", calls: 0, succeeded: 0, failed: 0, costEstimate: 0, costActual: 0,
    inputTokens: 0, outputTokens: 0, characters: 0,
  };
  return {
    total,
    byInstance: bucketize(events, (e) => e.instanceId),
    byModel: bucketize(events, (e) => e.model),
    byProject: bucketize(events, (e) => e.projectId ?? "(无项目)"),
    byPurpose: bucketize(events, (e) => e.purpose),
    recent: [...events].slice(-50).reverse(),
  };
}
