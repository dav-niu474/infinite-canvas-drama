import { NextResponse } from "next/server";
import { handle, notFound, routeParams } from "@/lib/server/http";
import { getProjectRaw } from "@/lib/server/store";
import { buildSrt } from "@/lib/compiler";
import { requireProjectAccess } from "@/lib/server/auth";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** SRT 字幕下载（由配音节点台词本程序生成） */
export async function GET(req: Request, ctx: Ctx) {
  return handle(async () => {
    const { id } = await routeParams(ctx);
    await requireProjectAccess(req, id);
    const project = await getProjectRaw(id);
    if (!project) throw notFound("项目");
    return new NextResponse(buildSrt(project), {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Content-Disposition": `attachment; filename="${project.id}.srt"`,
      },
    });
  });
}
