import { handle, ok, parseBody } from "@/lib/server/http";
import { createInstance, listInstances } from "@/lib/server/provider-center";
import { requireAdmin } from "@/lib/server/auth";
export const dynamic = "force-dynamic";
export async function GET(req: Request) { return handle(async () => { await requireAdmin(req); return ok(await listInstances()); }); }
/** 建供应商（配置一次）：{ templateId, name?, group?, apiKey?, baseUrl?, models?, defaultModels? } 一个 Key 供全部用途，Key只存服务端 */
export async function POST(req: Request) {
  return handle(async () => { await requireAdmin(req); return ok(await createInstance(await parseBody(req) as any), 201); });
}
