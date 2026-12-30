import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { POST as loginPOST } from "@/app/api/auth/login/route";
import { GET as meGET } from "@/app/api/auth/me/route";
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

beforeAll(async () => {
  dataDir = mkdtempSync(path.join(tmpdir(), "icd-preset-test-"));
  process.env.ICD_DATA_DIR = dataDir;
  process.env.SESSION_SECRET = "test-session-secret";
  process.env.ICD_ADMIN_PASSWORD = "preset-initial-pass";
  delete process.env.ICD_ALLOW_REGISTER;
  await __resetStoreForTests();
});
afterAll(async () => {
  await __resetStoreForTests();
  delete process.env.ICD_DATA_DIR;
  delete process.env.ICD_ADMIN_PASSWORD;
  rmSync(dataDir, { recursive: true, force: true });
});

describe("预置管理员（ICD_ADMIN_PASSWORD 注入）", () => {
  it("首次访问自动创建 dada 管理员并接管演示项目，公开注册开", async () => {
    const me = (await (await meGET(req("GET", "/api/auth/me"))).json()).data;
    expect(me.hasUsers).toBe(true);
    expect(me.allowRegister).toBe(true);
    const db = await readDb();
    expect(db.users).toHaveLength(1);
    expect(db.users[0].username).toBe("dada");
    expect(db.users[0].role).toBe("admin");
    expect(db.projects.find((p) => p.id === "demo-changan")?.ownerId).toBe(db.users[0].id);
  });

  it("用初始密码登录 dada 成功", async () => {
    const res = await loginPOST(req("POST", "/api/auth/login", { username: "dada", password: "preset-initial-pass" }));
    expect(res.status).toBe(200);
    const cookie = (res.headers.get("set-cookie") || "").split(";")[0];
    const projects = (await (await projectsGET(req("GET", "/api/projects", undefined, cookie))).json()).data;
    expect(projects.some((p: any) => p.id === "demo-changan")).toBe(true);
  });

  it("改密后 env 初始密码不覆盖新密码", async () => {
    const { POST: changePOST } = await import("@/app/api/auth/change-password/route");
    const login = await loginPOST(req("POST", "/api/auth/login", { username: "dada", password: "preset-initial-pass" }));
    const cookie = (login.headers.get("set-cookie") || "").split(";")[0];
    const changed = await changePOST(req("POST", "/api/auth/change-password",
      { currentPassword: "preset-initial-pass", newPassword: "my-own-password" }, cookie));
    expect(changed.status).toBe(200);
    // 再次触发 ensurePresetAdmin（me/login）不应把密码重置回 env 值
    await meGET(req("GET", "/api/auth/me"));
    expect((await loginPOST(req("POST", "/api/auth/login", { username: "dada", password: "preset-initial-pass" }))).status).toBe(401);
    expect((await loginPOST(req("POST", "/api/auth/login", { username: "dada", password: "my-own-password" }))).status).toBe(200);
  });
});
