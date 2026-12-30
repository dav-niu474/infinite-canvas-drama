import type {
  CanvasEdge, CanvasNode, Episode, LaneId, NodeType, Project, ProviderConfig,
} from "./types";
import { uid } from "./types";
import { withDefaultSourceTags } from "./source-tags";

/**
 * 展示层纯函数与内容生成器（真实图片在 public/assets、无随机不确定性）：
 * 海报/三视图/场景/道具/分镜帧映射 / 封面配色 / 宣传语 / 主演提取 / 十阶段布局 / 防重叠 / 分集真实内容 / 五件套初稿 /
 * 新建项目骨架 / 演示案例《长安夜行人》。
 * 骨架为模板初稿（界面明说），真实生成走服务端 API + 已配置供应商。
 */

/* ---------------- 封面配色与宣传语 ---------------- */

export interface CoverPalette {
  from: string; via: string; to: string; accent: string; ink: string; label: string;
}

const PALETTES: { match: RegExp; label: string; variants: [string, string, string, string][] }[] = [
  { match: /悬疑|推理|犯罪|惊悚|谍战/, label: "夜幕悬疑", variants: [
    ["#0b1220", "#16283c", "#2c2113", "#d8a94e"], ["#101014", "#1d2433", "#33241a", "#c9a15a"],
    ["#0a1512", "#17302a", "#2a2113", "#d4af5f"]] },
  { match: /年代|情感|爱情|言情/, label: "岁月暖金", variants: [
    ["#241a14", "#4a2f22", "#7a5230", "#e3b96e"], ["#20161c", "#472b33", "#7c4a3a", "#e0b47c"],
    ["#1c1a14", "#3d3423", "#6e5636", "#dcb26a"]] },
  { match: /古装|武侠|仙侠|历史|宫廷/, label: "水墨鎏金", variants: [
    ["#101711", "#22352a", "#4a3d22", "#d9b45c"], ["#141019", "#2c2340", "#54402a", "#d3a95e"],
    ["#0f151c", "#1f3346", "#4c3a20", "#dbb968"]] },
  { match: /科幻|末世|未来|机甲/, label: "深空霓虹", variants: [
    ["#0b0e1e", "#1c2350", "#3a2a5e", "#8fd0ff"], ["#0a141c", "#123a4a", "#274b5e", "#7fe0d4"],
    ["#140d20", "#2e1c50", "#4a2a6e", "#c9a7ff"]] },
  { match: /都市|职场|商战|逆袭/, label: "都市深灰", variants: [
    ["#14171d", "#232a36", "#3d3423", "#d8b25e"], ["#12161c", "#1f2c3a", "#3a2f22", "#cfa856"],
    ["#17151c", "#2a2436", "#40342a", "#dcb96e"]] },
  { match: /喜剧|甜宠|青春|校园/, label: "暖阳轻喜", variants: [
    ["#2a1c16", "#5e3a28", "#96603a", "#ffd28a"], ["#241a20", "#54303e", "#8a5560", "#ffc4a3"],
    ["#1e2014", "#47502a", "#7a7a3e", "#f2dc8a"]] },
  { match: /家庭|伦理|乡村|生活/, label: "人间烟火", variants: [
    ["#1d1812", "#3e3122", "#6b5136", "#e2bc7a"], ["#181c16", "#323e2c", "#5c5236", "#dcc084"]] },
];

const DEFAULT_PALETTE: CoverPalette = {
  from: "#15171c", via: "#232833", to: "#3d3423", accent: "#d8b25e", ink: "#f3ead8", label: "深空灰暖金",
};

function hashText(s: string): number {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h;
}

export function stripTitle(title: string): string {
  return title.replace(/[《》]/g, "").split("·")[0].trim() || "未命名";
}

/** 按题材自动生成封面配色（同题材同片名结果稳定，不同片名在变体间轮换） */
export function coverForGenre(genre: string, title = ""): CoverPalette {
  const hit = PALETTES.find((p) => p.match.test(genre ?? ""));
  if (!hit) return DEFAULT_PALETTE;
  const [from, via, to, accent] = hit.variants[hashText(title || genre) % hit.variants.length];
  return { from, via, to, accent, ink: "#f3ead8", label: hit.label };
}

export function coverGradient(p: CoverPalette): string {
  return `linear-gradient(160deg, ${p.from} 0%, ${p.via} 55%, ${p.to} 130%)`;
}

const LOGLINES: { match: RegExp; lines: string[] }[] = [
  { match: /悬疑|推理|犯罪|惊悚|谍战/, lines: [
    "每一次敲门，都离真相更近，也离危险更近。",
    "所有人都在说谎，只有细节不会。",
    "夜里藏起来的事，天亮之前必须有个交代。"] },
  { match: /年代|情感|爱情|言情/, lines: [
    "错过的那几年，要用余生慢慢补回来。",
    "一封没寄出的信，牵着两个人走过半生。",
    "岁月把人推远，又在渡口把人推回来。"] },
  { match: /古装|武侠|仙侠|历史|宫廷/, lines: [
    "江湖夜雨十年灯，一剑挑开旧山河。",
    "庙堂之上无真话，江湖之远有真心。",
    "这一局棋，下了整整一代人。"] },
  { match: /科幻|末世|未来|机甲/, lines: [
    "当信号熄灭，人类最后的火种由谁守护。",
    "他们造出了答案，却没准备好面对问题。",
    "在废墟之上，重新学会做人。"] },
  { match: /都市|职场|商战|逆袭/, lines: [
    "从谷底爬上来的人，最懂怎么赢。",
    "这座城市从不欠谁一个交代，除了她。",
    "低谷不是终点，是翻盘的起点。"] },
  { match: /喜剧|甜宠|青春|校园/, lines: [
    "心动来得猝不及防，笑点也是。",
    "越想躲开的人，越会在转角撞个满怀。",
    "青春就是一边出糗，一边发光。"] },
  { match: /家庭|伦理|乡村|生活/, lines: [
    "一家人围坐的饭桌，藏着最难说出口的话。",
    "日子再难，也要把热汤端上桌。",
    "血缘把人绑在一起，理解才让人走下去。"] },
];

/** 按题材自动生成宣传语（logline），同片名结果稳定 */
export function loglineFor(title: string, genre: string): string {
  const hit = LOGLINES.find((l) => l.match.test(genre ?? ""));
  const lines = hit?.lines ?? [
    "一个选择，改写所有人的命运。",
    "故事从这里开始，悬念到最后一集。",
    "他们以为的结局，只是真正的开始。",
  ];
  return lines[hashText(stripTitle(title)) % lines.length];
}

/* ---------------- 主演提取 ---------------- */

export function cleanLeadName(raw: string): string {
  return raw.replace(/[（(].*?[）)]/g, "").replace(/^(女主|男主|主角)[:：]/, "").trim();
}

export interface Lead { name: string; role: string; profile: string; appearance?: string; costume?: string; personality?: string; voiceDesc?: string; voicePrompt?: string }

/** 从角色节点（优先）或大纲人物表提取领衔主演，最多 4 位 */
export function extractLeads(nodes: CanvasNode[], max = 4): Lead[] {
  const chars = nodes.filter((n) => n.type === "character");
  if (chars.length) {
    return chars.slice(0, max).map((n) => {
      const m = n.title.match(/[（(]([^）)]+)[）)]/);
      return {
        name: cleanLeadName(n.title),
        role: m?.[1] ?? String(n.data.role ?? "主演"),
        profile: String(n.data.profile ?? ""),
      };
    });
  }
  const outline = nodes.find((n) => n.type === "outline");
  const cards = (outline?.data.characterCards as Lead[] | undefined) ?? [];
  if (cards.length) return cards.slice(0, max);
  const names = (outline?.data.characters as string[] | undefined) ?? [];
  return names.slice(0, max).map((name) => ({ name: cleanLeadName(name), role: "主演", profile: "" }));
}

/* ---------------- 十阶段纵深布局 ---------------- */

export interface Stage { id: string; label: string; types: NodeType[] }
export const STAGES: Stage[] = [
  { id: "outline", label: "大纲", types: ["source", "outline", "text", "group"] },
  { id: "character", label: "角色", types: ["character"] },
  { id: "art", label: "美术", types: ["scene", "prop", "image"] },
  { id: "script", label: "剧本", types: ["script"] },
  { id: "staging", label: "站位", types: ["staging"] },
  { id: "storyboard", label: "分镜", types: ["segment"] },
  { id: "generate", label: "生成", types: ["video"] },
  { id: "voice", label: "配音", types: ["voice"] },
  { id: "editor", label: "剪辑", types: ["editor"] },
  { id: "qc", label: "QC", types: ["qc"] },
];

