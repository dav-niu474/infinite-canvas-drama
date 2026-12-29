import { handle, notFound, ok, routeParams } from "@/lib/server/http";
import { getProjectRaw, updateProject } from "@/lib/server/store";
import { runGates } from "@/lib/gates";
import { requireProjectAccess } from "@/lib/server/auth";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

async function gatesFor(id: string) {
  const project = await getProjectRaw(id);
  if (!project) throw notFound("项目");
  const results = runGates(project);
  await updateProject(id, (p) => {
    for (const node of p.nodes) {
      node.gateResults = results.filter((r) => r.nodeId === node.id);
    }
  });
  return {
    results,
    passed: results.filter((r) => r.passed).length,
    failed: results.filter((r) => !r.passed).length,
    allPassed: results.every((r) => r.passed),
  };
}

export async function POST(req: Request, ctx: Ctx) {
  return handle(async () => {
    const { id } = await routeParams(ctx);
    await requireProjectAccess(req, id);
    return ok(await gatesFor(id));
  });
}

export async function GET(req: Request, ctx: Ctx) {
  return handle(async () => {
    const { id } = await routeParams(ctx);
    await requireProjectAccess(req, id);
    return ok(await gatesFor(id));
  });
}
