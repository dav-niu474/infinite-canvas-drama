import { handle, ok, parseBody, routeParams } from "@/lib/server/http";
import { rollbackVersion } from "@/lib/server/regenerate";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string; nodeId: string }> };
export async function POST(req: Request, ctx: Ctx) {
  return handle(async () => {
    const { id, nodeId } = await routeParams(ctx);
    return ok(await rollbackVersion(nodeId, { ...(await parseBody(req)), projectId: id }));
  });
}
