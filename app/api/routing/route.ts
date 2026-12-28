import { handle, ok, parseBody } from "@/lib/server/http";
import { getRouting, setRouting } from "@/lib/server/provider-center";
export const dynamic = "force-dynamic";
/** 用途路由：text/image/video/voice 各自主实例+模型+备用链+切换策略 */
export async function GET() { return handle(async () => ok(await getRouting())); }
export async function PUT(req: Request) {
  return handle(async () => ok(await setRouting(await parseBody(req) as any)));
}
