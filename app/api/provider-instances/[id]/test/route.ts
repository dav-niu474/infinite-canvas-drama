import { handle, ok, parseBody, routeParams } from "@/lib/server/http";
import { testInstance } from "@/lib/server/provider-center";
import { requireAdmin } from "@/lib/server/auth";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };
/** 连通性测试：真实发最小请求验Key（models模式不花生成费；generate模式可能小额费用，skipGenerate=true只验清单） */
export async function POST(req: Request, ctx: Ctx) {
  return handle(async () => {
    await requireAdmin(req);
    const { id } = await routeParams(ctx);
    const body = await parseBody(req);
    return ok(await testInstance(id, { skipGenerate: !!body.skipGenerate }));
  });
}
