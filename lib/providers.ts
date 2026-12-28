import type { CanvasNode, Project } from "./types";
import { compileSegment } from "./compiler";

/**
 * 供应商适配接口（§7.1 五层接入的执行端）。
 * MVP：Mock 可无 Key 跑通；Seedance / MiniMax H3 / TTS 留真实接口骨架，
 * 填入 BYOK Key 后在此实现 HTTP 提交+轮询（见 README 未实现项）。
 */
export interface GenerateRequest {
  project: Project;
  node: CanvasNode;
  idempotencyKey: string;
}
export interface GenerateResult { output: string; cost: number; model: string; prompt: string }

export interface ProviderAdapter {
  id: string;
  model: string;
  unitPrice: number; // 视频 元/秒；配音 元/字
  generate(req: GenerateRequest): Promise<GenerateResult>;
}

export const PRICES = {
  videoPerSecond: 0.25, // 标准档示意价，以渠道实时价为准
  voicePerChar: 0.003,
  imagePerImage: 0.15, // 生图示意价 元/张
  textPer1kTokens: 0.004, // 文本示意价 元/千 token
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const mockAdapter: ProviderAdapter = {
  id: "mock", model: "mock-video-v1", unitPrice: PRICES.videoPerSecond,
  async generate({ project, node }) {
    await sleep(350);
    if (node.type === "segment") {
      const compiled = compileSegment(project, node, "seedance");
      return {
        output: `mock://video/${node.id}.mp4（Mock 占位，真实生成需配置供应商 Key）`,
        cost: +(Number(node.data.duration ?? 0) * PRICES.videoPerSecond).toFixed(2),
        model: this.model, prompt: compiled.prompt,
      };
    }
    if (node.type === "voice") {
      const lines = (node.data.lines as { text: string }[]) ?? [];
      const chars = lines.reduce((s, l) => s + l.text.length, 0);
      return {
        output: `mock://audio/${node.id}.mp3（Mock 占位）`,
        cost: +(chars * PRICES.voicePerChar).toFixed(2),
        model: "mock-tts-v1", prompt: lines.map((l) => l.text).join("\n"),
      };
    }
    return { output: `mock://asset/${node.id}`, cost: 0, model: this.model, prompt: node.title };
  },
};

/** 真实供应商骨架：未配置 Key 时明确报错，绝不静默降档到 Mock */
export function realAdapter(id: "seedance" | "minimax-h3" | "tts", apiKey: string): ProviderAdapter {
  return {
    id, model: id, unitPrice: id === "tts" ? PRICES.voicePerChar : PRICES.videoPerSecond,
    async generate() {
      if (!apiKey) throw new Error(`${id} 未配置 BYOK Key：请在供应商面板填写，或使用 Mock 生成器演示`);
      throw new Error(`${id} 真实调用接口已预留（提交+轮询+回执），MVP 尚未接通，请先用 Mock 跑通流程`);
    },
  };
}

export function adapterFor(p: Project, providerId: string): ProviderAdapter {
  const cfg = p.providers.find((x) => x.id === providerId);
  if (!cfg || providerId === "mock") return mockAdapter;
  return realAdapter(providerId as "seedance" | "minimax-h3" | "tts", cfg.apiKey);
}
