import { handle, notFound, ok, routeParams } from "@/lib/server/http";
import { fetchRemoteModels, getInstanceRaw } from "@/lib/server/provider-center";
import { templateById } from "@/lib/server/catalog";
import { requireAdmin } from "@/lib/server/auth";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };
/** 模型清单：优先真实拉取供应商清单，失败明确报错；templateModels为模板预置 */
export async function GET(req: Request, ctx: Ctx) {
  return handle(async () => {
    await requireAdmin(req);
    const { id } = await routeParams(ctx);
    const inst = await getInstanceRaw(id);
    if (!inst) throw notFound("供应商实例");
    const models = await fetchRemoteModels(inst);
    return ok({ instanceId: id, models, templateModels: templateById(inst.templateId)?.models ?? [] });
  });
}
