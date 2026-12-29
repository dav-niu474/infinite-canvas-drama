import { describe, expect, it } from "vitest";
import { templateById, templatesForPurpose } from "@/lib/server/catalog";
import { buildOpenAIImageRequest } from "@/lib/server/adapters/image";
import { buildOpenAITextRequest } from "@/lib/server/adapters/text";

describe("SenseNova 供应商模板", () => {
  it("一个 SenseNova 模板同时供文本与生图，旧模板 id 别名兼容", () => {
    const tpl = templateById("sensenova");
    expect(tpl?.defaultBaseUrl).toBe("https://token.sensenova.cn/v1");
    expect(tpl?.adapters).toEqual({ text: "openai-text", image: "openai-image" });
    expect(tpl?.purposes).toEqual(["text", "image"]);
    expect(tpl?.models.map((m) => m.id)).toContain("sensenova-6.9-flash");
    expect(tpl?.models.map((m) => m.id)).toContain("sensenova-u1.6-lite");
    expect(templateById("sensenova-text")).toBe(tpl);
    expect(templateById("sensenova-image")).toBe(tpl);
    expect(templatesForPurpose("text")).toContain(tpl);
    expect(templatesForPurpose("image")).toContain(tpl);
  });

  it("文本请求打到 /chat/completions 且带 Bearer 鉴权", () => {
    const req = buildOpenAITextRequest(
      { kind: "text", prompt: "你好", idempotencyKey: "t1", model: "sensenova-6.9-flash" },
      { apiKey: "test-key", baseUrl: "https://token.sensenova.cn/v1" },
    );
    expect(req.url).toBe("https://token.sensenova.cn/v1/chat/completions");
    expect(req.headers.Authorization).toBe("Bearer test-key");
    expect(JSON.parse(req.body as string).model).toBe("sensenova-6.9-flash");
  });

  it("生图请求打到 /images/generations 且透传 size", () => {
    const req = buildOpenAIImageRequest(
      { kind: "image", prompt: "雨夜渡口海报", idempotencyKey: "t2", model: "sensenova-u1.6-lite", params: { size: "1024x1024" } },
      { apiKey: "test-key", baseUrl: "https://token.sensenova.cn/v1" },
    );
    expect(req.url).toBe("https://token.sensenova.cn/v1/images/generations");
    const body = JSON.parse(req.body as string);
    expect(body.model).toBe("sensenova-u1.6-lite");
    expect(body.size).toBe("1024x1024");
  });
});

describe("SenseNova reasoning 兼容", () => {
  it("content 为空时回退 reasoning，且默认 max_tokens 足够", async () => {
    const { parseOpenAITextResponse } = await import("@/lib/server/adapters/text");
    const out = parseOpenAITextResponse(
      { model: "sensenova-6.9-flash", choices: [{ message: { content: "", reasoning: "大纲更适合" } }] },
      "sensenova-6.9-flash",
    );
    expect(out.output).toBe("大纲更适合");
    const req = buildOpenAITextRequest(
      { kind: "text", prompt: "你好", idempotencyKey: "t3", model: "sensenova-6.9-flash" },
      { apiKey: "test-key", baseUrl: "https://token.sensenova.cn/v1" },
    );
    expect(JSON.parse(req.body as string).max_tokens).toBeGreaterThanOrEqual(2000);
  });
});
