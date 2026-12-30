import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { POST as registerPOST } from "@/app/api/auth/register/route";
import { POST as loginPOST } from "@/app/api/auth/login/route";
import { POST as logoutPOST } from "@/app/api/auth/logout/route";
import { GET as meGET } from "@/app/api/auth/me/route";
import { GET as projectsGET, POST as projectsPOST } from "@/app/api/projects/route";
import { GET as projectGET } from "@/app/api/projects/[id]/route";
import { GET as providersGET } from "@/app/api/providers/route";
import { __resetStoreForTests, readDb } from "@/lib/server/store";
import {
  createSessionToken, hashPassword, verifyPassword, verifySessionToken,
} from "@/lib/server/auth";

let dataDir: string;
const req = (method: string, url: string, body?: unknown, cookie?: string) => new Request(`http://test${url}`, {
  method,
  headers: {
    ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    ...(cookie ? { Cookie: cookie } : {}),
  },
  body: body === undefined ? undefined : JSON.stringify(body),
});
const ctx = <T extends Record<string, string>>(params: T) => ({ params: Promise.resolve(params) });
const cookieOf = (res: Response) => (res.headers.get("set-cookie") || "").split(";")[0];

let adminCookie = "";
let userCookie = "";
let adminProjectId = "";

beforeAll(async () => {
  dataDir = mkdtempSync(path.join(tmpdir(), "icd-auth-test-"));
  process.env.ICD_DATA_DIR = dataDir;
  process.env.SESSION_SECRET = "test-session-secret";
  delete process.env.ICD_ALLOW_REGISTER;
  await __resetStoreForTests();
});
afterAll(async () => {
  await __resetStoreForTests();
  delete process.env.ICD_DATA_DIR;
  delete process.env.ICD_ALLOW_REGISTER;
  rmSync(dataDir, { recursive: true, force: true });
});

