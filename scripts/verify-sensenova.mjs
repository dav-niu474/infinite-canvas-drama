#!/usr/bin/env node
/**
 * SenseNova 本地验证：文本 + 图片各跑一次真实调用。
 * 用法：SENSENOVA_API_KEY=sk-... node scripts/verify-sensenova.mjs
 * 可选覆盖：SENSENOVA_BASE_URL / SENSENOVA_TEXT_MODEL / SENSENOVA_IMAGE_MODEL / SENSENOVA_IMAGE_SIZE
 * Key 只从环境变量读取，绝不打印、不落盘。
 */
const apiKey = process.env.SENSENOVA_API_KEY?.trim();
if (!apiKey) {
  console.error("缺少环境变量 SENSENOVA_API_KEY（不要把 Key 写进代码或聊天记录）");
  process.exit(2);
}
const base = (process.env.SENSENOVA_BASE_URL || "https://token.sensenova.cn/v1").replace(/\/+$/, "");
const textModel = process.env.SENSENOVA_TEXT_MODEL || "sensenova-6.9-flash";
const imageModel = process.env.SENSENOVA_IMAGE_MODEL || "sensenova-u1.6-lite";
const imageSize = process.env.SENSENOVA_IMAGE_SIZE || "1024x1024";

const scrub = (s) => String(s).split(apiKey).join("[REDACTED]");

async function call(path, body) {
  const started = Date.now();
  const res = await fetch(`${base}${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = null; }
  return { status: res.status, ms: Date.now() - started, json, text };
}

let failures = 0;

// 1) 文本：OpenAI 兼容 Chat Completions
{
  const r = await call("/chat/completions", {
    model: textModel,
    messages: [{ role: "user", content: "用一句话介绍你自己，并说明你适合做短剧大纲还是剧本。" }],
    // 推理模型先输出 reasoning，200 token 容易被思考吃完导致 content 为空
    max_tokens: 2000,
  });
  const message = r.json?.choices?.[0]?.message;
  const content =
    (typeof message?.content === "string" && message.content.trim() ? message.content : null) ??
    message?.reasoning_content ??
    message?.reasoning;
  if (r.status === 200 && typeof content === "string" && content.trim()) {
    console.log(`[文本 OK] model=${r.json.model || textModel} ${r.ms}ms usage=${JSON.stringify(r.json.usage ?? {})}`);
    console.log(`  回复：${scrub(content.trim()).slice(0, 300)}`);
  } else {
    failures++;
    console.error(`[文本 FAIL] HTTP ${r.status} ${r.ms}ms ${scrub(r.text).slice(0, 500)}`);
  }
}

// 2) 图片：OpenAI 兼容 Images Generations（同步）
{
  const r = await call("/images/generations", {
    model: imageModel,
    prompt: "电影感竖版短剧海报：雨夜渡口，穿深色长衫的女子提灯站在木船边，远处江面雾气与暖黄灯火，写实摄影风格，无文字",
    size: imageSize,
    n: 1,
    response_format: "url",
  });
  const first = r.json?.data?.[0];
  const url = first?.url;
  const b64 = first?.b64_json;
  if (r.status === 200 && (url || b64)) {
    console.log(`[图片 OK] model=${imageModel} size=${imageSize} ${r.ms}ms`);
    console.log(url ? `  图片 URL（临时链接，及时保存）：${scrub(url)}` : `  图片 b64_json 长度：${b64.length}`);
  } else {
    failures++;
    console.error(`[图片 FAIL] HTTP ${r.status} ${r.ms}ms ${scrub(r.text).slice(0, 500)}`);
  }
}

process.exit(failures ? 1 : 0);
