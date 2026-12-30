import { handle, ok } from "@/lib/server/http";
import { currentUser, registrationAllowed } from "@/lib/server/auth";
import { readDb } from "@/lib/server/store";
import { oauthProvidersStatus } from "@/lib/server/oauth";
export const dynamic = "force-dynamic";
/** 当前登录用户；未登录 user=null（供前端决定跳登录页/是否显示注册入口） */
export async function GET(req: Request) {
  return handle(async () => {
    const user = await currentUser(req); // 内含预置管理员自动创建
    const db = await readDb();
    return ok({ user, allowRegister: registrationAllowed(db), hasUsers: db.users.length > 0, oauth: oauthProvidersStatus() });
  });
}
