import { routeParams } from "@/lib/server/http";
import { isOAuthProvider, oauthAuthorizeRedirect } from "@/lib/server/oauth";
export const dynamic = "force-dynamic";
/** 一键登录入口：GET /api/auth/oauth/github|google?next=/  → 302 到供应商授权页 */
export async function GET(req: Request, ctx: { params: Promise<{ provider: string }> }) {
  const { provider } = await routeParams(ctx);
  if (!isOAuthProvider(provider)) {
    return Response.redirect(new URL("/login?error=" + encodeURIComponent("不支持的登录方式"), req.url), 302);
  }
  return oauthAuthorizeRedirect(provider, req, new URL(req.url).searchParams.get("next"));
}
