import { ProviderError, looksLikeModeration } from "../errors";
import {
  joinUrl,
  normalizeBase,
  passthroughParams,
  pollUntil,
  requestJson,
  requireApiKey,
  requireKind,
  resolveModel,
  retryOptsFromConfig,
} from "./http";
import { minimaxBase, throwIfMiniMaxError } from "./minimax";
import type { AdapterConfig, BuiltRequest, GenerateInput, GenerateOutput, ProviderAdapter } from "./types";

/* ---------- Seedance（火山方舟 contents/generations/tasks，提交 + 轮询） ---------- */

export const SEEDANCE_ID = "seedance";
export const SEEDANCE_DEFAULT_MODEL = "doubao-seedance-1-0-pro-250528";
export const SEEDANCE_DEFAULT_BASE = "https://ark.cn-beijing.volces.com/api/v3";

function seedanceBase(config: AdapterConfig): string {
  return normalizeBase(config.baseUrl, SEEDANCE_DEFAULT_BASE, "/api/v3");
}

export function buildSeedanceSubmitRequest(input: GenerateInput, config: AdapterConfig): BuiltRequest {
  const apiKey = requireApiKey(config, SEEDANCE_ID);
  const model = resolveModel(input, config, SEEDANCE_DEFAULT_MODEL);
  const content: Record<string, unknown>[] = [{ type: "text", text: input.prompt }];
  for (const url of input.references ?? []) {
    content.push({ type: "image_url", image_url: { url } });
  }
  const body = {
    // duration/resolution/ratio/seed/camera_fixed 等方舟参数透传
    ...passthroughParams(input.params, ["model", "content"]),
    model,
    content,
  };
  return {
    url: joinUrl(seedanceBase(config), "/contents/generations/tasks"),
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      ...(input.idempotencyKey ? { "Idempotency-Key": input.idempotencyKey } : {}),
    },
    body: JSON.stringify(body),
  };
}

export function buildSeedancePollRequest(taskId: string, config: AdapterConfig): BuiltRequest {
  const apiKey = requireApiKey(config, SEEDANCE_ID);
  return {
    url: joinUrl(seedanceBase(config), `/contents/generations/tasks/${encodeURIComponent(taskId)}`),
    method: "GET",
    headers: { Authorization: `Bearer ${apiKey}` },
  };
}

export const seedanceAdapter: ProviderAdapter = {
  id: SEEDANCE_ID,
  kinds: ["video"],
  defaultModel: SEEDANCE_DEFAULT_MODEL,
  async generate(input, config) {
    requireKind(input, this.id, this.kinds);
    const model = resolveModel(input, config, this.defaultModel);
    const submit = await requestJson(
      buildSeedanceSubmitRequest(input, config),
      retryOptsFromConfig(config, this.id, input),
    );
    const taskId = submit.id as string | undefined;
    if (!taskId) {
      throw new ProviderError("unknown", "Seedance 提交未返回任务 id", {
        providerId: this.id,
        bodyText: JSON.stringify(submit).slice(0, 2000),
      });
    }
    const final = await pollUntil<Record<string, unknown>>(
      async () => {
        const json = await requestJson(
          buildSeedancePollRequest(taskId, config),
          retryOptsFromConfig(config, this.id, input),
        );
        const status = String(json.status ?? "").toLowerCase();
        if (status === "succeeded") return { done: true as const, value: json };
        if (["failed", "cancelled", "canceled", "expired"].includes(status)) {
          const err = json.error as { message?: string; code?: string } | undefined;
          const message = err?.message || `Seedance 任务 ${status}`;
          throw new ProviderError(
            looksLikeModeration(message) || looksLikeModeration(err?.code ?? "")
              ? "moderation"
              : "unknown",
            `Seedance 生成失败（${status}）：${message}`,
            { providerId: this.id, bodyText: JSON.stringify(json).slice(0, 2000) },
          );
        }
        return { done: false as const }; // queued / running
      },
      {
        providerId: this.id,
        intervalMs: config.pollIntervalMs,
        timeoutMs: config.pollTimeoutMs,
        sleepFn: config.sleepFn,
        signal: input.signal,
      },
    );
    const content = final.content as { video_url?: string } | undefined;
    if (!content?.video_url) {
      throw new ProviderError("unknown", "Seedance 任务成功但未返回 content.video_url", {
        providerId: this.id,
        bodyText: JSON.stringify(final).slice(0, 2000),
      });
    }
    const usage = final.usage as Record<string, number> | undefined;
    return {
      output: content.video_url,
      model: typeof final.model === "string" ? final.model : model,
      raw: final,
      usage: usage ? { totalTokens: usage.total_tokens, ...usage } : undefined,
    };
  },
};

