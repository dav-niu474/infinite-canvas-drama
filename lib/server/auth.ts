/**
 * 登录系统核心（Workers 兼容：只用 WebCrypto，无 node:crypto 依赖）。
 *
 * - 密码：PBKDF2-HMAC-SHA256（100k 次迭代、16B 随机盐、32B 派生），
 *   存格式 `pbkdf2$<iter>$<saltB64>$<hashB64>`，校验走常数时间比较。
 * - 会话：无状态签名 token `base64url(payload).base64url(HMAC-SHA256)`，
 *   payload={sub,iat,exp}；cookie httpOnly + SameSite=Lax，HTTPS 下 Secure。
 *   签名密钥 SESSION_SECRET 必填（生产）；本地开发未设置时用开发兜底密钥并告警，
 *   生产未设置则鉴权直接报错（绝不无签名放行）。
 * - 用户存 Db.users；首个注册用户 role=admin 并接管无主项目（含种子案例《长安夜行人》）。
 * - 注册默认开放（邮箱注册 / GitHub / Google 一键注册登录，见 oauth.ts）；
 *   ICD_ALLOW_REGISTER=false 可关闭公开注册（预置管理员 dada 不受影响）。
 * - 邮箱唯一（小写归一）；OAuth 用户 passwordHash 为空，只能走 OAuth 登录，
 *   可在账号页直接设置密码后改用邮箱登录。
 */
import { ApiError } from "./http";
import { verifySessionToken, cookieFromRequest, b64urlEncode, b64urlDecode, timingSafeEqual } from "./session";
const enc = new TextEncoder();
export {
  SESSION_COOKIE, SESSION_TTL_SECONDS, createSessionToken, verifySessionToken,
  sessionCookieHeader, clearSessionCookieHeader, cookieFromRequest,
} from "./session";
import { readDb, seedDemoProjectForUser, updateDb, type Db } from "./store";
import { uid } from "../types";

export type OAuthProvider = "github" | "google";

export interface OAuthIdentity {
  provider: OAuthProvider;
  providerId: string;
}

export interface UserRecord {
  id: string;
  username: string;
  /** 邮箱（小写归一、唯一）；管理员分配的旧账号可无邮箱 */
  email?: string;
  /** OAuth 一键登录用户为空字符串（无密码） */
  passwordHash: string;
  role: "admin" | "user";
  createdAt: string;
  avatarUrl?: string;
  oauth?: OAuthIdentity[];
  /** 案例项目《长安夜行人》副本已种/已接管的时间；缺失=存量账号待自愈补种 */
  demoSeededAt?: string;
}

export interface PublicUser {
  id: string;
  username: string;
  email: string | null;
  role: "admin" | "user";
  createdAt: string;
  avatarUrl: string | null;
  /** 已绑定的登录方式：password / github / google */
  authProviders: string[];
}

/** 邮箱归一与校验：返回小写邮箱，非法抛 400 */
export function normalizeEmail(raw: unknown): string {
  const email = String(raw ?? "").trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new ApiError("invalid_email", "请输入有效的邮箱地址", 400);
  }
  return email;
}

const PBKDF2_ITERATIONS = 100_000;

/* ---------------- 密码哈希 ---------------- */

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: salt as unknown as BufferSource, iterations: PBKDF2_ITERATIONS }, key, 256,
  );
  return `pbkdf2$${PBKDF2_ITERATIONS}$${b64urlEncode(salt)}$${b64urlEncode(new Uint8Array(bits))}`;
}


export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 4 || parts[0] !== "pbkdf2") return false;
  const iterations = Number(parts[1]);
  if (!Number.isFinite(iterations) || iterations < 1) return false;
  let salt: Uint8Array, expected: Uint8Array;
  try {
    salt = b64urlDecode(parts[2]);
    expected = b64urlDecode(parts[3]);
  } catch {
    return false;
  }
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: salt as unknown as BufferSource, iterations }, key, expected.length * 8,
  );
  return timingSafeEqual(new Uint8Array(bits), expected);
}

/* ---------------- 用户服务 ---------------- */

export function publicUser(u: UserRecord): PublicUser {
  return {
    id: u.id, username: u.username, email: u.email ?? null, role: u.role,
    createdAt: u.createdAt, avatarUrl: u.avatarUrl ?? null,
    authProviders: [
      ...(u.passwordHash ? ["password"] : []),
      ...(u.oauth ?? []).map((o) => o.provider),
    ],
  };
}