export function stageIndexForType(type: NodeType): number {
  const i = STAGES.findIndex((s) => s.types.includes(type));
  return i < 0 ? 0 : i;
}

export const NODE_W = 204;
export const STAGE_COL_W = 308;
export const STAGE_X0 = 48;
export const STAGE_Y0 = 96;

export function nodeHeight(node: Pick<CanvasNode, "type">): number {
  /* 简洁节点卡：预览图 + 类型/标题/一行信息/状态点 */
  return node.type === "character" ? 208 : 200;
}

/** 按阶段列重排：同列纵向堆叠避让，列间留白形成纵深（纯函数，不改入参） */
export function layoutStageNodes(
  nodes: Pick<CanvasNode, "id" | "type">[],
): Record<string, { x: number; y: number }> {
  const cursors = STAGES.map(() => STAGE_Y0);
  const out: Record<string, { x: number; y: number }> = {};
  for (const n of nodes) {
    const col = stageIndexForType(n.type);
    out[n.id] = { x: STAGE_X0 + col * STAGE_COL_W, y: cursors[col] };
    cursors[col] += nodeHeight(n) + 40;
  }
  return out;
}

/** 防重叠：矩形相交的节点向下推开（保持 x 不变），返回新位置表 */
export function resolveOverlaps(
  nodes: Pick<CanvasNode, "id" | "type" | "position">[],
): Record<string, { x: number; y: number }> {
  const placed: { x: number; y: number; h: number }[] = [];
  const out: Record<string, { x: number; y: number }> = {};
  const sorted = [...nodes].sort((a, b) => a.position.x - b.position.x || a.position.y - b.position.y);
  for (const n of sorted) {
    const h = nodeHeight(n);
    let { x, y } = n.position;
    let moved = true;
    let guard = 0;
    while (moved && guard++ < 200) {
      moved = false;
      for (const p of placed) {
        const overlapX = x < p.x + NODE_W && x + NODE_W > p.x;
        const overlapY = y < p.y + p.h && y + h > p.y;
        if (overlapX && overlapY) { y = p.y + p.h + 28; moved = true; }
      }
    }
    placed.push({ x, y, h });
    out[n.id] = { x, y };
  }
  return out;
}

export function hasOverlap(nodes: Pick<CanvasNode, "id" | "type" | "position">[]): boolean {
  const resolved = resolveOverlaps(nodes);
  return nodes.some((n) => resolved[n.id].y !== n.position.y);
}

/** 新节点落点：其阶段列底部第一个空位 */
export function findFreeSlot(
  nodes: Pick<CanvasNode, "id" | "type" | "position">[], type: NodeType,
): { x: number; y: number } {
  const col = stageIndexForType(type);
  const x = STAGE_X0 + col * STAGE_COL_W;
  const inCol = nodes.filter((n) => Math.abs(n.position.x - x) < NODE_W);
  const y = inCol.length
    ? Math.max(...inCol.map((n) => n.position.y + nodeHeight(n))) + 40
    : STAGE_Y0;
  return { x, y };
}

/* ---------------- 真实视觉资产（public/assets） ----------------
 * 全站真实图片映射：海报按标题（渡口/长安）匹配，新建项目按题材用
 * generic 海报或场景图；角色三视图横排整图完整显示，头像裁左三分之一。
 * 图片为演示视觉资产，不冒充生成结果；生成须配置真实供应商。 */

export const ASSETS = {
  posterDukou: "/assets/poster-dukou.jpg",
  posterChangan: "/assets/poster-changan.jpg",
  posterGeneric: "/assets/poster-generic.jpg",
  charShenqinghe: "/assets/char-shenqinghe.jpg",
  charLuzeming: "/assets/char-luzeming.jpg",
  charPeixingzhi: "/assets/char-peixingzhi.jpg",
  sceneFerry: "/assets/scene-ferry.jpg",
  sceneChangan: "/assets/scene-changan.jpg",
  prop: "/assets/prop-letter-plaque.jpg",
  frames: ["/assets/frame-1.jpg", "/assets/frame-2.jpg", "/assets/frame-3.jpg"],
} as const;

/** 首页电影海报：渡口/长安按标题匹配；新建按题材用场景图或 generic 海报 */
export function posterForProject(title: string, genre = ""): string {
  const t = stripTitle(title ?? "");
  if (/渡口/.test(t)) return ASSETS.posterDukou;
  if (/长安/.test(t)) return ASSETS.posterChangan;
  if (/古装|武侠|仙侠|历史|宫廷|悬疑|推理|犯罪|惊悚|谍战/.test(genre)) return ASSETS.sceneChangan;
  if (/年代|情感|爱情|言情|家庭|伦理|乡村|生活/.test(genre)) return ASSETS.sceneFerry;
  return ASSETS.posterGeneric;
}

/** 分集页/企划案横幅大图（横构图场景优先，无匹配用海报全幅裁切） */
export function heroForProject(title: string, genre = ""): string {
  const t = stripTitle(title ?? "");
  if (/渡口/.test(t)) return ASSETS.sceneFerry;
  if (/长安/.test(t)) return ASSETS.sceneChangan;
  if (/古装|武侠|仙侠|历史|宫廷|悬疑|推理|犯罪|惊悚|谍战/.test(genre)) return ASSETS.sceneChangan;
  if (/年代|情感|爱情|言情|家庭|伦理|乡村|生活/.test(genre)) return ASSETS.sceneFerry;
  return ASSETS.posterGeneric;
}

const CHAR_BY_NAME: Record<string, string> = {
  "沈青禾": ASSETS.charShenqinghe,
  "陆则明": ASSETS.charLuzeming,
  "裴行之": ASSETS.charPeixingzhi,
};
const CHAR_ROTATION = [ASSETS.charShenqinghe, ASSETS.charLuzeming, ASSETS.charPeixingzhi];

/** 角色三视图整图：已知主演精确匹配，其余按姓名稳定轮换（保证每人有真实三视图） */
export function characterImage(name: string): string {
  const clean = cleanLeadName(name ?? "");
  if (CHAR_BY_NAME[clean]) return CHAR_BY_NAME[clean];
  // 女性向名字优先沈青禾图，男性向优先陆则明/裴行之图，降低违和
  if (/雪|棠|晚|晴|满|遥| May|May|砚|棠/.test(clean)) return ASSETS.charShenqinghe;
  if (/老|掌柜|大刘|胡|乔|韩/.test(clean)) return ASSETS.charLuzeming;
  return CHAR_ROTATION[hashText(clean || "角色") % CHAR_ROTATION.length];
}

/** 场景空景图：按场景名关键词，其次题材 */
export function sceneImage(sceneName = "", genre = ""): string {
  if (/长安|夜街|巷|驿站|江湖|坊|城/.test(sceneName)) return ASSETS.sceneChangan;
  if (/渡口|夜渡|江|船|码头|老宅|院/.test(sceneName)) return ASSETS.sceneFerry;
  if (/古装|武侠|仙侠|历史|宫廷|悬疑|推理|犯罪|惊悚|谍战/.test(genre)) return ASSETS.sceneChangan;
  if (/年代|情感|爱情|言情|家庭|伦理|乡村|生活/.test(genre)) return ASSETS.sceneFerry;
  return ASSETS.posterGeneric;
}

export function propImage(): string { return ASSETS.prop; }

/** 分镜/视频帧：按段号 1/2/3 轮换 frame-1/2/3 */
export function frameImage(seed = ""): string {
  const m = String(seed).match(/[123]/);
  if (m) return ASSETS.frames[Number(m[0]) - 1];
  return ASSETS.frames[hashText(String(seed) || "frame") % ASSETS.frames.length];
}

/** 资产墙图片：角色三视图 / 场景空景 / 道具特写 */
export function assetImage(kind: string, name: string, genre = ""): string {
  if (/角色|人物/.test(kind)) return characterImage(name);
  if (/场景/.test(kind)) return sceneImage(name, genre);
  if (/道具/.test(kind)) return propImage();
  return posterForProject(name, genre);
}

const TYPE_GLYPH: Record<NodeType, string> = {
  source: "卷", outline: "纲", character: "角", scene: "景", prop: "物", script: "剧",
  staging: "位", segment: "镜", image: "图", video: "影", voice: "声", editor: "剪",
  qc: "检", text: "文", group: "组",
};

