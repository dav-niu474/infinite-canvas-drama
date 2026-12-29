import { handle, notFound, ok, routeParams } from "@/lib/server/http";
import { deleteProviderSecret, listProviderConfigs, readDb } from "@/lib/server/store";
import { requireAdmin } from "@/lib/server/auth";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, ctx: Ctx) {
  return handle(async () => {
    await requireAdmin(req);
    const { id } = await routeParams(ctx);
    const db = await readDb();
    const provider = listProviderConfigs(db).find((p) => p.id === id);
    if (!provider) throw notFound("供应商");
    return ok(provider);
  });
}

/** 删除供应商配置（含服务端保存的 Key）；内置目录条目删除后仍以未配置状态列出 */
export async function DELETE(req: Request, ctx: Ctx) {
  return handle(async () => {
    await requireAdmin(req);
    const { id } = await routeParams(ctx);
    const deleted = await deleteProviderSecret(id);
    return ok({ deleted, id });
  });
}