/* ---------- MiniMax H3 视频（video_generation 提交 + 轮询 + files/retrieve） ---------- */

export const MINIMAX_H3_ID = "minimax-h3";
export const MINIMAX_H3_DEFAULT_MODEL = "MiniMax-H3";

export function buildMiniMaxVideoSubmitRequest(input: GenerateInput, config: AdapterConfig): BuiltRequest {
  const apiKey = requireApiKey(config, MINIMAX_H3_ID);
  const model = resolveModel(input, config, MINIMAX_H3_DEFAULT_MODEL);
  const firstFrame = input.references?.[0];
  const body = {
    // duration/resolution/prompt_optimizer 等透传
    ...passthroughParams(input.params, ["model", "prompt", "first_frame_image"]),
    model,
    prompt: input.prompt,
    ...(firstFrame ? { first_frame_image: firstFrame } : {}),
  };
  return {
    url: joinUrl(minimaxBase(config.baseUrl), "/video_generation"),
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      ...(input.idempotencyKey ? { "Idempotency-Key": input.idempotencyKey } : {}),
    },
    body: JSON.stringify(body),
  };
}

export function buildMiniMaxVideoPollRequest(taskId: string, config: AdapterConfig): BuiltRequest {
  const apiKey = requireApiKey(config, MINIMAX_H3_ID);
  return {
    url: `${joinUrl(minimaxBase(config.baseUrl), "/query/video_generation")}?task_id=${encodeURIComponent(taskId)}`,
    method: "GET",
    headers: { Authorization: `Bearer ${apiKey}` },
  };
}

export function buildMiniMaxFileRetrieveRequest(fileId: string, config: AdapterConfig): BuiltRequest {
  const apiKey = requireApiKey(config, MINIMAX_H3_ID);
  return {
    url: `${joinUrl(minimaxBase(config.baseUrl), "/files/retrieve")}?file_id=${encodeURIComponent(fileId)}`,
    method: "GET",
    headers: { Authorization: `Bearer ${apiKey}` },
  };
}

export const minimaxH3Adapter: ProviderAdapter = {
  id: MINIMAX_H3_ID,
  kinds: ["video"],
  defaultModel: MINIMAX_H3_DEFAULT_MODEL,
  async generate(input, config) {
    requireKind(input, this.id, this.kinds);
    const model = resolveModel(input, config, this.defaultModel);
    const submit = await requestJson(
      buildMiniMaxVideoSubmitRequest(input, config),
      retryOptsFromConfig(config, this.id, input),
    );
    throwIfMiniMaxError(submit, this.id);
    const taskId = submit.task_id as string | undefined;
    if (!taskId) {
      throw new ProviderError("unknown", "MiniMax H3 提交未返回 task_id", {
        providerId: this.id,
        bodyText: JSON.stringify(submit).slice(0, 2000),
      });
    }
    const fileId = await pollUntil<string>(
      async () => {
        const json = await requestJson(
          buildMiniMaxVideoPollRequest(taskId, config),
          retryOptsFromConfig(config, this.id, input),
        );
        throwIfMiniMaxError(json, this.id);
        const status = String(json.status ?? "").toLowerCase();
        if (status === "success" || status === "succeeded") {
          const fid = json.file_id as string | undefined;
          if (!fid) {
            throw new ProviderError("unknown", "MiniMax H3 任务成功但未返回 file_id", {
              providerId: this.id,
              bodyText: JSON.stringify(json).slice(0, 2000),
            });
          }
          return { done: true as const, value: fid };
        }
        if (status === "fail" || status === "failed") {
          throw new ProviderError("unknown", `MiniMax H3 生成失败（task_id=${taskId}）`, {
            providerId: this.id,
            bodyText: JSON.stringify(json).slice(0, 2000),
          });
        }
        return { done: false as const }; // Preparing / Queueing / Processing
      },
      {
        providerId: this.id,
        intervalMs: config.pollIntervalMs,
        timeoutMs: config.pollTimeoutMs,
        sleepFn: config.sleepFn,
        signal: input.signal,
      },
    );
    const file = await requestJson(
      buildMiniMaxFileRetrieveRequest(fileId, config),
      retryOptsFromConfig(config, this.id, input),
    );
    throwIfMiniMaxError(file, this.id);
    const downloadUrl = (file.file as { download_url?: string } | undefined)?.download_url;
    if (!downloadUrl) {
      throw new ProviderError("unknown", "MiniMax files/retrieve 未返回 download_url", {
        providerId: this.id,
        bodyText: JSON.stringify(file).slice(0, 2000),
      });
    }
    return { output: downloadUrl, model, raw: { taskId, fileId, file } };
  },
};
