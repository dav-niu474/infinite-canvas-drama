import { handle, notFound, ok, routeParams } from "@/lib/server/http";
import { getTask } from "@/lib/server/store";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, ctx: Ctx) {
  return handle(async () => {
    const { id } = await routeParams(ctx);
    const task = await getTask(id);
    if (!task) throw notFound("任务");
    return ok(task);
  });
}
