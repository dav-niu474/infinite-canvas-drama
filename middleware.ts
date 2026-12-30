import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE, verifySessionToken } from "@/lib/server/session";

/**
 * 全站门禁（两层）：
 * 1. 可选 Basic Auth 外层门禁：设置 ICD_BASIC_AUTH_PASSWORD 后启用，默认关。
 * 2. 登录会话：除公开路径外，API 未登录返回 401 JSON，页面跳 /login。
 *    middleware 只验签名+过期（不查库）；API 路由层再 requireUser 查用户存在性
 *    与项目归属，纵深防御。
 * 公开路径：/login、/register、/api/auth/*、/api/health（最小健康信息）、/assets/*（公开视觉图片，登录页海报背景需未登录可达）、
 * /logo.png 与 /icon.png（品牌 logo 与 favicon，登录页未登录也要显示）。
 */
const PUBLIC_PATHS = ["/login", "/register", "/api/health", "/logo.png", "/icon.png"];

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;

  const basicPassword = process.env.ICD_BASIC_AUTH_PASSWORD;
  if (basicPassword) {
    const user = process.env.ICD_BASIC_AUTH_USER || "dada";
    const expected = "Basic " + btoa(`${user}:${basicPassword}`);
    if ((req.headers.get("authorization") || "") !== expected) {
      return new NextResponse("Authentication required", {
        status: 401,
        headers: { "WWW-Authenticate": 'Basic realm="infinite-canvas-drama"' },
      });
    }
  }

  if (PUBLIC_PATHS.includes(pathname) || pathname.startsWith("/api/auth/") || pathname.startsWith("/assets/")) {
    return NextResponse.next();
  }

  const payload = await verifySessionToken(req.cookies.get(SESSION_COOKIE)?.value).catch(() => null);
  if (payload) return NextResponse.next();

  if (pathname.startsWith("/api/")) {
    return NextResponse.json(
      { error: { code: "unauthorized", message: "未登录或会话已过期，请重新登录" } },
      { status: 401 },
    );
  }
  const loginUrl = new URL("/login", req.url);
  loginUrl.searchParams.set("next", pathname);
  return NextResponse.redirect(loginUrl);
}

export const config = { matcher: "/((?!_next/static|_next/image|favicon.ico).*)" };
