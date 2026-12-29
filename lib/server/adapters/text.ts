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
import type { AdapterConfig, BuiltRequest, GenerateInput, GenerateOutput, ProviderAdapter } from "./types";

/* ---------- OpenAI 兼容（POST {base}/chat/completions，Bearer） ---------- */

export const OPENAI_TEXT_ID = "openai-text";
export const OPENAI_TEXT_DEFAULT_MODEL = "gpt-4o-mini";

export function buildOpenAITextRequest(input: GenerateInput, config: AdapterConfig): BuiltRequest {
  const apiKey = requireApiKey(config, OPENAI_TEXT_ID);
  const model = resolveModel(input, config, OPENAI_TEXT_DEFAULT_MODEL);
  const base = normalizeBase(config.baseUrl, "https://api.openai.com/v1", "/v1");
  const system = (input.params?.system ?? input.params?.systemPrompt) as string | undefined;
  const refs = input.references ?? [];
  const userContent =
    refs.length > 0
      ? [
          { type: "text", text: input.prompt },
          ...refs.map((url) => ({ type: "image_url", image_url: { url } })),
        ]
      : input.prompt;
  const maxTokens =
    (input.params?.max_tokens as number | undefined) ??
    (input.params?.maxTokens as number | undefined) ??
    4096;
  const body = {
    ...passthroughParams(input.params, ["system", "systemPrompt", "model", "messages", "maxTokens"]),
    model,
    // 推理型模型（如 SenseNova 6.9 Flash）会先消耗 reasoning token；
    // 给足默认上限，避免 max_tokens 太小导致 content 为空。
    max_tokens: maxTokens,
    messages: [
      ...(system ? [{ role: "system", content: system }] : []),
      { role: "user", content: userContent },
    ],
  };
  return {
    url: joinUrl(base, "/chat/completions"),
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      ...(input.idempotencyKey ? { "Idempotency-Key": input.idempotencyKey } : {}),
    },
    body: JSON.stringify(body),
  };
}

export function parseOpenAITextResponse(json: Record<string, unknown>, fallbackModel: string): GenerateOutput {
  const choices = json.choices as
    | { message?: { content?: unknown; reasoning?: unknown; reasoning_content?: unknown } }[]
    | undefined;
  const message = choices?.[0]?.message;
  const content = message?.content;
  const contentText =
    typeof content === "string"
      ? content
      : Array.isArray(content)
        ? content
            .map((p) => (p as { text?: string })?.text ?? "")
            .join("")
        : "";
  // SenseNova / DeepSeek 等推理模型可能把文本放在 reasoning(_content)，
  // 且 max_tokens 被思考过程吃完时 content 为空；此时回退取 reasoning，避免误报无内容。
  const reasoning = message?.reasoning_content ?? message?.reasoning;
  const text = contentText.trim()
    ? contentText
    : typeof reasoning === "string"
      ? reasoning
      : Array.isArray(reasoning)
        ? reasoning.map((p) => (p as { text?: string })?.text ?? "").join("")
        : "";
  if (!text) {
    throw new ProviderError("unknown", "OpenAI 兼容接口未返回文本内容", {
      providerId: OPENAI_TEXT_ID,
      bodyText: JSON.stringify(json).slice(0, 2000),
    });
  }
  const usage = json.usage as Record<string, number> | undefined;
  return {
    output: text,
    model: typeof json.model === "string" ? json.model : fallbackModel,
    raw: json,
    usage: usage
      ? {
          inputTokens: usage.prompt_tokens,
          outputTokens: usage.completion_tokens,
          totalTokens: usage.total_tokens,
        }
      : undefined,
  };
}

export const openAITextAdapter: ProviderAdapter = {
  id: OPENAI_TEXT_ID,
  kinds: ["text"],
  defaultModel: OPENAI_TEXT_DEFAULT_MODEL,
  async generate(input, config) {
    requireKind(input, this.id, this.kinds);
    const req = buildOpenAITextRequest(input, config);
    const json = await requestJson(req, retryOptsFromConfig(config, this.id, input));
    return parseOpenAITextResponse(json, resolveModel(input, config, this.defaultModel));
  },
};

/* ---------- Anthropic（POST /v1/messages，x-api-key + anthropic-version） ---------- */