describe("登录系统", () => {
  it("密码哈希：PBKDF2 格式、校验正确/错误、盐随机", async () => {
    const h1 = await hashPassword("password123");
    const h2 = await hashPassword("password123");
    expect(h1).toMatch(/^pbkdf2\$100000\$/);
    expect(h1).not.toBe(h2);
    expect(await verifyPassword("password123", h1)).toBe(true);
    expect(await verifyPassword("wrong-password", h1)).toBe(false);
    expect(await verifyPassword("password123", "garbage")).toBe(false);
  });

  it("未登录拦截：API 401，me 返回 user=null", async () => {
    const res = await projectsGET(req("GET", "/api/projects"));
    expect(res.status).toBe(401);
    expect((await res.json()).error.code).toBe("unauthorized");
    const me = (await (await meGET(req("GET", "/api/auth/me"))).json()).data;
    expect(me.user).toBeNull();
    expect(me.hasUsers).toBe(false);
    expect(me.allowRegister).toBe(true);
  });

  it("注册首个用户=管理员并接管演示项目，cookie httpOnly", async () => {
    const res = await registerPOST(req("POST", "/api/auth/register", { username: "dada", password: "password123" }));
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.data.user.role).toBe("admin");
    expect(JSON.stringify(body)).not.toContain("passwordHash");
    expect(res.headers.get("set-cookie")).toContain("HttpOnly");
    adminCookie = cookieOf(res);

    const projects = (await (await projectsGET(req("GET", "/api/projects", undefined, adminCookie))).json()).data;
    expect(projects.some((p: any) => p.id === "demo-changan")).toBe(true);
    adminProjectId = "demo-changan";
    const db = await readDb();
    expect(db.projects.find((p) => p.id === "demo-changan")?.ownerId).toBe(body.data.user.id);
    expect(db.users[0].passwordHash).toMatch(/^pbkdf2\$/);
  });

  it("重复用户名 409、弱密码 400", async () => {
    const dup = await registerPOST(req("POST", "/api/auth/register", { username: "DADA", password: "password123" }));
    expect(dup.status).toBe(409);
    const weak = await registerPOST(req("POST", "/api/auth/register", { username: "bob", password: "short" }));
    expect(weak.status).toBe(400);
  });

  it("登录：密码错误 401、正确下发 cookie；退出清 cookie", async () => {
    const bad = await loginPOST(req("POST", "/api/auth/login", { username: "dada", password: "nope-nope" }));
    expect(bad.status).toBe(401);
    expect((await bad.json()).error.code).toBe("invalid_credentials");
    const ghost = await loginPOST(req("POST", "/api/auth/login", { username: "ghost", password: "password123" }));
    expect(ghost.status).toBe(401);

    const okRes = await loginPOST(req("POST", "/api/auth/login", { username: "dada", password: "password123" }));
    expect(okRes.status).toBe(200);
    const me = (await (await meGET(req("GET", "/api/auth/me", undefined, cookieOf(okRes)))).json()).data;
    expect(me.user.username).toBe("dada");

    const out = await logoutPOST(req("POST", "/api/auth/logout", undefined, adminCookie));
    expect(out.headers.get("set-cookie")).toContain("Max-Age=0");
  });

  it("多用户隔离：普通用户看不到管理员项目、直达 404；自带演示副本；供应商只读摘要", async () => {
    process.env.ICD_ALLOW_REGISTER = "true";
    const res = await registerPOST(req("POST", "/api/auth/register", { username: "alice", password: "password123" }));
    delete process.env.ICD_ALLOW_REGISTER;
    expect(res.status).toBe(201);
    expect((await res.clone().json()).data.user.role).toBe("user");
    userCookie = cookieOf(res);

    const list = (await (await projectsGET(req("GET", "/api/projects", undefined, userCookie))).json()).data;
    // 新用户自动获得自己的《长安夜行人》完整副本（新 id），看不到管理员那份
    expect(list).toHaveLength(1);
    expect(list[0].title).toContain("长安夜行人");
    expect(list[0].id).not.toBe(adminProjectId);
    expect(list[0].nodes.length).toBeGreaterThan(0);
    expect(list[0].title).not.toContain("渡口");
    expect(list[0].nodes.find((n: any) => n.type === "outline")?.data.demoCase).toBe("changan-night-walker");
    const ownDemo = await projectGET(
      req("GET", `/api/projects/${list[0].id}`, undefined, userCookie), ctx({ id: list[0].id }),
    );
    expect(ownDemo.status).toBe(200);

    const direct = await projectGET(
      req("GET", `/api/projects/${adminProjectId}`, undefined, userCookie), ctx({ id: adminProjectId }),
    );
    expect(direct.status).toBe(404);

    // 普通用户拿供应商只读摘要（打开项目不被 403 阻塞），无配置细节与 Key
    const providers = await providersGET(req("GET", "/api/providers", undefined, userCookie));
    expect(providers.status).toBe(200);
    const provList = (await providers.json()).data;
    expect(Array.isArray(provList)).toBe(true);
    for (const pr of provList) {
      expect(pr.apiKey).toBe("");
      expect(pr.script).toBe("");
      expect(pr.baseUrl).toBeUndefined();
      expect(typeof pr.hasKey).toBe("boolean");
    }

    // 自己建的项目自己可见，管理员列表不含它
    const created = await projectsPOST(req("POST", "/api/projects", { title: "Alice 的剧" }, userCookie));
    expect(created.status).toBe(201);
    const aliceList = (await (await projectsGET(req("GET", "/api/projects", undefined, userCookie))).json()).data;
    expect(aliceList).toHaveLength(2); // 演示副本 + 自己建的
    const adminList = (await (await projectsGET(req("GET", "/api/projects", undefined, adminCookie))).json()).data;
    expect(adminList.some((p: any) => p.title === "Alice 的剧")).toBe(false);
  });

  it("会话过期与篡改：过期 token、改签名均 401", async () => {
    const db = await readDb();
    const admin = db.users[0];
    const expired = await createSessionToken(admin.id, -10);
    expect(await verifySessionToken(expired)).toBeNull();
    const res = await projectsGET(req("GET", "/api/projects", undefined, `icd_session=${expired}`));
    expect(res.status).toBe(401);

    const valid = await createSessionToken(admin.id);
    const tampered = valid.slice(0, -2) + (valid.endsWith("AA") ? "BB" : "AA");
    expect(await verifySessionToken(tampered)).toBeNull();
    expect(await verifySessionToken(valid)).toMatchObject({ sub: admin.id });
  });

  it("公开注册默认开；ICD_ALLOW_REGISTER=false 时关闭", async () => {
    const me = (await (await meGET(req("GET", "/api/auth/me"))).json()).data;
    expect(me.allowRegister).toBe(true);
    process.env.ICD_ALLOW_REGISTER = "false";
    try {
      const res = await registerPOST(req("POST", "/api/auth/register", { email: "carol@example.com", password: "password123" }));
      expect(res.status).toBe(403);
      const me2 = (await (await meGET(req("GET", "/api/auth/me"))).json()).data;
      expect(me2.allowRegister).toBe(false);
    } finally {
      delete process.env.ICD_ALLOW_REGISTER;
    }
  });

  it("管理员分配账号 + 改密：创建用户可登录，改密后旧密码失效", async () => {
    const { POST: usersPOST, GET: usersGET } = await import("@/app/api/auth/users/route");
    const { POST: changePOST } = await import("@/app/api/auth/change-password/route");
    const forbidden = await usersPOST(req("POST", "/api/auth/users", { username: "mallory", password: "password123" }, userCookie));
    expect(forbidden.status).toBe(403);
    const created = await usersPOST(req("POST", "/api/auth/users", { username: "bob", password: "initial-pass-1" }, adminCookie));
    expect(created.status).toBe(201);
    const list = (await (await usersGET(req("GET", "/api/auth/users", undefined, adminCookie))).json()).data;
    expect(list.map((u: any) => u.username)).toContain("bob");

    const login = await loginPOST(req("POST", "/api/auth/login", { username: "bob", password: "initial-pass-1" }));
    expect(login.status).toBe(200);
    const bobCookie = cookieOf(login);
    const wrong = await changePOST(req("POST", "/api/auth/change-password",
      { currentPassword: "nope-nope", newPassword: "new-password-1" }, bobCookie));
    expect(wrong.status).toBe(401);
    const changed = await changePOST(req("POST", "/api/auth/change-password",
      { currentPassword: "initial-pass-1", newPassword: "new-password-1" }, bobCookie));
    expect(changed.status).toBe(200);
    expect((await loginPOST(req("POST", "/api/auth/login", { username: "bob", password: "initial-pass-1" }))).status).toBe(401);
    expect((await loginPOST(req("POST", "/api/auth/login", { username: "bob", password: "new-password-1" }))).status).toBe(200);
  });
});
