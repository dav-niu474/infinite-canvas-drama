import { ProviderError } from "../errors";
import {
  fetchWithRetry,
  joinUrl,
  normalizeBase,
  passthroughParams,
  requestJson,
  requireApiKey,
  requireKind,
  resolveModel,
  retryOptsFromConfig,
} from "./http";
import { minimaxBase, throwIfMiniMaxError } from "./minimax";
import type { AdapterConfig, BuiltRequest, GenerateInput, GenerateOutput, ProviderAdapter } from "./types";

/* ---------- MiniMax TTS（POST /v1/t2a_v2，data.audio 为 hex） ---------- */

export const MINIMAX_TTS_ID = "minimax-tts";
export const MINIMAX_TTS_DEFAULT_MODEL = "speech-02-hd";
export const MINIMAX_TTS_DEFAULT_VOICE = "male-qn-qingse";

export function buildMiniMaxTtsRequest(input: GenerateInput, config: AdapterConfig): BuiltRequest {
  const apiKey = requireApiKey(config, MINIMAX_TTS_ID);
  const model = resolveModel(input, config, MINIMAX_TTS_DEFAULT_MODEL);
  const voiceSetting = {
    voice_id:
      (input.params?.voiceId as string | undefined) ??
      (input.params?.voice as string | undefined) ??
      MINIMAX_TTS_DEFAULT_VOICE,
    speed: (input.params?.speed as number | undefined) ?? 1,
    vol: (input.params?.vol as number | undefined) ?? 1,
    pitch: (input.params?.pitch as number | undefined) ?? 0,
    ...((input.params?.voice_setting as Record<string, unknown> | undefined) ?? {}),
  };
  const format = (input.params?.format as string | undefined) ?? "mp3";
  const body = {
    ...passthroughParams(input.params, [
      "model", "text", "voice_setting", "voiceId", "voice", "speed", "vol", "pitch", "format",
    ]),
    model,
    text: input.prompt,
    stream: false,
    voice_setting: voiceSetting,
    audio_setting: {
      sample_rate: (input.params?.sampleRate as number | undefined) ?? 32000,
      bitrate: (input.params?.bitrate as number | undefined) ?? 128000,
      format,
      channel: 1,
    },
  };
  return {
    url: joinUrl(minimaxBase(config.baseUrl), "/t2a_v2"),
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      ...(input.idempotencyKey ? { "Idempotency-Key": input.idempotencyKey } : {}),
    },
    body: JSON.stringify(body),
  };
}

/** hex 音频 → base64（路由层落盘/转存时用；output 本身只放描述，避免把大 base64 塞进 Take） */
export function hexToBase64(hex: string): string {
  return Buffer.from(hex, "hex").toString("base64");
}

export function parseMiniMaxTtsResponse(
  json: Record<string, unknown>,
  model: string,
  prompt: string,
  format = "mp3",
): GenerateOutput {
  throwIfMiniMaxError(json, MINIMAX_TTS_ID);
  const data = json.data as { audio?: string; status?: number } | undefined;
  if (!data?.audio) {
    throw new ProviderError("unknown", "MiniMax TTS 未返回 data.audio", {
      providerId: MINIMAX_TTS_ID,
      bodyText: JSON.stringify(json).slice(0, 2000),
    });
  }
  const bytes = Math.floor(data.audio.length / 2);
  const extra = json.extra_info as { audio_length?: number } | undefined;
  return {
    // 描述输出：真实 hex 在 raw.data.audio，落盘时用 hexToBase64 转存
    output: `minimax-tts://audio?format=${format}&bytes=${bytes}${
      extra?.audio_length ? `&durationMs=${extra.audio_length}` : ""
    }`,
    model,
    raw: json,
    usage: { characters: prompt.length },
  };
}

export const minimaxTtsAdapter: ProviderAdapter = {
  id: MINIMAX_TTS_ID,
  kinds: ["voice"],
  defaultModel: MINIMAX_TTS_DEFAULT_MODEL,
  async generate(input, config) {
    requireKind(input, this.id, this.kinds);
    const json = await requestJson(
      buildMiniMaxTtsRequest(input, config),
      retryOptsFromConfig(config, this.id, input),
    );
    return parseMiniMaxTtsResponse(
      json,
      resolveModel(input, config, this.defaultModel),
      input.prompt,
      (input.params?.format as string | undefined) ?? "mp3",
    );
  },
};

/* ---------- OpenAI 兼容 TTS（POST /audio/speech，二进制 → base64 data URI） ---------- */

export const OPENAI_TTS_ID = "openai-tts";
export const OPENAI_TTS_DEFAULT_MODEL = "gpt-4o-mini-tts";

export function buildOpenAITtsRequest(input: GenerateInput, config: AdapterConfig): BuiltRequest {
  const apiKey = requireApiKey(config, OPENAI_TTS_ID);
  const model = resolveModel(input, config, OPENAI_TTS_DEFAULT_MODEL);
  const base = normalizeBase(config.baseUrl, "https://api.openai.com/v1", "/v1");
  const body = {
    ...passthroughParams(input.params, ["model", "input"]),
    model,
    input: input.prompt,
    voice: (input.params?.voice as string | undefined) ?? "alloy",
    response_format: (input.params?.response_format as string | undefined) ?? "mp3",
  };
  return {
    url: joinUrl(base, "/audio/speech"),
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      ...(input.idempotencyKey ? { "Idempotency-Key": input.idempotencyKey } : {}),
    },
    body: JSON.stringify(body),
  };
}

const AUDIO_MIME: Record<string, string> = {
  mp3: "audio/mpeg",
  opus: "audio/ogg",
  aac: "audio/aac",
  flac: "audio/flac",
  wav: "audio/wav",
  pcm: "audio/pcm",
};

export const openAITtsAdapter: ProviderAdapter = {
  id: OPENAI_TTS_ID,
  kinds: ["voice"],
  defaultModel: OPENAI_TTS_DEFAULT_MODEL,
  async generate(input, config) {
    requireKind(input, this.id, this.kinds);
    const model = resolveModel(input, config, this.defaultModel);
    const res = await fetchWithRetry(
      buildOpenAITtsRequest(input, config),
      retryOptsFromConfig(config, this.id, input),
    );
    const format = (input.params?.response_format as string | undefined) ?? "mp3";
    const mime = res.headers.get("content-type")?.split(";")[0] || AUDIO_MIME[format] || "audio/mpeg";
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length === 0) {
      throw new ProviderError("unknown", "OpenAI 兼容 TTS 返回空音频", { providerId: this.id });
    }
    return {
      output: `data:${mime};base64,${bytes.toString("base64")}`,
      model,
      raw: { bytes: bytes.length, format },
      usage: { characters: input.prompt.length },
    };
  },
};
