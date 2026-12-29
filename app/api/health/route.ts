import { handle, ok } from "@/lib/server/http";
export const dynamic = "force-dynamic";
/** 公开健康检查：只回状态与时间，不泄露项目/任务数量（部署流水线用） */
export async function GET() {
  return handle(async () => ok({ status: "ok", time: new Date().toISOString() }));
}
