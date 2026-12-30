/**
 * GitHub / Google OAuth 一键登录注册（Workers 兼容，只用 fetch + WebCrypto）。
 *
 * 配置（环境变量 / Worker Secrets，见 docs/登录与OAuth.md）：
 *   OAUTH_GITHUB_CLIENT_ID / OAUTH_GITHUB_CLIENT_SECRET
 *   OAUTH_GOOGLE_CLIENT_ID / OAUTH_GOOGLE_CLIENT_SECRET
 *   （GitHub Secrets 禁止 GITHUB_ 前缀，故统一 OAUTH_ 前缀；
 *     旧名 GITHUB_CLIENT_ID 等仍兼容读取，新名优先）
 *   APP_BASE_URL（可选，回调域名与请求域名不一致时覆盖，如绑自定义域名）
 * 未配置的供应商：前端按钮禁用并提示未配置，授权路由跳回登录页报错。
 *
 * 流程：GET /api/auth/oauth/{provider} 下发签名 state cookie 并 302 到供应商；
 * 回调校验 state（防 CSRF）→ code 换 access_token → 拉用户资料 →
 * findOrCreateOAuthUser 自动建号/绑定 → 下发本站会话 cookie 跳回 next。
 */
import { ApiError } from "./http";
import { b64urlEncode, b64urlDecode, cookieValue, hmacSign, timingSafeEqual } from "./session";
import { findOrCreateOAuthUser, type OAuthProvider, type PublicUser } from "./auth";

export type { OAuthProvider };
export const OAUTH_STATE_COOKIE = "icd_oauth_state";
const STATE_TTL_SECONDS = 600;

interface ProviderConfig {
  clientId: string;
  clientSecret: string;
  authorizeUrl: string;
  scope: string;
}

function providerConfig(provider: OAuthProvider): ProviderConfig | null {
  if (provider === "github") {
    const clientId = process.env.OAUTH_GITHUB_CLIENT_ID || process.env.GITHUB_CLIENT_ID;
    const clientSecret = process.env.OAUTH_GITHUB_CLIENT_SECRET || process.env.GITHUB_CLIENT_SECRET;
    if (!clientId || !clientSecret) return null;
    return {
      clientId, clientSecret,
      authorizeUrl: "https://github.com/login/oauth/authorize",
      scope: "read:user user:email",
    };
  }
  const clientId = process.env.OAUTH_GOOGLE_CLIENT_ID || process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.OAUTH_GOOGLE_CLIENT_SECRET || process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) return null;
  return {
    clientId, clientSecret,
    authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    scope: "openid email profile",
  };
}

/** 供 /api/auth/me 告诉前端哪些一键登录可用（不泄露任何密钥） */
export function oauthProvidersStatus(): Record<OAuthProvider, boolean> {
  return { github: !!providerConfig("github"), google: !!providerConfig("google") };
}

export function isOAuthProvider(v: string): v is OAuthProvider {
  return v === "github" || v === "google";
}

export function providerLabel(provider: OAuthProvider): string {
  return provider === "github" ? "GitHub" : "Google";
}

/** 回调地址：优先 APP_BASE_URL，否则用当前请求域名（workers.dev / 自定义域名均可） */
export function oauthRedirectUri(provider: OAuthProvider, req: Request): string {
  const base = (process.env.APP_BASE_URL || new URL(req.url).origin).replace(/\/$/, "");
  return `${base}/api/auth/oauth/${provider}/callback`;
}

/** 只允许站内相对路径，防开放重定向 */
export function safeNext(raw: string | null | undefined): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//")) return "/";
  return raw;
}

/* ---------------- state（签名 cookie 防 CSRF） ---------------- */

interface StatePayload { provider: OAuthProvider; state: string; next: string; exp: number }

async function signState(payload: StatePayload): Promise<string> {
  const body = b64urlEncode(new TextEncoder().encode(JSON.stringify(payload)));
  return `${body}.${await hmacSign(body)}`;
}

async function verifyStateCookie(req: Request, provider: OAuthProvider, state: string | null): Promise<string> {
  const raw = cookieValue(req, OAUTH_STATE_COOKIE);
  const fail = () => { throw new ApiError("oauth_state_mismatch", "登录状态校验失败，请重新点击一键登录", 400); };
  if (!raw || !state) fail();
  const dot = raw!.lastIndexOf(".");
  if (dot <= 0) fail();
  const body = raw!.slice(0, dot);
  let sig: Uint8Array;
  try { sig = b64urlDecode(raw!.slice(dot + 1)); } catch { return fail(); }
  if (!timingSafeEqual(sig, b64urlDecode(await hmacSign(body)))) fail();
  let payload: StatePayload;
  try {
    payload = JSON.parse(new TextDecoder().decode(b64urlDecode(body))) as StatePayload;
  } catch { return fail(); }
  if (payload.provider !== provider || payload.state !== state) fail();
  if (payload.exp <= Math.floor(Date.now() / 1000)) fail();
  return safeNext(payload.next);
}

