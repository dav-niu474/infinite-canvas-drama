import { handle, ok, parseBody, routeParams } from "@/lib/server/http";
import { acceptCandidate } from "@/lib/server/regenerate";
import { requireNodeAccess } from "@/lib/server/auth";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };
/** 接受候选：{candidate} → 替换局部字段+版本历史+下游 stale+确认门回退+入账 */
export async function POST(req: Request, ctx: Ctx) {
  return handle(async () => {
    const { id } = await routeParams(ctx);
    await requireNodeAccess(req, id);
    return ok(await acceptCandidate(id, await parseBody(req)));
  });
}
