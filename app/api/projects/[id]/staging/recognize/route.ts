import { handle, ok, parseBody, routeParams } from "@/lib/server/http";
import { recognizeStaging } from "@/lib/server/staging-service";
import { requireProjectAccess } from "@/lib/server/auth";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/**
 * 认图：{ imageUrl?, providerId?, model? }
 * providerId="mock" 返回示例识别（readFrom=prompt 草稿）；真实多模态须传 imageUrl，
 * 缺省走 text 用途路由，未配置明确报错不静默 Mock。
 */
export async function POST(req: Request, ctx: Ctx) {
  return handle(async () => {
    const { id } = await routeParams(ctx);
    await requireProjectAccess(req, id);
    const body = await parseBody(req);
    return ok(await recognizeStaging(id, body));
  });
}
