import { handle, ok, parseBody, routeParams } from "@/lib/server/http";
import { rollbackVersion } from "@/lib/server/regenerate";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };
/** 回退到某版本之前的值：{versionId, projectId?} */
export async function POST(req: Request, ctx: Ctx) {
  return handle(async () => {
    const { id } = await routeParams(ctx);
    return ok(await rollbackVersion(id, await parseBody(req)));
  });
}
