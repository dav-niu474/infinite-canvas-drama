import { badRequest, handle, ok, parseBody, routeParams } from "@/lib/server/http";
import { createGenerationTask } from "@/lib/server/tasks";
import { requireProjectAccess } from "@/lib/server/auth";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/**
 * 单节点生成：{ nodeId, providerId?（缺省按用途路由，未配置明确报错）, kind?, prompt?, model?, params?, idempotencyKey?, wait? }
 * 建任务并执行；带相同 idempotencyKey 重复调用返回已有任务不重复扣费。
 */
export async function POST(req: Request, ctx: Ctx) {
  return handle(async () => {
    const { id } = await routeParams(ctx);
    await requireProjectAccess(req, id);
    const body = await parseBody(req);
    if (!body.nodeId) throw badRequest("缺少 nodeId");
    const { task, created } = await createGenerationTask(id, {
      nodeId: body.nodeId,
      providerId: body.providerId,
      kind: body.kind,
      prompt: body.prompt,
      model: body.model,
      params: body.params,
      idempotencyKey: body.idempotencyKey,
      wait: !!body.wait,
    });
    return ok(task, created ? 201 : 200);
  });
}
