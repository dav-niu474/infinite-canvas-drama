import { describe, expect, it } from "vitest";
import { ProviderError, classifyHttpError } from "@/lib/server/errors";
import {
  buildAnthropicTextRequest,
  buildGeminiTextRequest,
  buildOpenAITextRequest,
  getAdapter,
  type AdapterConfig,
  type FetchLike,
  type GenerateInput,
} from "@/lib/server/adapters";

/* ---------- mock fetch 工具 ---------- */

interface Call { url: string; init?: RequestInit }
type Stub = Response | Error | ((call: Call) => Response | Promise<Response>);

function mockFetch(stubs: Stub[]) {
  const calls: Call[] = [];
  const queue = [...stubs];
  const fetchFn: FetchLike = async (url, init) => {
    const call = { url, init };
    calls.push(call);
    const stub = queue.shift();
    if (!stub) throw new Error(`mock fetch 队列已空，第 ${calls.length} 次调用 ${url}`);
    if (stub instanceof Error) throw stub;
    return typeof stub === "function" ? stub(call) : stub;
  };
  return { calls, fetchFn };
}

const jsonRes = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });

function cfg(fetchFn: FetchLike, extra: Partial<AdapterConfig> = {}): AdapterConfig {
  return {
    apiKey: "sk-test",
    fetchFn,
    sleepFn: async () => {},
    pollIntervalMs: 0,
    retryBaseMs: 100,
    ...extra,
  };
}

const input = (extra: Partial<GenerateInput> = {}): GenerateInput => ({
  kind: "text",
  prompt: "写一句台词",
  idempotencyKey: "idem-1",
  ...extra,
});

const bodyOf = (call: Call) => JSON.parse(String(call.init?.body));
const headersOf = (call: Call) => call.init?.headers as Record<string, string>;

/* ---------- 文本三协议 ---------- */

describe("文本三协议请求构造与解析", () => {
  it("OpenAI 兼容：Bearer + Idempotency-Key + chat/completions，解析文本与 usage", async () => {
    const { calls, fetchFn } = mockFetch([
      jsonRes({
        model: "gpt-4o-mini",
        choices: [{ message: { content: "你好，江湖。" } }],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      }),
    ]);
    const out = await getAdapter("openai-text").generate(
      input({ params: { system: "你是编剧", temperature: 0.7 } }),
      cfg(fetchFn),
    );
    expect(calls[0].url).toBe("https://api.openai.com/v1/chat/completions");
    expect(headersOf(calls[0]).Authorization).toBe("Bearer sk-test");
    expect(headersOf(calls[0])["Idempotency-Key"]).toBe("idem-1");
    const body = bodyOf(calls[0]);
    expect(body.model).toBe("gpt-4o-mini");
    expect(body.temperature).toBe(0.7);
    expect(body.messages).toEqual([
      { role: "system", content: "你是编剧" },
      { role: "user", content: "写一句台词" },
    ]);
    expect(out.output).toBe("你好，江湖。");
    expect(out.usage).toEqual({ inputTokens: 10, outputTokens: 5, totalTokens: 15 });
  });

  it("OpenAI 兼容：baseUrl 裸域名自动补 /v1，带路径网关原样尊重", () => {
    const bare = buildOpenAITextRequest(input(), { apiKey: "k", baseUrl: "https://gw.example.com" });
    expect(bare.url).toBe("https://gw.example.com/v1/chat/completions");
    const gw = buildOpenAITextRequest(input(), { apiKey: "k", baseUrl: "https://gw.example.com/openai/v1/" });
    expect(gw.url).toBe("https://gw.example.com/openai/v1/chat/completions");
  });

  it("Anthropic：x-api-key + anthropic-version + /v1/messages，解析 content blocks", async () => {
    const { calls, fetchFn } = mockFetch([
      jsonRes({
        model: "claude-sonnet-4-5",
        content: [{ type: "text", text: "第一句" }, { type: "text", text: "第二句" }],
        usage: { input_tokens: 20, output_tokens: 8 },
      }),
    ]);
    const out = await getAdapter("anthropic").generate(input(), cfg(fetchFn));
    expect(calls[0].url).toBe("https://api.anthropic.com/v1/messages");
    expect(headersOf(calls[0])["x-api-key"]).toBe("sk-test");
    expect(headersOf(calls[0])["anthropic-version"]).toBe("2023-06-01");
    expect(headersOf(calls[0]).Authorization).toBeUndefined();
    const body = bodyOf(calls[0]);
    expect(body.max_tokens).toBe(4096);
    expect(body.messages).toEqual([{ role: "user", content: "写一句台词" }]);
    expect(out.output).toBe("第一句第二句");
    expect(out.usage).toEqual({ inputTokens: 20, outputTokens: 8, totalTokens: 28 });
  });

  it("Gemini：x-goog-api-key + models/{model}:generateContent，解析 parts 与 usageMetadata", async () => {
    const { calls, fetchFn } = mockFetch([
      jsonRes({
        candidates: [{ content: { parts: [{ text: "台词" }] }, finishReason: "STOP" }],
        usageMetadata: { promptTokenCount: 7, candidatesTokenCount: 3, totalTokenCount: 10 },
      }),
    ]);
    const out = await getAdapter("gemini-text").generate(input({ model: "gemini-2.5-pro" }), cfg(fetchFn));
    expect(calls[0].url).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:generateContent",
    );
    expect(headersOf(calls[0])["x-goog-api-key"]).toBe("sk-test");
    expect(bodyOf(calls[0]).contents).toEqual([{ role: "user", parts: [{ text: "写一句台词" }] }]);
    expect(out.output).toBe("台词");
    expect(out.usage?.totalTokens).toBe(10);
  });

  it("Gemini 审核拦截（HTTP 200 + blockReason）抛 moderation 且不重试", async () => {
    const { calls, fetchFn } = mockFetch([
      jsonRes({ promptFeedback: { blockReason: "SAFETY" }, candidates: [] }),
    ]);
    await expect(getAdapter("gemini-text").generate(input(), cfg(fetchFn))).rejects.toMatchObject({
      code: "moderation",
      retryable: false,
    });
    expect(calls).toHaveLength(1);
  });

  it("buildXxxRequest 纯函数可直接断言（Anthropic/Gemini 不带 Idempotency-Key）", () => {
    expect(buildAnthropicTextRequest(input(), { apiKey: "k" }).headers["Idempotency-Key"]).toBeUndefined();
    expect(buildGeminiTextRequest(input(), { apiKey: "k" }).headers["Idempotency-Key"]).toBeUndefined();
  });
});

