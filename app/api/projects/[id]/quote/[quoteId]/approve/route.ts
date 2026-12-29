import { handle, ok, parseBody, routeParams } from "@/lib/server/http";
import { approveQuote } from "@/lib/server/tasks";
import { requireProjectAccess } from "@/lib/server/auth";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string; quoteId: string }> };

/**
 * 批准报价并执行：{ providerId?（缺省按用途路由，未配置明确报错）, wait? }。
 * 每行建一个任务（batchId=batch-<quoteId>）异步执行，GET /api/projects/[id]/tasks?batchId= 轮询；
 * wait=true 时等全部跑完再返回。重复批准幂等，不重复扣费；
 * 真实 provider 无 Key 返回 400 missing_key 明确错误，不建任务。
 */
export async function POST(req: Request, ctx: Ctx) {
  return handle(async () => {
    const { id, quoteId } = await routeParams(ctx);
    await requireProjectAccess(req, id);
    const body = await parseBody(req);
    const result = await approveQuote(id, quoteId, {
      providerId: body.providerId, wait: !!body.wait,
    });
    return ok(result);
  });
}
