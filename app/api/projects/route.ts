import { handle, ok, parseBody } from "@/lib/server/http";
import { blankProject, insertProject, listProjects, normalizeProject } from "@/lib/server/store";
import { uid } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET() {
  return handle(async () => ok(await listProjects()));
}

/**
 * 建项目：{ title, meta?, novel? } 建空白骨架；
 * 或直接传完整项目对象（含 nodes/edges）按导入处理，id 冲突时换新 id。
 */
export async function POST(req: Request) {
  return handle(async () => {
    const body = await parseBody(req);
    const raw = body.project ?? body;
    if (Array.isArray(raw.nodes) || Array.isArray(raw.edges)) {
      const project = normalizeProject(raw);
      try {
        return ok(await insertProject(project), 201);
      } catch (e: any) {
        if (e?.code !== "conflict") throw e;
        return ok(await insertProject({ ...project, id: uid("project") }), 201);
      }
    }
    return ok(await insertProject(blankProject({ title: raw.title, meta: raw.meta, novel: raw.novel })), 201);
  });
}
