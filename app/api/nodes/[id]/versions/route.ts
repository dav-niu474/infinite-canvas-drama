import { handle, ok, query, routeParams } from "@/lib/server/http";
import { listVersions } from "@/lib/server/regenerate";
import { requireNodeAccess } from "@/lib/server/auth";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };
export async function GET(req: Request, ctx: Ctx) {
  return handle(async () => {
    const { id } = await routeParams(ctx);
    await requireNodeAccess(req, id);
    return ok(await listVersions(id, query(req).get("projectId") ?? undefined));
  });
}
