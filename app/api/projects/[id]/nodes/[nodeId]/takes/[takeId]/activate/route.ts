import { handle, notFound, ok, routeParams } from "@/lib/server/http";
import { updateProject } from "@/lib/server/store";
import { requireProjectAccess } from "@/lib/server/auth";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string; nodeId: string; takeId: string }> };

/** 把指定 take 设为当前启用版本（activeTakeIndex） */
export async function POST(req: Request, ctx: Ctx) {
  return handle(async () => {
    const { id, nodeId, takeId } = await routeParams(ctx);
    await requireProjectAccess(req, id);
    const node = await updateProject(id, (p) => {
      const target = p.nodes.find((n) => n.id === nodeId);
      if (!target) throw notFound("节点");
      const index = target.takes.findIndex((t) => t.id === takeId);
      if (index < 0) throw notFound("take");
      target.activeTakeIndex = index;
      target.revision += 1;
      p.revision += 1;
      return target;
    });
    return ok({ nodeId: node.id, activeTakeIndex: node.activeTakeIndex, take: node.takes[node.activeTakeIndex] });
  });
}
