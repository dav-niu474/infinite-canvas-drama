import { handle, ok, routeParams } from "@/lib/server/http";
import { cancelTask } from "@/lib/server/tasks";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(_req: Request, ctx: Ctx) {
  return handle(async () => ok(await cancelTask((await routeParams(ctx)).id)));
}
