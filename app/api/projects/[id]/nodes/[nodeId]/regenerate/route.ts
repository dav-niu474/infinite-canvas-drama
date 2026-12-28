import { handle, ok, parseBody, routeParams } from "@/lib/server/http";
import { regenerateCandidate } from "@/lib/server/regenerate";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string; nodeId: string }> };
export async function POST(req: Request, ctx: Ctx) {
  return handle(async () => {
    const { id, nodeId } = await routeParams(ctx);
    const body = await parseBody(req);
    const result = await regenerateCandidate(nodeId, { ...body, scope: body.scope, projectId: id });
    return ok(result, result.candidate ? 201 : 200);
  });
}
