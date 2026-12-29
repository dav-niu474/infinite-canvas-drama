import { handle, notFound, ok, routeParams } from "@/lib/server/http";
import { getInstanceRaw, sanitizeInstance, syncInstanceModels } from "@/lib/server/provider-center";
import { requireAdmin } from "@/lib/server/auth";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };
/** 已保存的模型清单（归类+勾选状态+各用途默认） */
export async function GET(req: Request, ctx: Ctx) {
  return handle(async () => {
    await requireAdmin(req);
    const { id } = await routeParams(ctx);
    const inst = await getInstanceRaw(id);
    if (!inst) throw notFound("供应商实例");
    const s = sanitizeInstance(inst);
    return ok({ instanceId: id, models: s.models, defaultModels: s.defaultModels, lastModelsSyncAt: s.lastModelsSyncAt });
  });
}
/** 拉取模型：真实请求供应商 /models，归类后合并保存（保留已有勾选） */
export async function POST(req: Request, ctx: Ctx) {
  return handle(async () => {
    await requireAdmin(req);
    const { id } = await routeParams(ctx);
    const inst = await syncInstanceModels(id);
    return ok({ instanceId: id, models: inst.models, defaultModels: inst.defaultModels, instance: inst });
  });
}