export interface NodePreview {
  /** 真实预览图路径（public/assets） */
  image: string;
  /** character 用 contain 完整三视图，其余 cover 无黑边 */
  fit: "cover" | "contain";
  /** cover 时的裁切焦点 */
  position: string;
  gradient: string; glyph: string; ratio: string; caption: string;
}

/**
 * 视频节点可播放 URL：优先当前启用 Take 的 output，其次节点数据字段。
 * 只认真实 URL（http(s)/data:video/blob/站内视频文件），生成结果描述文本不算，
 * 无 URL 返回 null，界面据此明确显示「未生成」，不假播。
 */
export function videoUrlOfNode(
  node: Pick<CanvasNode, "type" | "data" | "takes" | "activeTakeIndex">,
): string | null {
  if (node.type !== "video") return null;
  const active = node.activeTakeIndex >= 0 ? node.takes[node.activeTakeIndex] : undefined;
  const candidates = [
    active?.output,
    node.data.videoUrl, node.data.url, node.data.output, node.data.src,
  ];
  for (const c of candidates) {
    if (typeof c !== "string") continue;
    const url = c.trim();
    if (/^(https?:\/\/|data:video\/|blob:)/i.test(url)) return url;
    if (/^\/?[\w\-./]+\.(mp4|webm|mov|m4v)(\?|#|$)/i.test(url)) return url;
  }
  return null;
}

/** 竖屏画幅（宽<高，如 9:16）：分集卡改左竖图右文字；横屏/方屏保持上下结构。 */
export function isPortraitAspect(aspect: string): boolean {
  const m = /^\s*(\d+(?:\.\d+)?)\s*[:/x×]\s*(\d+(?:\.\d+)?)\s*$/.exec(aspect ?? "");
  if (!m) return false;
  const w = Number(m[1]); const h = Number(m[2]);
  return w > 0 && h > 0 && w < h;
}

export function previewForNode(
  node: Pick<CanvasNode, "type" | "title" | "data">, genre: string, aspect = "9:16",
  projectTitle = "",
): NodePreview {
  const pal = coverForGenre(genre, node.title);
  const frame = Array.isArray(node.data.shots)
    ? String((node.data.shots as { frame?: string }[])[0]?.frame ?? "") : "";
  const caption = frame
    || String(node.data.profile ?? node.data.episodeSynopsis ?? node.data.blockingSentence ?? node.title);
  const segSeed = `${node.title} ${String(node.data.segmentId ?? "")}`;
  let image: string;
  let fit: "cover" | "contain" = "cover";
  let position = "center 32%";
  switch (node.type) {
    case "character":
      image = characterImage(node.title); fit = "contain"; position = "center"; break;
    case "scene": case "staging":
      image = sceneImage(node.title, genre); position = "center 42%"; break;
    case "prop":
      image = propImage(); position = "center 45%"; break;
    case "segment": case "video": case "image":
      image = frameImage(segSeed); position = "center 28%"; break;
    case "script":
      image = frameImage("1"); position = "center 30%"; break;
    case "voice":
      image = characterImage(String(
        (node.data.lines as { speaker?: string }[] | undefined)?.[0]?.speaker ?? ""));
      fit = "contain"; position = "center"; break;
    case "editor":
      image = frameImage("3"); position = "center 30%"; break;
    case "qc":
      image = frameImage("2"); position = "center 30%"; break;
    case "source": case "outline": case "text": case "group": default:
      image = posterForProject(projectTitle || node.title, genre); position = "center 30%"; break;
  }
  return {
    image, fit, position,
    gradient: coverGradient(pal),
    glyph: TYPE_GLYPH[node.type] ?? "幕",
    ratio: ["video", "segment", "image", "scene"].includes(node.type) ? aspect : "4:3",
    caption,
  };
}

/* ---------------- 分集真实内容 ---------------- */

export interface EpisodeContent {
  index: number; title: string; synopsis: string; hook: string; suspense: string; intensity: number;
}

const ep = (index: number, title: string, synopsis: string, hook: string, suspense: string, intensity: number): EpisodeContent =>
  ({ index, title, synopsis, hook, suspense, intensity });

/** 《渡口》前 12 集手写梗概（年代情感，沈青禾×陆则明×船夫老周） */
export const DUKOU_EPISODES: EpisodeContent[] = [
  ep(1, "夜渡重逢", "沈青禾夜渡回乡，船上与失联三年的陆则明重逢，他手里攥着她当年没寄出的信。老周一句“要变天”把所有人的心事都掀了起来。", "船沉前夜的信", "信里到底写了谁的名字？", 72),
  ep(2, "信封上的水渍", "青禾追问信的来历，陆则明只说“三年前从江里捞的”。她发现信封水渍形状与自家老宅漏雨的位置一模一样，怀疑信根本没离开过老宅。", "从江里捞起的信", "是谁把信从老宅拿走又送回江边？", 64),
  ep(3, "老宅的账本", "青禾回老宅清点遗物，在灶台砖缝里摸出父亲的渡口账本，最后一页记着一笔没有名字的三百大洋。陆则明深夜登门，只为看一眼账本。", "灶台砖缝里的账本", "三百大洋买的是谁的命？", 78),
  ep(4, "老周的哑谜", "老周喝醉后念叨“那晚船上不止三个人”，青禾追问，他却装糊涂撑船走了。江面雾起，一条没有灯的船悄悄跟在渡船后面。", "船上不止三个人", "第四个人是谁，今晚又为何跟船？", 82),
  ep(5, "镇上的风声", "镇上传言沈家老宅要被收走抵债，青禾去当铺打听，掌柜却说欠条早被人赎了。赎欠条的人留下的印章，竟是陆家的旧印。", "被赎走的欠条", "陆则明为何暗中替沈家还债？", 76),
  ep(6, "半张船票", "青禾在父亲旧棉袄里找到半张撕碎的船票，日期正是三年前船沉那晚。陆则明承认那晚他也在船上，却不肯说他救起的人是谁。", "撕碎的半张船票", "他救起的人为何从此消失？", 88),
  ep(7, "雾里的灯", "大雾封江，渡口停航。青禾与陆则明被困船篷一夜，他终于说起三年前为何不辞而别——有人拿沈家的债，逼他离开青禾。", "被困船篷的一夜", "逼他走的人，如今又回来了吗？", 84),
  ep(8, "债主登门", "债主赵四海带着新欠条上门，逼青禾三日内交出老宅。老周当众摔了酒碗，撂下一句“这债，我替沈家认一半”。", "老周摔碗认债", "老周与沈家的债到底什么关系？", 90),
  ep(9, "江底的铁箱", "退潮后江滩露出沉船残骸，青禾与陆则明连夜打捞，捞起一只锈死的铁箱，箱盖上刻着父亲的名字。赵四海的人也在暗处盯着。", "刻着父亲名字的铁箱", "铁箱里装的是证据还是祸根？", 93),
  ep(10, "开箱之夜", "铁箱打开，里面是当年的渡口承包契约与一封父亲的亲笔信：老宅地契早已过户给青禾，赵四海的欠条是伪造的。青禾决定当众对质。", "伪造的欠条", "对质那天，赵四海会狗急跳墙吗？", 95),
  ep(11, "渡口对质", "全镇人围在渡口，青禾亮出契约与亲笔信，老周站出来作证三年前船沉真相。赵四海恼羞成怒，掀翻油灯，火势逼向船篷。", "油灯掀翻渡口", "火里的人，能不能都走出来？", 98),
  ep(12, "天亮开船", "火被江水扑灭，赵四海被带走，老周的手烧伤却笑着说值。青禾把那封没寄出的信亲手递给陆则明：“这次，不用寄了。”渡船在晨光里离岸。", "亲手递出的信", "下一程，他们要去哪里？", 86),
];

/** 《长安夜行人》12 集手写梗概（悬疑，裴行之×沈砚×老刘） */
export const CHANGAN_EPISODES: EpisodeContent[] = [
  ep(1, "铜更牌", "更夫老刘在长安夜街敲到三更，巷口倒着个穿官靴的死人，手里攥着半块铜更牌。裴行之奉命夜查，牌子上的刻痕与他父亲当年的案子一模一样。", "死人手里的铜更牌", "半块牌子的另一半在谁手里？", 80),
  ep(2, "夜街无灯", "案发巷子整夜无灯，巡夜的武侯却说灯是被人提前掐灭的。沈砚验尸发现死者指甲里有朱砂——他死前去过一家印坊。", "被掐灭的街灯", "印坊里印的是什么见不得光的东西？", 72),
  ep(3, "印坊夜访", "裴行之夜访印坊，掌柜连夜烧了半筐纸灰。沈砚从灰里拼出“夜行”二字，老刘却说长安城里，夜里走动的人都有自己的规矩。", "纸灰里的“夜行”", "夜行人到底是个组织还是个传说？", 78),
  ep(4, "老刘的规矩", "老刘带裴行之走了一遍夜街：哪条巷子三更后不能进、哪口井边不能停。走到城西废井边，老刘忽然闭嘴——井台上放着一盏刚熄的灯。", "废井边的熄灯", "刚才是谁站在井边？", 84),
  ep(5, "沈砚的旧伤", "沈砚验出死者是被细线勒死的，手法与十年前一桩悬案相同。她手腕上的旧伤疤，正是那桩案子留下的。裴行之第一次听她说起过去。", "细线勒痕", "十年前的凶手，为何在今夜重现？", 86),
  ep(6, "半块牌子", "黑市有人兜售另一半铜更牌，裴行之设局夜捕，抓到的却是个替人跑腿的哑巴少年。少年怀里揣着一张画：画的是裴行之父亲的脸。", "少年怀里的画像", "谁在收集裴家人的脸？", 90),
  ep(7, "夜行人的名单", "印坊掌柜供出夜行人是一群替权贵夜里办事的人，名单刻在铜更牌背面。两半牌子拼合，第一个名字就是当朝侍郎。", "铜牌背面的名单", "名单上的人，会先下手为强吗？", 92),
  ep(8, "侍郎夜宴", "侍郎设宴请裴行之“叙旧”，席间明着拉拢、暗着威胁。沈砚扮作乐伎混入后堂，在书房暗格里摸到一本夜账。", "书房暗格的夜账", "夜账里记的银子流向了哪里？", 88),
  ep(9, "老刘失踪", "老刘敲完二更便没了踪影，只在巷口留下他的梆子。裴行之沿着夜街一盏灯一盏灯找过去，发现每盏灯下都刻着一个数字。", "灯下的数字", "数字连起来指向城里哪个地方？", 94),
  ep(10, "井底密室", "数字指向城西废井，井下竟是夜行人的密室，老刘被绑在里面。墙上挂满铜更牌，每一块对应一个被“处理”掉的人。", "井底的铜牌墙", "裴行之父亲的名字为何也在墙上？", 96),
  ep(11, "三更对质", "裴行之带着夜账与铜牌在三更时分闯入侍郎府，当着满堂宾客念出名单。沈砚以十年前的勒痕作证，凶手正是侍郎的贴身管家。", "三更闯府念名单", "侍郎会认账，还是会灭口？", 98),
  ep(12, "天亮收更", "侍郎落网，夜行人名单公之于众。老刘敲完最后一遍更，把铜更牌挂回巷口：“夜里走路的人，心里得有盏灯。”裴行之与沈砚在晨光里走出夜街。", "挂回巷口的铜更牌", "长安的夜，从此太平了吗？", 84),
];

const GENRE_FLAVOR: { match: RegExp; place: string; token: string; rival: string; turn: string }[] = [
  { match: /悬疑|推理|犯罪|惊悚|谍战/, place: "旧巷", token: "一枚刻着暗记的铜牌", rival: "藏在暗处的人", turn: "线索指向最不该怀疑的人" },
  { match: /年代|情感|爱情|言情/, place: "渡口", token: "一封没寄出的信", rival: "当年逼他们分开的人", turn: "误会解开一半，心结又深一层" },
  { match: /古装|武侠|仙侠|历史|宫廷/, place: "江湖驿站", token: "一枚失传的玉令", rival: "庙堂里下棋的人", turn: "盟友的真实身份被揭开" },
  { match: /科幻|末世|未来|机甲/, place: "废弃信号站", token: "一段加密的求救信号", rival: "掌控资源的势力", turn: "信号的来源出乎所有人意料" },
  { match: /都市|职场|商战|逆袭/, place: "写字楼天台", token: "一份被调包的合同", rival: "抢走她一切的对手", turn: "翻盘的底牌原来早就埋下" },
  { match: /喜剧|甜宠|青春|校园/, place: "街角小店", token: "一张写错名字的点单", rival: "总爱拆台的损友", turn: "乌龙闹大，心动也藏不住了" },
  { match: /家庭|伦理|乡村|生活/, place: "老宅院子", token: "一本记满人情的旧账", rival: "多年不来往的亲戚", turn: "旧账翻开，亲情重新称重" },
];

const PHASES: { until: number; title: string; beat: string; hook: string; suspense: string; intensity: number }[] = [
  { until: 0.08, title: "开场", beat: "在{place}撞见改变命运的一幕，{token}落到主角手里，所有人都装作没看见。", hook: "改变命运的一幕", suspense: "{token}为什么偏偏落在主角手里？", intensity: 74 },
  { until: 0.25, title: "起疑", beat: "主角顺着{token}追查，越查越发现{rival}早就在布局，身边人开始欲言又止。", hook: "身边人的欲言又止", suspense: "谁在替{rival}盯着主角？", intensity: 68 },
  { until: 0.45, title: "升级", beat: "冲突摆上台面，主角被迫在{place}当众表态，{turn}，局势瞬间反转。", hook: "当众表态", suspense: "表态之后，谁会第一个倒戈？", intensity: 82 },
  { until: 0.62, title: "低谷", beat: "主角失去最重要的依仗，{rival}步步紧逼。深夜独坐{place}，主角把{token}翻来覆去看，终于看懂了暗记。", hook: "看懂暗记", suspense: "暗记指向的真相，主角敢不敢说出口？", intensity: 78 },
  { until: 0.82, title: "反击", beat: "主角设局反击，用{token}引{rival}现身，{turn}，盟友与对手的位置彻底对调。", hook: "设局引蛇出洞", suspense: "局中局里，谁才是最后的猎人？", intensity: 92 },
  { until: 0.97, title: "决战前夜", beat: "决战前夜，主角与最重要的人在{place}说清了所有心结，把后事一一交代。{rival}也在暗处磨刀。", hook: "决战前夜的交代", suspense: "明天走进{place}的人，还能走出来吗？", intensity: 95 },
  { until: 1.01, title: "收束", beat: "尘埃落定，{token}被郑重收起。主角站在{place}看着天亮，过去的账一笔笔算清，新的路在脚下展开。", hook: "天亮之后", suspense: "新的路上，又会遇见谁？", intensity: 84 },
];

const NAME_POOLS: { match: RegExp; leads: Lead[]; scene: string; prop: string }[] = [
  { match: /悬疑|推理|犯罪|惊悚|谍战/, scene: "夜巷现场", prop: "关键证物",
    leads: [
      { name: "陆沉舟", role: "男主", profile: "32岁，刑警，眼神沉静，左手虎口有旧疤" },
      { name: "苏晚晴", role: "女主", profile: "28岁，法医，冷静利落，随身带一支旧钢笔" },
      { name: "老韩", role: "配角", profile: "58岁，片区民警，记性极好，街坊都信他" }] },
  { match: /古装|武侠|仙侠|历史|宫廷/, scene: "江湖驿站", prop: "失传玉令",
    leads: [
      { name: "谢长安", role: "男主", profile: "27岁，青衫长剑，眉目疏朗，笑起来有梨涡" },
      { name: "沈照雪", role: "女主", profile: "24岁，白衣束发，医术高明，腰间挂一枚铜铃" },
      { name: "胡掌柜", role: "配角", profile: "50岁，驿站掌柜，消息灵通，算盘打得震天响" }] },
  { match: /科幻|末世|未来|机甲/, scene: "废弃信号站", prop: "加密信号盘",
    leads: [
      { name: "林澈", role: "男主", profile: "30岁，工程师，短发胡茬，左臂是机械义肢" },
      { name: "顾星遥", role: "女主", profile: "26岁，领航员，眼神明亮，颈侧有星图纹身" },
      { name: "老乔", role: "配角", profile: "61岁，守站人，沉默寡言，养了一只机械猫" }] },
  { match: /都市|职场|商战|逆袭/, scene: "写字楼天台", prop: "被调包的合同",
    leads: [
      { name: "江晚棠", role: "女主", profile: "29岁，干练短发，西装笔挺，笑意不达眼底" },
      { name: "傅时聿", role: "男主", profile: "33岁，金丝眼镜，话少精准，袖扣永远扣齐" },
      { name: "阿 May", role: "配角", profile: "35岁，助理，八面玲珑，消息比邮件快" }] },
  { match: /喜剧|甜宠|青春|校园/, scene: "街角小店", prop: "写错名字的点单",
    leads: [
      { name: "唐小满", role: "女主", profile: "23岁，丸子头，笑起来眼睛弯弯，围裙口袋塞满糖" },
      { name: "周既白", role: "男主", profile: "25岁，白衬衫，毒舌但心软，耳尖容易红" },
      { name: "大刘", role: "配角", profile: "40岁，店长，嗓门大心肠软，爱撮合人" }] },
];

const DEFAULT_LEADS: Lead[] = [
  { name: "沈青禾", role: "女主", profile: "26岁，眉心小痣，目光沉静，衣着素净利落" },
  { name: "陆则明", role: "男主", profile: "30岁，身形挺拔，左手有旧伤疤，话少而稳" },
  { name: "老周", role: "配角", profile: "60岁，饱经风霜，笑起来皱纹舒展，记性极好" },
];

export function leadsForGenre(genre: string): { leads: Lead[]; scene: string; prop: string } {
  const hit = NAME_POOLS.find((p) => p.match.test(genre ?? ""));
  if (hit) return { leads: hit.leads, scene: hit.scene, prop: hit.prop };
  return { leads: DEFAULT_LEADS, scene: "故事主场景", prop: "关键道具" };
}

function fill(tpl: string, f: { place: string; token: string; rival: string; turn: string }): string {
  return tpl.replaceAll("{place}", f.place).replaceAll("{token}", f.token)
    .replaceAll("{rival}", f.rival).replaceAll("{turn}", f.turn);
}

/**
 * 分集内容生成器：按全剧弧线分段生成具体标题/梗概/钩子/悬念/爽点强度。
 * 传入手写 contents 时优先用手写，超出部分用生成器续写（不出现占位文案）。
 */
export function generateEpisodeContents(input: {
  title: string; genre: string; episodes: number; leads?: Lead[];
  handwritten?: EpisodeContent[]; novelText?: string;
}): EpisodeContent[] {
  const total = Math.max(1, Math.floor(input.episodes) || 1);
  const flavor = GENRE_FLAVOR.find((g) => g.match.test(input.genre ?? ""))
    ?? { place: "故事发生地", token: "一件关键信物", rival: "暗处的对手", turn: "局势陡然反转" };
  const leads = input.leads ?? leadsForGenre(input.genre).leads;
  const hero = leads[0]?.name ?? "主角";
  const second = leads[1]?.name ?? "搭档";
  const excerpt = (input.novelText ?? "").replace(/\s+/g, "").slice(0, 42);
  const out: EpisodeContent[] = [];
  for (let i = 1; i <= total; i++) {
    const hand = input.handwritten?.find((c) => c.index === i);
    if (hand) { out.push(hand); continue; }
    const phase = PHASES.find((p) => i / total <= p.until) ?? PHASES[PHASES.length - 1];
    const variant = hashText(`${input.title}-${i}`) % 3;
    const synopsis = fill(phase.beat, flavor)
      .replaceAll("主角", hero)
      + (variant === 0 ? `${second}在关键时刻站到了${hero}这边。`
        : variant === 1 ? `${second}的一句提醒，让${hero}改了主意。`
        : `这一集的最后一幕，${hero}与${second}隔着${flavor.place}对视，谁都没先开口。`)
      + (i === 1 && excerpt ? `开篇取材于原文：“${excerpt}…”` : "");
    out.push(ep(
      i,
      `第${i}集 · ${phase.title}${variant === 1 ? "（上）" : variant === 2 ? "（下）" : ""}`,
      synopsis,
      fill(phase.hook, flavor),
      fill(phase.suspense, flavor),
      Math.min(99, phase.intensity + (hashText(`${input.title}#${i}`) % 7) - 3),
    ));
  }
  return out;
}

/* ---------------- 五件套与项目骨架 ---------------- */

export interface SkeletonInput {
  title: string; genre: string; episodes: number; episodeSeconds: number;
  aspect: string; budget: number; novelText?: string; style?: string;
  leads?: Lead[]; sceneName?: string; propName?: string;
  handwritten?: EpisodeContent[]; adaptation?: string; demoCase?: string;
  scriptBeats?: { kind: string; text: string; speaker?: string }[];
  sceneAnchors?: string[]; id?: string; segFrames?: string[];
  /** 第 2 集起的初始状态（种子演示集为 empty=梗概已备未开工，新建项目为 skeleton） */
  restEpisodeStatus?: Episode["status"];
}

export function buildOutlineData(input: SkeletonInput, contents: EpisodeContent[], leads: Lead[], sceneName: string, propName: string) {
  const name = stripTitle(input.title);
  return {
    adaptation: input.adaptation
      ?? `《${name}》按${input.genre || "短剧"}节奏改编：保留原著主线与标志性场景，每集 ${input.episodeSeconds} 秒冷开场兑现钩子、结尾留悬念；支线人物合并到 ${leads.map((l) => l.name).join("、")} 三人身上，爽点间隔不超过 3 集。`,
    characters: leads.map((l) => l.name),
    characterCards: leads.map((l, i) => ({
      ...l,
      arc: i === 0 ? "从被动卷入到主动设局，最后一集亲手收束全剧悬念"
        : i === 1 ? "从旁观试探到并肩作战，情感线与主线在中段交汇"
        : "掌握关键旧事，中段揭晓身份，为终局提供决定性证词",
    })),
    hooks: contents.slice(0, 12).map((c) => `第${c.index}集：${c.hook}`),
    hookCurve: contents.map((c) => ({ episode: c.index, intensity: c.intensity, label: c.hook })),
    episodeSynopsis: contents[0]?.synopsis ?? "",
    episodeContents: contents,
    assetList: [
      `角色 ${leads.length}：${leads.map((l) => l.name).join("、")}`,
      `场景 1：${sceneName}`,
      `道具 1：${propName}`,
    ],
    assetCards: [
      ...leads.map((l) => ({ kind: "角色", name: l.name, detail: l.profile })),
      { kind: "场景", name: sceneName, detail: "空景锚点图 + 一致性物件清单已登记" },
      { kind: "道具", name: propName, detail: "白底图 + 变体状态已登记" },
    ],
    hook: contents[0]?.hook ?? "",
    suspense: contents[0]?.suspense ?? "",
    logline: loglineFor(input.title, input.genre),
    ...(input.demoCase ? { demoCase: input.demoCase } : {}),
  };
}

const LANE_BY_TYPE: Record<NodeType, LaneId> = {
  source: "adapt", outline: "adapt", character: "assets", scene: "assets", prop: "assets",
  script: "script", staging: "staging", segment: "storyboard", image: "storyboard",
  video: "film", voice: "film", editor: "film", qc: "film", text: "adapt", group: "adapt",
};

export const DEFAULT_PROVIDERS: ProviderConfig[] = [
  { id: "seedance", name: "Seedance（火山方舟 BYOK）", channel: "volcengine-ark", group: "video", apiKey: "", purposes: ["video"], script: "builtin:seedance", enabled: false },
  { id: "minimax-h3", name: "MiniMax H3（BYOK）", channel: "minimax", group: "video", apiKey: "", purposes: ["video"], script: "builtin:minimax-h3", enabled: false },
  { id: "tts", name: "TTS 配音（BYOK）", channel: "custom", group: "voice", apiKey: "", purposes: ["voice"], script: "builtin:tts", enabled: false },
];

/**
 * 新建项目骨架（模板初稿，明说）：五件套 + 角色/场景/道具 + 剧本节拍 + 站位 +
 * 3 段分镜与对应 3 个视频节点 + 配音/剪辑/QC，集列表带真实梗概。
 * 结构与质量门/报价口径对齐：报价按分镜段+配音计，视频节点随分镜段生成同步完成。
 */
export function buildSkeletonProject(input: SkeletonInput): Project {
  const genre = input.genre || "都市情感";
  const fallback = leadsForGenre(genre);
  const leads = input.leads ?? fallback.leads;
  const sceneName = input.sceneName ?? fallback.scene;
  const propName = input.propName ?? fallback.prop;
  const contents = generateEpisodeContents({
    title: input.title, genre, episodes: input.episodes, leads,
    handwritten: input.handwritten, novelText: input.novelText,
  });
  const novelText = input.novelText?.trim()
    || `（模板初稿：尚未粘贴小说原文，已按《${stripTitle(input.title)}》题材生成五件套与分集梗概，粘贴原文后可重新导入覆盖；配置文本供应商后可真实拆解。）`;
  const chapters = (novelText.match(/第[0-9一二三四五六七八九十百千]+章/g) ?? []).length;

  let seq = 0;
  const mk = (type: NodeType, title: string, data: Record<string, unknown> = {},
    status: CanvasNode["status"] = "completed"): CanvasNode => ({
    id: `${type}-${++seq}`, type, title, lane: LANE_BY_TYPE[type],
    position: { x: 0, y: 0 }, status, data,
    takes: [], activeTakeIndex: -1, lastCost: 0, gateResults: [], revision: 1,
  });
  const edge = (source: string, target: string, role: CanvasEdge["role"],
    payload?: Record<string, unknown>): CanvasEdge =>
    ({ id: `e-${source}-${target}-${role}`, source, target, role, payload });

  const source = mk("source", `小说《${stripTitle(input.title)}》原文`,
    { chapters, chars: novelText.length });
  const outline = mk("outline", "大纲五件套 · 全剧企划",
    buildOutlineData(input, contents, leads, sceneName, propName));
  const charNodes = leads.map((l, i) => mk("character", `${l.name}（${l.role}）`, {
    profile: l.profile, role: l.role, anchorVersion: 2,
    appearance: l.appearance ?? l.profile,
    costume: l.costume ?? "按企划案服装设定，生成锚点图时锁定",
    personality: l.personality ?? "按企划案人物表，台词与表演以此为准",
    voiceDesc: l.voiceDesc ?? (i === 0 ? "青年声线，清晰平稳" : "自然声线，与角色年龄相符"),
    costumeVariants: 3,
    anchor: "正面全身锚点图 v2",
    views: ["正面全身", "正脸大头照", "90°侧面", "背面"],
    voicePrompt: l.voicePrompt ?? (i === 0 ? "lead voice, calm and clear" : "supporting voice, natural"),
    consistencyLock: true,
  }));
  const scene = mk("scene", sceneName, {
    anchors: input.sceneAnchors ?? ["标志性门头", "地面纹理", "固定光源", "背景轮廓"],
    lightingVariants: ["日景", "夜景"], emptyShot: "空景图 v1（无人，待真实生图）",
  });
  const prop = mk("prop", propName, {
    variants: ["完好", "特写"], scalePhrase: "palm-sized object", whiteBg: "白底图 v1（无手，待真实生图）",
  });
  const beats = input.scriptBeats ?? [
    { kind: "action", text: `${leads[0].name}走进${sceneName}，目光落在${propName}上` },
    { kind: "dialogue", speaker: leads[0].name, text: "这件事，今晚必须有个结果。" },
    { kind: "dialogue", speaker: leads[2]?.name ?? leads[1].name, text: "你可想清楚了，这一步迈出去就回不了头。" },
    { kind: "action", text: `${leads[1].name}从暗处走出，两人对视，空气凝住` },
    { kind: "dialogue", speaker: leads[1].name, text: "我等这一天，等了很久了。" },
    { kind: "vo", speaker: leads[0].name, text: contents[0]?.suspense ?? "而真正的答案，还藏在后面。" },
  ];
  const script = mk("script", "第1集剧本 · 场1", {
    beats, hookBeat: 0, suspenseBeat: beats.length - 1, targetSeconds: input.episodeSeconds,
  });
  const staging = mk("staging", "场1 开场站位", {
    recognized: [sceneName, propName, "固定光源", "出入口"],
    placements: leads.map((l, i) => ({
      who: l.name, where: i === 0 ? "画面左侧偏前" : i === 1 ? "画面右侧后进场" : "背景纵深处",
      pose: i === 2 ? "坐姿" : "站立",
    })),
    blockingSentence: `${leads[0].name}立于画面左侧偏前，${leads[1].name}开场不在画面内、后从右侧走出，${leads[2]?.name ?? "配角"}在背景纵深处。`,
  });
  const segFrames = input.segFrames ?? [
    `${leads[0].name}走进${sceneName}，${propName}在光里一闪`,
    `${leads[2]?.name ?? leads[1].name}开口提醒，${leads[1].name}从暗处走出`,
    `两人对视，${propName}特写收尾悬念`,
  ];
  const segments = [12, 15, 13].map((dur, i) => mk("segment", `分镜段 ${i + 1}（${dur}s）`, {
    duration: dur, sceneIndex: 0, beatRange: [i * 2, i * 2 + 1],
    shots: (dur === 15 ? [5, 5, 5] : dur === 13 ? [4, 4, 5] : [4, 4, 4]).map((d, j) => ({
      duration: d, frame: j === 0 ? segFrames[i] : `${segFrames[i]}（切${j + 1}）`,
      composition: {
        shotSize: j === 0 ? "中景" : "近景", angle: "平视",
        movement: j === 0 ? "缓推" : "固定", lighting: "主光源暖金",
        subject: leads[0].name, background: sceneName,
      },
    })),
    soundscape: "环境声铺底，关键物件轻响", music: "低弦乐铺底",
  }, "idle"));
  const videos = segments.map((s, i) => mk("video", `视频 ${i + 1} · 对应分镜段 ${i + 1}`, {
    duration: s.data.duration, segmentId: s.id, aspect: input.aspect,
    prompt: segFrames[i],
  }, "idle"));
  const voice = mk("voice", "配音 · 第1集台词", {
    lines: beats.filter((b) => b.kind !== "action")
      .map((b) => ({ speaker: b.speaker ?? leads[0].name, text: b.text })),
  }, "idle");
  const editor = mk("editor", "剪辑 · 多轨时间线", {
    tracks: ["视频轨", "配音轨", "BGM轨", "音效轨", "字幕轨"],
    aspect: input.aspect, resolution: "720p",
  }, "idle");
  const qc = mk("qc", "成片 QC 与导出", {
    checks: ["一致性抽帧比对", "站位核对", "台词逐字/字幕对齐", "时长/分辨率/音量/黑帧"],
  }, "idle");

  const nodes = [source, outline, ...charNodes, scene, prop, script, staging,
    ...segments, ...videos, voice, editor, qc];
  const positions = layoutStageNodes(nodes);
  for (const n of nodes) n.position = positions[n.id];

  const edges: CanvasEdge[] = [
    edge(source.id, outline.id, "structure"),
    ...charNodes.map((c) => edge(outline.id, c.id, "structure")),
    edge(outline.id, scene.id, "structure"), edge(outline.id, prop.id, "structure"),
    edge(outline.id, script.id, "structure"),
    edge(script.id, staging.id, "structure"), edge(scene.id, staging.id, "scene-ref"),
    ...segments.flatMap((s, i) => [
      edge(script.id, s.id, "beat-claim", { sceneIndex: 0, beatStart: i * 2, beatEnd: i * 2 + 1 }),
      edge(charNodes[0].id, s.id, "character-ref", { view: "全身", anchorVersion: 2 }),
      edge(scene.id, s.id, "scene-ref", { lighting: "夜景" }),
      edge(s.id, videos[i].id, "upstream"),
      edge(videos[i].id, editor.id, "upstream"),
    ]),
    edge(charNodes[1].id, segments[1].id, "character-ref", { view: "全身", anchorVersion: 2 }),
    edge(charNodes[1].id, segments[2].id, "character-ref", { view: "大头照", anchorVersion: 2 }),
    edge(prop.id, segments[2].id, "prop-ref", { variant: "完好" }),
    edge(staging.id, segments[0].id, "blocking"),
    edge(script.id, voice.id, "structure"),
    ...charNodes.slice(0, 2).map((c) => edge(c.id, voice.id, "voice")),
    edge(voice.id, editor.id, "upstream"),
    edge(editor.id, qc.id, "upstream"),
  ];

  const sharedIds = [outline.id, ...charNodes.map((c) => c.id), scene.id, prop.id];
  const episodes: Episode[] = contents.map((c) => ({
    id: `ep${c.index}`, index: c.index, title: c.title,
    status: c.index === 1 ? "in-progress" : (input.restEpisodeStatus ?? "skeleton"),
    synopsis: c.synopsis, hook: c.hook, suspense: c.suspense,
    nodeIds: c.index === 1 ? nodes.map((n) => n.id) : sharedIds,
  }));

  return withDefaultSourceTags({
    id: input.id ?? uid("project"),
    title: `《${stripTitle(input.title)}》`,
    meta: {
      genre, episodes: input.episodes, episodeSeconds: input.episodeSeconds,
      aspect: input.aspect, style: input.style ?? "写实电影感", budget: input.budget,
    },
    novel: { text: novelText, chapters },
    episodes, nodes, edges,
    confirmGates: [
      { id: "skeleton", label: "骨架拍板", approved: false },
      { id: "anchor", label: "锚点确认", approved: false },
      { id: "quote", label: "报价批准", approved: false },
      { id: "final-review", label: "成片复核", approved: false },
    ],
    quotes: [], ledger: [],
    providers: structuredClone(DEFAULT_PROVIDERS),
    revision: 1,
  });
}

/* ---------------- 演示案例《长安夜行人》 ---------------- */

export const CHANGAN_NOVEL_EXCERPT =
  "第一章 铜更牌\n三更的梆子敲过第二遍，长安夜街的灯一盏盏熄下去。老刘提着灯笼拐进西市后巷，脚下一绊——一个人直挺挺躺在青石板上，官靴还沾着新泥，手里死死攥着半块铜更牌。老刘的梆子停在半空。他敲了四十年更，知道夜里走动的人都有规矩，也知道这半块牌子，不该出现在死人手里。\n裴行之赶到时，沈砚已经蹲在尸体边。她抬头说：“勒死的，细线。裴大人，这手法，十年前我见过。”";

export function changanDemoProject(id?: string): Project {
  return buildSkeletonProject({
    id,
    title: "长安夜行人", genre: "古装悬疑", episodes: 12, episodeSeconds: 90,
    aspect: "9:16", budget: 80, novelText: CHANGAN_NOVEL_EXCERPT,
    style: "唐风夜色写实", demoCase: "changan-night-walker",
    restEpisodeStatus: "empty",
    leads: [
      { name: "裴行之", role: "男主", profile: "29岁，大理寺评事，玄色圆领袍，眉目冷峻，腰悬铜鱼袋", appearance: "29 岁男子，眉目冷峻，鼻梁挺直，左眉尾一道浅疤（一致性识别点），束发戴幞头", costume: "玄色圆领袍，革带悬铜鱼袋；黑色官靴；随身大理寺腰牌", personality: "冷静缜密，话少而准，查案时不留情面", voiceDesc: "青年男声，低沉冷静，语速平稳", voicePrompt: "young man, calm and authoritative Tang dynasty official" },
      { name: "沈砚", role: "女主", profile: "26岁，女仵作，青布束袖，手腕有旧伤疤，验尸时话极少", appearance: "26 岁女子，清瘦利落，右手腕一道旧伤疤（一致性识别点），长发束成高髻", costume: "青布束袖短衫，深色长裙；随身验尸银针包", personality: "话极少，观察入微，对死者比对活人温柔", voiceDesc: "青年女声，清冷克制，语速偏慢", voicePrompt: "young woman, cool and restrained forensic examiner" },
      { name: "老刘", role: "配角", profile: "63岁，更夫，敲了四十年更，长安夜街每条巷子都记在心里", appearance: "63 岁老更夫，背微驼，花白胡须，左耳缺一小块（一致性识别点）", costume: "粗布短褐，腰挂铜锣与梆子；手提纸灯笼", personality: "嘴碎心细，夜街规矩倒背如流，关键时刻敢担事", voiceDesc: "老年男声，沙哑带关中口音", voicePrompt: "elderly night watchman, husky voice with Shaanxi accent" },
    ],
    sceneName: "长安夜街", propName: "铜更牌",
    sceneAnchors: ["西市牌楼", "青石板巷", "更楼灯火", "坊墙转角"],
    handwritten: CHANGAN_EPISODES,
    adaptation: "《长安夜行人》按古装悬疑改编：12 集一案到底，铜更牌贯穿全剧；每集三更开场、悬念收尾，裴行之查案线与沈砚旧伤线双线并行，老刘的夜街规矩是破局钥匙。演示案例生成走已配置的真实供应商，未配置时明确报错引导配置。",
    scriptBeats: [
      { kind: "action", text: "三更梆子响，老刘提灯拐进西市后巷，脚下绊到一具尸体" },
      { kind: "dialogue", speaker: "老刘", text: "这牌子……不该在死人手里。" },
      { kind: "dialogue", speaker: "裴行之", text: "封巷。今夜进出夜街的人，一个都不能少。" },
      { kind: "action", text: "沈砚蹲下验尸，指尖停在死者颈侧的细痕上" },
      { kind: "dialogue", speaker: "沈砚", text: "细线勒死的。这手法，十年前我见过。" },
      { kind: "vo", speaker: "裴行之", text: "半块铜更牌，另一半在谁手里？" },
    ],
    segFrames: [
      "三更夜街，老刘提灯拐进西市后巷，灯笼光扫过青石板上的尸体",
      "裴行之封巷，沈砚蹲下验尸，指尖停在死者颈侧细痕",
      "半块铜更牌特写，裴行之与沈砚隔着尸体对视",
    ],
  });
}

/* ---------------- 进度与费用 ---------------- */

export function spentOf(p: Pick<Project, "ledger">): number {
  return +p.ledger.filter((l) => l.kind === "charge")
    .reduce((s, l) => s + l.amount, 0).toFixed(2);
}

export function projectProgress(p: Project): {
  totalEpisodes: number; doneEpisodes: number; percent: number; spent: number; budget: number;
} {
  const total = p.meta.episodes || p.episodes?.length || 1;
  const done = (p.episodes ?? []).filter((e) => e.status === "completed").length;
  const nodeDone = p.nodes.filter((n) => n.status === "completed").length;
  const nodePct = p.nodes.length ? nodeDone / p.nodes.length : 0;
  const percent = Math.round(Math.min(100, Math.max(done / total, nodePct * 0.6 + (done / total) * 0.4) * 100));
  return { totalEpisodes: total, doneEpisodes: done, percent, spent: spentOf(p), budget: p.meta.budget };
}

/* ---------------- 演示引导 8 步 ---------------- */

export interface GuideStep { id: string; title: string; desc: string; action: string }
export const GUIDE_STEPS: GuideStep[] = [
  { id: "create", title: "立项", desc: "演示项目《长安夜行人》已创建：12 集、小说节选、五件套与主角裴行之/沈砚/老刘、长安夜街、铜更牌都已就位。先看分集页的推广横幅与每集梗概。", action: "看分集页" },
  { id: "skeleton", title: "拍板骨架", desc: "打开大纲五件套企划案：改编说明、人物表、爽点节奏曲线、分集梗概、资产清单。确认无误后勾上「骨架拍板」确认门。", action: "看五件套并拍板" },
  { id: "anchor", title: "定锚点", desc: "进画布看角色列：裴行之/沈砚/老刘的完整三视图与锚点版本。锚点定版后勾上「锚点确认」，下游生成都引用它保一致性。", action: "看角色锚点并确认" },
  { id: "gates", title: "剧本分镜质量门", desc: "跑一遍质量门：五件套齐全、节拍认领全覆盖、段时长与切时长硬门、资产缺图清单。全部通过才允许报价。", action: "跑质量门" },
  { id: "quote", title: "报价批准", desc: "出报价单：3 段视频 + 配音逐项列明单价与小计，对照预算。批准前不花一分钱；批准后按用途路由的真实供应商生成并真实计费，未配置会明确报错。", action: "出报价单" },
  { id: "generate", title: "生成", desc: "批准报价后按用途路由真实生成：分镜段逐段生成 take，对应视频节点同步完成，费用逐笔入账。未配置视频/配音供应商时停在此步并引导配置。重复批准同一报价不会二次扣费。", action: "批准并真实生成" },
  { id: "qc", title: "剪辑 QC", desc: "素材齐后跑剪辑与 QC 节点：多轨时间线合成、一致性抽帧、字幕对齐、黑帧检查；剪辑素材未齐时只给合成计划，不假装成片。", action: "跑剪辑与 QC" },
  { id: "export", title: "成片导出", desc: "导出项目包 JSON 与字幕 SRT，勾上「成片复核」确认门，第 1 集标记完成。至此一条完整流水线走通。", action: "导出并完成" },
];

/* ---------------- 企划案（Series Bible）纯函数 ---------------- */

export type PitchSectionId = "adaptation" | "characters" | "hooks" | "episodes" | "assets";
export interface PitchSection {
  id: PitchSectionId; no: string; label: string; decides: string; scope: string;
}
export const PITCH_SECTIONS: PitchSection[] = [
  { id: "adaptation", no: "01", label: "改编说明", decides: "决定这部剧为什么这么改、主线留什么支线砍什么", scope: "outline.adaptation" },
  { id: "characters", no: "02", label: "人物表", decides: "决定谁撑得起这部剧，锚点与音色从这里长", scope: "outline.characters" },
  { id: "hooks", no: "03", label: "爽点表", decides: "决定观众为什么追，爽点间隔与爆点集排布", scope: "outline.shuangdian" },
  { id: "episodes", no: "04", label: "分集梗概", decides: "决定每一集凭什么被点开，钩子与悬念落点", scope: "outline.episodeSynopsis" },
  { id: "assets", no: "05", label: "资产清单", decides: "决定要花多少钱锁哪些资产保一致性", scope: "outline.assetList" },
];

export interface SellingPoint { title: string; body: string }
/** 卖点三卡：题材红利 / 爽点机制 / 视觉风格，按题材生成（模板初稿口径） */
export function sellingPoints(input: {
  title: string; genre: string; episodes: number; episodeSeconds: number; style?: string;
  contents?: EpisodeContent[];
}): SellingPoint[] {
  const g = input.genre || "短剧";
  const peaks = (input.contents ?? []).filter((c) => c.intensity >= 90).length;
  const avg = input.contents?.length
    ? Math.round(input.contents.reduce((s, c) => s + c.intensity, 0) / input.contents.length) : 0;
  return [
    { title: "题材红利", body: `${g}是当前短剧投放的主力赛道，《${stripTitle(input.title)}》用强钩子冷开场切入，${input.episodes} 集体量适合整季追更与切片分发。` },
    { title: "爽点机制", body: avg
      ? `全剧平均爽点强度 ${avg}，≥90 的爆点集 ${peaks} 集，间隔压在 3 集以内，每集结尾留悬念逼点下一集。`
      : `每集冷开场兑现钩子、结尾留悬念，爽点间隔压在 3 集以内。` },
    { title: "视觉风格", body: `${input.style || "写实电影感"}，角色锚点三视图锁定一致性，资产跨集复用，单集 ${input.episodeSeconds} 秒竖屏节奏。` },
  ];
}

export interface RelationEdge { from: string; to: string; label: string }
/** 人物关系：主角为中心，配角按定位生成关系标签 */
export function relationshipEdges(leads: Lead[]): RelationEdge[] {
  if (leads.length < 2) return [];
  const hero = leads[0];
  const labels = ["情感主线 · 并肩", "掌握旧事 · 关键证人", "对手 · 步步紧逼", "盟友 · 暗中相助"];
  return leads.slice(1).map((l, i) => ({
    from: hero.name, to: l.name,
    label: /反派|对手|债主/.test(l.role) ? "对手 · 步步紧逼" : labels[Math.min(i, labels.length - 1)],
  }));
}

export interface AssetShare { kind: string; name: string; detail: string; share: number; estCost: number }
/** 资产成本占比：角色权重最高（锚点+三视图+音色），场景次之，道具最低；示意价估算 */
export function assetCostShares(
  cards: { kind: string; name: string; detail: string }[], budget: number,
): AssetShare[] {
  const weight = (k: string) => (k === "角色" ? 4 : k === "场景" ? 2.5 : 1.2);
  const total = cards.reduce((s, c) => s + weight(c.kind), 0) || 1;
  const assetBudget = Math.max(0, budget) * 0.35;
  return cards.map((c) => {
    const share = weight(c.kind) / total;
    return { ...c, share: Math.round(share * 100), estCost: +(assetBudget * share).toFixed(2) };
  }).sort((a, b) => b.share - a.share);
}

export interface PitchRisk { level: "warn" | "info"; title: string; body: string }
/** 风险前置：弱钩子集 / 高成本资产 / 高难度镜头 / 同质化 / 预算偏紧 */
export function pitchRisks(input: {
  contents: EpisodeContent[]; assetShares: AssetShare[]; episodes: number; budget: number;
}): PitchRisk[] {
  const risks: PitchRisk[] = [];
  const weak = input.contents.filter((c) => c.intensity < 70);
  if (weak.length) risks.push({
    level: "warn", title: `弱钩子集 ${weak.length} 集`,
    body: `第 ${weak.slice(0, 6).map((c) => c.index).join("、")}${weak.length > 6 ? "…" : ""} 集爽点强度低于 70，建议局部重生成钩子或与相邻集并集。`,
  });
  const pricey = input.assetShares.filter((a) => a.share >= 30);
  if (pricey.length) risks.push({
    level: "warn", title: "资产成本集中",
    body: `${pricey.map((a) => `${a.name}（约 ${a.share}%）`).join("、")} 占资产预算过高，锚点一旦返工全剧受影响，拍板前务必确认。`,
  });
  const hard = input.contents.filter((c) => /打斗|追逐|火|水|爆炸|多人|围|闯/.test(c.synopsis));
  if (hard.length) risks.push({
    level: "info", title: `高难度镜头约 ${hard.length} 集`,
    body: `第 ${hard.slice(0, 5).map((c) => c.index).join("、")} 集含打斗/火水/多人同框，生成返工率偏高，报价时预留重拍系数。`,
  });
  if (input.episodes >= 40) risks.push({
    level: "info", title: "同质化限额",
    body: `${input.episodes} 集长剧注意平台同质化限额：每集钩子与画面构成需拉开差异，避免公式化批量感。`,
  });
  const perEp = input.episodes ? input.budget / input.episodes : 0;
  if (perEp > 0 && perEp < 1) risks.push({
    level: "warn", title: "单集预算偏紧",
    body: `预算摊到每集约 ¥${perEp.toFixed(2)}，低于标准档单集成本，真实生成前需上调预算或降档位。`,
  });
  if (!risks.length) risks.push({ level: "info", title: "未见明显风险", body: "钩子强度、资产分布与预算均在健康区间，可进入拍板。" });
  return risks;
}

export interface BenchmarkRow { label: string; mine: string; reference: string; verdict: string }
/** 对标参照：同题材爆款常见区间（示意参照，非平台官方数据） */
export function benchmarkRows(input: {
  contents: EpisodeContent[]; episodes: number; episodeSeconds: number;
}): BenchmarkRow[] {
  const cs = input.contents;
  const avg = cs.length ? Math.round(cs.reduce((s, c) => s + c.intensity, 0) / cs.length) : 0;
  const peakIdx = cs.filter((c) => c.intensity >= 90).map((c) => c.index);
  const gaps: number[] = [];
  for (let i = 1; i < peakIdx.length; i++) gaps.push(peakIdx[i] - peakIdx[i - 1]);
  const avgGap = gaps.length ? (gaps.reduce((s, x) => s + x, 0) / gaps.length).toFixed(1) : "—";
  return [
    { label: "总集数", mine: `${input.episodes} 集`, reference: "60–100 集为主流", verdict: input.episodes >= 40 ? "在主流区间" : "偏短，适合精品短季" },
    { label: "单集时长", mine: `${input.episodeSeconds}s`, reference: "60–120s", verdict: input.episodeSeconds >= 60 && input.episodeSeconds <= 120 ? "在主流区间" : "偏离主流，确认投放规格" },
    { label: "平均爽点强度", mine: String(avg), reference: "75–85", verdict: avg >= 75 ? "达标" : "偏弱，先补钩子" },
    { label: "爆点集间隔", mine: gaps.length ? `平均 ${avgGap} 集` : "爆点不足", reference: "每 5–10 集一个大爆点", verdict: gaps.length && Number(avgGap) <= 10 ? "节奏健康" : "爆点排布待加密" },
  ];
}

export interface PitchImpact {
  staleNodes: { id: string; title: string; type: NodeType }[];
  affectedEpisodes: number[]; rerunEstimate: number;
}
/** 改动影响：已过期节点 + 受影响集 + 重跑成本预估（示意价：视频 ¥0.25/s、配音 ¥0.003/字） */
export function pitchImpact(p: Pick<Project, "nodes" | "episodes">): PitchImpact {
  const stale = p.nodes.filter((n) => n.status === "stale");
  const staleIds = new Set(stale.map((n) => n.id));
  const affected = (p.episodes ?? [])
    .filter((e) => e.status !== "completed" && e.nodeIds.some((id) => staleIds.has(id)))
    .map((e) => e.index);
  let est = 0;
  for (const n of stale) {
    if (n.type === "segment" || n.type === "video") est += Number(n.data.duration ?? 0) * 0.25;
    else if (n.type === "voice") {
      est += ((n.data.lines as { text: string }[]) ?? []).reduce((s, l) => s + l.text.length, 0) * 0.003;
    } else if (["character", "scene", "prop", "image"].includes(n.type)) est += 0.15 * 4;
  }
  return {
    staleNodes: stale.map((n) => ({ id: n.id, title: n.title, type: n.type })),
    affectedEpisodes: affected,
    rerunEstimate: +est.toFixed(2),
  };
}
