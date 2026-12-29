import { handle, notFound, ok, query, routeParams } from "@/lib/server/http";
import { getProjectRaw, listTasks } from "@/lib/server/store";
import { requireProjectAccess } from "@/lib/server/auth";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** 项目任务列表：可 ?batchId= / ?status= 过滤（断线重连后轮询恢复进度） */
export async function GET(req: Request, ctx: Ctx) {
  return handle(async () => {
    const { id } = await routeParams(ctx);
    await requireProjectAccess(req, id);
    if (!(await getProjectRaw(id))) throw notFound("项目");
    const q = query(req);
    return ok(await listTasks({
      projectId: id,
      batchId: q.get("batchId") ?? undefined,
      status: q.get("status") ?? undefined,
    }));
  });
}
