import { handle, ok, parseBody } from "@/lib/server/http";
import { createSessionToken, loginUser, sessionCookieHeader } from "@/lib/server/auth";
export const dynamic = "force-dynamic";
export async function POST(req: Request) {
  return handle(async () => {
    const body = await parseBody(req);
    const user = await loginUser(body.email ?? body.username ?? body.identifier, body.password);
    const token = await createSessionToken(user.id);
    return ok({ user }, 200, { "Set-Cookie": sessionCookieHeader(token, req) });
  });
}