/**
 * 公开注册默认开放（邮箱 / GitHub / Google 均可注册）；
 * ICD_ALLOW_REGISTER=false 时关闭（已有账号与预置管理员登录不受影响）。
 */
export function registrationAllowed(_db?: Db): boolean {
  return process.env.ICD_ALLOW_REGISTER !== "false";
}

let presetEnsured: Promise<void> | null = null;

/**
 * 预置管理员：环境变量 ICD_ADMIN_PASSWORD（部署 Secret 注入）存在且管理员账号
 * （ICD_ADMIN_USERNAME，默认 dada）不存在时自动创建并接管无主项目。
 * 已存在则绝不覆盖密码——改密走应用内「修改密码」，env 只作初始密码。
 */
export function ensurePresetAdmin(): Promise<void> {
  if (!process.env.ICD_ADMIN_PASSWORD) return Promise.resolve();
  if (!presetEnsured) {
    presetEnsured = (async () => {
      const password = process.env.ICD_ADMIN_PASSWORD;
      if (!password) return;
      const username = (process.env.ICD_ADMIN_USERNAME || "dada").trim() || "dada";
      const db = await readDb();
      if (db.users.some((u) => u.username.toLowerCase() === username.toLowerCase())) return;
      const passwordHash = await hashPassword(password);
      await updateDb((d) => {
        if (d.users.some((u) => u.username.toLowerCase() === username.toLowerCase())) return;
        const user: UserRecord = {
          id: uid("user"), username, passwordHash, role: "admin",
          createdAt: new Date().toISOString(),
        };
        user.demoSeededAt = new Date().toISOString();
        d.users.push(user);
        for (const p of d.projects) if (!p.ownerId) p.ownerId = user.id;
      });
    })().catch((e) => { presetEnsured = null; throw e; });
  }
  return presetEnsured;
}

/** 管理员分配账号 */
export async function createUserByAdmin(
  usernameRaw: unknown, passwordRaw: unknown, roleRaw: unknown, emailRaw?: unknown,
): Promise<PublicUser> {
  const username = String(usernameRaw ?? "").trim();
  const password = String(passwordRaw ?? "");
  const email = emailRaw ? normalizeEmail(emailRaw) : undefined;
  if (username.length < 2 || username.length > 32) {
    throw new ApiError("invalid_username", "用户名需为 2–32 个字符", 400);
  }
  if (password.length < 8) throw new ApiError("weak_password", "密码至少 8 位", 400);
  const passwordHash = await hashPassword(password);
  return updateDb((db) => {
    if (db.users.some((u) => u.username.toLowerCase() === username.toLowerCase())) {
      throw new ApiError("username_taken", "用户名已被注册", 409);
    }
    if (email && db.users.some((u) => u.email === email)) {
      throw new ApiError("email_taken", "该邮箱已被注册，请直接登录", 409);
    }
    const user: UserRecord = {
      id: uid("user"), username, email, passwordHash,
      role: roleRaw === "admin" ? "admin" : "user",
      createdAt: new Date().toISOString(),
    };
    user.demoSeededAt = new Date().toISOString();
    db.users.push(user);
    seedDemoProjectForUser(db, user.id);
    return publicUser(user);
  });
}

export async function listUsers(): Promise<PublicUser[]> {
  const db = await readDb();
  return db.users.map(publicUser);
}

/** 修改自己的密码：验旧密码后更新哈希（env 初始密码随即失效） */
export async function changePassword(
  userId: string, currentRaw: unknown, nextRaw: unknown,
): Promise<void> {
  const next = String(nextRaw ?? "");
  if (next.length < 8) throw new ApiError("weak_password", "新密码至少 8 位", 400);
  const db = await readDb();
  const user = db.users.find((u) => u.id === userId);
  // OAuth 一键登录用户尚无密码：可直接设置，之后也能邮箱登录
  if (!user || (user.passwordHash && !(await verifyPassword(String(currentRaw ?? ""), user.passwordHash)))) {
    throw new ApiError("invalid_credentials", "当前密码错误", 401);
  }
  const passwordHash = await hashPassword(next);
  await updateDb((d) => {
    const u = d.users.find((x) => x.id === userId);
    if (u) u.passwordHash = passwordHash;
  });
}

