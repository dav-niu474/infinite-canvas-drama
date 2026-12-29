/**
 * 供应商模板目录：一个供应商一个模板、配置一次（baseURL + Key），
 * 模型清单自动拉取（/models）后按用途归类，同一实例可同时供文本/图片/视频/语音。
 * 模板只提供：各用途适配器、默认 baseUrl、已知模型（归类与示意价参考）、拿 Key 入口。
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
  /** 各用途执行适配器 id（lib/server/adapters 注册表）；一个供应商可覆盖多用途 */
  adapters: Partial<Record<Purpose, string>>;
  /** 兼容旧字段：主适配器（第一个用途） */
  adapterId: string;
  channel: string;
  purposes: Purpose[];
  defaultBaseUrl: string;
  /** 已知模型：拉取清单时用于精确归类/示意价；实际可用以 /models 拉取为准 */
  models: ModelInfo[];
  keyUrl: string;
  keyHint: string;
  script: string;
  /** 连通性测试方式：models=GET 模型清单（不花生成费），generate=最小生成请求 */
  testMode: "models" | "generate";
  note?: string;
}

type TemplateInput = Omit<ProviderTemplate, "adapterId" | "purposes" | "script"> &
  Partial<Pick<ProviderTemplate, "script">>;
const t = (x: TemplateInput): ProviderTemplate => {
  const purposes = PURPOSES.filter((p) => x.adapters[p]);
  const adapterId = x.adapters[purposes[0]]!;
  return { ...x, purposes, adapterId, script: x.script ?? `builtin:${adapterId}` };
};

