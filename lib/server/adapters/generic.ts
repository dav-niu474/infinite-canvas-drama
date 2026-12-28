/**
 * 通用异步视频适配器：Kling / Vidu / Wan(百炼) / PixVerse / Runway。
 * 各家均为「提交任务 → 轮询 → 取 video_url」形态，差异收敛在端点/鉴权头/body 构造，
 * 用配置表驱动；请求构造为纯函数可单测。真实调用未经 Key 实测，首跑按
 * docs/接入真实模型.md 核对清单验证（模型名/字段以各家控制台为准）。
 */
import { ProviderError } from "../errors";
import {
  fetchWithRetry, joinUrl, normalizeBase, passthroughParams, pollUntil,
  requestJson, requireApiKey, requireKind, resolveModel, retryOptsFromConfig,
} from "./http";
import type {
  AdapterConfig, BuiltRequest, GenerateInput, GenerateOutput, ProviderAdapter,
} from "./types";

interface AsyncVideoSpec {
  id: string;
  defaultBase: string;
  versionSegment: string;
  defaultModel: string;
  submitPath: (input: GenerateInput) => string;
  pollPath: (taskId: string) => string;
  headers: (apiKey: string) => Record<string, string>;
  body: (input: GenerateInput, model: string) => Record<string, unknown>;
  taskIdOf: (json: any) => string | undefined;
  /** 轮询响应 → done+url / failed 抛错 / 继续 */
  pollOf: (json: any) => { done: true; url: string } | { done: false };
}

const durationOf = (input: GenerateInput) =>
  Math.max(1, Math.round(Number(input.params?.duration ?? 5)));
