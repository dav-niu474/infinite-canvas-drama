import { mockRecognizeScene, type RecognizedItem } from "../../staging";
import { ProviderError } from "../errors";
import type { AdapterConfig, ProviderAdapter } from "./types";

/**
 * 多模态识图适配器（开场站位认图）：
 * 走文本用途的多模态模型（OpenAI 兼容/Anthropic/Gemini 的 references 图片通道），
 * 要求模型只认图里真有的、能站能坐的东西，输出结构化 JSON 后程序校验。
 * Mock 显式选择时返回示例识别并标 readFrom=prompt 草稿，不冒充真看图。
 */
export interface RecognizeInput {
  /** 场景图 URL 或 data URI；Mock 可缺省 */
  imageUrl?: string;
  sceneName: string;
  anchors?: string[];
  idempotencyKey: string;
}

export interface RecognizeOutput {
  recognized: RecognizedItem[];
  readFrom: "image" | "prompt";
  model: string;
  note: string;
  usage?: { inputTokens?: number; outputTokens?: number; totalTokens?: number };
}

export function buildRecognizePrompt(sceneName: string, anchors: string[] = []): string {
  return [
    `你是短剧开场站位助理。看这张场景图（${sceneName}），认出 4–20 件能站能坐的东西。`,
    "图里看不到的不写，不要脑补。已知一致性锚点（可核对）：" + (anchors.join("、") || "无"),
    "每件给出：name（中文名）、nameEn、box（图上框，归一化 x/y/w/h）、",
    "plan（俯视平面位置，x 西→东、y 北→南，归一化）、sittable（能否坐）、round（是否圆）。",
    '只输出 JSON：{"recognized":[{"name":"","nameEn":"","box":{"x":0,"y":0,"w":0,"h":0},"plan":{"x":0,"y":0},"sittable":false,"round":false}]}',
  ].join("\n");
}

const clamp01 = (v: unknown, fallback: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : fallback;
};

/** 解析并校验模型认图输出；件数不在 4–20、重名、框越界一律报错不落脏数据 */
export function parseRecognizeOutput(text: string, providerId: string): RecognizedItem[] {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) {
    throw new ProviderError("unknown", "识图模型未返回 JSON", { providerId, bodyText: text.slice(0, 500) });
  }
  let parsed: { recognized?: unknown };
  try {
    parsed = JSON.parse(text.slice(start, end + 1));
  } catch {
    throw new ProviderError("unknown", "识图模型返回的 JSON 不合法", { providerId, bodyText: text.slice(0, 500) });
  }
  const raw = Array.isArray(parsed.recognized) ? parsed.recognized : [];
  const items: RecognizedItem[] = raw.map((r, i) => {
    const o = (r ?? {}) as Record<string, any>;
    const box = o.box && typeof o.box === "object"
      ? {
          x: clamp01(o.box.x, 0), y: clamp01(o.box.y, 0),
          w: Math.min(1, Math.max(0.01, Number(o.box.w) || 0.1)),
          h: Math.min(1, Math.max(0.01, Number(o.box.h) || 0.1)),
        }
      : undefined;
    if (box) {
      box.w = Math.min(box.w, 1 - box.x);
      box.h = Math.min(box.h, 1 - box.y);
    }
    return {
      name: String(o.name ?? "").trim() || `物件${i + 1}`,
      nameEn: o.nameEn ? String(o.nameEn) : undefined,
      box,
      plan: { x: clamp01(o.plan?.x, 0.5), y: clamp01(o.plan?.y, 0.5) },
      sittable: !!o.sittable,
      round: !!o.round,
    };
  });
  if (items.length < 4 || items.length > 20) {
    throw new ProviderError("unknown", `识图认出 ${items.length} 件（须 4–20），拒绝落库`, { providerId });
  }
  if (new Set(items.map((i) => i.name)).size !== items.length) {
    throw new ProviderError("unknown", "识图物件重名，拒绝落库", { providerId });
  }
  return items;
}

export async function recognizeSceneImage(
  adapter: ProviderAdapter,
  config: AdapterConfig,
  input: RecognizeInput,
): Promise<RecognizeOutput> {
  if (adapter.id === "mock") {
    const mock = mockRecognizeScene({ sceneName: input.sceneName, anchors: input.anchors });
    return { ...mock, model: config.model ?? adapter.defaultModel };
  }
  if (!input.imageUrl) {
    throw new ProviderError("invalid_request", "真实识图需要场景图 imageUrl（URL 或 data URI）", {
      providerId: adapter.id,
    });
  }
  const out = await adapter.generate({
    kind: "text",
    prompt: buildRecognizePrompt(input.sceneName, input.anchors),
    references: [input.imageUrl],
    idempotencyKey: input.idempotencyKey,
    params: { temperature: 0.1 },
  }, config);
  return {
    recognized: parseRecognizeOutput(out.output, adapter.id),
    readFrom: "image",
    model: out.model,
    note: "多模态模型认图，物件以场景图实有为准",
    usage: out.usage,
  };
}
