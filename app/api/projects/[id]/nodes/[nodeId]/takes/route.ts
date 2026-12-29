import { handle, notFound, ok, routeParams } from "@/lib/server/http";
import { getProjectRaw } from "@/lib/server/store";
import { requireProjectAccess } from "@/lib/server/auth";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string; nodeId: string }> };

export async function GET(req: Request, ctx: Ctx) {
  return handle(async () => {
    const { id, nodeId } = await routeParams(ctx);
    await requireProjectAccess(req, id);
    const project = await getProjectRaw(id);
    if (!project) throw notFound("项目");
    const node = project.nodes.find((n) => n.id === nodeId);
    if (!node) throw notFound("节点");
    return ok({ takes: node.takes, activeTakeIndex: node.activeTakeIndex });
  });
}
