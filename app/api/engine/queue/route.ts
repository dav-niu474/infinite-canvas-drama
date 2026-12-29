import { handle, ok, parseBody } from "@/lib/server/http";
import { executionQueue } from "@/lib/server/queue";
import { readDb, updateDb } from "@/lib/server/store";
import { requireAdmin } from "@/lib/server/auth";
export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  return handle(async () => {
    await requireAdmin(req);
    const db = await readDb();
    return ok({ config: db.engineConfig, queue: executionQueue.stats() });
  });
}
/** 引擎配置：{ globalConcurrency?, defaultTimeoutMs?, defaultMaxRetries? } */
export async function PUT(req: Request) {
  return handle(async () => {
    await requireAdmin(req);
    const body = await parseBody(req);
    const config = await updateDb((db) => {
      if (body.globalConcurrency !== undefined) db.engineConfig.globalConcurrency = Math.max(1, Number(body.globalConcurrency) || 1);
      if (body.defaultTimeoutMs !== undefined) db.engineConfig.defaultTimeoutMs = Math.max(1000, Number(body.defaultTimeoutMs) || 120000);
      if (body.defaultMaxRetries !== undefined) db.engineConfig.defaultMaxRetries = Math.max(0, Number(body.defaultMaxRetries) || 0);
      return db.engineConfig;
    });
    executionQueue.setGlobalConcurrency(config.globalConcurrency);
    return ok({ config, queue: executionQueue.stats() });
  });
}
