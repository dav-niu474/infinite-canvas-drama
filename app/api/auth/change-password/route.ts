import { handle, ok, parseBody } from "@/lib/server/http";
import { changePassword, requireUser } from "@/lib/server/auth";
export const dynamic = "force-dynamic";
export async function POST(req: Request) {
  return handle(async () => {
    const user = await requireUser(req);
    const body = await parseBody(req);
    await changePassword(user.id, body.currentPassword, body.newPassword);
    return ok({ changed: true });
  });
}
