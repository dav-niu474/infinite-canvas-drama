import { handle, notFound, ok, parseBody, routeParams } from "@/lib/server/http";
import { getStaging, saveStaging } from "@/lib/server/staging-service";
import { getProjectRaw } from "@/lib/server/store";
import { requireProjectAccess } from "@/lib/server/auth";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** 读站位（结构化：认图物件/俯视坐标/走位句） */
export async function GET(req: Request, ctx: Ctx) {
  return handle(async () => {
    const { id } = await routeParams(ctx);
    await requireProjectAccess(req, id);
    const project = await getProjectRaw(id);
    if (!project) throw notFound("项目");
    return ok(getStaging(project));
  });
}

/** 保存拖拽站位：{ placements, extras? } → 走位句程序生成 + 下游标过期 */
export async function PUT(req: Request, ctx: Ctx) {
  return handle(async () => {
    const { id } = await routeParams(ctx);
    await requireProjectAccess(req, id);
    const body = await parseBody(req);
    return ok(await saveStaging(id, body));
  });
}
