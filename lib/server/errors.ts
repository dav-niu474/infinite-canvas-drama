/**
 * 供应商错误分类（服务端）。
 * retryable 语义：只有 429 / 5xx / 网络 / 超时可自动重试；
 * 审核拒绝、鉴权失败、参数错误、缺 Key 重试也不会成功，必须直接暴露给调用方，
 * 绝不静默降档到 Mock。
 */

export type ProviderErrorCode =
  | "missing_key"
  | "auth"
  | "rate_limit"
  | "moderation"
  | "invalid_request"
  | "provider_5xx"
  | "timeout"
  | "network"
  | "unknown";

const RETRYABLE: Record<ProviderErrorCode, boolean> = {
  missing_key: false,
  auth: false,
  rate_limit: true,
  moderation: false,
  invalid_request: false,
  provider_5xx: true,
  timeout: true,
  network: true,
  unknown: false,
};

export class ProviderError extends Error {
  readonly code: ProviderErrorCode;
  readonly retryable: boolean;
  readonly status?: number;
  readonly providerId?: string;
  /** 供应商原始错误体（截断后），供日志/排查，不含 Key */
  readonly bodyText?: string;

  constructor(
    code: ProviderErrorCode,
    message: string,
    opts: { status?: number; providerId?: string; bodyText?: string; retryable?: boolean } = {},
  ) {
    super(message);
    this.name = "ProviderError";
    this.code = code;
    this.retryable = opts.retryable ?? RETRYABLE[code];
    this.status = opts.status;
    this.providerId = opts.providerId;
    this.bodyText = opts.bodyText ? opts.bodyText.slice(0, 2000) : undefined;
  }
}

export function isProviderError(err: unknown): err is ProviderError {
  return err instanceof ProviderError;
}

export function missingKeyError(providerId: string): ProviderError {
  return new ProviderError(
    "missing_key",
    `${providerId} 未配置 API Key：请在供应商面板填写 BYOK Key，或显式选择 Mock 生成器`,
    { providerId },
  );
}

const MODERATION_PATTERNS = [
  "content_policy",
  "content policy",
  "moderation",
  "safety filter",
  "safety_filter",
  "blocked by safety",
  "responsible ai",
  "sensitive content",
  "sensitive_content",
  "input sensitive",
  "output sensitive",
  "审核",
  "内容安全",
  "敏感内容",
  "违规",
  "风控拦截",
];

export function looksLikeModeration(text: string): boolean {
  const lower = text.toLowerCase();
  return MODERATION_PATTERNS.some((p) => lower.includes(p));
}

/** 从供应商错误体里尽量抽一句人话；抽不到就用状态码兜底。 */
function extractMessage(status: number, bodyText: string): string {
  try {
    const json = JSON.parse(bodyText) as Record<string, unknown>;
    const err = (json.error ?? json) as Record<string, unknown>;
    const msg =
      (typeof err.message === "string" && err.message) ||
      (typeof json.message === "string" && json.message) ||
      (typeof json.msg === "string" && json.msg) ||
      "";
    if (msg) return msg;
  } catch {
    /* 非 JSON 错误体，走下面的兜底 */
  }
  const snippet = bodyText.trim().slice(0, 300);
  return snippet ? `HTTP ${status}: ${snippet}` : `HTTP ${status}`;
}

/**
 * HTTP 状态 + 错误体 → ProviderError。
 * 审核关键词优先于状态码（多家把审核拒绝放在 400/403 里）。
 */
export function classifyHttpError(
  status: number,
  bodyText: string,
  providerId?: string,
): ProviderError {
  const message = extractMessage(status, bodyText);
  const base = { status, providerId, bodyText };
  if (looksLikeModeration(bodyText)) {
    return new ProviderError("moderation", `内容审核拒绝：${message}`, base);
  }
  if (status === 401 || status === 403) {
    return new ProviderError("auth", `鉴权失败（HTTP ${status}）：${message}`, base);
  }
  if (status === 429) {
    return new ProviderError("rate_limit", `触发限流（HTTP 429）：${message}`, base);
  }
  if (status === 408 || status === 504) {
    return new ProviderError("timeout", `供应商超时（HTTP ${status}）：${message}`, base);
  }
  if (status >= 500) {
    return new ProviderError("provider_5xx", `供应商服务错误（HTTP ${status}）：${message}`, base);
  }
  if (status >= 400) {
    return new ProviderError("invalid_request", `请求被拒绝（HTTP ${status}）：${message}`, base);
  }
  return new ProviderError("unknown", message, base);
}

/** fetch 抛出的异常（无 HTTP 响应）→ ProviderError。调用方主动取消不重试。 */
export function classifyFetchError(err: unknown, providerId?: string): ProviderError {
  if (isProviderError(err)) return err;
  const name = err instanceof Error ? err.name : "";
  const message = err instanceof Error ? err.message : String(err);
  if (name === "TimeoutError" || /timed?\s*out|timeout/i.test(message)) {
    return new ProviderError("timeout", `请求超时：${message}`, { providerId });
  }
  if (name === "AbortError") {
    // 内部超时由 http 层单独标记；走到这里的 Abort 多为调用方取消
    return new ProviderError("unknown", `请求已取消：${message}`, {
      providerId,
      retryable: false,
    });
  }
  // undici / 浏览器 fetch 的网络失败统一是 TypeError("fetch failed") 等
  return new ProviderError("network", `网络错误：${message}`, { providerId });
}
