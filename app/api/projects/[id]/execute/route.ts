import { badRequest, handle, ok, parseBody, routeParams } from "@/lib/server/http";
import { executePipeline, executeStage } from "@/lib/server/engine";
import type { StageId } from "@/lib/server/prompts";
import { requireProjectAccess } from "@/lib/server/auth";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };
/**
 * 阶段执行：{ stage } 单阶段，或 { pipeline:true, stages? } 全流程顺序执行。
 * stage: outline|character|art|script|staging|storyboard|anchor|video|voice|editor|qc
 * 文本阶段走 text 路由真实 LLM（Mock时返回 planned 保留初稿）；媒体阶段建任务走队列。
 */
export async function POST(req: Request, ctx: Ctx) {
  return handle(async () => {
    const { id } = await routeParams(ctx);
    await requireProjectAccess(req, id);
    const body = await parseBody(req);
    if (body.pipeline) {
      return ok(await executePipeline(id, { episodeIndex: body.episodeIndex, stages: body.stages }));
    }
    if (!body.stage) throw badRequest("缺少 stage（或传 pipeline:true）");
    return ok(await executeStage(id, body.stage as StageId, {
      episodeIndex: body.episodeIndex, wait: body.wait,
    }));
  });
}
