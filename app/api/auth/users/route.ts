import { handle, ok, parseBody } from "@/lib/server/http";
import { createUserByAdmin, listUsers, requireAdmin } from "@/lib/server/auth";
export const dynamic = "force-dynamic";
/** 管理员分配账号：列表 / 创建 */
export async function GET(req: Request) {
  return handle(async () => { await requireAdmin(req); return ok(await listUsers()); });
}
export async function POST(req: Request) {
  return handle(async () => {
    await requireAdmin(req);
    const body = await parseBody(req);
    return ok({ user: await createUserByAdmin(body.username, body.password, body.role, body.email) }, 201);
  });
}
