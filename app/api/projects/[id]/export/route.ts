import { NextResponse } from "next/server";
import { handle, notFound, routeParams } from "@/lib/server/http";
import { getProject } from "@/lib/server/store";
import { requireProjectAccess } from "@/lib/server/auth";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** 项目包 JSON 下载（脱敏：不含任何 provider apiKey），可用 POST /api/projects/import 导入 */
export async function GET(req: Request, ctx: Ctx) {
  return handle(async () => {
    const { id } = await routeParams(ctx);
    await requireProjectAccess(req, id);
    const project = await getProject(id);
    if (!project) throw notFound("项目");
    const pkg = {
      kind: "infinite-canvas-drama/project",
      version: 1,
      exportedAt: new Date().toISOString(),
      project,
    };
    return new NextResponse(JSON.stringify(pkg, null, 2), {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="${project.id}.project.json"`,
      },
    });
  });
}
