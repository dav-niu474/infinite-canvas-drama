import { handle, ok, parseBody, routeParams } from "@/lib/server/http";
import { rollbackVersion } from "@/lib/server/regenerate";
import { requireProjectAccess } from "@/lib/server/auth";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string; nodeId: string }> };
export async function POST(req: Request, ctx: Ctx) {
  return handle(async () => {
    const { id, nodeId } = await routeParams(ctx);
    await requireProjectAccess(req, id);
    return ok(await rollbackVersion(nodeId, { ...(await parseBody(req)), projectId: id }));
  });
}
