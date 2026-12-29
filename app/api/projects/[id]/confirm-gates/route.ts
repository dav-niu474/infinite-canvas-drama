import { badRequest, handle, notFound, ok, parseBody, routeParams } from "@/lib/server/http";
import { getProjectRaw, updateProject } from "@/lib/server/store";
import type { ConfirmGateId } from "@/lib/types";
import { requireProjectAccess } from "@/lib/server/auth";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const GATE_IDS: ConfirmGateId[] = ["skeleton", "anchor", "quote", "final-review"];

/** 确认门列表（骨架拍板/锚点确认/报价批准/成片复核） */
export async function GET(req: Request, ctx: Ctx) {
  return handle(async () => {
    const { id } = await routeParams(ctx);
    await requireProjectAccess(req, id);
    const project = await getProjectRaw(id);
    if (!project) throw notFound("项目");
    return ok(project.confirmGates);
  });
}

/**
 * 设置确认门：{ gateId, approved }（也接受 { id, approved }）。
 * approved 省略时取反；批准时写 approvedAt，取消时清除。返回更新后的全部门列表。
 * 注意：报价批准（quote 门）也会被 approve 端点自动置为已批准。
 */
export async function POST(req: Request, ctx: Ctx) {
  return handle(async () => {
    const { id } = await routeParams(ctx);
    await requireProjectAccess(req, id);
    const body = await parseBody(req);
    const gateId = (body.gateId ?? body.id) as ConfirmGateId;
    if (!GATE_IDS.includes(gateId)) {
      throw badRequest(`未知确认门 ${String(body.gateId ?? body.id)}，可用：${GATE_IDS.join(", ")}`, "invalid_gate");
    }
    const gates = await updateProject(id, (p) => {
      const target = p.confirmGates.find((g) => g.id === gateId);
      if (!target) throw notFound("确认门");
      target.approved = typeof body.approved === "boolean" ? body.approved : !target.approved;
      target.approvedAt = target.approved ? new Date().toISOString() : undefined;
      p.revision += 1;
      return p.confirmGates.map((g) => ({ ...g }));
    });
    return ok(gates);
  });
}