/* ---------- 生图 ---------- */

describe("生图", () => {
  it("OpenAI 兼容 /images/generations 返回 url", async () => {
    const { calls, fetchFn } = mockFetch([jsonRes({ data: [{ url: "https://img.example.com/a.png" }] })]);
    const out = await getAdapter("openai-image").generate(
      input({ kind: "image", prompt: "古风少女", params: { size: "1024x1536" } }),
      cfg(fetchFn),
    );
    expect(calls[0].url).toBe("https://api.openai.com/v1/images/generations");
    expect(bodyOf(calls[0])).toMatchObject({ model: "gpt-image-1", prompt: "古风少女", size: "1024x1536", n: 1 });
    expect(out.output).toBe("https://img.example.com/a.png");
  });

  it("OpenAI 兼容 b64_json 转 data URI", async () => {
    const { fetchFn } = mockFetch([jsonRes({ data: [{ b64_json: "aGVsbG8=" }] })]);
    const out = await getAdapter("openai-image").generate(input({ kind: "image" }), cfg(fetchFn));
    expect(out.output).toBe("data:image/png;base64,aGVsbG8=");
  });

  it("Gemini 生图带 responseModalities IMAGE，解析 inlineData", async () => {
    const { calls, fetchFn } = mockFetch([
      jsonRes({
        candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data: "aGVsbG8=" } }] } }],
      }),
    ]);
    const out = await getAdapter("gemini-image").generate(
      input({ kind: "image", references: ["data:image/jpeg;base64,AAAA"] }),
      cfg(fetchFn),
    );
    expect(calls[0].url).toContain("/models/gemini-2.5-flash-image:generateContent");
    const body = bodyOf(calls[0]);
    expect(body.generationConfig.responseModalities).toEqual(["IMAGE"]);
    expect(body.contents[0].parts[0]).toEqual({ inlineData: { mimeType: "image/jpeg", data: "AAAA" } });
    expect(out.output).toBe("data:image/png;base64,aGVsbG8=");
  });
});

/* ---------- 视频：Seedance ---------- */

