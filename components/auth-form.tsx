"use client";
import { useEffect, useState } from "react";
import { api, ApiError } from "@/lib/api-client";

/** 登录/注册：海报背景 + 玻璃卡，与片单/企划案同款电影推广视觉。首个注册用户为管理员并接管演示项目。 */
export function AuthForm({ mode }: { mode: "login" | "register" }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [allowRegister, setAllowRegister] = useState(true);
  const [hasUsers, setHasUsers] = useState(true);

  useEffect(() => {
    api.me().then((me) => {
      if (me.user) { window.location.href = "/"; return; }
      setAllowRegister(me.allowRegister);
      setHasUsers(me.hasUsers);
    }).catch(() => { /* 接口不可用时表单仍可尝试提交并报错 */ });
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      if (mode === "register") await api.register(username.trim(), password);
      else await api.login(username.trim(), password);
      const next = new URLSearchParams(window.location.search).get("next");
      window.location.href = next && next.startsWith("/") ? next : "/";
    } catch (err) {
      setError(err instanceof ApiError ? err.message : err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  }

  const registerClosed = mode === "register" && !allowRegister;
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
        <div className="brand">无限画布<em>短剧台</em></div>
        <div className="sub">小说 → 短剧一站式生产</div>
        <h1>{mode === "register" ? "注册账号" : "登录"}</h1>
        {mode === "register" && !hasUsers && (
          <p className="auth-note">你是首个用户：注册后成为管理员，演示项目《渡口》归你所有。</p>
        )}
        {registerClosed && <p className="auth-note">账号由管理员分配，公开注册已关闭，请联系管理员开通。</p>}
        {mode === "login" && <p className="auth-note">使用管理员分配的账号登录；首次登录后请到账号页修改初始密码。</p>}
        <label>用户名
          <input value={username} onChange={(e) => setUsername(e.target.value)}
            autoComplete="username" required minLength={2} maxLength={32} placeholder="2–32 个字符" />
        </label>
        <label>密码
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)}
            autoComplete={mode === "register" ? "new-password" : "current-password"}
            required minLength={8} placeholder="至少 8 位" />
        </label>
        {error && <div className="auth-error">{error}</div>}
        <button className="primary auth-submit" disabled={busy || registerClosed} type="submit">
          {busy ? "处理中…" : mode === "register" ? "注册并进入" : "登录"}
        </button>
        <div className="auth-switch">
          {mode === "login"
            ? (allowRegister || !hasUsers
              ? <>还没有账号？<a href="/register">注册</a></>
              : <>账号由管理员分配</>)
            : <>已有账号？<a href="/login">登录</a></>}
        </div>
      </form>
    </main>
  );
}
