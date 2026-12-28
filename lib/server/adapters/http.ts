import {
  ProviderError,
  classifyFetchError,
  classifyHttpError,
  missingKeyError,
} from "../errors";
import type { AdapterConfig, AdapterKind, BuiltRequest, FetchLike, GenerateInput } from "./types";

export const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** 无 Key 明确报错，绝不静默降档 Mock（Mock 只能显式选 mock 适配器） */
export function requireApiKey(config: AdapterConfig, providerId: string): string {
  const key = config.apiKey?.trim();
  if (!key) throw missingKeyError(providerId);
  return key;
}

export function requireKind(input: GenerateInput, providerId: string, kinds: AdapterKind[]): void {
  if (!kinds.includes(input.kind)) {
    throw new ProviderError(
      "invalid_request",
      `${providerId} 不支持 kind=${input.kind}（支持 ${kinds.join("/")}）`,
      { providerId },
    );
  }
  if (!input.prompt?.trim()) {
    throw new ProviderError("invalid_request", `${providerId} prompt 为空`, { providerId });
  }
}

export function resolveModel(
  input: GenerateInput,
  config: AdapterConfig,
  defaultModel: string,
): string {
  return input.model?.trim() || config.model?.trim() || defaultModel;
}

/**
 * 拼接 baseUrl 与路径，容忍用户填的 base 带或不带版本段：
 * normalizeBase("https://api.openai.com", "/v1") → "https://api.openai.com/v1"
 * normalizeBase("https://api.openai.com/v1/", "/v1") → "https://api.openai.com/v1"
 * normalizeBase("https://gateway.example.com/openai/v1", "/v1") → 原样
 */
export function normalizeBase(baseUrl: string | undefined, defaultBase: string, versionSegment: string): string {
  const base = (baseUrl?.trim() || defaultBase).replace(/\/+$/, "");
  if (base.endsWith(versionSegment)) return base;
  // 只有裸域名（无路径）时才补版本段；带自定义路径的网关地址原样尊重
  try {
    const u = new URL(base);
    if (u.pathname === "" || u.pathname === "/") return `${base}${versionSegment}`;
  } catch {
    /* 非法 URL 交给 fetch 报错分类 */
  }
  return base;
}

export function joinUrl(base: string, path: string): string {
  return `${base.replace(/\/+$/, "")}/${path.replace(/^\/+/, "")}`;
}

/** params 透传时剔除保留字段，防止覆盖 model/prompt 等显式入参 */
export function passthroughParams(
  params: Record<string, unknown> | undefined,
  reserved: string[],
): Record<string, unknown> {
  if (!params) return {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(params)) {
    if (!reserved.includes(k) && v !== undefined) out[k] = v;
  }
  return out;
}

export interface FetchWithRetryOptions {
  providerId: string;
  fetchFn?: FetchLike;
  timeoutMs?: number;
  maxRetries?: number;
  retryBaseMs?: number;
  /** 透传 Idempotency-Key 头（调用方决定该供应商是否支持） */
  idempotencyKey?: string;
  signal?: AbortSignal;
  sleepFn?: (ms: number) => Promise<void>;
}

function retryAfterMs(res: Response): number | undefined {
  const raw = res.headers.get("retry-after");
  if (!raw) return undefined;
  const secs = Number(raw);
  if (Number.isFinite(secs) && secs >= 0) return Math.min(secs * 1000, 30_000);
  const at = Date.parse(raw);
  if (!Number.isNaN(at)) return Math.min(Math.max(at - Date.now(), 0), 30_000);
  return undefined;
}

/**
 * 带超时与指数退避的 fetch：
 * - 每次尝试独立 AbortController 超时（默认 60s），并联动调用方 signal；
 * - 只重试 retryable 错误（429/5xx/网络/超时），审核/auth/参数错误立即抛出；
 * - 429 优先尊重 Retry-After；
 * - 成功响应原样返回（body 未读），错误响应读完 body 后分类抛出。
 */
