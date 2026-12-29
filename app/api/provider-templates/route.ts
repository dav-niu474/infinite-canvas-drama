import { ok, handle } from "@/lib/server/http";
import { PROVIDER_TEMPLATES } from "@/lib/server/catalog";
import { requireUser } from "@/lib/server/auth";
export const dynamic = "force-dynamic";
/** 预置供应商模板：渠道/默认 baseUrl/拿 Key 入口；模型不预置，填 Key 后真实 /models 拉取 */
export async function GET(req: Request) {
  return handle(async () => {
    await requireUser(req);
    return ok(PROVIDER_TEMPLATES.map(({ models: _models, ...t }) => ({ ...t, models: [] })));
  });
}
