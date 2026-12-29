import { conflict, handle, ok, parseBody, routeParams } from "@/lib/server/http";
import { ensureEpisodes, getProjectRaw, updateProject } from "@/lib/server/store";
import { notFound } from "@/lib/server/http";
import type { Episode } from "@/lib/types";
import { uid } from "@/lib/types";
import { requireProjectAccess } from "@/lib/server/auth";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, ctx: Ctx) {
  return handle(async () => {
    const { id } = await routeParams(ctx);
    await requireProjectAccess(req, id);
    const project = await getProjectRaw(id);
    if (!project) throw notFound("项目");
    ensureEpisodes(project);
    return ok([...(project.episodes ?? [])].sort((a, b) => a.index - b.index));
  });
}

/** 新增一集：不传 index 时接在现有最大集号之后；meta.episodes 同步抬升 */
export async function POST(req: Request, ctx: Ctx) {
  return handle(async () => {
    const { id } = await routeParams(ctx);
    await requireProjectAccess(req, id);
    const body = await parseBody(req);
    const episode = await updateProject(id, (p) => {
      ensureEpisodes(p);
      const eps = p.episodes ?? (p.episodes = []);
      const index = body.index ? Math.floor(Number(body.index)) : Math.max(0, ...eps.map((e) => e.index)) + 1;
      if (eps.some((e) => e.index === index)) throw conflict(`第 ${index} 集已存在`);
      const ep: Episode = {
        id: typeof body.id === "string" && body.id && !eps.some((e) => e.id === body.id)
          ? body.id : (eps.some((e) => e.id === `ep${index}`) ? uid("ep") : `ep${index}`),
        index,
        title: String(body.title ?? `第 ${index} 集`),
        status: body.status ?? "skeleton",
        synopsis: body.synopsis,
        nodeIds: Array.isArray(body.nodeIds) ? body.nodeIds : [],
      };
      eps.push(ep);
      eps.sort((a, b) => a.index - b.index);
      if (index > p.meta.episodes) p.meta.episodes = index;
      p.revision += 1;
      return ep;
    });
    return ok(episode, 201);
  });
}
