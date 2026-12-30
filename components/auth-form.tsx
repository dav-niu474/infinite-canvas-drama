"use client";
import { useEffect, useState } from "react";
import { api, ApiError } from "@/lib/api-client";
import { Brand } from "@/components/brand";

const GithubIcon = () => (
  <svg viewBox="0 0 16 16" width="17" height="17" fill="currentColor" aria-hidden="true">
    <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
  </svg>
);
const GoogleIcon = () => (
  <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true">
    <path fill="#4285F4" d="M23.5 12.3c0-.9-.1-1.5-.3-2.2H12v4.3h6.5c-.1 1.1-.8 2.7-2.4 3.8l3.7 2.9c2.3-2.1 3.7-5.1 3.7-8.8Z" />
    <path fill="#34A853" d="M12 24c3.2 0 5.9-1.1 7.9-2.9l-3.7-2.9c-1 .7-2.4 1.2-4.2 1.2-3.2 0-5.9-2.1-6.8-5L1.3 17.2C3.3 21.2 7.3 24 12 24Z" />
    <path fill="#FBBC05" d="M5.2 14.4c-.2-.7-.4-1.5-.4-2.4s.1-1.7.4-2.4L1.3 6.8C.5 8.4 0 10.1 0 12s.5 3.6 1.3 5.2l3.9-2.8Z" />
    <path fill="#EA4335" d="M12 4.7c1.8 0 3 .8 3.7 1.4l3.3-3.2C17.9 1.1 15.2 0 12 0 7.3 0 3.3 2.8 1.3 6.8l3.9 2.8c.9-2.8 3.6-4.9 6.8-4.9Z" />
  </svg>
);

/** 登录/注册：海报背景 + 玻璃卡。邮箱注册/登录 + GitHub/Google 一键登录注册。 */
export function AuthForm({ mode }: { mode: "login" | "register" }) {
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [allowRegister, setAllowRegister] = useState(true);
  const [hasUsers, setHasUsers] = useState(true);
  const [oauth, setOauth] = useState<{ github: boolean; google: boolean }>({ github: false, google: false });

  useEffect(() => {
    const err = new URLSearchParams(window.location.search).get("error");
    if (err) setError(err);
    api.me().then((me) => {
      if (me.user) { window.location.href = "/"; return; }
      setAllowRegister(me.allowRegister);
      setHasUsers(me.hasUsers);
      if (me.oauth) setOauth(me.oauth);
    }).catch(() => { /* 接口不可用时表单仍可尝试提交并报错 */ });
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      if (mode === "register") await api.register(email.trim(), password, username.trim() || undefined);
      else await api.login(email.trim(), password);
      const next = new URLSearchParams(window.location.search).get("next");
      window.location.href = next && next.startsWith("/") ? next : "/";
    } catch (err) {
      setError(err instanceof ApiError ? err.message : err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  }

  const registerClosed = mode === "register" && !allowRegister;
  const next = typeof window !== "undefined"
    ? new URLSearchParams(window.location.search).get("next") : null;
  const oauthHref = (provider: string) =>
    `/api/auth/oauth/${provider}${next && next.startsWith("/") ? `?next=${encodeURIComponent(next)}` : ""}`;

  return (
    <main className="auth-shell">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="auth-bg" src="/assets/poster-dukou.jpg" alt="" draggable={false} />
      <div className="auth-shade" />
      <div className="auth-poster-title">
        <div className="t">渡口</div>
        <div className="s">一封没寄出的信，牵着两个人走过半生 · 领衔主演 沈青禾 · 陆则明</div>
      </div>
      <form className="auth-card" onSubmit={submit}>
        <Brand large />
        <div className="sub">无限画布短剧台 · 小说 → 短剧一站式生产</div>
        <h1>{mode === "register" ? "注册账号" : "登录"}</h1>
        {mode === "register" && !hasUsers && (
          <p className="auth-note">你是首个用户：注册后成为管理员，演示项目《渡口》归你所有。</p>
        )}
        {registerClosed && <p className="auth-note">公开注册已关闭，请联系管理员开通账号。</p>}
        <div className="auth-oauth">
          {oauth.github
            ? <a className="auth-oauth-btn" href={oauthHref("github")}><GithubIcon />GitHub 一键{mode === "register" ? "注册" : "登录"}</a>
            : <span className="auth-oauth-btn disabled" title="管理员未配置 OAUTH_GITHUB_CLIENT_ID/SECRET"><GithubIcon />GitHub 未配置</span>}
          {oauth.google
            ? <a className="auth-oauth-btn" href={oauthHref("google")}><GoogleIcon />Google 一键{mode === "register" ? "注册" : "登录"}</a>
            : <span className="auth-oauth-btn disabled" title="管理员未配置 OAUTH_GOOGLE_CLIENT_ID/SECRET"><GoogleIcon />Google 未配置</span>}
        </div>
        <div className="auth-divider"><span>或用邮箱</span></div>
        <label>{mode === "register" ? "邮箱" : "邮箱或用户名"}
          <input value={email} onChange={(e) => setEmail(e.target.value)}
            type={mode === "register" ? "email" : "text"}
            autoComplete={mode === "register" ? "email" : "username"} required
            placeholder={mode === "register" ? "you@example.com" : "邮箱，或管理员账号 dada"} />
        </label>
        {mode === "register" && (
          <label>昵称（可选）
            <input value={username} onChange={(e) => setUsername(e.target.value)}
              autoComplete="nickname" maxLength={32} placeholder="不填则用邮箱前缀" />
          </label>
        )}
        <label>密码
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)}
            autoComplete={mode === "register" ? "new-password" : "current-password"}
            required minLength={8} placeholder="至少 8 位" />
        </label>
        {error && <div className="auth-error">{error}</div>}
        <button className="primary auth-submit" disabled={busy || registerClosed} type="submit">
          {busy ? "处理中…" : mode === "register" ? "邮箱注册并进入" : "登录"}
        </button>
        <div className="auth-switch">
          {mode === "login"
            ? (allowRegister
              ? <>还没有账号？<a href="/register">邮箱注册</a></>
              : <>账号由管理员分配</>)
            : <>已有账号？<a href="/login">登录</a></>}
        </div>
      </form>
    </main>
  );
}
