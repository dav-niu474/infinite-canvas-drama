import { handle, notFound, ok, parseBody, routeParams } from "@/lib/server/http";
import { getProjectRaw, updateProject } from "@/lib/server/store";
import { buildQuote } from "@/lib/project";
import { requireProjectAccess } from "@/lib/server/auth";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, ctx: Ctx) {
  return handle(async () => {
    const { id } = await routeParams(ctx);
    await requireProjectAccess(req, id);
    const project = await getProjectRaw(id);
    if (!project) throw notFound("项目");
    return ok(project.quotes);
  });
}

/** 出报价单并存入项目：{ onlyStale? }；同幂等键的 pending 报价直接复用，不堆重复单 */
export async function POST(req: Request, ctx: Ctx) {
  return handle(async () => {
    const { id } = await routeParams(ctx);
    await requireProjectAccess(req, id);
    const body = await parseBody(req);
    const quote = await updateProject(id, (p) => {
      const built = buildQuote(p, !!body.onlyStale);
      const existing = p.quotes.find(
        (q) => q.idempotencyKey === built.idempotencyKey && q.status === "pending",
      );
      if (existing) return existing;
      p.quotes.push(built);
      p.revision += 1;
      return built;
    });
    return ok(quote, 201);
  });
}
