import { handle, notFound, ok, parseBody, routeParams } from "@/lib/server/http";
import { ensureEpisodes, getProjectRaw, updateProject } from "@/lib/server/store";
import { requireProjectAccess } from "@/lib/server/auth";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string; epId: string }> };

export async function GET(req: Request, ctx: Ctx) {
  return handle(async () => {
    const { id, epId } = await routeParams(ctx);
    await requireProjectAccess(req, id);
    const project = await getProjectRaw(id);
    if (!project) throw notFound("项目");
    ensureEpisodes(project);
    const ep = project.episodes?.find((e) => e.id === epId);
    if (!ep) throw notFound("集");
    return ok({ ...ep, nodes: project.nodes.filter((n) => ep.nodeIds.includes(n.id)) });
  });
}

/** 改 title / status / synopsis / nodeIds */
export async function PATCH(req: Request, ctx: Ctx) {
  return handle(async () => {
    const { id, epId } = await routeParams(ctx);
    await requireProjectAccess(req, id);
    const body = await parseBody(req);
    const ep = await updateProject(id, (p) => {
      ensureEpisodes(p);
      const target = p.episodes?.find((e) => e.id === epId);
      if (!target) throw notFound("集");
      if (typeof body.title === "string") target.title = body.title;
      if (typeof body.status === "string") target.status = body.status as typeof target.status;
      if (body.synopsis !== undefined) target.synopsis = body.synopsis;
      if (Array.isArray(body.nodeIds)) target.nodeIds = body.nodeIds.filter((n: unknown) => typeof n === "string");
      p.revision += 1;
      return { ...target };
    });
    return ok(ep);
  });
}