export const PROVIDER_TEMPLATES: ProviderTemplate[] = [
  t({ id: "openai", name: "OpenAI / 兼容聚合", adapters: { text: "openai-text", image: "openai-image", voice: "openai-tts" },
    channel: "官方/聚合网关", defaultBaseUrl: "https://api.openai.com/v1",
    models: [
      { id: "gpt-4o-mini", purposes: ["text"], unitPrice: 0.004, unit: "元/千token" },
      { id: "gpt-4o", purposes: ["text"], unitPrice: 0.04, unit: "元/千token" },
      { id: "deepseek-chat", purposes: ["text"], unitPrice: 0.002, unit: "元/千token", note: "聚合渠道常见模型名，以拉取清单为准" },
      { id: "qwen-max", purposes: ["text"], unitPrice: 0.02, unit: "元/千token" },
      { id: "gpt-image-1", purposes: ["image"], unitPrice: 0.3, unit: "元/张" },
      { id: "flux-pro", purposes: ["image"], unitPrice: 0.2, unit: "元/张", note: "聚合渠道模型名以拉取清单为准" },
      { id: "gpt-4o-mini-tts", purposes: ["voice"], unitPrice: 0.1, unit: "元/千字" },
    ],
    keyUrl: "https://platform.openai.com/api-keys",
    keyHint: "OpenAI 官方或任意 OpenAI 兼容聚合渠道的 Key；baseUrl 填渠道网关地址，填一次即可拉全部模型",
    testMode: "models", note: "文本/生图/TTS 同一 Key、同一 baseUrl" }),
  t({ id: "anthropic", name: "Anthropic Claude", adapters: { text: "anthropic" }, channel: "官方直连",
    defaultBaseUrl: "https://api.anthropic.com/v1",
    models: [
      { id: "claude-sonnet-4-5", purposes: ["text"], unitPrice: 0.06, unit: "元/千token" },
      { id: "claude-haiku-4-5", purposes: ["text"], unitPrice: 0.015, unit: "元/千token" },
    ],
    keyUrl: "https://console.anthropic.com/settings/keys", keyHint: "Anthropic Console 创建 API Key",
    testMode: "models" }),
  t({ id: "gemini", name: "Google Gemini", adapters: { text: "gemini-text", image: "gemini-image" },
    channel: "官方直连", defaultBaseUrl: "https://generativelanguage.googleapis.com/v1beta",
    models: [
      { id: "gemini-2.5-flash", purposes: ["text"], unitPrice: 0.003, unit: "元/千token" },
      { id: "gemini-2.5-pro", purposes: ["text"], unitPrice: 0.03, unit: "元/千token" },
      { id: "gemini-2.5-flash-image", purposes: ["image"], unitPrice: 0.25, unit: "元/张", note: "带参考图派生三视图友好" },
    ],
    keyUrl: "https://aistudio.google.com/apikey", keyHint: "Google AI Studio 创建 API Key，文本与生图共用",
    testMode: "models" }),
  t({ id: "sensenova", name: "商汤 SenseNova 日日新", adapters: { text: "openai-text", image: "openai-image" },
    channel: "官方直连", defaultBaseUrl: "https://token.sensenova.cn/v1",
    models: [
      { id: "sensenova-6.9-flash", purposes: ["text"], note: "官方文档当前主推文本模型" },
      { id: "sensenova-6.8-flash-lite", purposes: ["text"], note: "多模态（文本+图片输入）、256K 上下文" },
      { id: "deepseek-flash", purposes: ["text"], note: "平台托管的 DeepSeek Flash，模型 ID 以拉取清单为准" },
      { id: "glm-5.2", purposes: ["text"], note: "平台托管的 GLM 旗舰文本模型" },
      { id: "sensenova-u1.6-lite", purposes: ["image"], note: "官方文档当前最新图片创作模型，同步文生图" },
      { id: "sensenova-u1.5-lite", purposes: ["image"], note: "生成/编辑一体，支持参考图编辑与 2K/4K" },
      { id: "sensenova-u1-fast", purposes: ["image"], note: "固定尺寸文生图，11 种比例" },
    ],
    keyUrl: "https://platform.sensenova.cn",
    keyHint: "SenseNova 平台创建 API Key（Bearer 鉴权）；一个 Key 同时供文本与生图，baseUrl 必须以 /v1 结尾。生图 size 传宽x高或 2K/4K，返回 url 为 24 小时临时链接",
    testMode: "models", note: "OpenAI 兼容；U 系列是生图模型，不能当对话模型（归类已处理）" }),
  t({ id: "seedance", name: "火山方舟 Seedance", adapters: { video: "seedance" }, channel: "官方直连",
    defaultBaseUrl: "https://ark.cn-beijing.volces.com/api/v3",
    models: [
      { id: "doubao-seedance-1-0-pro-250528", purposes: ["video"], unitPrice: 0.25, unit: "元/秒" },
      { id: "doubao-seedance-1-0-lite-250428", purposes: ["video"], unitPrice: 0.12, unit: "元/秒" },
    ],
    keyUrl: "https://console.volcengine.com/ark", keyHint: "火山方舟控制台开通模型后创建 API Key，模型 ID 以控制台为准",
    testMode: "generate", note: "无 /models 清单接口，模型列表不预置；提交+轮询取 video_url" }),
  t({ id: "minimax", name: "MiniMax", adapters: { video: "minimax-h3", voice: "minimax-tts" },
    channel: "官方直连", defaultBaseUrl: "https://api.minimax.chat/v1",
    models: [
      { id: "MiniMax-H3", purposes: ["video"], unitPrice: 0.3, unit: "元/秒" },
      { id: "speech-02-hd", purposes: ["voice"], unitPrice: 0.35, unit: "元/千字" },
      { id: "speech-02-turbo", purposes: ["voice"], unitPrice: 0.2, unit: "元/千字" },
    ],
    keyUrl: "https://platform.minimaxi.com",
    keyHint: "MiniMax 开放平台 API Key，H3 视频与 TTS 共用；国内站 baseUrl 可填 https://api.minimaxi.com",
    testMode: "generate" }),
  t({ id: "kling", name: "可灵 Kling", adapters: { video: "kling" }, channel: "官方直连",
    defaultBaseUrl: "https://api.klingai.com/v1",
    models: [
      { id: "kling-v2-1-master", purposes: ["video"], unitPrice: 0.4, unit: "元/秒" },
      { id: "kling-v1-6", purposes: ["video"], unitPrice: 0.2, unit: "元/秒" },
    ],
    keyUrl: "https://app.klingai.com/cn/dev", keyHint: "可灵开放平台 AccessKey/SecretKey 签发的 JWT 填入 Key 栏（首跑核对）",
    testMode: "generate", note: "异步提交+轮询；鉴权为 JWT，过期需重新签发" }),
  t({ id: "vidu", name: "Vidu", adapters: { video: "vidu" }, channel: "官方直连",
    defaultBaseUrl: "https://api.vidu.com",
    models: [
      { id: "viduq1", purposes: ["video"], unitPrice: 0.35, unit: "元/秒" },
      { id: "vidu2.0", purposes: ["video"], unitPrice: 0.2, unit: "元/秒" },
    ],
    keyUrl: "https://platform.vidu.com", keyHint: "Vidu 开放平台 API Key（Authorization: Token）",
    testMode: "generate" }),
  t({ id: "wan", name: "通义万相 Wan（百炼）", adapters: { video: "wan" }, channel: "官方直连",
    defaultBaseUrl: "https://dashscope.aliyuncs.com/api/v1",
    models: [
      { id: "wan2.2-t2v-plus", purposes: ["video"], unitPrice: 0.3, unit: "元/秒" },
      { id: "wanx2.1-t2v-turbo", purposes: ["video"], unitPrice: 0.15, unit: "元/秒" },
    ],
    keyUrl: "https://bailian.console.aliyun.com", keyHint: "阿里云百炼 DashScope API Key",
    testMode: "generate", note: "异步任务 X-DashScope-Async" }),
  t({ id: "pixverse", name: "PixVerse", adapters: { video: "pixverse" }, channel: "官方直连",
    defaultBaseUrl: "https://app-api.pixverse.ai/openapi/v2",
    models: [
      { id: "v4.5", purposes: ["video"], unitPrice: 0.3, unit: "元/秒" },
      { id: "v4", purposes: ["video"], unitPrice: 0.2, unit: "元/秒" },
    ],
    keyUrl: "https://platform.pixverse.ai", keyHint: "PixVerse 开放平台 API Key（API-KEY 头）",
    testMode: "generate" }),
  t({ id: "runway", name: "Runway", adapters: { video: "runway" }, channel: "官方直连",
    defaultBaseUrl: "https://api.dev.runwayml.com/v1",
    models: [
      { id: "gen4_turbo", purposes: ["video"], unitPrice: 0.5, unit: "元/秒" },
      { id: "gen4_aleph", purposes: ["video"], unitPrice: 0.8, unit: "元/秒" },
    ],
    keyUrl: "https://dev.runwayml.com", keyHint: "Runway 开发者平台 API Key",
    testMode: "generate", note: "图生视频为主，无参考图时用文生端点" }),
  t({ id: "elevenlabs", name: "ElevenLabs", adapters: { voice: "elevenlabs" }, channel: "官方直连",
    defaultBaseUrl: "https://api.elevenlabs.io/v1",
    models: [
      { id: "eleven_multilingual_v2", purposes: ["voice"], unitPrice: 1.2, unit: "元/千字" },
      { id: "eleven_flash_v2_5", purposes: ["voice"], unitPrice: 0.6, unit: "元/千字" },
    ],
    keyUrl: "https://elevenlabs.io/app/settings/api-keys", keyHint: "ElevenLabs API Key；params.voiceId 指定音色",
    testMode: "models" }),
];