export const ANTHROPIC_ID = "anthropic";
export const ANTHROPIC_DEFAULT_MODEL = "claude-sonnet-4-5";
export const ANTHROPIC_VERSION = "2023-06-01";

export function buildAnthropicTextRequest(input: GenerateInput, config: AdapterConfig): BuiltRequest {
  const apiKey = requireApiKey(config, ANTHROPIC_ID);
  const model = resolveModel(input, config, ANTHROPIC_DEFAULT_MODEL);
  const base = normalizeBase(config.baseUrl, "https://api.anthropic.com/v1", "/v1");
  const system = (input.params?.system ?? input.params?.systemPrompt) as string | undefined;
  const maxTokens =
    (input.params?.max_tokens as number | undefined) ??
    (input.params?.maxTokens as number | undefined) ??
    4096;
  const refs = input.references ?? [];
  const content =
    refs.length > 0
      ? [
          ...refs.map((url) =>
            url.startsWith("data:")
              ? {
                  type: "image",
                  source: {
                    type: "base64",
                    media_type: url.slice(5, url.indexOf(";")) || "image/png",
                    data: url.slice(url.indexOf(",") + 1),
                  },
                }
              : { type: "image", source: { type: "url", url } },
          ),
          { type: "text", text: input.prompt },
        ]
      : input.prompt;
  const body = {
    ...passthroughParams(input.params, ["system", "systemPrompt", "model", "messages", "maxTokens"]),
    model,
    max_tokens: maxTokens,
    ...(system ? { system } : {}),
    messages: [{ role: "user", content }],
  };
  return {
    url: joinUrl(base, "/messages"),
    method: "POST",
    headers: {
      "x-api-key": apiKey,
      "anthropic-version": ANTHROPIC_VERSION,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  };
}

export function parseAnthropicTextResponse(json: Record<string, unknown>, fallbackModel: string): GenerateOutput {
  const blocks = json.content as { type?: string; text?: string }[] | undefined;
  const text = (blocks ?? [])
    .filter((b) => b.type === "text" && typeof b.text === "string")
    .map((b) => b.text)
    .join("");
  if (!text) {
    throw new ProviderError("unknown", "Anthropic 接口未返回文本内容", {
      providerId: ANTHROPIC_ID,
      bodyText: JSON.stringify(json).slice(0, 2000),
    });
  }
  const usage = json.usage as Record<string, number> | undefined;
  return {
    output: text,
    model: typeof json.model === "string" ? json.model : fallbackModel,
    raw: json,
    usage: usage
      ? {
          inputTokens: usage.input_tokens,
          outputTokens: usage.output_tokens,
          totalTokens:
            usage.input_tokens !== undefined && usage.output_tokens !== undefined
              ? usage.input_tokens + usage.output_tokens
              : undefined,
        }
      : undefined,
  };
}

export const anthropicAdapter: ProviderAdapter = {
  id: ANTHROPIC_ID,
  kinds: ["text"],
  defaultModel: ANTHROPIC_DEFAULT_MODEL,
  async generate(input, config) {
    requireKind(input, this.id, this.kinds);
    const req = buildAnthropicTextRequest(input, config);
    const json = await requestJson(req, retryOptsFromConfig(config, this.id, input));
    return parseAnthropicTextResponse(json, resolveModel(input, config, this.defaultModel));
  },
};

/* ---------- Gemini（POST /v1beta/models/{model}:generateContent，x-goog-api-key） ---------- */

export const GEMINI_TEXT_ID = "gemini-text";
export const GEMINI_TEXT_DEFAULT_MODEL = "gemini-2.5-flash";
export const GEMINI_DEFAULT_BASE = "https://generativelanguage.googleapis.com/v1beta";

/** references → Gemini parts：data URI 走 inlineData，http(s) 走 fileData */
export function geminiReferenceParts(references: string[] | undefined): Record<string, unknown>[] {
  return (references ?? []).map((ref) => {
    if (ref.startsWith("data:")) {
      const semi = ref.indexOf(";");
      const comma = ref.indexOf(",");
      return {
        inlineData: {
          mimeType: ref.slice(5, semi) || "image/png",
          data: ref.slice(comma + 1),
        },
      };
    }
    return { fileData: { fileUri: ref } };
  });
}

export function buildGeminiGenerateContentRequest(
  providerId: string,
  input: GenerateInput,
  config: AdapterConfig,
  defaultModel: string,
  extraBody: Record<string, unknown> = {},
): BuiltRequest {
  const apiKey = requireApiKey(config, providerId);
  const model = resolveModel(input, config, defaultModel);
  const base = normalizeBase(config.baseUrl, GEMINI_DEFAULT_BASE, "/v1beta");
  const system = (input.params?.system ?? input.params?.systemPrompt) as string | undefined;
  const generationConfig =
    (input.params?.generationConfig as Record<string, unknown> | undefined) ??
    (input.params?.temperature !== undefined || input.params?.maxOutputTokens !== undefined
      ? {
          ...(input.params?.temperature !== undefined ? { temperature: input.params.temperature } : {}),
          ...(input.params?.maxOutputTokens !== undefined
            ? { maxOutputTokens: input.params.maxOutputTokens }
            : {}),
        }
      : undefined);
  const body = {
    contents: [
      {
        role: "user",
        parts: [...geminiReferenceParts(input.references), { text: input.prompt }],
      },
    ],
    ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
    ...(generationConfig ? { generationConfig } : {}),
    ...extraBody,
  };
  return {
    url: `${joinUrl(base, `/models/${encodeURIComponent(model)}:generateContent`)}`,
    method: "POST",
    headers: {
      "x-goog-api-key": apiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  };
}

export function buildGeminiTextRequest(input: GenerateInput, config: AdapterConfig): BuiltRequest {
  return buildGeminiGenerateContentRequest(GEMINI_TEXT_ID, input, config, GEMINI_TEXT_DEFAULT_MODEL);
}

interface GeminiPart {
  text?: string;
  inlineData?: { mimeType?: string; data?: string };
  inline_data?: { mime_type?: string; data?: string };
}

export function geminiParts(json: Record<string, unknown>): GeminiPart[] {
  const candidates = json.candidates as { content?: { parts?: GeminiPart[] } }[] | undefined;
  return candidates?.[0]?.content?.parts ?? [];
}

export function geminiUsage(json: Record<string, unknown>) {
  const usage = json.usageMetadata as Record<string, number> | undefined;
  return usage
    ? {
        inputTokens: usage.promptTokenCount,
        outputTokens: usage.candidatesTokenCount,
        totalTokens: usage.totalTokenCount,
      }
    : undefined;
}

/** Gemini 把审核拦截放在 promptFeedback.blockReason / finishReason=SAFETY，HTTP 仍是 200 */
export function throwIfGeminiBlocked(json: Record<string, unknown>, providerId: string): void {
  const feedback = json.promptFeedback as { blockReason?: string } | undefined;
  const candidates = json.candidates as { finishReason?: string }[] | undefined;
  const reason = feedback?.blockReason ?? candidates?.[0]?.finishReason;
  if (reason && ["SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "IMAGE_SAFETY"].includes(reason)) {
    throw new ProviderError("moderation", `Gemini 内容审核拒绝（${reason}）`, {
      providerId,
      bodyText: JSON.stringify(json).slice(0, 2000),
    });
  }
}

export function parseGeminiTextResponse(json: Record<string, unknown>, model: string): GenerateOutput {
  throwIfGeminiBlocked(json, GEMINI_TEXT_ID);
  const text = geminiParts(json)
    .map((p) => p.text ?? "")
    .join("");
  if (!text) {
    throw new ProviderError("unknown", "Gemini 接口未返回文本内容", {
      providerId: GEMINI_TEXT_ID,
      bodyText: JSON.stringify(json).slice(0, 2000),
    });
  }
  return { output: text, model, raw: json, usage: geminiUsage(json) };
}

export const geminiTextAdapter: ProviderAdapter = {
  id: GEMINI_TEXT_ID,
  kinds: ["text"],
  defaultModel: GEMINI_TEXT_DEFAULT_MODEL,
  async generate(input, config) {
    requireKind(input, this.id, this.kinds);
    const req = buildGeminiTextRequest(input, config);
    const json = await requestJson(req, retryOptsFromConfig(config, this.id, input));
    return parseGeminiTextResponse(json, resolveModel(input, config, this.defaultModel));
  },
};