function stateCookieHeader(value: string, req: Request, maxAge: number): string {
  const secure = new URL(req.url).protocol === "https:" ? "; Secure" : "";
  return `${OAUTH_STATE_COOKIE}=${value}; Path=/api/auth/oauth; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

/* ---------------- 授权跳转 ---------------- */

export async function oauthAuthorizeRedirect(
  provider: OAuthProvider, req: Request, nextRaw: string | null,
): Promise<Response> {
  const cfg = providerConfig(provider);
  if (!cfg) {
    const msg = encodeURIComponent(`${providerLabel(provider)} 一键登录未配置（缺 ${provider === "github" ? "GITHUB" : "GOOGLE"}_CLIENT_ID/SECRET）`);
    return Response.redirect(new URL(`/login?error=${msg}`, req.url), 302);
  }
  const state = b64urlEncode(crypto.getRandomValues(new Uint8Array(24)));
  const cookie = await signState({
    provider, state, next: safeNext(nextRaw),
    exp: Math.floor(Date.now() / 1000) + STATE_TTL_SECONDS,
  });
  const url = new URL(cfg.authorizeUrl);
  url.searchParams.set("client_id", cfg.clientId);
  url.searchParams.set("redirect_uri", oauthRedirectUri(provider, req));
  url.searchParams.set("scope", cfg.scope);
  url.searchParams.set("state", state);
  if (provider === "google") {
    url.searchParams.set("response_type", "code");
    url.searchParams.set("prompt", "select_account");
  }
  return new Response(null, {
    status: 302,
    headers: { Location: url.toString(), "Set-Cookie": stateCookieHeader(cookie, req, STATE_TTL_SECONDS) },
  });
}

/* ---------------- 回调：换 token + 拉资料 + 建号 ---------------- */

interface OAuthProfile {
  providerId: string;
  email: string | null;
  emailVerified: boolean;
  name: string | null;
  avatarUrl: string | null;
}

async function fetchJson(url: string, init: RequestInit): Promise<any> {
  const res = await fetch(url, init);
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) {
    throw new ApiError("oauth_upstream", `一键登录服务请求失败（HTTP ${res.status}），请稍后重试`, 502);
  }
  return data;
}

async function githubProfile(cfg: ProviderConfig, code: string, redirectUri: string): Promise<OAuthProfile> {
  const token = await fetchJson("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      client_id: cfg.clientId, client_secret: cfg.clientSecret,
      code, redirect_uri: redirectUri,
    }),
  });
  if (!token.access_token) {
    throw new ApiError("oauth_denied", "GitHub 授权失败，请重新尝试", 401);
  }
  const headers = {
    Authorization: `Bearer ${token.access_token}`,
    Accept: "application/vnd.github+json",
    "User-Agent": "infinite-canvas-drama",
  };
  const user = await fetchJson("https://api.github.com/user", { headers });
  let email: string | null = user.email ?? null;
  let emailVerified = false;
  // 公开邮箱可能为空：查邮箱列表取 primary 且 verified 的
  const emails = await fetchJson("https://api.github.com/user/emails", { headers }).catch(() => []);
  if (Array.isArray(emails)) {
    const primary = emails.find((e: any) => e.primary && e.verified)
      ?? emails.find((e: any) => e.verified);
    if (primary) { email = primary.email; emailVerified = true; }
    else if (email && emails.some((e: any) => e.email === email && e.verified)) emailVerified = true;
  }
  return {
    providerId: String(user.id),
    email, emailVerified,
    name: user.login ?? user.name ?? null,
    avatarUrl: user.avatar_url ?? null,
  };
}

async function googleProfile(cfg: ProviderConfig, code: string, redirectUri: string): Promise<OAuthProfile> {
  const token = await fetchJson("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: cfg.clientId, client_secret: cfg.clientSecret,
      code, redirect_uri: redirectUri, grant_type: "authorization_code",
    }),
  });
  if (!token.access_token) {
    throw new ApiError("oauth_denied", "Google 授权失败，请重新尝试", 401);
  }
  const user = await fetchJson("https://openidconnect.googleapis.com/v1/userinfo", {
    headers: { Authorization: `Bearer ${token.access_token}` },
  });
  return {
    providerId: String(user.sub),
    email: user.email ?? null,
    emailVerified: user.email_verified === true || user.email_verified === "true",
    name: user.name ?? null,
    avatarUrl: user.picture ?? null,
  };
}

/** 回调处理：成功返回 {user, next, clearStateCookie}；失败抛 ApiError 由路由跳回登录页 */
export async function oauthCallback(
  provider: OAuthProvider, req: Request,
): Promise<{ user: PublicUser; next: string; clearStateCookie: string }> {
  const cfg = providerConfig(provider);
  if (!cfg) {
    throw new ApiError("oauth_not_configured",
      `${providerLabel(provider)} 一键登录未配置（缺 ${provider === "github" ? "GITHUB" : "GOOGLE"}_CLIENT_ID/SECRET）`, 501);
  }
  const params = new URL(req.url).searchParams;
  if (params.get("error")) {
    throw new ApiError("oauth_denied", `已取消 ${providerLabel(provider)} 授权`, 401);
  }
  const next = await verifyStateCookie(req, provider, params.get("state"));
  const code = params.get("code");
  if (!code) throw new ApiError("oauth_denied", "授权回调缺少 code，请重新尝试", 400);
  const redirectUri = oauthRedirectUri(provider, req);
  const profile = provider === "github"
    ? await githubProfile(cfg, code, redirectUri)
    : await googleProfile(cfg, code, redirectUri);
  const user = await findOrCreateOAuthUser({ provider, ...profile });
  return { user, next, clearStateCookie: stateCookieHeader("", req, 0) };
}