/**
 * 注册：邮箱 + 密码为主（用户名可选，缺省取邮箱前缀并自动去重）；
 * 兼容旧的纯用户名注册（管理员引导/测试）。邮箱与用户名均唯一。
 */
export async function registerUser(
  usernameRaw: unknown, passwordRaw: unknown, emailRaw?: unknown,
): Promise<PublicUser> {
  await ensurePresetAdmin();
  const password = String(passwordRaw ?? "");
  if (password.length < 8) {
    throw new ApiError("weak_password", "密码至少 8 位", 400);
  }
  const email = emailRaw ? normalizeEmail(emailRaw) : undefined;
  let username = String(usernameRaw ?? "").trim();
  if (!username && email) username = email.split("@")[0].slice(0, 32);
  if (username.length < 2 || username.length > 32) {
    throw new ApiError("invalid_username", "用户名需为 2–32 个字符", 400);
  }
  const passwordHash = await hashPassword(password);
  return updateDb((db) => {
    if (!registrationAllowed(db)) {
      throw new ApiError("registration_closed", "公开注册已关闭，请联系管理员", 403);
    }
    if (email && db.users.some((u) => u.email === email)) {
      throw new ApiError("email_taken", "该邮箱已被注册，请直接登录", 409);
    }
    // 邮箱注册时用户名撞名自动加后缀，不让用户卡在取名上；纯用户名注册撞名明确 409
    if (db.users.some((u) => u.username.toLowerCase() === username.toLowerCase())) {
      if (!email) throw new ApiError("username_taken", "用户名已被注册", 409);
      let n = 2;
      while (db.users.some((u) => u.username.toLowerCase() === `${username}${n}`.toLowerCase())) n++;
      username = `${username}${n}`;
    }
    const isFirst = db.users.length === 0;
    const user: UserRecord = {
      id: uid("user"), username, email, passwordHash,
      role: isFirst ? "admin" : "user",
      createdAt: new Date().toISOString(),
    };
    user.demoSeededAt = new Date().toISOString();
    db.users.push(user);
    if (isFirst) {
      // 首个用户（管理员）接管全部无主项目，含种子案例《长安夜行人》
      for (const p of db.projects) if (!p.ownerId) p.ownerId = user.id;
    } else {
      // 新用户自动获得自己的案例《长安夜行人》完整副本，进门即有实例数据
      seedDemoProjectForUser(db, user.id);
    }
    return publicUser(user);
  });
}

/**
 * OAuth 一键登录/注册建号：先按 provider 身份匹配；邮箱已验证且与现有账号
 * 同邮箱则绑定到该账号（不新建）；否则新建普通用户（首个用户为管理员）。
 */
export async function findOrCreateOAuthUser(input: {
  provider: OAuthProvider;
  providerId: string;
  email?: string | null;
  emailVerified?: boolean;
  name?: string | null;
  avatarUrl?: string | null;
}): Promise<PublicUser> {
  await ensurePresetAdmin();
  const email = input.email ? input.email.trim().toLowerCase() : undefined;
  return updateDb((db) => {
    const byIdentity = db.users.find((u) =>
      (u.oauth ?? []).some((o) => o.provider === input.provider && o.providerId === input.providerId));
    if (byIdentity) {
      if (input.avatarUrl && !byIdentity.avatarUrl) byIdentity.avatarUrl = input.avatarUrl;
      if (email && !byIdentity.email) byIdentity.email = email;
      return publicUser(byIdentity);
    }
    if (email && input.emailVerified) {
      const byEmail = db.users.find((u) => u.email === email);
      if (byEmail) {
        byEmail.oauth = [...(byEmail.oauth ?? []), { provider: input.provider, providerId: input.providerId }];
        if (input.avatarUrl && !byEmail.avatarUrl) byEmail.avatarUrl = input.avatarUrl;
        return publicUser(byEmail);
      }
    }
    if (!registrationAllowed(db)) {
      throw new ApiError("registration_closed", "公开注册已关闭，请联系管理员", 403);
    }
    if (email && db.users.some((u) => u.email === email)) {
      // 邮箱未验证又与现有账号冲突：不绑定、不建号，防冒用他人邮箱
      throw new ApiError("email_taken", "该邮箱已被注册，请用邮箱密码登录", 409);
    }
    const base = (input.name || (email ? email.split("@")[0] : "") || input.provider)
      .trim().slice(0, 32) || input.provider;
    let username = base.length >= 2 ? base : `${base}-user`;
    if (db.users.some((u) => u.username.toLowerCase() === username.toLowerCase())) {
      let n = 2;
      while (db.users.some((u) => u.username.toLowerCase() === `${username}${n}`.toLowerCase())) n++;
      username = `${username}${n}`;
    }
    const isFirst = db.users.length === 0;
    const user: UserRecord = {
      id: uid("user"), username, email, passwordHash: "",
      role: isFirst ? "admin" : "user",
      createdAt: new Date().toISOString(),
      avatarUrl: input.avatarUrl ?? undefined,
      oauth: [{ provider: input.provider, providerId: input.providerId }],
    };
    user.demoSeededAt = new Date().toISOString();
    db.users.push(user);
    if (isFirst) {
      for (const p of db.projects) if (!p.ownerId) p.ownerId = user.id;
    } else {
      seedDemoProjectForUser(db, user.id);
    }
    return publicUser(user);
  });
}

