import { handle, notFound, ok, parseBody, routeParams } from "@/lib/server/http";
import { getProjectRaw, updateDb } from "@/lib/server/store";
import { markDownstreamStale } from "@/lib/project";
import { requireProjectAccess } from "@/lib/server/auth";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string; nodeId: string }> };

const ASSET_TYPES = ["character", "scene", "prop"];

export async function GET(req: Request, ctx: Ctx) {
  return handle(async () => {
    const { id, nodeId } = await routeParams(ctx);
    await requireProjectAccess(req, id);
    const project = await getProjectRaw(id);
    if (!project) throw notFound("项目");
    const node = project.nodes.find((n) => n.id === nodeId);
    if (!node) throw notFound("节点");
    return ok(node);
  });
}

/**
 * 改 data（合并）/ title / status / position / lane / model / providerId。
 * 资产类节点（character/scene/prop）data 或 title 真变更时触发 markDownstreamStale。
 */
export async function PATCH(req: Request, ctx: Ctx) {
  return handle(async () => {
    const { id, nodeId } = await routeParams(ctx);
    await requireProjectAccess(req, id);
    const body = await parseBody(req);
    const node = await updateDb((db) => {
      const idx = db.projects.findIndex((p) => p.id === id);
      if (idx < 0) throw notFound("项目");
      let project = db.projects[idx];
      const target = project.nodes.find((n) => n.id === nodeId);
      if (!target) throw notFound("节点");
      const before = JSON.stringify({ data: target.data, title: target.title });
      if (body.data && typeof body.data === "object") {
        target.data = body.replaceData ? body.data : { ...target.data, ...body.data };
      }
      if (typeof body.title === "string") target.title = body.title;
      if (typeof body.status === "string") target.status = body.status as typeof target.status;
      if (body.position && typeof body.position === "object") {
        target.position = { x: Number(body.position.x ?? target.position.x), y: Number(body.position.y ?? target.position.y) };
      }
      if (typeof body.lane === "string") target.lane = body.lane as typeof target.lane;
      if (body.model !== undefined) target.model = body.model;
      if (body.providerId !== undefined) target.providerId = body.providerId;
      target.revision += 1;
      project.revision += 1;
      const changed = before !== JSON.stringify({ data: target.data, title: target.title });
      if (changed && ASSET_TYPES.includes(target.type)) {
        project = markDownstreamStale(project, nodeId, `${target.title} 资产变更，下游需重跑`);
        db.projects[idx] = project;
      }
      return project.nodes.find((n) => n.id === nodeId)!;
    });
    return ok(node);
  });
}

/** 删节点：连带删除相关连线与集内引用 */
export async function DELETE(req: Request, ctx: Ctx) {
  return handle(async () => {
    const { id, nodeId } = await routeParams(ctx);
    await requireProjectAccess(req, id);
    await updateDb((db) => {
      const project = db.projects.find((p) => p.id === id);
      if (!project) throw notFound("项目");
      if (!project.nodes.some((n) => n.id === nodeId)) throw notFound("节点");
      project.nodes = project.nodes.filter((n) => n.id !== nodeId);
      project.edges = project.edges.filter((e) => e.source !== nodeId && e.target !== nodeId);
      for (const ep of project.episodes ?? []) ep.nodeIds = ep.nodeIds.filter((n) => n !== nodeId);
      project.revision += 1;
    });
    return ok({ deleted: true, id: nodeId });
  });
}
