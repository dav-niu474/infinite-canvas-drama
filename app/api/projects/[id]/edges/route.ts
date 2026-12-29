import { badRequest, handle, notFound, ok, parseBody, query, routeParams } from "@/lib/server/http";
import { getProjectRaw, updateProject } from "@/lib/server/store";
import type { CanvasEdge, RefRole } from "@/lib/types";
import { uid } from "@/lib/types";
import { requireProjectAccess } from "@/lib/server/auth";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const ROLES: RefRole[] = [
  "beat-claim", "character-ref", "scene-ref", "prop-ref",
  "first-frame", "last-frame", "voice", "blocking", "upstream", "structure",
];

export async function GET(req: Request, ctx: Ctx) {
  return handle(async () => {
    const { id } = await routeParams(ctx);
    await requireProjectAccess(req, id);
    const project = await getProjectRaw(id);
    if (!project) throw notFound("项目");
    return ok(project.edges);
  });
}

/** 连线：{ source, target, role, payload? }；同 source/target/role 重复连返回已有边 */
export async function POST(req: Request, ctx: Ctx) {
  return handle(async () => {
    const { id } = await routeParams(ctx);
    await requireProjectAccess(req, id);
    const body = await parseBody(req);
    const role = (body.role ?? "upstream") as RefRole;
    if (!ROLES.includes(role)) throw badRequest(`未知连线角色 ${String(body.role)}`, "invalid_role");
    const edge = await updateProject(id, (p) => {
      if (!p.nodes.some((n) => n.id === body.source)) throw badRequest(`source 节点不存在：${String(body.source)}`);
      if (!p.nodes.some((n) => n.id === body.target)) throw badRequest(`target 节点不存在：${String(body.target)}`);
      const existing = p.edges.find((e) => e.source === body.source && e.target === body.target && e.role === role);
      if (existing) return existing;
      const created: CanvasEdge = {
        id: typeof body.id === "string" && body.id ? body.id : uid("edge"),
        source: body.source, target: body.target, role,
        payload: body.payload && typeof body.payload === "object" ? body.payload : undefined,
      };
      p.edges.push(created);
      p.revision += 1;
      return created;
    });
    return ok(edge, 201);
  });
}

/** 删连线：DELETE ?edgeId= */
export async function DELETE(req: Request, ctx: Ctx) {
  return handle(async () => {
    const { id } = await routeParams(ctx);
    await requireProjectAccess(req, id);
    const edgeId = query(req).get("edgeId");
    if (!edgeId) throw badRequest("缺少 edgeId 查询参数");
    await updateProject(id, (p) => {
      if (!p.edges.some((e) => e.id === edgeId)) throw notFound("连线");
      p.edges = p.edges.filter((e) => e.id !== edgeId);
      p.revision += 1;
    });
    return ok({ deleted: true, id: edgeId });
  });
}