describe("Seedance 提交 + 轮询", () => {
  it("提交 content 数组（含参考图），轮询到 succeeded 取 video_url", async () => {
    const { calls, fetchFn } = mockFetch([
      jsonRes({ id: "task-1" }),
      jsonRes({ id: "task-1", status: "running" }),
      jsonRes({
        id: "task-1",
        status: "succeeded",
        model: "doubao-seedance-1-0-pro-250528",
        content: { video_url: "https://cdn.example.com/v.mp4" },
        usage: { total_tokens: 12345 },
      }),
    ]);
    const out = await getAdapter("seedance").generate(
      input({ kind: "video", prompt: "少女回眸", references: ["https://img.example.com/first.png"], params: { duration: 5 } }),
      cfg(fetchFn),
    );
    expect(calls[0].url).toBe("https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks");
    expect(headersOf(calls[0]).Authorization).toBe("Bearer sk-test");
    expect(bodyOf(calls[0])).toEqual({
      duration: 5,
      model: "doubao-seedance-1-0-pro-250528",
      content: [
        { type: "text", text: "少女回眸" },
        { type: "image_url", image_url: { url: "https://img.example.com/first.png" } },
      ],
    });
    expect(calls[1].url).toBe("https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks/task-1");
    expect(calls[1].init?.method).toBe("GET");
    expect(out.output).toBe("https://cdn.example.com/v.mp4");
    expect(out.usage?.totalTokens).toBe(12345);
  });

  it("轮询到 failed 抛错；审核类失败归 moderation 不重试", async () => {
    const { calls, fetchFn } = mockFetch([
      jsonRes({ id: "task-2" }),
      jsonRes({ id: "task-2", status: "failed", error: { code: "ContentPolicy", message: "内容安全审核未通过" } }),
    ]);
    await expect(
      getAdapter("seedance").generate(input({ kind: "video" }), cfg(fetchFn)),
    ).rejects.toMatchObject({ code: "moderation", retryable: false });
    expect(calls).toHaveLength(2);
  });

  it("轮询总超时抛 timeout", async () => {
    const { fetchFn } = mockFetch([
      jsonRes({ id: "task-3" }),
      jsonRes({ id: "task-3", status: "running" }),
    ]);
    await expect(
      getAdapter("seedance").generate(
        input({ kind: "video" }),
        cfg(fetchFn, { pollIntervalMs: 60_000, pollTimeoutMs: 1_000 }),
      ),
    ).rejects.toMatchObject({ code: "timeout", retryable: true });
  });
});

/* ---------- 视频：MiniMax H3 ---------- */

describe("MiniMax H3 提交 + 轮询 + 取文件", () => {
  it("first_frame_image 透传，Success 后 files/retrieve 取 download_url", async () => {
    const { calls, fetchFn } = mockFetch([
      jsonRes({ task_id: "h3-1", base_resp: { status_code: 0, status_msg: "success" } }),
      jsonRes({ status: "Processing", base_resp: { status_code: 0 } }),
      jsonRes({ status: "Success", file_id: "file-9", base_resp: { status_code: 0 } }),
      jsonRes({ file: { download_url: "https://cdn.example.com/h3.mp4" }, base_resp: { status_code: 0 } }),
    ]);
    const out = await getAdapter("minimax-h3").generate(
      input({ kind: "video", prompt: "追逐戏", references: ["https://img.example.com/f.png"] }),
      cfg(fetchFn),
    );
    expect(calls[0].url).toBe("https://api.minimax.chat/v1/video_generation");
    expect(bodyOf(calls[0])).toMatchObject({
      model: "MiniMax-H3",
      prompt: "追逐戏",
      first_frame_image: "https://img.example.com/f.png",
    });
    expect(calls[1].url).toBe("https://api.minimax.chat/v1/query/video_generation?task_id=h3-1");
    expect(calls[3].url).toBe("https://api.minimax.chat/v1/files/retrieve?file_id=file-9");
    expect(out.output).toBe("https://cdn.example.com/h3.mp4");
  });

  it("base_resp 业务错误（HTTP 200）按码分类：1026 审核不重试", async () => {
    const { calls, fetchFn } = mockFetch([
      jsonRes({ base_resp: { status_code: 1026, status_msg: "input sensitive" } }),
    ]);
    await expect(
      getAdapter("minimax-h3").generate(input({ kind: "video" }), cfg(fetchFn)),
    ).rejects.toMatchObject({ code: "moderation", retryable: false });
    expect(calls).toHaveLength(1);
  });
});

/* ---------- TTS ---------- */

