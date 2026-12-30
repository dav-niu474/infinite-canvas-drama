import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { POST as registerPOST } from "@/app/api/auth/register/route";
import { POST as loginPOST } from "@/app/api/auth/login/route";
import { GET as meGET } from "@/app/api/auth/me/route";
import { GET as oauthGET } from "@/app/api/auth/oauth/[provider]/route";
import { GET as oauthCallbackGET } from "@/app/api/auth/oauth/[provider]/callback/route";
import { GET as projectsGET } from "@/app/api/projects/route";
import { __resetStoreForTests, readDb } from "@/lib/server/store";

let dataDir: string;
const req = (method: string, url: string, body?: unknown, cookie?: string) => new Request(`http://test${url}`, {
  method,
  headers: {
    ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    ...(cookie ? { Cookie: cookie } : {}),
  },
  body: body === undefined ? undefined : JSON.stringify(body),
});
const ctx = (provider: string) => ({ params: Promise.resolve({ provider }) });
const cookieOf = (res: Response, name: string) =>
  (res.headers.get("set-cookie") || "").split(/,(?=\s*\w+=)/)
    .map((c) => c.trim()).find((c) => c.startsWith(`${name}=`))?.split(";")[0] ?? "";

/** mock GitHub/Google 上游：按 URL 返回固定资料 */
function mockUpstream() {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const json = (data: unknown) => new Response(JSON.stringify(data), {
      status: 200, headers: { "Content-Type": "application/json" },
    });
    if (url.includes("github.com/login/oauth/access_token")) return json({ access_token: "gh-token" });
    if (url.endsWith("api.github.com/user")) {
      return json({ id: 4242, login: "octocat", email: null, avatar_url: "https://example.com/a.png" });
    }
    if (url.endsWith("api.github.com/user/emails")) {
      return json([{ email: "Octo@Example.com", primary: true, verified: true }]);
    }
    if (url.includes("oauth2.googleapis.com/token")) return json({ access_token: "g-token" });
    if (url.includes("openidconnect.googleapis.com/v1/userinfo")) {
      return json({
        sub: "google-sub-1", email: "gina@example.com", email_verified: true,
        name: "Gina", picture: "https://example.com/g.png",
      });
    }
    throw new Error(`unexpected fetch ${url}`);
  }));
}

async function oauthFlow(provider: string) {
  const start = await oauthGET(req("GET", `/api/auth/oauth/${provider}?next=/`), ctx(provider));
  expect(start.status).toBe(302);
  const location = start.headers.get("location") || "";
  const state = new URL(location).searchParams.get("state");
  expect(state).toBeTruthy();
  const stateCookie = cookieOf(start, "icd_oauth_state");
  expect(stateCookie).toContain("icd_oauth_state=");
  const cb = await oauthCallbackGET(
    req("GET", `/api/auth/oauth/${provider}/callback?code=fake-code&state=${state}`, undefined, stateCookie),
    ctx(provider),
  );
  return { start, location, cb };
}

beforeAll(async () => {
  dataDir = mkdtempSync(path.join(tmpdir(), "icd-oauth-test-"));
  process.env.ICD_DATA_DIR = dataDir;
  process.env.SESSION_SECRET = "test-session-secret";
  delete process.env.ICD_ALLOW_REGISTER;
  for (const k of ["OAUTH_GITHUB_CLIENT_ID", "OAUTH_GITHUB_CLIENT_SECRET", "OAUTH_GOOGLE_CLIENT_ID", "OAUTH_GOOGLE_CLIENT_SECRET",
    "GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"]) delete process.env[k];
  await __resetStoreForTests();
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await __resetStoreForTests();
  delete process.env.ICD_DATA_DIR;
  for (const k of ["OAUTH_GITHUB_CLIENT_ID", "OAUTH_GITHUB_CLIENT_SECRET", "OAUTH_GOOGLE_CLIENT_ID", "OAUTH_GOOGLE_CLIENT_SECRET",
    "GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"]) {
    delete process.env[k];
  }
  rmSync(dataDir, { recursive: true, force: true });
});

