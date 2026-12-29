import { handle, ok, parseBody, routeParams } from "@/lib/server/http";
import { recognizeStaging } from "@/lib/server/staging-service";
import { requireProjectAccess } from "@/lib/server/auth";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/**
 * 认图：{ imageUrl?, providerId?, model? }
 * 真实多模态须传 imageUrl；缺省走 text 用途路由，
 * 未配置真实多模态模型明确报错，不推算草稿。
 */
export async function POST(req: Request, ctx: Ctx) {
  return handle(async () => {
    const { id } = await routeParams(ctx);
    await requireProjectAccess(req, id);
    const body = await parseBody(req);
    return ok(await recognizeStaging(id, body));
  });
}
