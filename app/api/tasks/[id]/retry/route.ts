import { handle, ok, parseBody, routeParams } from "@/lib/server/http";
import { retryTask } from "@/lib/server/tasks";
import { requireTaskAccess } from "@/lib/server/auth";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** 重试失败任务：{ wait? } */
export async function POST(req: Request, ctx: Ctx) {
  return handle(async () => {
    const { id } = await routeParams(ctx);
    await requireTaskAccess(req, id);
    const body = await parseBody(req);
    return ok(await retryTask(id, { wait: !!body.wait }));
  });
}
