import { handle, ok, parseBody, query, routeParams } from "@/lib/server/http";
import { regenerateCandidate } from "@/lib/server/regenerate";
import { requireNodeAccess } from "@/lib/server/auth";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };
/** 局部重生成候选（不落库）：{scope, instruction?, mode?, providerId?, projectId?, confirmQuote?}；图片未确认报价只回 quote */
export async function POST(req: Request, ctx: Ctx) {
  return handle(async () => {
    const { id } = await routeParams(ctx);
    await requireNodeAccess(req, id);
    const body = await parseBody(req);
    const result = await regenerateCandidate(id, { scope: body.scope, ...body, projectId: body.projectId ?? query(req).get("projectId") ?? undefined });
    return ok(result, result.candidate ? 201 : 200);
  });
}
