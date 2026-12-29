import { handle, notFound, ok, routeParams } from "@/lib/server/http";
import { getProjectRaw } from "@/lib/server/store";
import { requireProjectAccess } from "@/lib/server/auth";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** 资产库：character/scene/prop 节点 + 版本信息（锚点版本/变体/take 数/当前启用 take） */
export async function GET(req: Request, ctx: Ctx) {
  return handle(async () => {
    const { id } = await routeParams(ctx);
    await requireProjectAccess(req, id);
    const project = await getProjectRaw(id);
    if (!project) throw notFound("项目");
    const assets = project.nodes
      .filter((n) => ["character", "scene", "prop"].includes(n.type))
      .map((n) => ({
        ...n,
        version: Number(n.data.anchorVersion ?? n.takes.length ?? 0),
        anchor: n.data.anchor ?? n.data.emptyShot ?? n.data.whiteBg ?? null,
        variants: n.data.variants ?? n.data.views ?? n.data.lightingVariants ?? [],
        takeCount: n.takes.length,
        activeTake: n.activeTakeIndex >= 0 ? n.takes[n.activeTakeIndex] ?? null : null,
        downstreamCount: project.edges.filter((e) => e.source === n.id).length,
      }));
    return ok(assets);
  });
}
