import { ok, handle } from "@/lib/server/http";
import { PROVIDER_TEMPLATES } from "@/lib/server/catalog";
import { requireUser } from "@/lib/server/auth";
export const dynamic = "force-dynamic";
/** 预置供应商模板：渠道/默认baseUrl/模型清单/示意单价/拿Key入口 */
export async function GET(req: Request) { return handle(async () => { await requireUser(req); return ok(PROVIDER_TEMPLATES); }); }
