import { handle, notFound, ok, routeParams } from "@/lib/server/http";
import { getTask } from "@/lib/server/store";
import { requireTaskAccess } from "@/lib/server/auth";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, ctx: Ctx) {
  return handle(async () => {
    const { id } = await routeParams(ctx);
    await requireTaskAccess(req, id);
    const task = await getTask(id);
    if (!task) throw notFound("任务");
    return ok(task);
  });
}
