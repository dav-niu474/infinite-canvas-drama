import { NextRequest, NextResponse } from "next/server";

// Cloudflare Access 未开通时的门禁：设置 ICD_BASIC_AUTH_PASSWORD 后全站 Basic Auth。
// 本地未设置时不启用，避免影响开发。
export function middleware(req: NextRequest) {
  const password = process.env.ICD_BASIC_AUTH_PASSWORD;
  if (!password) return NextResponse.next();
  const user = process.env.ICD_BASIC_AUTH_USER || "dada";
  const auth = req.headers.get("authorization") || "";
  const expected = "Basic " + btoa(`${user}:${password}`);
  if (auth === expected) return NextResponse.next();
  return new NextResponse("Authentication required", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="infinite-canvas-drama"' },
  });
}

export const config = { matcher: "/((?!_next/static|favicon.ico).*)" };
