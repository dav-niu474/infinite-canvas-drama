import { badRequest, conflict, handle, notFound, ok, parseBody, routeParams } from "@/lib/server/http";
import { ensureEpisodes, getProjectRaw, normalizeNode, updateProject } from "@/lib/server/store";
import type { NodeType } from "@/lib/types";
import { requireProjectAccess } from "@/lib/server/auth";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const NODE_TYPES: NodeType[] = [
  "source", "outline", "character", "scene", "prop", "script",
  "staging", "segment", "image", "video", "voice", "editor", "qc", "text", "group",
];

export async function GET(req: Request, ctx: Ctx) {
  return handle(async () => {
    const { id } = await routeParams(ctx);
    await requireProjectAccess(req, id);
    const project = await getProjectRaw(id);
    if (!project) throw notFound("项目");
    return ok(project.nodes);
  });
}

/** 加节点：{ type, title, data?, lane?, position?, episodeId? }，episodeId 存在时挂到该集 */
export async function POST(req: Request, ctx: Ctx) {
  return handle(async () => {
    const { id } = await routeParams(ctx);
    await requireProjectAccess(req, id);
    const body = await parseBody(req);
    if (!NODE_TYPES.includes(body.type)) {
      throw badRequest(`未知节点类型 ${String(body.type)}，可用：${NODE_TYPES.join(", ")}`, "invalid_node_type");
    }
    const node = await updateProject(id, (p) => {
      const created = normalizeNode(body, p.nodes.length);
      if (p.nodes.some((n) => n.id === created.id)) throw conflict(`节点 id 已存在：${created.id}`);
      p.nodes.push(created);
      if (typeof body.episodeId === "string") {
        ensureEpisodes(p);
        const ep = p.episodes?.find((e) => e.id === body.episodeId);
        if (ep && !ep.nodeIds.includes(created.id)) ep.nodeIds.push(created.id);
      }
      p.revision += 1;
      return created;
    });
    return ok(node, 201);
  });
}
