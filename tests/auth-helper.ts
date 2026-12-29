import { createSessionToken, registerUser, SESSION_COOKIE } from "@/lib/server/auth";

/** 测试用：注册首个用户（管理员，接管演示项目）并返回会话 cookie 头 */
export async function setupAdminCookie(username = "admin", password = "password123"): Promise<string> {
  process.env.SESSION_SECRET = process.env.SESSION_SECRET || "test-session-secret";
  const user = await registerUser(username, password);
  const token = await createSessionToken(user.id);
  return `${SESSION_COOKIE}=${token}`;
}

export async function setupUserCookie(username: string, password = "password123"): Promise<string> {
  process.env.SESSION_SECRET = process.env.SESSION_SECRET || "test-session-secret";
  const user = await registerUser(username, password);
  const token = await createSessionToken(user.id);
  return `${SESSION_COOKIE}=${token}`;
}
