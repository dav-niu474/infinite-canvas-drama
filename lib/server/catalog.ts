/**
 * 供应商模板目录（配置中心第一层「渠道」）：预置模板 = 适配器 + 默认 baseUrl
 * + 模型清单 + 示意单价 + 拿 Key 入口。用户从模板建「实例」（渠道实例），
 * 同一模板可建多个实例（不同分组/Key/网关），再按用途路由。
 * 单价均为示意价（CNY），以各供应商实时价为准，可在实例上覆盖。
 */
import type { AdapterKind } from "./adapters/types";

export type Purpose = AdapterKind; // text | image | video | voice
export const PURPOSES: Purpose[] = ["text", "image", "video", "voice"];
export const PURPOSE_LABEL: Record<Purpose, string> = {
  text: "文本/大纲剧本", image: "生图/锚点", video: "视频生成", voice: "配音 TTS",
};

export interface ModelInfo {
  id: string;
  label?: string;
  purposes: Purpose[];
  /** 示意单价 CNY：text=元/千token，image=元/张，video=元/秒，voice=元/千字 */
  unitPrice?: number;
  unit?: string;
  note?: string;
}

export interface ProviderTemplate {
  id: string;
  name: string;
  /** 执行适配器 id（lib/server/adapters 注册表） */
  adapterId: string;
  channel: string;
  purposes: Purpose[];
  defaultBaseUrl: string;
  models: ModelInfo[];
  /** 去哪拿 Key（文档与配置页展示） */
  keyUrl: string;
  keyHint: string;
  /** 调用脚本标识：builtin:<adapterId>，实例可覆盖为自定义脚本描述 */
  script: string;
  /** 连通性测试方式：models=GET 模型清单，generate=最小生成请求，skip=Mock */
  testMode: "models" | "generate" | "skip";
  note?: string;
}

const t = (x: ProviderTemplate) => x;

