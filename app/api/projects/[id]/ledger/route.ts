import { handle, notFound, ok, routeParams } from "@/lib/server/http";
import { getProjectRaw } from "@/lib/server/store";
import { totalSpent } from "@/lib/project";
import { requireProjectAccess } from "@/lib/server/auth";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, ctx: Ctx) {
  return handle(async () => {
    const { id } = await routeParams(ctx);
    await requireProjectAccess(req, id);
    const project = await getProjectRaw(id);
    if (!project) throw notFound("项目");
    const spent = totalSpent(project);
    return ok({
      entries: project.ledger,
      totalSpent: spent,
      budget: project.meta.budget,
      remaining: +(project.meta.budget - spent).toFixed(2),
    });
  });
}
