"use client";
import { useEffect, useState } from "react";
import { api, ApiError, type AuthUser } from "@/lib/api-client";

/** 账号页：改自己的密码；管理员可分配新账号并查看用户列表。 */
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
        <div className="brand">账号<em>管理</em></div>
        <div className="spacer" />
        <a href="/"><button>← 回画布</button></a>
        {me && (
          <div className="user-menu">
            <span className="who"><b>{me.username}</b>{me.role === "admin" ? " · 管理员" : ""}</span>
            <button className="ghost" onClick={() => void api.logout().then(() => { window.location.href = "/login"; })}>退出</button>
          </div>
        )}
      </div>
      <div className="home" style={{ maxWidth: 720 }}>
        {notice && <p className="notice" style={{ marginBottom: 16 }}>{notice}</p>}

        <h2>修改密码</h2>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await api.changePassword(current, next);
              setCurrent(""); setNext("");
              setNotice("密码已修改，下次登录用新密码（部署 Secret 里的初始密码已失效）。");
            } catch (err) { setNotice(`改密失败：${errText(err)}`); }
          }}
          style={{ display: "grid", gap: 10, maxWidth: 420 }}
        >
          <input type="password" placeholder="当前密码" value={current} required
            autoComplete="current-password" onChange={(e) => setCurrent(e.target.value)} />
          <input type="password" placeholder="新密码（至少 8 位）" value={next} required minLength={8}
            autoComplete="new-password" onChange={(e) => setNext(e.target.value)} />
          <button className="primary" type="submit">修改密码</button>
        </form>

        {me?.role === "admin" && (
          <>
            <h2 style={{ marginTop: 36 }}>分配账号（管理员）</h2>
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
              style={{ display: "grid", gap: 10, maxWidth: 420 }}
            >
              <input placeholder="用户名（2–32 字符）" value={form.username} required minLength={2} maxLength={32}
                onChange={(e) => setForm({ ...form, username: e.target.value })} />
              <input type="password" placeholder="初始密码（至少 8 位）" value={form.password} required minLength={8}
                autoComplete="new-password" onChange={(e) => setForm({ ...form, password: e.target.value })} />
              <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as "admin" | "user" })}>
                <option value="user">普通用户</option>
                <option value="admin">管理员</option>
              </select>
              <button className="primary" type="submit">创建账号</button>
            </form>
            <h2 style={{ marginTop: 36 }}>用户列表</h2>
            <ul style={{ lineHeight: 2 }}>
              {users.map((u) => (
                <li key={u.id}><b>{u.username}</b> · {u.role === "admin" ? "管理员" : "普通用户"} · {new Date(u.createdAt).toLocaleString()}</li>
              ))}
            </ul>
          </>
        )}
      </div>
    </div>
  );
}
