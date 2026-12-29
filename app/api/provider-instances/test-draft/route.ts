import { handle, ok, parseBody } from "@/lib/server/http";
import { testDraftConnection } from "@/lib/server/provider-center";
import { requireAdmin } from "@/lib/server/auth";
export const dynamic = "force-dynamic";
/** 配置表单测试连通：{ templateId, baseUrl?, apiKey } 真实请求 /models，不落盘不回显 Key */
export async function POST(req: Request) {
  return handle(async () => {
    await requireAdmin(req);
    const body = await parseBody(req);
    return ok(await testDraftConnection({
      templateId: String(body.templateId ?? ""), baseUrl: body.baseUrl || undefined,
      apiKey: String(body.apiKey ?? ""),
    }));
  });
}
