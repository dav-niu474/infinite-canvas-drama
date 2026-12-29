import { badRequest, handle, ok, parseBody } from "@/lib/server/http";
import { insertProject, normalizeProject } from "@/lib/server/store";
import { uid } from "@/lib/types";
import { requireUser } from "@/lib/server/auth";

export const dynamic = "force-dynamic";

/**
 * 导入项目包：接受 export 的原始包 { kind, project }、{ data: {...} } 或裸 Project。
 * id 已存在时换新 id 导入（不覆盖现有项目）；包内任何 apiKey 一律剥离不落盘。
 */
export async function POST(req: Request) {
  return handle(async () => {
    const user = await requireUser(req);
    const body = await parseBody(req);
    const pkg = body.data ?? body;
    const raw = pkg.project ?? pkg;
    if (!raw || typeof raw !== "object" || (!raw.title && !Array.isArray(raw.nodes))) {
      throw badRequest("项目包格式不正确：需要 Project 对象或 { project: Project }", "invalid_package");
    }
    const project = normalizeProject(raw);
    try {
      return ok(await insertProject(project, user.id), 201);
    } catch (e: any) {
      if (e?.code !== "conflict") throw e;
      return ok(await insertProject({ ...project, id: uid("project") }, user.id), 201);
    }
  });
}
