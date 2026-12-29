import { handle, ok, parseBody } from "@/lib/server/http";
import { getRouting, setRouting } from "@/lib/server/provider-center";
import { requireAdmin } from "@/lib/server/auth";
export const dynamic = "force-dynamic";
/** 用途路由：每用途选「供应商+模型」主备链 { primaryInstanceId, model, fallbacks:[{instanceId,model}], fallbackPolicy } */
export async function GET(req: Request) { return handle(async () => { await requireAdmin(req); return ok(await getRouting()); }); }
export async function PUT(req: Request) {
  return handle(async () => { await requireAdmin(req); return ok(await setRouting(await parseBody(req) as any)); });
}
