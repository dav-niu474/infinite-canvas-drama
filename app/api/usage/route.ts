import { handle, ok, query } from "@/lib/server/http";
import { usageReport } from "@/lib/server/usage";
import { requireAdmin } from "@/lib/server/auth";
export const dynamic = "force-dynamic";
/** 用量看板数据：按实例/模型/项目/用途聚合预估vs实际 */
export async function GET(req: Request) {
  return handle(async () => {
    await requireAdmin(req);
    const q = query(req);
    return ok(await usageReport({
      projectId: q.get("projectId") ?? undefined,
      instanceId: q.get("instanceId") ?? undefined,
    }));
  });
}
