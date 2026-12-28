import { badRequest, handle, ok, parseBody } from "@/lib/server/http";
import { listPromptTemplates, setPromptTemplate } from "@/lib/server/engine";
export const dynamic = "force-dynamic";
export async function GET() { return handle(async () => ok(await listPromptTemplates())); }
/** 编辑阶段提示词模板：{ stage, template }；template=null恢复默认 */
export async function PUT(req: Request) {
  return handle(async () => {
    const body = await parseBody(req);
    if (!body.stage) throw badRequest("缺少 stage");
    await setPromptTemplate(String(body.stage), body.template ?? null);
    return ok(await listPromptTemplates());
  });
}
