import { ProviderError } from "../errors";
import { normalizeBase } from "./http";

/** MiniMax 官方地址（国际站 api.minimax.chat；国内站可在 config.baseUrl 填 https://api.minimaxi.com） */
export const MINIMAX_DEFAULT_BASE = "https://api.minimax.chat/v1";

export function minimaxBase(baseUrl: string | undefined): string {
  return normalizeBase(baseUrl, MINIMAX_DEFAULT_BASE, "/v1");
}

/**
 * MiniMax 特有：HTTP 200 里带 base_resp.status_code 非 0 才是业务错误，
 * 必须单独分类，否则会把限流/审核误判为成功。
 * 常见码：1002 限流、1004 鉴权失败、1008 余额不足、1026 输入敏感、1027 输出敏感、2013 参数错误。
 */
export function throwIfMiniMaxError(
  json: Record<string, unknown>,
  providerId: string,
): void {
  const baseResp = json.base_resp as { status_code?: number; status_msg?: string } | undefined;
  const code = baseResp?.status_code;
  if (code === undefined || code === 0) return;
  const msg = baseResp?.status_msg || `MiniMax status_code=${code}`;
  const bodyText = JSON.stringify(json).slice(0, 2000);
  if (code === 1002) throw new ProviderError("rate_limit", `MiniMax 限流：${msg}`, { providerId, bodyText });
  if (code === 1004) throw new ProviderError("auth", `MiniMax 鉴权失败：${msg}`, { providerId, bodyText });
  if (code === 1026 || code === 1027) {
    throw new ProviderError("moderation", `MiniMax 内容审核拒绝：${msg}`, { providerId, bodyText });
  }
  if (code === 2013 || code === 1008) {
    throw new ProviderError("invalid_request", `MiniMax 请求被拒绝：${msg}`, { providerId, bodyText });
  }
  throw new ProviderError("unknown", `MiniMax 错误（${code}）：${msg}`, { providerId, bodyText });
}