describe("TTS", () => {
  it("MiniMax t2a_v2：voice_setting 构造，hex 音频输出描述、原文在 raw", async () => {
    const hex = "4944330400"; // 5 字节
    const { calls, fetchFn } = mockFetch([
      jsonRes({
        data: { audio: hex, status: 2 },
        extra_info: { audio_length: 1200 },
        base_resp: { status_code: 0 },
      }),
    ]);
    const out = await getAdapter("minimax-tts").generate(
      input({ kind: "voice", prompt: "你好", params: { voiceId: "female-shaonv" } }),
      cfg(fetchFn),
    );
    expect(calls[0].url).toBe("https://api.minimax.chat/v1/t2a_v2");
    const body = bodyOf(calls[0]);
    expect(body).toMatchObject({ model: "speech-02-hd", text: "你好", stream: false });
    expect(body.voice_setting.voice_id).toBe("female-shaonv");
    expect(out.output).toBe("minimax-tts://audio?format=mp3&bytes=5&durationMs=1200");
    expect((out.raw as { data: { audio: string } }).data.audio).toBe(hex);
    expect(out.usage?.characters).toBe(2);
  });

  it("OpenAI 兼容 /audio/speech 二进制转 base64 data URI", async () => {
    const bytes = new Uint8Array([0x49, 0x44, 0x33]);
    const { calls, fetchFn } = mockFetch([
      new Response(bytes, { status: 200, headers: { "Content-Type": "audio/mpeg" } }),
    ]);
    const out = await getAdapter("openai-tts").generate(
      input({ kind: "voice", prompt: "你好", params: { voice: "nova" } }),
      cfg(fetchFn),
    );
    expect(calls[0].url).toBe("https://api.openai.com/v1/audio/speech");
    expect(bodyOf(calls[0])).toMatchObject({ model: "gpt-4o-mini-tts", input: "你好", voice: "nova" });
    expect(out.output).toBe(`data:audio/mpeg;base64,${Buffer.from(bytes).toString("base64")}`);
  });
});

/* ---------- 错误分类与重试 ---------- */

describe("错误分类与重试", () => {
  it("classifyHttpError 映射表", () => {
    expect(classifyHttpError(401, "{}")).toMatchObject({ code: "auth", retryable: false });
    expect(classifyHttpError(403, "{}")).toMatchObject({ code: "auth", retryable: false });
    expect(classifyHttpError(429, "{}")).toMatchObject({ code: "rate_limit", retryable: true });
    expect(classifyHttpError(500, "{}")).toMatchObject({ code: "provider_5xx", retryable: true });
    expect(classifyHttpError(503, "{}")).toMatchObject({ code: "provider_5xx", retryable: true });
    expect(classifyHttpError(408, "{}")).toMatchObject({ code: "timeout", retryable: true });
    expect(classifyHttpError(400, '{"error":{"message":"bad param"}}')).toMatchObject({
      code: "invalid_request",
      retryable: false,
    });
    expect(
      classifyHttpError(400, '{"error":{"code":"content_policy_violation","message":"blocked"}}'),
    ).toMatchObject({ code: "moderation", retryable: false });
  });

  it("审核拒绝（400 content_policy）不重试，只发一次请求", async () => {
    const { calls, fetchFn } = mockFetch([
      jsonRes({ error: { code: "content_policy_violation", message: "blocked by safety" } }, 400),
    ]);
    await expect(getAdapter("openai-text").generate(input(), cfg(fetchFn))).rejects.toMatchObject({
      code: "moderation",
      retryable: false,
    });
    expect(calls).toHaveLength(1);
  });

  it("429 可重试：退避后第二次成功，退避时长指数增长", async () => {
    const sleeps: number[] = [];
    const { calls, fetchFn } = mockFetch([
      jsonRes({ error: { message: "rate limited" } }, 429),
      jsonRes({ error: { message: "rate limited" } }, 429),
      jsonRes({ choices: [{ message: { content: "好了" } }] }),
    ]);
    const out = await getAdapter("openai-text").generate(
      input(),
      cfg(fetchFn, { sleepFn: async (ms) => { sleeps.push(ms); } }),
    );
    expect(out.output).toBe("好了");
    expect(calls).toHaveLength(3);
    expect(sleeps).toEqual([100, 200]);
  });

  it("429 尊重 Retry-After 头", async () => {
    const sleeps: number[] = [];
    const { fetchFn } = mockFetch([
      jsonRes({ error: { message: "slow down" } }, 429, { "Retry-After": "2" }),
      jsonRes({ choices: [{ message: { content: "好" } }] }),
    ]);
    await getAdapter("openai-text").generate(
      input(),
      cfg(fetchFn, { sleepFn: async (ms) => { sleeps.push(ms); } }),
    );
    expect(sleeps).toEqual([2000]);
  });

  it("5xx 重试耗尽后抛 provider_5xx", async () => {
    const { calls, fetchFn } = mockFetch([
      jsonRes({ error: { message: "boom" } }, 500),
      jsonRes({ error: { message: "boom" } }, 502),
      jsonRes({ error: { message: "boom" } }, 503),
    ]);
    await expect(getAdapter("openai-text").generate(input(), cfg(fetchFn))).rejects.toMatchObject({
      code: "provider_5xx",
      retryable: true,
      status: 503,
    });
    expect(calls).toHaveLength(3); // 首次 + 2 次重试
  });

  it("网络错误可重试", async () => {
    const { calls, fetchFn } = mockFetch([
      new TypeError("fetch failed"),
      jsonRes({ choices: [{ message: { content: "通了" } }] }),
    ]);
    const out = await getAdapter("openai-text").generate(input(), cfg(fetchFn));
    expect(out.output).toBe("通了");
    expect(calls).toHaveLength(2);
  });

  it("单次请求超时抛 timeout 并可重试", async () => {
    const hanging: Stub = (call) =>
      new Promise<Response>((_resolve, reject) => {
        call.init?.signal?.addEventListener("abort", () =>
          reject(Object.assign(new Error("aborted"), { name: "AbortError" })),
        );
      });
    const { calls, fetchFn } = mockFetch([
      hanging,
      jsonRes({ choices: [{ message: { content: "赶上了" } }] }),
    ]);
    const out = await getAdapter("openai-text").generate(
      input(),
      cfg(fetchFn, { timeoutMs: 20 }),
    );
    expect(out.output).toBe("赶上了");
    expect(calls).toHaveLength(2);
  });

  it("auth 失败不重试", async () => {
    const { calls, fetchFn } = mockFetch([jsonRes({ error: { message: "invalid api key" } }, 401)]);
    await expect(getAdapter("openai-text").generate(input(), cfg(fetchFn))).rejects.toMatchObject({
      code: "auth",
      retryable: false,
    });
    expect(calls).toHaveLength(1);
  });
});