const aspectOf = (input: GenerateInput) => String(input.params?.aspect ?? "9:16");
const firstRef = (input: GenerateInput) => input.references?.find((r) => /^https?:\/\//.test(r));

function statusPoll(
  json: any, id: string,
  get: (j: any) => { status: string; url?: string; fail?: string },
  doneStates: string[], failStates: string[],
): { done: true; url: string } | { done: false } {
  const { status, url, fail } = get(json);
  const s = String(status ?? "").toLowerCase();
  if (doneStates.includes(s)) {
    if (!url) throw new ProviderError("unknown", `${id} 任务完成但未返回视频 URL`, { providerId: id });
    return { done: true as const, url };
  }
  if (failStates.includes(s)) {
    throw new ProviderError("invalid_request", `${id} 生成失败：${fail ?? s}`, { providerId: id });
  }
  return { done: false as const };
}

export const ASYNC_VIDEO_SPECS: Record<string, AsyncVideoSpec> = {
  kling: {
    id: "kling", defaultBase: "https://api.klingai.com/v1", versionSegment: "/v1",
    defaultModel: "kling-v2-1-master",
    submitPath: (i) => (firstRef(i) ? "/videos/image2video" : "/videos/text2video"),
    pollPath: (id) => `/videos/text2video/${encodeURIComponent(id)}`,
    headers: (k) => ({ Authorization: `Bearer ${k}` }),
    body: (i, model) => ({
      model_name: model, prompt: i.prompt, duration: String(durationOf(i)),
      aspect_ratio: aspectOf(i), mode: "std",
      ...(firstRef(i) ? { image: firstRef(i) } : {}),
      ...passthroughParams(i.params, ["duration", "aspect", "model", "prompt"]),
    }),
    taskIdOf: (j) => j?.data?.task_id,
    pollOf: (j) => statusPoll(j, "kling",
      (x) => ({ status: x?.data?.task_status, url: x?.data?.task_result?.videos?.[0]?.url, fail: x?.data?.task_status_msg }),
      ["succeed", "succeeded"], ["failed"]),
  },
  vidu: {
    id: "vidu", defaultBase: "https://api.vidu.com", versionSegment: "",
    defaultModel: "viduq1",
    submitPath: (i) => (firstRef(i) ? "/ent/v2/img2video" : "/ent/v2/text2video"),
    pollPath: (id) => `/ent/v2/tasks/${encodeURIComponent(id)}/creations`,
    headers: (k) => ({ Authorization: `Token ${k}` }),
    body: (i, model) => ({
      model, prompt: i.prompt, duration: durationOf(i), aspect_ratio: aspectOf(i),
      ...(firstRef(i) ? { images: [firstRef(i)] } : {}),
      ...passthroughParams(i.params, ["duration", "aspect", "model", "prompt"]),
    }),
    taskIdOf: (j) => j?.task_id,
    pollOf: (j) => statusPoll(j, "vidu",
      (x) => ({ status: x?.state, url: x?.creations?.[0]?.url, fail: x?.err_code }),
      ["success", "succeeded"], ["failed"]),
  },
  wan: {
    id: "wan", defaultBase: "https://dashscope.aliyuncs.com/api/v1", versionSegment: "/api/v1",
    defaultModel: "wan2.2-t2v-plus",
    submitPath: () => "/services/aigc/video-generation/video-synthesis",
    pollPath: (id) => `/tasks/${encodeURIComponent(id)}`,
    headers: (k) => ({ Authorization: `Bearer ${k}`, "X-DashScope-Async": "enable" }),
    body: (i, model) => ({
      model,
      input: { prompt: i.prompt, ...(firstRef(i) ? { img_url: firstRef(i) } : {}) },
      parameters: { duration: durationOf(i), size: aspectOf(i) === "16:9" ? "1280*720" : "720*1280" },
    }),
    taskIdOf: (j) => j?.output?.task_id,
    pollOf: (j) => statusPoll(j, "wan",
      (x) => ({ status: x?.output?.task_status, url: x?.output?.video_url, fail: x?.output?.message }),
      ["succeeded"], ["failed", "canceled", "unknown"]),
  },
  pixverse: {
    id: "pixverse", defaultBase: "https://app-api.pixverse.ai/openapi/v2", versionSegment: "/openapi/v2",
    defaultModel: "v4.5",
    submitPath: (i) => (firstRef(i) ? "/video/img/generate" : "/video/text/generate"),
    pollPath: (id) => `/video/result/${encodeURIComponent(id)}`,
    headers: (k) => ({ "API-KEY": k }),
    body: (i, model) => ({
      model, prompt: i.prompt, duration: durationOf(i), aspect_ratio: aspectOf(i),
      quality: "720p", ...(firstRef(i) ? { img_url: firstRef(i) } : {}),
      ...passthroughParams(i.params, ["duration", "aspect", "model", "prompt"]),
    }),
    taskIdOf: (j) => (j?.Resp?.video_id != null ? String(j.Resp.video_id) : undefined),
    pollOf: (j) => {
      const st = j?.Resp?.status;
      if (st === 1) {
        const url = j?.Resp?.url;
        if (!url) throw new ProviderError("unknown", "pixverse 完成但未返回 URL", { providerId: "pixverse" });
        return { done: true as const, url };
      }
      if (typeof st === "number" && st >= 7) {
        throw new ProviderError("invalid_request", `pixverse 生成失败 status=${st}`, { providerId: "pixverse" });
      }
      return { done: false as const };
    },
  },
  runway: {
    id: "runway", defaultBase: "https://api.dev.runwayml.com/v1", versionSegment: "/v1",
    defaultModel: "gen4_turbo",
    submitPath: (i) => (firstRef(i) ? "/image_to_video" : "/text_to_video"),
    pollPath: (id) => `/tasks/${encodeURIComponent(id)}`,
    headers: (k) => ({ Authorization: `Bearer ${k}`, "X-Runway-Version": "2024-11-06" }),
    body: (i, model) => ({
      model, promptText: i.prompt, duration: durationOf(i),
      ratio: aspectOf(i) === "16:9" ? "1280:720" : "720:1280",
      ...(firstRef(i) ? { promptImage: firstRef(i) } : {}),
      ...passthroughParams(i.params, ["duration", "aspect", "model", "prompt"]),
    }),
    taskIdOf: (j) => j?.id,
    pollOf: (j) => statusPoll(j, "runway",
      (x) => ({ status: x?.status, url: Array.isArray(x?.output) ? x.output[0] : x?.output, fail: x?.failure }),
      ["succeeded"], ["failed", "cancelled", "canceled"]),
  },
};

export function buildAsyncVideoSubmitRequest(
  specId: string, input: GenerateInput, config: AdapterConfig,
): BuiltRequest {
  const spec = ASYNC_VIDEO_SPECS[specId];
  if (!spec) throw new ProviderError("invalid_request", `未知异步视频适配器 ${specId}`);
  const apiKey = requireApiKey(config, specId);
  const model = resolveModel(input, config, spec.defaultModel);
  const base = normalizeBase(config.baseUrl, spec.defaultBase, spec.versionSegment || "/__none__");
  return {
    url: joinUrl(base, spec.submitPath(input)), method: "POST",
    headers: { "Content-Type": "application/json", ...spec.headers(apiKey) },
    body: JSON.stringify(spec.body(input, model)),
  };
}

export function buildAsyncVideoPollRequest(
  specId: string, taskId: string, config: AdapterConfig,
): BuiltRequest {
  const spec = ASYNC_VIDEO_SPECS[specId];
  if (!spec) throw new ProviderError("invalid_request", `未知异步视频适配器 ${specId}`);
  const apiKey = requireApiKey(config, specId);
  const base = normalizeBase(config.baseUrl, spec.defaultBase, spec.versionSegment || "/__none__");
  return {
    url: joinUrl(base, spec.pollPath(taskId)), method: "GET",
    headers: { ...spec.headers(apiKey) },
  };
}

function makeAsyncVideoAdapter(spec: AsyncVideoSpec): ProviderAdapter {
  return {
    id: spec.id, kinds: ["video"], defaultModel: spec.defaultModel,
    async generate(input, config): Promise<GenerateOutput> {
      requireKind(input, spec.id, ["video"]);
      const model = resolveModel(input, config, spec.defaultModel);
      const submit = await requestJson<any>(
        buildAsyncVideoSubmitRequest(spec.id, input, config),
        retryOptsFromConfig(config, spec.id, input, { idempotencyKey: input.idempotencyKey }),
      );
      const taskId = spec.taskIdOf(submit);
      if (!taskId) {
        throw new ProviderError("unknown", `${spec.id} 提交未返回任务 ID：${JSON.stringify(submit).slice(0, 300)}`, { providerId: spec.id });
      }
      const url = await pollUntil<string>(async () => {
        const json = await requestJson<any>(
          buildAsyncVideoPollRequest(spec.id, taskId, config),
          retryOptsFromConfig(config, spec.id, input),
        );
        const r = spec.pollOf(json);
        return r.done ? { done: true as const, value: r.url } : { done: false as const };
      }, {
        providerId: spec.id, intervalMs: config.pollIntervalMs,
        timeoutMs: config.pollTimeoutMs, sleepFn: config.sleepFn, signal: input.signal,
      });
      return { output: url, model, raw: { taskId } };
    },
  };
}

export const klingAdapter = makeAsyncVideoAdapter(ASYNC_VIDEO_SPECS.kling);
export const viduAdapter = makeAsyncVideoAdapter(ASYNC_VIDEO_SPECS.vidu);
export const wanAdapter = makeAsyncVideoAdapter(ASYNC_VIDEO_SPECS.wan);
export const pixverseAdapter = makeAsyncVideoAdapter(ASYNC_VIDEO_SPECS.pixverse);
export const runwayAdapter = makeAsyncVideoAdapter(ASYNC_VIDEO_SPECS.runway);

/* ---------------- ElevenLabs TTS ---------------- */

export const ELEVENLABS_DEFAULT_MODEL = "eleven_multilingual_v2";
export const ELEVENLABS_DEFAULT_VOICE = "21m00Tcm4TlvDq8ikWAM"; // Rachel，params.voiceId 覆盖

export function buildElevenLabsRequest(input: GenerateInput, config: AdapterConfig): BuiltRequest {
  const apiKey = requireApiKey(config, "elevenlabs");
  const model = resolveModel(input, config, ELEVENLABS_DEFAULT_MODEL);
  const voiceId = String(input.params?.voiceId ?? input.params?.voice ?? ELEVENLABS_DEFAULT_VOICE);
  const base = normalizeBase(config.baseUrl, "https://api.elevenlabs.io/v1", "/v1");
  return {
    url: joinUrl(base, `/text-to-speech/${encodeURIComponent(voiceId)}`),
    method: "POST",
    headers: { "Content-Type": "application/json", "xi-api-key": apiKey, Accept: "audio/mpeg" },
    body: JSON.stringify({
      text: input.prompt, model_id: model,
      voice_settings: { stability: 0.5, similarity_boost: 0.75 },
      ...passthroughParams(input.params, ["voiceId", "voice", "model", "text"]),
    }),
  };
}

export const elevenLabsAdapter: ProviderAdapter = {
  id: "elevenlabs", kinds: ["voice"], defaultModel: ELEVENLABS_DEFAULT_MODEL,
  async generate(input, config): Promise<GenerateOutput> {
    requireKind(input, "elevenlabs", ["voice"]);
    const model = resolveModel(input, config, ELEVENLABS_DEFAULT_MODEL);
    const res = await fetchWithRetry(
      buildElevenLabsRequest(input, config),
      retryOptsFromConfig(config, "elevenlabs", input),
    );
    const buf = Buffer.from(await res.arrayBuffer());
    return {
      output: `data:audio/mpeg;base64,${buf.toString("base64")}`,
      model, usage: { characters: input.prompt.length },
    };
  },
};
