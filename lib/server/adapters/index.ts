/**
 * 服务端供应商适配器注册表。
 * 用法：const adapter = getAdapter(providerId); await adapter.generate(input, { apiKey, baseUrl?, model? })
 * 无 Key 时真实适配器抛 ProviderError(missing_key)；Mock 必须显式选 "mock"。
 */
import { ProviderError } from "../errors";
import { geminiImageAdapter, openAIImageAdapter } from "./image";
import { mockAdapter } from "./mock";
import { anthropicAdapter, geminiTextAdapter, openAITextAdapter } from "./text";
import type { ProviderAdapter } from "./types";
import { minimaxH3Adapter, seedanceAdapter } from "./video";
import {
  elevenLabsAdapter, klingAdapter, pixverseAdapter, runwayAdapter, viduAdapter, wanAdapter,
} from "./generic";
import { minimaxTtsAdapter, openAITtsAdapter } from "./voice";

export const ADAPTERS: Record<string, ProviderAdapter> = {
  "openai-text": openAITextAdapter,
  anthropic: anthropicAdapter,
  "gemini-text": geminiTextAdapter,
  "openai-image": openAIImageAdapter,
  "gemini-image": geminiImageAdapter,
  seedance: seedanceAdapter,
  "minimax-h3": minimaxH3Adapter,
  "minimax-tts": minimaxTtsAdapter,
  "openai-tts": openAITtsAdapter,
  kling: klingAdapter,
  vidu: viduAdapter,
  wan: wanAdapter,
  pixverse: pixverseAdapter,
  runway: runwayAdapter,
  elevenlabs: elevenLabsAdapter,
  mock: mockAdapter,
};

export const ADAPTER_IDS = Object.keys(ADAPTERS);

export function getAdapter(providerId: string): ProviderAdapter {
  const adapter = ADAPTERS[providerId];
  if (!adapter) {
    throw new ProviderError(
      "invalid_request",
      `未知供应商适配器 "${providerId}"，可用：${ADAPTER_IDS.join(", ")}`,
      { providerId },
    );
  }
  return adapter;
}

export { fetchWithRetry, pollUntil } from "./http";
export type {
  AdapterConfig,
  AdapterKind,
  BuiltRequest,
  FetchLike,
  GenerateInput,
  GenerateOutput,
  GenerateUsage,
  ProviderAdapter,
} from "./types";
export {
  buildAnthropicTextRequest,
  buildGeminiTextRequest,
  buildOpenAITextRequest,
} from "./text";
export { buildGeminiImageRequest, buildOpenAIImageRequest } from "./image";
export {
  buildMiniMaxFileRetrieveRequest,
  buildMiniMaxVideoPollRequest,
  buildMiniMaxVideoSubmitRequest,
  buildSeedancePollRequest,
  buildSeedanceSubmitRequest,
} from "./video";
export { buildMiniMaxTtsRequest, buildOpenAITtsRequest, hexToBase64 } from "./voice";
export {
  ASYNC_VIDEO_SPECS, buildAsyncVideoPollRequest, buildAsyncVideoSubmitRequest,
  buildElevenLabsRequest,
} from "./generic";
