import { handle, notFound, ok, parseBody, routeParams } from "@/lib/server/http";
import { deleteInstance, getInstanceRaw, sanitizeInstance, updateInstance } from "@/lib/server/provider-center";
import { requireAdmin } from "@/lib/server/auth";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };
export async function GET(req: Request, ctx: Ctx) {
  return handle(async () => {
    await requireAdmin(req);
    const { id } = await routeParams(ctx);
    const inst = await getInstanceRaw(id);
    if (!inst) throw notFound("供应商实例");
    return ok(sanitizeInstance(inst));
  });
}
/** 更新实例（apiKey空=保留，clearKey=true清除；响应永不回显Key） */
export async function PUT(req: Request, ctx: Ctx) {
  return handle(async () => {
    await requireAdmin(req);
    const { id } = await routeParams(ctx);
    return ok(await updateInstance(id, await parseBody(req)));
  });
}
export async function PATCH(req: Request, ctx: Ctx) { return PUT(req, ctx); }
export async function DELETE(req: Request, ctx: Ctx) {
  return handle(async () => {
    await requireAdmin(req);
    const { id } = await routeParams(ctx);
    return ok({ deleted: await deleteInstance(id), id });
  });
}
