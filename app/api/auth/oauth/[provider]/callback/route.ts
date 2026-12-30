import { routeParams, ApiError } from "@/lib/server/http";
import { createSessionToken, sessionCookieHeader } from "@/lib/server/auth";
import { isOAuthProvider, oauthCallback } from "@/lib/server/oauth";
export const dynamic = "force-dynamic";
/** OAuth 回调：校验 state → 建号/绑定 → 下发会话 cookie 跳回站内；失败跳登录页带错误提示 */
export async function GET(req: Request, ctx: { params: Promise<{ provider: string }> }) {
  const { provider } = await routeParams(ctx);
  try {
    if (!isOAuthProvider(provider)) throw new ApiError("oauth_unsupported", "不支持的登录方式", 400);
    const { user, next, clearStateCookie } = await oauthCallback(provider, req);
    const token = await createSessionToken(user.id);
    const headers = new Headers({ Location: new URL(next, req.url).toString() });
    headers.append("Set-Cookie", sessionCookieHeader(token, req));
    headers.append("Set-Cookie", clearStateCookie);
    return new Response(null, { status: 302, headers });
  } catch (e) {
    const message = e instanceof Error ? e.message : "一键登录失败，请重试";
    return Response.redirect(new URL(`/login?error=${encodeURIComponent(message)}`, req.url), 302);
  }
}
