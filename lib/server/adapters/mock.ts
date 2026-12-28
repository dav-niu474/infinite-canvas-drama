import { requireKind } from "./http";
import type { ProviderAdapter } from "./types";

/**
 * Mock 适配器：只能显式选择（getAdapter("mock")），不联网、不需要 Key，
 * 输出由 kind+prompt 确定性派生（同输入同输出，便于测试与演示复现）。
 * 真实供应商无 Key 时抛 missing_key，绝不自动落到这里。
 */
function hash(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(16).padStart(8, "0");
}

const EXT: Record<string, string> = { text: "txt", image: "png", video: "mp4", voice: "mp3" };

export const mockAdapter: ProviderAdapter = {
  id: "mock",
  kinds: ["text", "image", "video", "voice"],
  defaultModel: "mock-v1",
  async generate(input, config) {
    requireKind(input, this.id, this.kinds);
    const model = input.model?.trim() || config.model?.trim() || this.defaultModel;
    const digest = hash(`${input.kind}\n${model}\n${input.prompt}`);
    return {
      output:
        input.kind === "text"
          ? `mock://text/${digest}.txt（Mock 占位文本：${input.prompt.slice(0, 60)}）`
          : `mock://${input.kind}/${digest}.${EXT[input.kind]}`,
      costEstimate: 0,
      model,
      raw: { mock: true, digest },
      usage: input.kind === "voice" ? { characters: input.prompt.length } : undefined,
    };
  },
};
