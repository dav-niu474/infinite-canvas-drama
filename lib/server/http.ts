import { NextResponse } from "next/server";

/** 统一 API 错误：路由层抛出，handle() 转成 { error: { code, message } } */
export class ApiError extends Error {
  code: string;
  status: number;
  constructor(code: string, message: string, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export const badRequest = (message: string, code = "bad_request") => new ApiError(code, message, 400);
export const notFound = (what = "资源") => new ApiError("not_found", `${what}不存在`, 404);
export const conflict = (message: string, code = "conflict") => new ApiError(code, message, 409);

/** 成功响应：统一 { data } 包装 */
export function ok<T>(data: T, status = 200, headers?: Record<string, string>): NextResponse {
  return NextResponse.json({ data }, { status, headers });
}

/** 错误响应：统一 { error: { code, message } } 包装 */
export function err(code: string, message: string, status = 400): NextResponse {
  return NextResponse.json({ error: { code, message } }, { status });
}

/** 解析 JSON body；空 body 返回 {}，非法 JSON 抛 ApiError */
export async function parseBody(req: Request): Promise<Record<string, any>> {
  const text = await req.text().catch(() => "");
  if (!text.trim()) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw badRequest("请求体不是合法 JSON", "invalid_json");
  }
  if (Array.isArray(parsed)) return { items: parsed };
  if (parsed && typeof parsed === "object") return parsed as Record<string, any>;
  return { value: parsed };
}

export function query(req: Request): URLSearchParams {
  return new URL(req.url).searchParams;
}

/** Next 15 路由 params 是 Promise；测试里也可能传普通对象，两种都兼容 */
export async function routeParams<T extends Record<string, string>>(
  ctx: { params: Promise<T> | T } | undefined,
): Promise<T> {
  if (!ctx) return {} as T;
  return (await ctx.params) as T;
}

/** 路由 handler 包装：ApiError / 带 code+status 的错误按其状态返回，其余 500 */
export async function handle(fn: () => Promise<NextResponse> | NextResponse): Promise<NextResponse> {
  try {
    return await fn();
  } catch (e) {
    const anyErr = e as { code?: unknown; status?: unknown; message?: unknown };
    if (e instanceof ApiError) return err(e.code, e.message, e.status);
    if (typeof anyErr?.code === "string" && typeof anyErr?.status === "number") {
      return err(anyErr.code, String(anyErr.message ?? anyErr.code), anyErr.status);
    }
    // ProviderError 无 HTTP status 时按分类映射（缺 Key/鉴权/审核/参数=400，限流=429，上游=502）
    if (typeof anyErr?.code === "string" && anyErr.code !== "internal") {
      const status = anyErr.code === "rate_limit" ? 429
        : ["provider_5xx", "timeout", "network", "unknown"].includes(anyErr.code) ? 502 : 400;
      return err(anyErr.code, String(anyErr.message ?? anyErr.code), status);
    }
    console.error("[api] unhandled error", e);
    return err("internal", e instanceof Error ? e.message : "服务器内部错误", 500);
  }
}