describe("邮箱注册/登录", () => {
  it("邮箱注册（首个=管理员）、邮箱唯一、邮箱或用户名登录", async () => {
    const res = await registerPOST(req("POST", "/api/auth/register",
      { email: "Boss@Example.com", password: "password123" }));
    expect(res.status).toBe(201);
    const user = (await res.json()).data.user;
    expect(user.email).toBe("boss@example.com");
    expect(user.username).toBe("boss");
    expect(user.role).toBe("admin");
    expect(user.authProviders).toEqual(["password"]);

    const dup = await registerPOST(req("POST", "/api/auth/register",
      { email: "boss@example.com", password: "password123" }));
    expect(dup.status).toBe(409);
    expect((await dup.json()).error.code).toBe("email_taken");

    const bad = await registerPOST(req("POST", "/api/auth/register",
      { email: "not-an-email", password: "password123" }));
    expect(bad.status).toBe(400);

    const byEmail = await loginPOST(req("POST", "/api/auth/login",
      { identifier: "BOSS@example.com", password: "password123" }));
    expect(byEmail.status).toBe(200);
    const byName = await loginPOST(req("POST", "/api/auth/login",
      { username: "boss", password: "password123" }));
    expect(byName.status).toBe(200);
    const wrong = await loginPOST(req("POST", "/api/auth/login",
      { identifier: "boss@example.com", password: "wrong-password" }));
    expect(wrong.status).toBe(401);
  });

  it("未配置 OAuth：me 报告未配置，授权入口跳回登录页报错", async () => {
    const me = (await (await meGET(req("GET", "/api/auth/me"))).json()).data;
    expect(me.oauth).toEqual({ github: false, google: false });
    const res = await oauthGET(req("GET", "/api/auth/oauth/github"), ctx("github"));
    expect(res.status).toBe(302);
    expect(decodeURIComponent(res.headers.get("location") || "")).toContain("未配置");
  });
});

describe("GitHub / Google 一键登录注册", () => {
  beforeAll(() => {
    process.env.OAUTH_GITHUB_CLIENT_ID = "gh-client";
    process.env.OAUTH_GITHUB_CLIENT_SECRET = "gh-secret";
    process.env.OAUTH_GOOGLE_CLIENT_ID = "g-client";
    process.env.OAUTH_GOOGLE_CLIENT_SECRET = "g-secret";
    mockUpstream();
  });

  it("GitHub：授权跳转带 state/回调，回调自动建号并下发会话，项目隔离", async () => {
    const me = (await (await meGET(req("GET", "/api/auth/me"))).json()).data;
    expect(me.oauth).toEqual({ github: true, google: true });

    const { location, cb } = await oauthFlow("github");
    expect(location).toContain("github.com/login/oauth/authorize");
    expect(decodeURIComponent(location)).toContain("/api/auth/oauth/github/callback");
    expect(cb.status).toBe(302);
    expect(cb.headers.get("location")).toBe("http://test/");
    const session = cookieOf(cb, "icd_session");
    expect(session).toContain("icd_session=");

    const me2 = (await (await meGET(req("GET", "/api/auth/me", undefined, session))).json()).data;
    expect(me2.user.username).toBe("octocat");
    expect(me2.user.email).toBe("octo@example.com");
    expect(me2.user.role).toBe("user");
    expect(me2.user.authProviders).toEqual(["github"]);

    // 新用户看不到管理员的演示项目，但自动获得自己的《长安夜行人》完整副本
    const projects = (await (await projectsGET(req("GET", "/api/projects", undefined, session))).json()).data;
    expect(projects).toHaveLength(1);
    expect(projects[0].id).not.toBe("demo-changan");
    expect(projects[0].title).toContain("长安夜行人");
    expect(projects[0].nodes.length).toBeGreaterThan(0);

    // 再次一键登录不重复建号
    await oauthFlow("github");
    const db = await readDb();
    expect(db.users.filter((u) => u.email === "octo@example.com")).toHaveLength(1);
  });

  it("state 篡改/缺失：回调拒绝并跳回登录页", async () => {
    const start = await oauthGET(req("GET", "/api/auth/oauth/github"), ctx("github"));
    const stateCookie = cookieOf(start, "icd_oauth_state");
    const cb = await oauthCallbackGET(
      req("GET", "/api/auth/oauth/github/callback?code=x&state=forged", undefined, stateCookie),
      ctx("github"),
    );
    expect(cb.status).toBe(302);
    expect(decodeURIComponent(cb.headers.get("location") || "")).toContain("/login?error=");
    expect(cookieOf(cb, "icd_session")).toBe("");
  });

  it("Google：自动建号；同邮箱已验证时绑定到现有邮箱账号", async () => {
    // 先邮箱注册 gina，再 Google 一键登录应绑定同一账号
    const reg = await registerPOST(req("POST", "/api/auth/register",
      { email: "gina@example.com", password: "password123" }));
    expect(reg.status).toBe(201);
    const ginaId = (await reg.clone().json()).data.user.id;

    const { location, cb } = await oauthFlow("google");
    expect(location).toContain("accounts.google.com/o/oauth2/v2/auth");
    expect(cb.status).toBe(302);
    const session = cookieOf(cb, "icd_session");
    const me = (await (await meGET(req("GET", "/api/auth/me", undefined, session))).json()).data;
    expect(me.user.id).toBe(ginaId);
    expect(me.user.authProviders).toEqual(["password", "google"]);

    const db = await readDb();
    expect(db.users.filter((u) => u.email === "gina@example.com")).toHaveLength(1);
  });
});