/* ---------- 注册表 / 无 Key / Mock ---------- */

describe("注册表、无 Key 与 Mock", () => {
  it("十个适配器 id 全部可取，kind 标注正确", () => {
    const expected: Record<string, string[]> = {
      "openai-text": ["text"],
      anthropic: ["text"],
      "gemini-text": ["text"],
      "openai-image": ["image"],
      "gemini-image": ["image"],
      seedance: ["video"],
      "minimax-h3": ["video"],
      "minimax-tts": ["voice"],
      "openai-tts": ["voice"],
      mock: ["text", "image", "video", "voice"],
    };
    for (const [id, kinds] of Object.entries(expected)) {
      expect(getAdapter(id).id).toBe(id);
      expect(getAdapter(id).kinds).toEqual(kinds);
    }
  });

  it("未知 providerId 抛 invalid_request 并列出可用 id", () => {
    expect(() => getAdapter("nope")).toThrowError(ProviderError);
    try {
      getAdapter("nope");
    } catch (e) {
      expect(e).toMatchObject({ code: "invalid_request" });
      expect((e as Error).message).toContain("seedance");
    }
  });

  it("无 Key 明确抛 missing_key（不联网、不降档 Mock）", async () => {
    for (const id of ["openai-text", "anthropic", "gemini-text", "seedance", "minimax-h3", "minimax-tts"]) {
      const { calls, fetchFn } = mockFetch([]);
      const kind = getAdapter(id).kinds[0];
      await expect(
        getAdapter(id).generate(input({ kind }), cfg(fetchFn, { apiKey: "  " })),
      ).rejects.toMatchObject({ code: "missing_key", retryable: false });
      expect(calls).toHaveLength(0);
    }
  });

  it("kind 不匹配抛 invalid_request", async () => {
    const { fetchFn } = mockFetch([]);
    await expect(
      getAdapter("seedance").generate(input({ kind: "text" }), cfg(fetchFn)),
    ).rejects.toMatchObject({ code: "invalid_request" });
  });

  it("Mock 显式开关：无 Key、不联网、确定性 mock:// 输出", async () => {
    const { calls, fetchFn } = mockFetch([]);
    const a = await getAdapter("mock").generate(
      input({ kind: "video", prompt: "同一镜头" }),
      cfg(fetchFn, { apiKey: "" }),
    );
    const b = await getAdapter("mock").generate(
      input({ kind: "video", prompt: "同一镜头" }),
      cfg(fetchFn, { apiKey: "" }),
    );
    const c = await getAdapter("mock").generate(
      input({ kind: "video", prompt: "不同镜头" }),
      cfg(fetchFn, { apiKey: "" }),
    );
    expect(a.output).toMatch(/^mock:\/\/video\/[0-9a-f]{8}\.mp4$/);
    expect(a.output).toBe(b.output);
    expect(a.output).not.toBe(c.output);
    expect(a.costEstimate).toBe(0);
    expect(calls).toHaveLength(0);
  });
});