/** 旧版按用途拆分的模板 id → 合并后供应商模板 id（旧实例数据迁移） */
export const LEGACY_TEMPLATE_ALIASES: Record<string, string> = {
  "openai-compat": "openai", "openai-image": "openai", "openai-tts": "openai",
  "gemini-text": "gemini", "gemini-image": "gemini",
  "sensenova-text": "sensenova", "sensenova-image": "sensenova",
  "minimax-h3": "minimax", "minimax-tts": "minimax",
};

export const canonicalTemplateId = (id: string) => LEGACY_TEMPLATE_ALIASES[id] ?? id;
export const templateById = (id: string) =>
  PROVIDER_TEMPLATES.find((x) => x.id === canonicalTemplateId(id));
export const templatesForPurpose = (p: Purpose) => PROVIDER_TEMPLATES.filter((x) => x.purposes.includes(p));

/** 按模板+模型查示意单价；查不到返回 undefined（不编造） */
export function templateUnitPrice(templateId: string, model: string): number | undefined {
  return templateById(templateId)?.models.find((m) => m.id === model)?.unitPrice;
}

/**
 * 模型用途自动归类：模板已知模型精确匹配优先，其次按模型名特征，
 * 最后落到该供应商支持的第一个用途（单用途供应商全部归该用途）。
 */
export function classifyModelPurposes(modelId: string, template?: ProviderTemplate): Purpose[] {
  const known = template?.models.find((m) => m.id === modelId);
  if (known) return [...known.purposes];
  const id = modelId.toLowerCase();
  const supported = template?.purposes;
  const pick = (p: Purpose): Purpose[] | null =>
    !supported || supported.includes(p) ? [p] : null;
  if (/(tts|speech|voice|eleven|audio|whisper|cosyvoice|sambert)/.test(id)) return pick("voice") ?? supported ?? ["voice"];
  if (/(seedance|kling|vidu|pixverse|runway|sora|veo|hailuo|video|gen-?4|wan\d|wanx|h3\b|minimax-h)/.test(id)) return pick("video") ?? supported ?? ["video"];
  if (/(image|flux|dall-?e|imagen|stable-?diffusion|\bsd[-_]|midjourney|u1[-.]|u1$|seedream|kolors|cogview|wanx.*image|nano-?banana)/.test(id)) return pick("image") ?? supported ?? ["image"];
  return pick("text") ?? (supported ? [supported[0]] : ["text"]);
}
