import { markDownstreamStale } from "../project";
import {
  generateBlockingSentence, normalizeStagingData,
  type Placement, type StagingData,
} from "../staging";
import type { Project } from "../types";
import { uid } from "../types";
import { getAdapter } from "./adapters";
import { recognizeSceneImage } from "./adapters/vision";
import { badRequest, notFound } from "./http";
import { adapterIdForPurpose, allInstances, assertInstanceReady, modelForPurpose, resolveRoute } from "./provider-center";
import { readDb, updateProject } from "./store";

/**
 * 开场站位服务：认图（真实多模态模型）→ 俯视拖拽保存 → 走位句程序生成 →
 * 下游分镜标过期。保存即重算走位句，模型/前端不许手写走位句。
 */
function stagingNodeOf(p: Project) {
  const node = p.nodes.find((n) => n.type === "staging");
  if (!node) throw notFound("站位节点");
  return node;
}

function sceneOf(p: Project) {
  return p.nodes.find((n) => n.type === "scene");
}

export function getStaging(p: Project): { nodeId: string; staging: StagingData } {
  const node = stagingNodeOf(p);
  const scene = sceneOf(p);
  return {
    nodeId: node.id,
    staging: normalizeStagingData(node.data, scene?.title.replace(/[（(].*?[）)]/g, "")),
  };
}

function persistStaging(p: Project, data: StagingData, reason: string) {
  const node = stagingNodeOf(p);
  node.data = {
    ...node.data,
    recognized: data.recognized,
    placements: data.placements,
    extras: data.extras,
    readFrom: data.readFrom,
    sceneName: data.sceneName,
    blockingSentence: data.blockingSentence,
  };
  node.revision += 1;
  p.revision += 1;
  const withStale = markDownstreamStale(p, node.id, reason);
  p.nodes = withStale.nodes;
  const staleNodeIds = withStale.nodes
    .filter((n) => n.status === "stale" && n.id !== node.id)
    .map((n) => n.id);
  return { nodeId: node.id, staging: data, staleNodeIds };
}

/** 保存拖拽后的站位：placements/extras 入参，走位句服务端程序生成 */
export async function saveStaging(
  projectId: string,
  input: { placements?: Placement[]; extras?: { count: number; where: string } },
) {
  if (!Array.isArray(input.placements) || !input.placements.length) {
    throw badRequest("placements 必须是非空数组", "invalid_placements");
  }
  return updateProject(projectId, (p) => {
    const current = getStaging(p).staging;
    const placements = input.placements!.map((pl) => ({
      ...pl,
      plan: {
        x: Math.min(0.97, Math.max(0.03, Number(pl.plan?.x ?? 0.5))),
        y: Math.min(0.97, Math.max(0.03, Number(pl.plan?.y ?? 0.5))),
      },
    }));
    const extras = input.extras ?? current.extras;
    if (extras && (!Number.isInteger(extras.count) || extras.count < 0)) {
      throw badRequest("群演人数必须是 ≥0 整数", "invalid_extras");
    }
    const data: StagingData = {
      ...current, placements, extras,
      blockingSentence: generateBlockingSentence(placements, extras, current.sceneName),
    };
    return persistStaging(p, data, "开场站位已调整，下游分镜需复核走位");
  });
}

/**
 * 认图：providerId 显式选真实实例/适配器，缺省走 text 用途路由；
 * 未配置真实多模态模型或未传 imageUrl 明确报错，不推算草稿。
 */
export async function recognizeStaging(
  projectId: string,
  input: { imageUrl?: string; providerId?: string; model?: string },
) {
  const db = await readDb();
  const project = db.projects.find((p) => p.id === projectId);
  if (!project) throw notFound("项目");
  const scene = sceneOf(project);
  const sceneName = scene?.title.replace(/[（(].*?[）)]/g, "") ?? "场景";
  const anchors = (scene?.data.anchors as string[]) ?? [];

  let adapterId = "";
  let config: { apiKey: string; baseUrl?: string; model?: string } = { apiKey: "" };
  if (input.providerId) {
    const inst = allInstances(db).find((i) => i.id === input.providerId);
    if (inst) {
      assertInstanceReady(inst, "text");
      adapterId = adapterIdForPurpose(inst, "text");
      config = { apiKey: inst.apiKey, baseUrl: inst.baseUrl, model: modelForPurpose(inst, "text", input.model) };
    } else {
      adapterId = input.providerId;
      const secret = db.providerSecrets[input.providerId];
      config = { apiKey: secret?.apiKey ?? "", baseUrl: secret?.baseUrl, model: input.model ?? secret?.model };
    }
  } else {
    const resolved = resolveRoute(db, "text");
    const target = resolved.targets[0];
    const inst = target.instance;
    adapterId = target.adapterId;
    config = { apiKey: inst.apiKey, baseUrl: inst.baseUrl, model: input.model ?? target.model };
  }

  const result = await recognizeSceneImage(getAdapter(adapterId), config, {
    imageUrl: input.imageUrl,
    sceneName,
    anchors,
    idempotencyKey: uid("staging-recognize"),
  });

  return updateProject(projectId, (p) => {
    const current = getStaging(p).staging;
    const data: StagingData = {
      ...current,
      recognized: result.recognized,
      readFrom: result.readFrom,
      sceneName,
    };
    data.blockingSentence = generateBlockingSentence(data.placements, data.extras, sceneName);
    const saved = persistStaging(p, data, "站位认图已更新，下游分镜需复核走位");
    return { ...saved, model: result.model, note: result.note, usage: result.usage };
  });
}
