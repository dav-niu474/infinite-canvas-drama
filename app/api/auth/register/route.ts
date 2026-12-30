import { handle, ok, parseBody } from "@/lib/server/http";
import { createSessionToken, registerUser, sessionCookieHeader } from "@/lib/server/auth";
export const dynamic = "force-dynamic";
/** 注册：邮箱+密码（用户名可选）；首个用户为管理员并接管演示项目；ICD_ALLOW_REGISTER=false 关闭公开注册 */
export async function POST(req: Request) {
  return handle(async () => {
    const body = await parseBody(req);
    const user = await registerUser(body.username, body.password, body.email);
    const token = await createSessionToken(user.id);
    return ok({ user }, 201, { "Set-Cookie": sessionCookieHeader(token, req) });
  });
}
