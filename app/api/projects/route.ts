import { handle, ok, parseBody } from "@/lib/server/http";
import { blankProject, ensureUserDemoProject, insertProject, listProjects, normalizeProject } from "@/lib/server/store";
import { uid } from "@/lib/types";
import { requireUser } from "@/lib/server/auth";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  return handle(async () => {
    const user = await requireUser(req);
    // 存量账号自愈：从未种过演示且名下无项目时补种《长安夜行人》副本，卡片与数据一致
    await ensureUserDemoProject(user.id);
    return ok(await listProjects(user.id));
  });
}

/**
 * 建项目：{ title, meta?, novel? } 建空白骨架；
 * 或直接传完整项目对象（含 nodes/edges）按导入处理，id 冲突时换新 id。
 */
export async function POST(req: Request) {
  return handle(async () => {
    const user = await requireUser(req);
    const body = await parseBody(req);
    const raw = body.project ?? body;
    if (Array.isArray(raw.nodes) || Array.isArray(raw.edges)) {
      const project = normalizeProject(raw);
      try {
        return ok(await insertProject(project, user.id), 201);
      } catch (e: any) {
        if (e?.code !== "conflict") throw e;
        return ok(await insertProject({ ...project, id: uid("project") }, user.id), 201);
      }
    }
    return ok(await insertProject(blankProject({ title: raw.title, meta: raw.meta, novel: raw.novel }), user.id), 201);
  });
}