/** 登录：标识可为邮箱或用户名（管理员 dada 等旧账号继续可用） */
export async function loginUser(identifierRaw: unknown, passwordRaw: unknown): Promise<PublicUser> {
  await ensurePresetAdmin();
  const identifier = String(identifierRaw ?? "").trim().toLowerCase();
  const password = String(passwordRaw ?? "");
  const db = await readDb();
  const user = db.users.find((u) =>
    u.username.toLowerCase() === identifier || (u.email && u.email === identifier));
  // 用户不存在/OAuth 无密码账号也走一次哈希校验，避免时序泄露账号是否存在
  const ok = user?.passwordHash
    ? await verifyPassword(password, user.passwordHash)
    : await verifyPassword(password, await hashPassword("icd-dummy-password"));
  if (!user || !user.passwordHash || !ok) {
    throw new ApiError("invalid_credentials", "邮箱/用户名或密码错误", 401);
  }
  return publicUser(user);
}

/** 从请求 cookie 解析当前用户；未登录/过期/用户已删返回 null */
export async function currentUser(req: Request): Promise<PublicUser | null> {
  await ensurePresetAdmin();
  const payload = await verifySessionToken(cookieFromRequest(req));
  if (!payload) return null;
  const db = await readDb();
  const user = db.users.find((u) => u.id === payload.sub);
  return user ? publicUser(user) : null;
}

export async function requireUser(req: Request): Promise<PublicUser> {
  const user = await currentUser(req);
  if (!user) throw new ApiError("unauthorized", "未登录或会话已过期，请重新登录", 401);
  return user;
}

export async function requireAdmin(req: Request): Promise<PublicUser> {
  const user = await requireUser(req);
  if (user.role !== "admin") throw new ApiError("forbidden", "仅管理员可操作供应商与系统配置", 403);
  return user;
}

/**
 * 项目访问校验：项目不存在或不属于当前用户一律 404（不泄露他人项目存在性）；
 * 管理员可访问全部项目（运维/排障），列表仍只显示自己的。
 */
export async function requireProjectAccess(req: Request, projectId: string): Promise<PublicUser> {
  const user = await requireUser(req);
  const db = await readDb();
  const project = db.projects.find((p) => p.id === projectId);
  if (!project || (project.ownerId !== user.id && user.role !== "admin")) {
    throw new ApiError("not_found", "项目不存在", 404);
  }
  return user;
}

/** 任务访问校验：经任务所属项目归属判定 */
export async function requireTaskAccess(req: Request, taskId: string): Promise<PublicUser> {
  const user = await requireUser(req);
  const db = await readDb();
  const task = db.tasks.find((t) => t.id === taskId);
  const project = task && db.projects.find((p) => p.id === task.projectId);
  if (!task || !project || (project.ownerId !== user.id && user.role !== "admin")) {
    throw new ApiError("not_found", "任务不存在", 404);
  }
  return user;
}

/** 节点访问校验（/api/nodes/:id/* 无项目上下文时按节点所在项目判定） */
export async function requireNodeAccess(
  req: Request, nodeId: string, projectId?: string,
): Promise<PublicUser> {
  const user = await requireUser(req);
  const db = await readDb();
  const candidates = db.projects.filter((p) =>
    (!projectId || p.id === projectId) && p.nodes.some((n) => n.id === nodeId));
  const owned = candidates.some((p) => p.ownerId === user.id || user.role === "admin");
  if (!owned) throw new ApiError("not_found", "节点不存在", 404);
  return user;
}
