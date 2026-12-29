import { handle, ok, parseBody } from "@/lib/server/http";
import { createInstance, listInstances } from "@/lib/server/provider-center";
import { requireAdmin } from "@/lib/server/auth";
export const dynamic = "force-dynamic";
export async function GET(req: Request) { return handle(async () => { await requireAdmin(req); return ok(await listInstances()); }); }
/** 从模板建实例：{ templateId, name?, channel?, group?, apiKey?, baseUrl?, model?, purposes?, enabled?, concurrency?, ratePerMinute? } Key只存服务端 */
export async function POST(req: Request) {
  return handle(async () => { await requireAdmin(req); return ok(await createInstance(await parseBody(req) as any), 201); });
}