export async function fetchWithRetry(
  req: BuiltRequest,
  opts: FetchWithRetryOptions,
): Promise<Response> {
  const fetchFn: FetchLike = opts.fetchFn ?? ((input, init) => fetch(input, init));
  const timeoutMs = opts.timeoutMs ?? 60_000;
  const maxRetries = opts.maxRetries ?? 2;
  const retryBaseMs = opts.retryBaseMs ?? 500;
  const sleep = opts.sleepFn ?? defaultSleep;

  const headers: Record<string, string> = { ...req.headers };
  if (opts.idempotencyKey && !headers["Idempotency-Key"]) {
    headers["Idempotency-Key"] = opts.idempotencyKey;
  }

  let lastError: ProviderError | undefined;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (opts.signal?.aborted) {
      throw new ProviderError("unknown", "请求已取消", { providerId: opts.providerId });
    }
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    const onCallerAbort = () => controller.abort();
    opts.signal?.addEventListener("abort", onCallerAbort, { once: true });

    try {
      const res = await fetchFn(req.url, {
        method: req.method,
        headers,
        body: req.body,
        signal: controller.signal,
      });
      if (res.ok) return res;
      const bodyText = await res.text().catch(() => "");
      const err = classifyHttpError(res.status, bodyText, opts.providerId);
      lastError = err;
      if (!err.retryable || attempt === maxRetries) throw err;
      await sleep(retryAfterMs(res) ?? retryBaseMs * 2 ** attempt);
    } catch (err) {
      if (err instanceof ProviderError) throw err;
      const classified = timedOut
        ? new ProviderError("timeout", `请求超时（${timeoutMs}ms）：${req.method} ${req.url}`, {
            providerId: opts.providerId,
          })
        : opts.signal?.aborted
          ? new ProviderError("unknown", "请求已取消", { providerId: opts.providerId })
          : classifyFetchError(err, opts.providerId);
      lastError = classified;
      if (!classified.retryable || attempt === maxRetries) throw classified;
      await sleep(retryBaseMs * 2 ** attempt);
    } finally {
      clearTimeout(timer);
      opts.signal?.removeEventListener("abort", onCallerAbort);
    }
  }
  // 循环内必抛或返回，这里只是满足类型
  throw lastError ?? new ProviderError("unknown", "请求失败", { providerId: opts.providerId });
}

/** 从 AdapterConfig 摘出 fetchWithRetry 选项 */
export function retryOptsFromConfig(
  config: AdapterConfig,
  providerId: string,
  input: GenerateInput,
  extra: { idempotencyKey?: string } = {},
): FetchWithRetryOptions {
  return {
    providerId,
    fetchFn: config.fetchFn,
    timeoutMs: config.timeoutMs,
    maxRetries: config.maxRetries,
    retryBaseMs: config.retryBaseMs,
    sleepFn: config.sleepFn,
    signal: input.signal,
    idempotencyKey: extra.idempotencyKey,
  };
}

/** 发请求并解析 JSON；非 JSON 成功响应视为供应商异常（不重试，防重复计费） */
export async function requestJson<T = Record<string, unknown>>(
  req: BuiltRequest,
  opts: FetchWithRetryOptions,
): Promise<T> {
  const res = await fetchWithRetry(req, opts);
  const text = await res.text();
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new ProviderError("unknown", `供应商返回非 JSON 响应：${text.slice(0, 300)}`, {
      providerId: opts.providerId,
      status: res.status,
      bodyText: text,
    });
  }
}

export interface PollOptions {
  providerId: string;
  intervalMs?: number;
  timeoutMs?: number;
  sleepFn?: (ms: number) => Promise<void>;
  signal?: AbortSignal;
}

/**
 * 异步任务轮询：probe 返回 {done:true, value} 结束，{done:false} 继续；
 * probe 抛错直接上抛（HTTP 层已做重试分类）。总超时抛 timeout（可重试语义指整单可重查）。
 */
export async function pollUntil<T>(
  probe: () => Promise<{ done: true; value: T } | { done: false }>,
  opts: PollOptions,
): Promise<T> {
  const intervalMs = opts.intervalMs ?? 5_000;
  const timeoutMs = opts.timeoutMs ?? 10 * 60_000;
  const sleep = opts.sleepFn ?? defaultSleep;
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (opts.signal?.aborted) {
      throw new ProviderError("unknown", "轮询已取消", { providerId: opts.providerId });
    }
    const result = await probe();
    if (result.done) return result.value;
    if (Date.now() + intervalMs > deadline) {
      throw new ProviderError(
        "timeout",
        `${opts.providerId} 任务轮询超时（${timeoutMs}ms）仍未完成，可凭任务 ID 稍后重查`,
        { providerId: opts.providerId },
      );
    }
    await sleep(intervalMs);
  }
}
