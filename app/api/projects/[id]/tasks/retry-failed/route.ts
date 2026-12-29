import { handle, ok, parseBody, routeParams } from "@/lib/server/http";
import { retryFailedTasks } from "@/lib/server/tasks";
import { requireProjectAccess } from "@/lib/server/auth";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** 只续跑失败段：{ batchId?, wait? }，succeeded 任务不动、不重复扣费 */
export async function POST(req: Request, ctx: Ctx) {
  return handle(async () => {
    const { id } = await routeParams(ctx);
    await requireProjectAccess(req, id);
    const body = await parseBody(req);
    return ok(await retryFailedTasks(id, { batchId: body.batchId, wait: !!body.wait }));
  });
}
