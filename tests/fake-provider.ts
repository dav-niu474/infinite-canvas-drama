/**
 * 测试专用假供应商：只在 tests 内注入适配器注册表与实例，
 * 生产代码不含任何虚拟生成器。输出为 example.com 占位 URL / 结构化文本。
 */
import { ADAPTERS } from "@/lib/server/adapters/index";
import type { GenerateInput, GenerateOutput, ProviderAdapter } from "@/lib/server/adapters/types";
import { updateDb } from "@/lib/server/store";

export const FAKE_PROVIDER_ID = "test-fake";

function transformOldValue(prompt: string): string {
  const instruction = prompt.match(/修改意见：(.+)/)?.[1]?.trim();
  const oldRaw = prompt.match(/旧版：(.+)/)?.[1]?.trim();
  let oldValue: unknown = oldRaw ?? "";
  try { oldValue = JSON.parse(oldRaw ?? ""); } catch { /* 纯文本旧值 */ }
  const hint = instruction ? `按「${instruction}」调整：` : "";
  if (Array.isArray(oldValue)) {
    const arr = [...oldValue] as unknown[];
    if (arr.length && arr.every((x) => typeof x === "string")) {
      arr.push(`爽点强化：${hint}${instruction || "把信息差前置到开场三拍"}`);
      return JSON.stringify(arr);
    }
    if (arr.length && arr[0] && typeof arr[0] === "object") {
      const first = { ...(arr[0] as Record<string, unknown>) };
      const key = ["text", "frame", "where"].find((k) => typeof first[k] === "string") ?? "text";
      first[key] = `${hint}${String(first[key] ?? "")}（新版：节奏收紧，钩子提前）`;
      arr[0] = first;
      return JSON.stringify(arr);
    }
    return JSON.stringify([...arr, `${hint}新版条目`]);
  }
  if (oldValue && typeof oldValue === "object") {
    const obj = { ...(oldValue as Record<string, unknown>) };
    const key = ["text", "frame", "where"].find((k) => typeof obj[k] === "string") ?? "text";
    obj[key] = `${hint}${String(obj[key] ?? "")}（新版）`;
    return JSON.stringify(obj);
  }
  const old = String(oldValue ?? "");
  if (prompt.includes("scope=hook")) return `${hint}冷开场新版：${old}——先给结果、再藏原因`;
  return `${hint}${old}（新版：${instruction || "表达更具体、节奏更紧"}）`;
}

export const fakeAdapter: ProviderAdapter = {
  id: FAKE_PROVIDER_ID,
  kinds: ["text", "image", "video", "voice"],
  defaultModel: "test-fake-v1",
  async generate(input: GenerateInput): Promise<GenerateOutput> {
    const ext = input.kind === "video" ? "mp4" : input.kind === "voice" ? "mp3"
      : input.kind === "image" ? "png" : "txt";
    let output = `https://example.com/test-fake/${input.kind}.${ext}`;
    if (input.kind === "text") {
      output = input.prompt.includes("旧版：")
        ? transformOldValue(input.prompt)
        : JSON.stringify({
            adaptation: "测试改编说明", characters: [], hooks: ["测试爽点"],
            episodeSynopsis: "测试梗概", assetList: ["测试资产"],
            beats: [], segments: [], recognized: [], placements: [],
          });
    }
    return {
      output,
      model: input.model ?? "test-fake-v1",
      usage: { inputTokens: 10, outputTokens: 20, totalTokens: 30, characters: input.prompt.length },
      raw: { testFake: true },
    };
  },
};

/** 注入假适配器 + 实例，并把四用途路由主实例指向它（测试隔离库内） */
export async function installFakeProvider(): Promise<string> {
  ADAPTERS[FAKE_PROVIDER_ID] = fakeAdapter;
  const now = new Date().toISOString();
  await updateDb((db) => {
    db.providerInstances = db.providerInstances.filter((i) => i.id !== FAKE_PROVIDER_ID);
    db.providerInstances.push({
      id: FAKE_PROVIDER_ID, templateId: "openai", adapterId: FAKE_PROVIDER_ID,
      name: "测试假供应商", channel: "test", group: "test", apiKey: "test-key",
      purposes: ["text", "image", "video", "voice"], script: "test:fake",
      models: [{ id: "test-fake-v1", purposes: ["text", "image", "video", "voice"], enabled: true, source: "manual" }],
      defaultModels: { text: "test-fake-v1", image: "test-fake-v1", video: "test-fake-v1", voice: "test-fake-v1" },
      enabled: true, model: "test-fake-v1", concurrency: 8, ratePerMinute: 0,
      createdAt: now, updatedAt: now,
    });
    for (const purpose of ["text", "image", "video", "voice"] as const) {
      db.routing[purpose] = {
        purpose, primaryInstanceId: FAKE_PROVIDER_ID, model: "test-fake-v1",
        fallbacks: [], fallbackInstanceIds: [], fallbackPolicy: "never",
      };
    }
  });
  return FAKE_PROVIDER_ID;
}

export function uninstallFakeProvider(): void {
  delete ADAPTERS[FAKE_PROVIDER_ID];
}

/** lib/project.executeQuote 的测试执行器（按报价口径计费） */
export const testQuoteExecutor = async ({ node }: { node: any }) => ({
  output: `https://example.com/test/${node.id}.${node.type === "voice" ? "mp3" : "mp4"}`,
  cost: node.type === "voice"
    ? +(((node.data.lines as any[]) ?? []).reduce((s: number, l: any) => s + l.text.length, 0) * 0.003).toFixed(2)
    : +(Number(node.data.duration ?? 0) * 0.25).toFixed(2),
  model: "test-fake-v1", prompt: node.title as string,
});
