"use client";
import { useEffect, useState } from "react";
import { api, ApiError, type AuthUser } from "@/lib/api-client";
import { Brand } from "@/components/brand";

/** 账号页：改自己的密码；管理员可分配新账号并查看用户列表。与供应商页同款视觉。 */
export default function AccountPage() {
  const [me, setMe] = useState<AuthUser | null>(null);
  const [users, setUsers] = useState<AuthUser[]>([]);
  const [notice, setNotice] = useState("");
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [form, setForm] = useState({ username: "", password: "", role: "user" as "admin" | "user" });

  useEffect(() => {
    api.me().then(async (r) => {
      setMe(r.user);
      if (r.user?.role === "admin") setUsers(await api.listUsers());
    }).catch((e) => setNotice(e instanceof Error ? e.message : String(e)));
  }, []);

  const errText = (e: unknown) => (e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e));

  return (
    <div className="shell">
      <div className="topbar">
        <a className="brand-home" href="/" title="回片单" aria-label="回片单">
          <Brand />
          <span className="sub">账号管理 · 改密与账号分配</span>
        </a>
        <div className="spacer" />
        {me && (
          <div className="user-menu">
            <span className="who"><b>{me.username}</b>{me.role === "admin" ? " · 管理员" : ""}</span>
            <button className="ghost" onClick={() => void api.logout().then(() => { window.location.href = "/login"; })}>退出</button>
          </div>
        )}
      </div>
      <div className="crumbs">
        <a className="crumb-back" href="/" title="返回片单" aria-label="返回片单">‹</a>
        <a className="crumb-link" href="/">片单</a>
        <span className="crumb-sep">/</span>
        <span className="crumb-cur">账号管理</span>
      </div>
      <div className="prov-page account-page">
        <header className="prov-hero">
          <div>
            <div className="prov-eyebrow">ACCOUNT</div>
            <h1>账号</h1>
            <p>{me ? `${me.username} · ${me.role === "admin" ? "管理员" : "普通用户"}。首次登录后请修改初始密码。` : "正在读取账号…"}</p>
          </div>
          {me?.role === "admin" && (
            <div className="prov-hero-stats">
              <div><b>{users.length}</b><span>账号总数</span></div>
              <div><b>{users.filter((u) => u.role === "admin").length}</b><span>管理员</span></div>
            </div>
          )}
        </header>

        {notice && <p className="prov-notice">{notice}</p>}

        <div className="prov-section-head">
          <span className="prov-no">01</span>
          <div><h2>修改密码</h2><p>改后初始密码失效，部署 Secret 不会覆盖新密码</p></div>
        </div>
        <section className="prov-panel account-panel">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await api.changePassword(current, next);
                setCurrent(""); setNext("");
                setNotice("密码已修改，下次登录用新密码。");
              } catch (err) { setNotice(`改密失败：${errText(err)}`); }
            }}
          >
            <div className="prov-form-grid">
              <label className="prov-field"><span>当前密码</span>
                <input type="password" placeholder="当前密码" value={current} required
                  autoComplete="current-password" onChange={(e) => setCurrent(e.target.value)} />
              </label>
              <label className="prov-field"><span>新密码</span>
                <input type="password" placeholder="至少 8 位" value={next} required minLength={8}
                  autoComplete="new-password" onChange={(e) => setNext(e.target.value)} />
              </label>
            </div>
            <div className="prov-actions">
              <button className="primary" type="submit">修改密码</button>
            </div>
          </form>
        </section>

        {me?.role === "admin" && (
          <>
            <div className="prov-section-head">
              <span className="prov-no">02</span>
              <div><h2>分配账号</h2><p>创建后把用户名与初始密码发给对方，对方登录后自行改密</p></div>
            </div>
            <section className="prov-panel account-panel">
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  try {
                    const { user } = await api.createUser(form.username.trim(), form.password, form.role);
                    setUsers(await api.listUsers());
                    setForm({ username: "", password: "", role: "user" });
                    setNotice(`账号 ${user.username} 已创建，把用户名和初始密码发给对方，登录后在账号页改密。`);
                  } catch (err) { setNotice(`创建失败：${errText(err)}`); }
                }}
              >
                <div className="prov-form-grid">
                  <label className="prov-field"><span>用户名</span>
                    <input placeholder="2–32 个字符" value={form.username} required minLength={2} maxLength={32}
                      onChange={(e) => setForm({ ...form, username: e.target.value })} />
                  </label>
                  <label className="prov-field"><span>初始密码</span>
                    <input type="password" placeholder="至少 8 位" value={form.password} required minLength={8}
                      autoComplete="new-password" onChange={(e) => setForm({ ...form, password: e.target.value })} />
                  </label>
                  <label className="prov-field"><span>角色</span>
                    <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as "admin" | "user" })}>
                      <option value="user">普通用户</option>
                      <option value="admin">管理员</option>
                    </select>
                  </label>
                </div>
                <div className="prov-actions">
                  <button className="primary" type="submit">创建账号</button>
                </div>
              </form>
            </section>

            <div className="prov-section-head">
              <span className="prov-no">03</span>
              <div><h2>用户列表</h2><p>项目按账号隔离，普通用户看不到他人的项目</p></div>
            </div>
            <section className="prov-panel account-panel">
              {users.map((u) => (
                <div key={u.id} className="account-user-row">
                  <span className="prov-monogram sm">{u.username.slice(0, 2)}</span>
                  <span className="account-user-name"><b>{u.username}</b>
                    <span>{[u.email, (u.authProviders ?? []).join(" / "), u.id === me.id ? "当前账号" : `创建于 ${new Date(u.createdAt).toLocaleString()}`].filter(Boolean).join(" · ")}</span>
                  </span>
                  <span className={`tag${u.role === "admin" ? "" : " plain"}`}>{u.role === "admin" ? "管理员" : "普通用户"}</span>
                </div>
              ))}
              {users.length === 0 && <p className="muted">暂无用户</p>}
            </section>
          </>
        )}
      </div>
    </div>
  );
}
