import { ProviderError } from "../errors";
import {
  joinUrl,
  normalizeBase,
  passthroughParams,
  requestJson,
  requireApiKey,
  requireKind,
  resolveModel,
  retryOptsFromConfig,
} from "./http";
import {
  buildGeminiGenerateContentRequest,
  geminiParts,
  geminiUsage,
  throwIfGeminiBlocked,
} from "./text";
import type { AdapterConfig, BuiltRequest, GenerateInput, GenerateOutput, ProviderAdapter } from "./types";

/* ---------- OpenAI 兼容生图（POST /images/generations） ---------- */

export const OPENAI_IMAGE_ID = "openai-image";
export const OPENAI_IMAGE_DEFAULT_MODEL = "gpt-image-1";

export function buildOpenAIImageRequest(input: GenerateInput, config: AdapterConfig): BuiltRequest {
  const apiKey = requireApiKey(config, OPENAI_IMAGE_ID);
  const model = resolveModel(input, config, OPENAI_IMAGE_DEFAULT_MODEL);
  const base = normalizeBase(config.baseUrl, "https://api.openai.com/v1", "/v1");
  const body = {
    // size/quality/n 等透传；references 在 generations 协议无对应字段（图生图是 /images/edits），不臆造
    ...passthroughParams(input.params, ["model", "prompt"]),
    model,
    prompt: input.prompt,
    n: (input.params?.n as number | undefined) ?? 1,
  };
  return {
    url: joinUrl(base, "/images/generations"),
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      ...(input.idempotencyKey ? { "Idempotency-Key": input.idempotencyKey } : {}),
    },
    body: JSON.stringify(body),
  };
}

export function parseOpenAIImageResponse(json: Record<string, unknown>, fallbackModel: string): GenerateOutput {
  const data = json.data as { url?: string; b64_json?: string }[] | undefined;
  const first = data?.[0];
  const output = first?.url ?? (first?.b64_json ? `data:image/png;base64,${first.b64_json}` : "");
  if (!output) {
    throw new ProviderError("unknown", "OpenAI 兼容生图接口未返回图片（url/b64_json 均空）", {
      providerId: OPENAI_IMAGE_ID,
      bodyText: JSON.stringify(json).slice(0, 2000),
    });
  }
  const usage = json.usage as Record<string, number> | undefined;
  return {
    output,
    model: fallbackModel,
    raw: json,
    usage: usage
      ? { inputTokens: usage.input_tokens, outputTokens: usage.output_tokens, totalTokens: usage.total_tokens }
      : undefined,
  };
}

export const openAIImageAdapter: ProviderAdapter = {
  id: OPENAI_IMAGE_ID,
  kinds: ["image"],
  defaultModel: OPENAI_IMAGE_DEFAULT_MODEL,
  async generate(input, config) {
    requireKind(input, this.id, this.kinds);
    const req = buildOpenAIImageRequest(input, config);
    const json = await requestJson(req, retryOptsFromConfig(config, this.id, input));
    return parseOpenAIImageResponse(json, resolveModel(input, config, this.defaultModel));
  },
};

/* ---------- Gemini 生图（generateContent + responseModalities IMAGE） ---------- */

export const GEMINI_IMAGE_ID = "gemini-image";
export const GEMINI_IMAGE_DEFAULT_MODEL = "gemini-2.5-flash-image";

export function buildGeminiImageRequest(input: GenerateInput, config: AdapterConfig): BuiltRequest {
  const aspectRatio = input.params?.aspectRatio as string | undefined;
  return buildGeminiGenerateContentRequest(GEMINI_IMAGE_ID, input, config, GEMINI_IMAGE_DEFAULT_MODEL, {
    generationConfig: {
      responseModalities: ["IMAGE"],
      ...(aspectRatio ? { imageConfig: { aspectRatio } } : {}),
    },
  });
}

export function parseGeminiImageResponse(json: Record<string, unknown>, model: string): GenerateOutput {
  throwIfGeminiBlocked(json, GEMINI_IMAGE_ID);
  const part = geminiParts(json).find((p) => p.inlineData?.data || p.inline_data?.data);
  const inline = part?.inlineData ?? part?.inline_data;
  if (!inline?.data) {
    throw new ProviderError("unknown", "Gemini 生图接口未返回 inlineData 图片", {
      providerId: GEMINI_IMAGE_ID,
      bodyText: JSON.stringify(json).slice(0, 2000),
    });
  }
  const mime =
    (inline as { mimeType?: string; mime_type?: string }).mimeType ??
    (inline as { mime_type?: string }).mime_type ??
    "image/png";
  return {
    output: `data:${mime};base64,${inline.data}`,
    model,
    raw: json,
    usage: geminiUsage(json),
  };
}

export const geminiImageAdapter: ProviderAdapter = {
  id: GEMINI_IMAGE_ID,
  kinds: ["image"],
  defaultModel: GEMINI_IMAGE_DEFAULT_MODEL,
  async generate(input, config) {
    requireKind(input, this.id, this.kinds);
    const req = buildGeminiImageRequest(input, config);
    const json = await requestJson(req, retryOptsFromConfig(config, this.id, input));
    return parseGeminiImageResponse(json, resolveModel(input, config, this.defaultModel));
  },
};
