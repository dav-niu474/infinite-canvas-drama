import { handle, notFound, ok, parseBody, routeParams } from "@/lib/server/http";
import {
  deleteProject, getProject, sanitizeProject, syncEpisodeCount, updateProject,
} from "@/lib/server/store";
import { requireProjectAccess } from "@/lib/server/auth";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, ctx: Ctx) {
  return handle(async () => {
    const { id } = await routeParams(ctx);
    await requireProjectAccess(req, id);
    const project = await getProject(id);
    if (!project) throw notFound("项目");
    return ok(project);
  });
}

/** 改 title / meta（部分合并，episodes 变化同步集列表）/ novel；providers 不可经此修改，响应脱敏 */
export async function PATCH(req: Request, ctx: Ctx) {
  return handle(async () => {
    const { id } = await routeParams(ctx);
    await requireProjectAccess(req, id);
    const body = await parseBody(req);
    const project = await updateProject(id, (p, db) => {
      if (typeof body.title === "string" && body.title.trim()) p.title = body.title;
      if (body.meta && typeof body.meta === "object") {
        p.meta = { ...p.meta, ...body.meta };
        p.meta.episodes = Math.max(1, Math.floor(Number(p.meta.episodes) || 1));
        syncEpisodeCount(p);
      }
      if (body.novel && typeof body.novel === "object") {
        p.novel = { ...p.novel, ...body.novel };
      }
      p.revision += 1;
      return sanitizeProject(p, db.providerSecrets);
    });
    return ok(project);
  });
}

export async function DELETE(req: Request, ctx: Ctx) {
  return handle(async () => {
    const { id } = await routeParams(ctx);
    await requireProjectAccess(req, id);
    if (!(await deleteProject(id))) throw notFound("项目");
    return ok({ deleted: true, id });
  });
}