export const PROVIDER_TEMPLATES: ProviderTemplate[] = [
  t({ id: "mock", name: "Mock 演示生成器", adapterId: "mock", channel: "本地", purposes: ["text", "image", "video", "voice"],
    defaultBaseUrl: "", models: [{ id: "mock-v1", purposes: ["text", "image", "video", "voice"], unitPrice: 0, unit: "免费演示" }],
    keyUrl: "", keyHint: "无需 Key，只记账不真实扣费", script: "builtin:mock", testMode: "skip" }),
  t({ id: "openai-compat", name: "OpenAI 兼容聚合（文本）", adapterId: "openai-text", channel: "聚合网关", purposes: ["text"],
    defaultBaseUrl: "https://api.openai.com/v1",
    models: [
      { id: "gpt-4o-mini", purposes: ["text"], unitPrice: 0.004, unit: "元/千token" },
      { id: "gpt-4o", purposes: ["text"], unitPrice: 0.04, unit: "元/千token" },
      { id: "deepseek-chat", purposes: ["text"], unitPrice: 0.002, unit: "元/千token", note: "聚合渠道常见模型名，以渠道清单为准" },
      { id: "qwen-max", purposes: ["text"], unitPrice: 0.02, unit: "元/千token" },
    ],
    keyUrl: "https://platform.openai.com/api-keys", keyHint: "OpenAI 官方或任意 OpenAI 兼容聚合渠道的 Key；baseUrl 填渠道网关地址",
    script: "builtin:openai-text", testMode: "models", note: "文本三协议之一，聚合渠道首选" }),
  t({ id: "anthropic", name: "Anthropic Claude", adapterId: "anthropic", channel: "官方直连", purposes: ["text"],
    defaultBaseUrl: "https://api.anthropic.com/v1",
    models: [
      { id: "claude-sonnet-4-5", purposes: ["text"], unitPrice: 0.06, unit: "元/千token" },
      { id: "claude-haiku-4-5", purposes: ["text"], unitPrice: 0.015, unit: "元/千token" },
    ],
    keyUrl: "https://console.anthropic.com/settings/keys", keyHint: "Anthropic Console 创建 API Key",
    script: "builtin:anthropic", testMode: "models" }),
  t({ id: "gemini-text", name: "Google Gemini（文本）", adapterId: "gemini-text", channel: "官方直连", purposes: ["text"],
    defaultBaseUrl: "https://generativelanguage.googleapis.com/v1beta",
    models: [
      { id: "gemini-2.5-flash", purposes: ["text"], unitPrice: 0.003, unit: "元/千token" },
      { id: "gemini-2.5-pro", purposes: ["text"], unitPrice: 0.03, unit: "元/千token" },
    ],
    keyUrl: "https://aistudio.google.com/apikey", keyHint: "Google AI Studio 创建 API Key",
    script: "builtin:gemini-text", testMode: "models" }),
  t({ id: "openai-image", name: "OpenAI 兼容生图", adapterId: "openai-image", channel: "聚合网关", purposes: ["image"],
    defaultBaseUrl: "https://api.openai.com/v1",
    models: [
      { id: "gpt-image-1", purposes: ["image"], unitPrice: 0.3, unit: "元/张" },
      { id: "flux-pro", purposes: ["image"], unitPrice: 0.2, unit: "元/张", note: "聚合渠道模型名以渠道清单为准" },
    ],
    keyUrl: "https://platform.openai.com/api-keys", keyHint: "同 OpenAI/聚合渠道 Key",
    script: "builtin:openai-image", testMode: "models" }),
  t({ id: "gemini-image", name: "Google Gemini 生图", adapterId: "gemini-image", channel: "官方直连", purposes: ["image"],
    defaultBaseUrl: "https://generativelanguage.googleapis.com/v1beta",
    models: [{ id: "gemini-2.5-flash-image", purposes: ["image"], unitPrice: 0.25, unit: "元/张" }],
    keyUrl: "https://aistudio.google.com/apikey", keyHint: "Google AI Studio API Key（与文本可共用）",
    script: "builtin:gemini-image", testMode: "models", note: "带参考图派生三视图友好" }),
  t({ id: "sensenova-text", name: "商汤 SenseNova 日日新（文本）", adapterId: "openai-text", channel: "官方直连", purposes: ["text"],
    defaultBaseUrl: "https://token.sensenova.cn/v1",
    models: [
      { id: "sensenova-6.9-flash", purposes: ["text"], note: "官方文档当前主推文本模型" },
      { id: "sensenova-6.8-flash-lite", purposes: ["text"], note: "多模态（文本+图片输入）、256K 上下文" },
      { id: "deepseek-flash", purposes: ["text"], note: "平台托管的 DeepSeek Flash，模型 ID 以控制台清单为准" },
      { id: "glm-5.2", purposes: ["text"], note: "平台托管的 GLM 旗舰文本模型" },
    ],
    keyUrl: "https://platform.sensenova.cn", keyHint: "SenseNova 平台创建 API Key（Bearer 鉴权，文本与生图共用同一 Key）；baseUrl 必须以 /v1 结尾",
    script: "builtin:openai-text", testMode: "models", note: "OpenAI 兼容 Chat Completions；U 系列是生图模型，不能当对话模型" }),
  t({ id: "sensenova-image", name: "商汤 SenseNova 日日新（生图）", adapterId: "openai-image", channel: "官方直连", purposes: ["image"],
    defaultBaseUrl: "https://token.sensenova.cn/v1",
    models: [
      { id: "sensenova-u1.6-lite", purposes: ["image"], note: "官方文档当前最新图片创作模型，同步文生图" },
      { id: "sensenova-u1.5-lite", purposes: ["image"], note: "生成/编辑一体，支持参考图编辑与 2K/4K" },
      { id: "sensenova-u1-fast", purposes: ["image"], note: "固定尺寸文生图，11 种比例" },
    ],
    keyUrl: "https://platform.sensenova.cn", keyHint: "与 SenseNova 文本共用同一 API Key；size 传宽x高（32 的倍数）或 2K/4K，返回 url 为 24 小时临时链接",
    script: "builtin:openai-image", testMode: "models", note: "OpenAI 兼容 /images/generations 同步返回" }),
  t({ id: "seedance", name: "火山方舟 Seedance", adapterId: "seedance", channel: "官方直连", purposes: ["video"],
    defaultBaseUrl: "https://ark.cn-beijing.volces.com/api/v3",
    models: [
      { id: "doubao-seedance-1-0-pro-250528", purposes: ["video"], unitPrice: 0.25, unit: "元/秒" },
      { id: "doubao-seedance-1-0-lite-250428", purposes: ["video"], unitPrice: 0.12, unit: "元/秒" },
    ],
    keyUrl: "https://console.volcengine.com/ark", keyHint: "火山方舟控制台开通模型后创建 API Key，模型 ID 以控制台为准",
    script: "builtin:seedance", testMode: "generate", note: "提交+轮询取 video_url" }),
  t({ id: "minimax-h3", name: "MiniMax H3 视频", adapterId: "minimax-h3", channel: "官方直连", purposes: ["video"],
    defaultBaseUrl: "https://api.minimax.chat/v1",
    models: [{ id: "MiniMax-H3", purposes: ["video"], unitPrice: 0.3, unit: "元/秒" }],
    keyUrl: "https://platform.minimaxi.com", keyHint: "MiniMax 开放平台 API Key；国内站 baseUrl 可填 https://api.minimaxi.com",
    script: "builtin:minimax-h3", testMode: "generate" }),
  t({ id: "kling", name: "可灵 Kling", adapterId: "kling", channel: "官方直连", purposes: ["video"],
    defaultBaseUrl: "https://api.klingai.com/v1",
    models: [
      { id: "kling-v2-1-master", purposes: ["video"], unitPrice: 0.4, unit: "元/秒" },
      { id: "kling-v1-6", purposes: ["video"], unitPrice: 0.2, unit: "元/秒" },
    ],
    keyUrl: "https://app.klingai.com/cn/dev", keyHint: "可灵开放平台 AccessKey/SecretKey 签发的 JWT 填入 Key 栏（首跑核对）",
    script: "builtin:kling", testMode: "generate", note: "异步提交+轮询；鉴权为 JWT，过期需重新签发" }),
  t({ id: "vidu", name: "Vidu", adapterId: "vidu", channel: "官方直连", purposes: ["video"],
    defaultBaseUrl: "https://api.vidu.com",
    models: [
      { id: "viduq1", purposes: ["video"], unitPrice: 0.35, unit: "元/秒" },
      { id: "vidu2.0", purposes: ["video"], unitPrice: 0.2, unit: "元/秒" },
    ],
    keyUrl: "https://platform.vidu.com", keyHint: "Vidu 开放平台 API Key（Authorization: Token）",
    script: "builtin:vidu", testMode: "generate" }),
  t({ id: "wan", name: "通义万相 Wan（百炼）", adapterId: "wan", channel: "官方直连", purposes: ["video"],
    defaultBaseUrl: "https://dashscope.aliyuncs.com/api/v1",
    models: [
      { id: "wan2.2-t2v-plus", purposes: ["video"], unitPrice: 0.3, unit: "元/秒" },
      { id: "wanx2.1-t2v-turbo", purposes: ["video"], unitPrice: 0.15, unit: "元/秒" },
    ],
    keyUrl: "https://bailian.console.aliyun.com", keyHint: "阿里云百炼 DashScope API Key",
    script: "builtin:wan", testMode: "generate", note: "异步任务 X-DashScope-Async" }),
  t({ id: "pixverse", name: "PixVerse", adapterId: "pixverse", channel: "官方直连", purposes: ["video"],
    defaultBaseUrl: "https://app-api.pixverse.ai/openapi/v2",
    models: [
      { id: "v4.5", purposes: ["video"], unitPrice: 0.3, unit: "元/秒" },
      { id: "v4", purposes: ["video"], unitPrice: 0.2, unit: "元/秒" },
    ],
    keyUrl: "https://platform.pixverse.ai", keyHint: "PixVerse 开放平台 API Key（API-KEY 头）",
    script: "builtin:pixverse", testMode: "generate" }),
  t({ id: "runway", name: "Runway", adapterId: "runway", channel: "官方直连", purposes: ["video"],
    defaultBaseUrl: "https://api.dev.runwayml.com/v1",
    models: [
      { id: "gen4_turbo", purposes: ["video"], unitPrice: 0.5, unit: "元/秒" },
      { id: "gen4_aleph", purposes: ["video"], unitPrice: 0.8, unit: "元/秒" },
    ],
    keyUrl: "https://dev.runwayml.com", keyHint: "Runway 开发者平台 API Key",
    script: "builtin:runway", testMode: "generate", note: "图生视频为主，无参考图时用文生端点" }),
  t({ id: "minimax-tts", name: "MiniMax TTS", adapterId: "minimax-tts", channel: "官方直连", purposes: ["voice"],
    defaultBaseUrl: "https://api.minimax.chat/v1",
    models: [
      { id: "speech-02-hd", purposes: ["voice"], unitPrice: 0.35, unit: "元/千字" },
      { id: "speech-02-turbo", purposes: ["voice"], unitPrice: 0.2, unit: "元/千字" },
    ],
    keyUrl: "https://platform.minimaxi.com", keyHint: "MiniMax 开放平台 API Key（与 H3 可共用）",
    script: "builtin:minimax-tts", testMode: "generate" }),
  t({ id: "openai-tts", name: "OpenAI 兼容 TTS", adapterId: "openai-tts", channel: "聚合网关", purposes: ["voice"],
    defaultBaseUrl: "https://api.openai.com/v1",
    models: [{ id: "gpt-4o-mini-tts", purposes: ["voice"], unitPrice: 0.1, unit: "元/千字" }],
    keyUrl: "https://platform.openai.com/api-keys", keyHint: "OpenAI/聚合渠道 Key",
    script: "builtin:openai-tts", testMode: "models" }),
  t({ id: "elevenlabs", name: "ElevenLabs TTS", adapterId: "elevenlabs", channel: "官方直连", purposes: ["voice"],
    defaultBaseUrl: "https://api.elevenlabs.io/v1",
    models: [
      { id: "eleven_multilingual_v2", purposes: ["voice"], unitPrice: 1.2, unit: "元/千字" },
      { id: "eleven_flash_v2_5", purposes: ["voice"], unitPrice: 0.6, unit: "元/千字" },
    ],
    keyUrl: "https://elevenlabs.io/app/settings/api-keys", keyHint: "ElevenLabs API Key；params.voiceId 指定音色",
    script: "builtin:elevenlabs", testMode: "models" }),
];

export const templateById = (id: string) => PROVIDER_TEMPLATES.find((x) => x.id === id);
export const templatesForPurpose = (p: Purpose) => PROVIDER_TEMPLATES.filter((x) => x.purposes.includes(p));

/** 按模板+模型查示意单价；查不到返回 undefined（不编造） */
export function templateUnitPrice(templateId: string, model: string): number | undefined {
  return templateById(templateId)?.models.find((m) => m.id === model)?.unitPrice;
}
