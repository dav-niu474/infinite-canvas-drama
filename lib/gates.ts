import type { CanvasNode, GateResult, Project } from "./types";
import { compileSegment } from "./compiler";
import { collectSourceTags, sourceTagsOf, unverifiedStatedTags } from "./source-tags";
import { normalizeStagingData, type StagingData } from "./staging";

/**
 * 质量门引擎：60 道门（大纲14/角色6/美术8/剧本10/站位8/分镜14），
 * 覆盖原 18 道子集的全部判定口径并保留旧 gateId。
 * 每门一条聚合判定：runGates 恰好返回 60 条，失败带 nodeId/field/fix 定位。
 * 规则是代码、带击穿用例（tests/gates60.test.ts）。
 */
export interface Beat { kind: string; text: string; speaker?: string }

export interface GateCatalogEntry {
  no: string;
  gateId: string;
  stage: string;
  name: string;
  fix: string;
}

const cat = (no: string, gateId: string, stage: string, name: string, fix: string): GateCatalogEntry =>
  ({ no, gateId, stage, name, fix });

export const GATE_CATALOG: GateCatalogEntry[] = [
  // ① 大纲 14
  cat("O01", "outline-five", "大纲", "五件套齐全", "补齐改编说明/人物表/爽点表/分集梗概/资产清单五件套，任一栏为空都不能拍板骨架"),
  cat("O02", "outline-lead-count", "大纲", "主角组1-5人", "主角组压到 1–5 人，多余的降为重要配角或合并人物"),
  cat("O03", "outline-support-count", "大纲", "重要配角≤10人", "重要配角超过 10 人就合并功能相近者，或降为功能性角色"),
  cat("O04", "outline-functional-count", "大纲", "功能性角色≤10人", "功能性角色超过 10 人就删减只出场一次的工具人"),
  cat("O05", "outline-main-scenes", "大纲", "主场景数不超上限", "主场景按集数封顶，超出的改到已有场景拍或降为一次性场景并写复用方案"),
  cat("O06", "outline-narrative-props", "大纲", "叙事道具≤8件", "叙事道具只留真正推动剧情的 ≤8 件，其余降为普通陈设"),
  cat("O07", "outline-oneoff-scenes", "大纲", "一次性场景规避", "一次性场景要么改到主场景拍，要么写明复用方案（reusePlan）再建资产"),
  cat("O08", "outline-hook-interval", "大纲", "爽点间隔≤3集无真空", "连续 4 集以上爽点强度低于 60 是真空带，把爆点前移或给中间集加钩子"),
  cat("O09", "outline-first-hook", "大纲", "第1集有钩子", "第 1 集必须登记冷开场钩子，第一拍就要兑现"),
  cat("O10", "outline-big-payoff", "大纲", "大爆点≥1且不在最后一集", "全剧至少一个强度 ≥90 的大爆点，且首个爆点不能拖到最后一集才出现"),
  cat("O11", "outline-episode-columns", "大纲", "每集钩子/悬念/梗概三栏齐全", "每一集都补齐钩子、结尾悬念、梗概三栏，缺一栏该集就没法开工"),
  cat("O12", "outline-trio-split", "大纲", "三人同框拆解", "三人同框场次写拆解方案（splitPlan）：谁先入画、谁拆到反应镜头"),
  cat("O13", "outline-hard-scene-warnings", "大纲", "生成难点预警", "登记了生成难点场次就要同时写难度预警（difficultyWarnings），报价时预留重拍"),
  cat("O14", "outline-asset-refs", "大纲", "资产引用完整", "角色/场景/道具资产必须被连线引用（角色至少出现在剧本说话人或站位名单），孤儿资产删掉或接上"),
  // ② 角色 6
  cat("C01", "character-cards", "角色", "人物卡齐全", "每个角色补齐 profile（外貌设定）与 role（分档定位）"),
  cat("C02", "character-tiers", "角色", "分档枚举合法", "role 只能是主角组/重要配角/功能性（或 lead/support/functional）三档之一"),
  cat("C03", "character-quotes-verbatim", "角色", "引文逐字", "人物卡引文必须能在小说原文中逐字找到，改写过的就删掉或改回原文"),
  cat("C04", "character-prompt-no-name", "角色", "出图提示词不含人名", "出图提示词只写外貌特征不写人名，身份靠参考图锁定"),
  cat("C05", "character-prompt-language", "角色", "提示词语言分工", "imagePrompt/voicePrompt 用英文写，不要混中文"),
  cat("C06", "source-evidence-verbatim", "角色", "来源标注齐全且证据逐字对账", "角色/场景/道具/大纲节点都要有来源标注，stated 的证据必须是原文逐字片段，推断的如实标 inferred"),
  // ③ 美术 8
  cat("A01", "scene-anchors", "美术", "场景锚点3-5个", "每个主场景登记 3–5 个一致性锚点物件，少了锁不住、多是噪音"),
  cat("A02", "scene-lighting-variants", "美术", "光照变体≥1", "每个场景至少登记一个光照变体（如日景/夜景），剧本与分镜按变体引用"),
  cat("A03", "scene-empty-shot", "美术", "空景无人", "场景要有无人空景图，空景提示词里不许出现角色名"),
  cat("A04", "art-prompt-language", "美术", "美术提示词全英文", "场景/道具的美术提示词全部用英文写"),
  cat("A05", "art-prompt-no-name", "美术", "美术提示词不含角色名", "美术提示词只写空间与物件，不写角色名"),
  cat("A06", "asset-variant-refs", "美术", "变体引用完整", "variantOf 必须指向存在的节点/同名资产，道具 variants 不能为空，连线引用的变体必须在资产变体表里"),
  cat("A07", "prop-states", "美术", "道具状态与白底规格", "道具至少一个状态、写 scalePhrase 尺寸短语与白底图，negativePrompt 必须含 hand 防生成手"),
  cat("A08", "asset-images", "美术", "缺图清单为空", "补齐角色锚点图、场景空景图、道具白底图，缺图清单清零才能报价"),
  // ④ 剧本 10
  cat("S01", "script-duration", "剧本", "时长折算与申报偏差≤15%", "按台词4.5字/秒、动作2.5秒/拍折算后与 declaredSeconds 对账，偏差超 15% 就改台词量或改申报"),
  cat("S02", "script-line-len", "剧本", "单句台词≤35字", "超过 35 字的台词拆成两句或删减，配音与字幕都装不下"),
  cat("S03", "script-speakers-in-scene", "剧本", "说话人在本场", "说话人必须在本场人物名单（sceneCharacters）或角色表内，画外音用 VO"),
  cat("S04", "script-hook-suspense", "剧本", "钩子悬念落纸", "hookBeat/suspenseBeat 必须是落在节拍流内的拍号，钩子与悬念要落到具体拍上"),
  cat("S05", "script-hook-early", "剧本", "钩子前3拍", "钩子必须在前 3 拍内兑现（hookBeat≤2），冷开场不许拖"),
  cat("S06", "script-action-beats", "剧本", "每场≥1动作节拍", "每场至少一个动作节拍，只有对白没有画面生成不了"),
  cat("S07", "script-action-no-quotes", "剧本", "动作不混引号台词", "动作节拍里不许混“”「」引号台词，台词单独成拍"),
  cat("S08", "script-hook-claim", "剧本", "爽点认领", "剧本必须认领大纲钩子：hookClaim 不能为 false，且大纲钩子存在或显式认领"),
  cat("S09", "script-speaker-roster", "剧本", "说话人与人物表对账", "说话人必须在人物表里，新人物先补人物卡再写台词"),
  cat("S10", "script-lighting-reconcile", "剧本", "光照与美术对账", "连线与剧本声明的光照必须是场景已登记的光照变体"),
  // ⑤ 站位 8
  cat("T01", "staging-recognized", "站位", "认图物件4-20件", "先认图：场景图里能站能坐的物件认出 4–20 件再排站位"),
  cat("T02", "staging-items-valid", "站位", "物件名不重、框合法", "认图物件名不能重复，框与平面坐标必须落在 0–1 内"),
  cat("T03", "staging-scene-recognized", "站位", "每场地点有认图", "站位节点要连 scene-ref 到场景或写明 sceneName，认图必须有出处"),
  cat("T04", "staging-cast-match", "站位", "出场人物与剧本一致", "站位名单里的人必须在角色表或剧本说话人内，多出来的人先补人物卡"),
  cat("T05", "staging-presence", "站位", "每人定在不在场", "每个人都要明确开场在不在场（present 或 where 说明），且至少一人在场"),
  cat("T06", "staging-placement-valid", "站位", "在场者落位合法", "在场者坐标在 0–1 内、落的物件必须在认图里、坐姿只能坐可坐物件"),
  cat("T07", "staging-no-overlap", "站位", "同一侧不叠人", "在场者平面距离小于 0.05 是叠人，把人沿物件侧面拉开"),
  cat("T08", "staging-extras", "站位", "群演声明合法", "群演数必须是 ≥0 的整数，>0 时写明在哪（where），防生成乱加人"),
  // ⑥ 分镜 14
  cat("B01", "beat-claim-coverage", "分镜", "节拍认领全覆盖恰好一次", "分镜段 beatRange 必须把剧本节拍不重不漏认领完"),
  cat("B02", "segment-max-15", "分镜", "段时长≤15s", "单段超过 15 秒就拆段，视频模型一段装不下"),
  cat("B03", "shot-2-5", "分镜", "切时长2-5s", "每切 2–5 秒（容忍到 5.5），太短看不清、太长拖节奏"),
  cat("B04", "segment-dialogue-fits", "分镜", "台词装得进段", "认领节拍折算时长不能超过段时长，装不下就拆段或删台词"),
  cat("B05", "storyboard-total-duration", "分镜", "集总时长与申报偏差≤15%", "分镜段总时长与 declaredTotalSeconds 对账，偏差超 15% 就调段时长或改申报"),
  cat("B06", "shot-subjects-max", "分镜", "同框≤3人", "同框超过 3 人必须写拆解方案（splitPlan），否则拆镜头"),
  cat("B07", "id-refs", "分镜", "连线引用完整", "连线两端必须指向存在的节点，断裂引用删掉或重连"),
  cat("B08", "shot-size-frame", "分镜", "景别登记且frame非空", "每切登记景别（composition.shotSize）且 frame 画面描述不能为空"),
  cat("B09", "shot-movement-vocab", "分镜", "运镜词表", "运镜只能用词表：固定/缓推/推近/拉远/摇镜/跟拍/升降/环绕/手持/俯拍/仰拍/横移/静止"),
  cat("B10", "segment-ref-images-max", "分镜", "参考图≤9张", "单段参考图不超过 9 张，多了模型抓不住重点"),
  cat("B11", "segment-dialogue-verbatim", "分镜", "台词逐字进提示词", "编译出的 Seedance 提示词必须逐字包含认领台词，丢台词就是编译器回归"),
  cat("B12", "shot-frame-chinese", "分镜", "frame中文描述", "frame 画面描述用中文写，方便人审与改稿"),
  cat("B13", "shot-composition", "分镜", "六构图字段齐全", "每切补齐景别/机位/运镜/光照/主体/背景六构图字段"),
  cat("B14", "segment-numbering-ref-types", "分镜", "段号连号与引用类型对账", "beatRange 起点不能重复；character-ref 源须角色、scene-ref 源须场景、prop-ref 源须道具等引用类型对账"),
];

/** 时长确定性折算：台词 4.5 字/秒、动作 2.5 秒/拍（§4.2） */
export function estimateScriptSeconds(beats: Beat[]): number {
  return beats.reduce((sum, b) =>
    sum + (b.kind === "action" ? 2.5 : Math.max(1, b.text.replace(/\s/g, "").length / 4.5)), 0);
}

export interface GateSummary {
  total: number;
  passed: number;
  failed: number;
  allPassed: boolean;
  byStage: Record<string, { total: number; passed: number; failed: number }>;
}

export function gateSummary(input: GateResult[] | Project): GateSummary {
  const results = Array.isArray(input) ? input : runGates(input);
  const byStage: GateSummary["byStage"] = {};
  for (const r of results) {
    const s = (byStage[r.stage] ??= { total: 0, passed: 0, failed: 0 });
    s.total++;
    if (r.passed) s.passed++; else s.failed++;
  }
  const passed = results.filter((r) => r.passed).length;
  return {
    total: results.length, passed, failed: results.length - passed,
    allPassed: results.length > 0 && passed === results.length, byStage,
  };
}

/* ---------------- 判定上下文与小工具 ---------------- */

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec => (v && typeof v === "object" && !Array.isArray(v) ? (v as Rec) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const text = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
const hasText = (v: unknown): boolean => text(v).trim().length > 0;
const CJK = /[\u3400-\u9fff]/;
const normWs = (s: string) => s.replace(/\s+/g, "");
/** 角色名：去掉标题里的（定位）后缀 */
const cleanName = (title: string) => title.replace(/[（(].*?[）)]/g, "").trim();
const listOf = (items: string[], max = 6) =>
  items.length <= max ? items.join("；") : `${items.slice(0, max).join("；")}；等 ${items.length} 处`;

interface Verdict { passed: boolean; message: string; nodeId?: string; field?: string }
const ok = (message: string): Verdict => ({ passed: true, message });
const bad = (message: string, nodeId?: string, field?: string): Verdict =>
  ({ passed: false, message, nodeId, field });

type Tier = "lead" | "support" | "functional" | "unknown";
function tierOf(role: string): Tier {
  if (/功能|functional/i.test(role)) return "functional";
  if (/配角|support/i.test(role)) return "support";
  if (/主|lead/i.test(role)) return "lead";
  return "unknown";
}

interface Ctx {
  p: Project;
  byId: Map<string, CanvasNode>;
  outlines: CanvasNode[];
  characters: CanvasNode[];
  scenes: CanvasNode[];
  props: CanvasNode[];
  scripts: CanvasNode[];
  segments: CanvasNode[];
  stagings: { node: CanvasNode; data: StagingData }[];
  charNames: string[];
  roster: Set<string>;
  speakers: Set<string>;
  beatsOf: (n: CanvasNode) => Beat[];
  firstBeats: Beat[];
  contents: Rec[];
  intensitySeries: { label: string; values: number[] }[];
  episodeCount: number;
}

function buildCtx(p: Project): Ctx {
  const of = (t: string) => p.nodes.filter((n) => n.type === t);
  const outlines = of("outline");
  const characters = of("character");
  const scripts = of("script");
  const beatsOf = (n: CanvasNode): Beat[] =>
    arr(n.data.beats).map((b) => {
      const r = rec(b);
      return { kind: text(r.kind) || "dialogue", text: text(r.text), speaker: hasText(r.speaker) ? text(r.speaker) : undefined };
    });
  const charNames = characters.map((c) => (hasText(c.data.name) ? text(c.data.name) : cleanName(c.title)));
  const roster = new Set<string>(charNames);
  for (const o of outlines) {
    for (const n of arr(o.data.characters)) if (hasText(n)) roster.add(cleanName(text(n)));
    for (const c of arr(o.data.characterCards)) {
      const name = text(rec(c).name);
      if (name) roster.add(cleanName(name));
    }
  }
  const speakers = new Set<string>();
  for (const sc of scripts) for (const b of beatsOf(sc)) if (b.speaker) speakers.add(b.speaker);

  const contents: Rec[] = [];
  for (const o of outlines) {
    const cs = arr(o.data.episodeContents).map(rec);
    if (cs.length) { contents.push(...cs); break; }
  }
  if (!contents.length && p.episodes?.length) {
    contents.push(...p.episodes.map((e) => ({
      index: e.index, title: e.title, synopsis: e.synopsis ?? "", hook: e.hook ?? "", suspense: e.suspense ?? "",
    })));
  }
  const intensitySeries: Ctx["intensitySeries"] = [];
  for (const o of outlines) {
    const curve = arr(o.data.hookCurve).map(rec)
      .filter((c) => typeof c.intensity === "number")
      .sort((a, b) => Number(a.episode ?? 0) - Number(b.episode ?? 0))
      .map((c) => Number(c.intensity));
    if (curve.length) { intensitySeries.push({ label: "爽点曲线", values: curve }); break; }
  }
  const contentIntensity = contents
    .filter((c) => typeof c.intensity === "number")
    .sort((a, b) => Number(a.index ?? 0) - Number(b.index ?? 0))
    .map((c) => Number(c.intensity));
  if (contentIntensity.length) intensitySeries.push({ label: "分集强度", values: contentIntensity });

  return {
    p, byId: new Map(p.nodes.map((n) => [n.id, n])),
    outlines, characters, scenes: of("scene"), props: of("prop"),
    scripts, segments: of("segment"),
    stagings: of("staging").map((node) => ({ node, data: normalizeStagingData(node.data) })),
    charNames, roster, speakers, beatsOf,
    firstBeats: scripts.length ? beatsOf(scripts[0]) : [],
    contents, intensitySeries,
    episodeCount: p.meta?.episodes || contents.length || p.episodes?.length || 0,
  };
}

/** 人物分档计数：角色节点与大纲人物卡取较大者（两处都要对账） */
function tierCounts(ctx: Ctx): Record<Tier, number> {
  const fromNodes: Record<Tier, number> = { lead: 0, support: 0, functional: 0, unknown: 0 };
  for (const c of ctx.characters) fromNodes[tierOf(text(c.data.role))]++;
  const fromCards: Record<Tier, number> = { lead: 0, support: 0, functional: 0, unknown: 0 };
  for (const o of ctx.outlines)
    for (const card of arr(o.data.characterCards)) fromCards[tierOf(text(rec(card).role))]++;
  return {
    lead: Math.max(fromNodes.lead, fromCards.lead),
    support: Math.max(fromNodes.support, fromCards.support),
    functional: Math.max(fromNodes.functional, fromCards.functional),
    unknown: Math.max(fromNodes.unknown, fromCards.unknown),
  };
}

const ART_PROMPT_FIELDS = [
  "imagePrompt", "prompt", "promptEn", "imagePromptEn", "emptyShotPrompt",
  "whiteBgPrompt", "artPrompt", "negativePrompt", "scalePhrase",
];
const shotsOf = (seg: CanvasNode): Rec[] => arr(seg.data.shots).map(rec);
const beatRangeOf = (ctx: Ctx, seg: CanvasNode): [number, number] | undefined => {
  const r = seg.data.beatRange;
  if (Array.isArray(r) && r.length >= 2 && r.every((x) => typeof x === "number"))
    return [r[0] as number, r[1] as number];
  const claim = ctx.p.edges.find((e) => e.target === seg.id && e.role === "beat-claim");
  const s = claim?.payload?.beatStart, e = claim?.payload?.beatEnd;
  if (typeof s === "number" && typeof e === "number") return [s, e];
  return undefined;
};
const isVoBeat = (b: Beat) =>
  b.kind === "vo" || /^(vo|旁白|画外音)$/i.test((b.speaker ?? "").trim());

/* ---------------- 60 道门判定 ---------------- */

type GateFn = (ctx: Ctx) => Verdict;

const GATES: Record<string, GateFn> = {
  /* 大纲 */
  O01: ({ outlines }) => {
    if (!outlines.length) return bad("缺大纲节点，五件套无从谈起", undefined, "data");
    const missing: string[] = [];
    let nodeId: string | undefined;
    for (const o of outlines) {
      const keys: [string, string][] = [
        ["adaptation", "改编说明"], ["characters", "人物表"], ["hooks", "爽点表"],
        ["episodeSynopsis", "分集梗概"], ["assetList", "资产清单"],
      ];
      for (const [k, label] of keys) {
        const v = o.data[k];
        const filled = Array.isArray(v) ? v.length > 0 : hasText(v);
        if (!filled) { missing.push(`${o.title} 缺${label}`); nodeId ??= o.id; }
      }
    }
    return missing.length ? bad(`五件套缺项：${listOf(missing)}`, nodeId, "data")
      : ok("五件套齐全（改编说明/人物表/爽点表/分集梗概/资产清单）");
  },
  O02: (ctx) => {
    const n = tierCounts(ctx).lead;
    return n >= 1 && n <= 5 ? ok(`主角组 ${n} 人（1–5）`)
      : bad(`主角组 ${n} 人，须 1–5 人`, ctx.outlines[0]?.id, "data.characterCards");
  },
  O03: (ctx) => {
    const n = tierCounts(ctx).support;
    return n <= 10 ? ok(`重要配角 ${n} 人（≤10）`)
      : bad(`重要配角 ${n} 人，超过 10 人上限`, ctx.outlines[0]?.id, "data.characterCards");
  },
  O04: (ctx) => {
    const n = tierCounts(ctx).functional;
    return n <= 10 ? ok(`功能性角色 ${n} 人（≤10）`)
      : bad(`功能性角色 ${n} 人，超过 10 人上限`, ctx.outlines[0]?.id, "data.characterCards");
  },
  O05: (ctx) => {
    const limit = Math.min(15, Math.max(5, 4 + Math.ceil(ctx.episodeCount / 10)));
    const nodeCount = ctx.scenes.filter((s) => s.data.oneOff !== true).length;
    let declared = 0;
    for (const o of ctx.outlines) {
      declared = Math.max(declared, arr(o.data.mainScenes).length, arr(o.data.scenes).length,
        arr(o.data.assetCards).filter((c) => text(rec(c).kind) === "场景").length);
    }
    const n = Math.max(nodeCount, declared);
    return n <= limit ? ok(`主场景 ${n} 个（${ctx.episodeCount} 集上限 ${limit}）`)
      : bad(`主场景 ${n} 个，超过 ${ctx.episodeCount} 集的上限 ${limit}`, ctx.outlines[0]?.id, "data.assetList");
  },
  O06: (ctx) => {
    let declared = 0;
    for (const o of ctx.outlines) {
      declared = Math.max(declared, arr(o.data.narrativeProps).length, arr(o.data.props).length,
        arr(o.data.assetCards).filter((c) => text(rec(c).kind) === "道具").length);
    }
    const n = Math.max(ctx.props.length, declared);
    return n <= 8 ? ok(`叙事道具 ${n} 件（≤8）`)
      : bad(`叙事道具 ${n} 件，超过 8 件上限`, ctx.outlines[0]?.id, "data.assetList");
  },
  O07: (ctx) => {
    const offenders: string[] = [];
    let nodeId: string | undefined;
    for (const s of ctx.scenes) {
      if (s.data.oneOff === true && !hasText(s.data.reusePlan)) {
        offenders.push(`${s.title} 是一次性场景且无复用方案`); nodeId ??= s.id;
      }
    }
    for (const o of ctx.outlines) {
      for (const item of arr(o.data.oneOffScenes)) {
        const r = rec(item);
        if (!hasText(r.reusePlan)) {
          offenders.push(`一次性场景「${text(r.name) || text(item) || "未命名"}」无复用方案`);
          nodeId ??= o.id;
        }
      }
    }
    return offenders.length ? bad(listOf(offenders), nodeId, "data.oneOff")
      : ok("无未规避的一次性场景");
  },
  O08: ({ intensitySeries, outlines }) => {
    if (!intensitySeries.length)
      return bad("缺爽点曲线/分集强度，爽点间隔无从对账", outlines[0]?.id, "data.hookCurve");
    for (const s of intensitySeries) {
      let run = 0, worst = 0, worstEnd = 0;
      s.values.forEach((v, i) => {
        run = v < 60 ? run + 1 : 0;
        if (run > worst) { worst = run; worstEnd = i; }
      });
      if (worst > 3)
        return bad(`${s.label}第 ${worstEnd - worst + 2}–${worstEnd + 1} 集连续 ${worst} 集强度<60，爽点真空`,
          outlines[0]?.id, "data.hookCurve");
    }
    return ok("爽点间隔≤3集，无连续真空带");
  },
  O09: (ctx) => {
    const first = ctx.contents[0];
    const hook = text(first?.hook) || text(ctx.outlines[0]?.data.hook)
      || text(ctx.p.episodes?.[0]?.hook);
    return hook.trim() ? ok(`第1集钩子：${hook}`)
      : bad("第1集缺钩子", ctx.outlines[0]?.id, "data.hook");
  },
  O10: ({ intensitySeries, outlines }) => {
    if (!intensitySeries.length)
      return bad("缺爽点强度数据，大爆点无从对账", outlines[0]?.id, "data.hookCurve");
    for (const s of intensitySeries) {
      const firstPeak = s.values.findIndex((v) => v >= 90);
      if (firstPeak < 0)
        return bad(`${s.label}无强度≥90 的大爆点`, outlines[0]?.id, "data.hookCurve");
      if (firstPeak === s.values.length - 1)
        return bad(`${s.label}首个大爆点拖到最后一集`, outlines[0]?.id, "data.hookCurve");
    }
    const peaks = intensitySeries[0].values.filter((v) => v >= 90).length;
    return ok(`大爆点 ${peaks} 个（强度≥90），首个不在最后一集`);
  },
  O11: (ctx) => {
    if (!ctx.contents.length)
      return bad("缺分集内容，每集三栏无从对账", ctx.outlines[0]?.id, "data.episodeContents");
    const missing: string[] = [];
    ctx.contents.forEach((c, i) => {
      const ep = Number(c.index ?? i + 1);
      if (!hasText(c.hook)) missing.push(`第${ep}集缺钩子`);
      if (!hasText(c.suspense)) missing.push(`第${ep}集缺悬念`);
      if (!hasText(c.synopsis)) missing.push(`第${ep}集缺梗概`);
    });
    if (ctx.episodeCount && ctx.contents.length < ctx.episodeCount)
      missing.push(`分集内容只有 ${ctx.contents.length} 集，企划 ${ctx.episodeCount} 集`);
    return missing.length ? bad(listOf(missing), ctx.outlines[0]?.id, "data.episodeContents")
      : ok(`${ctx.contents.length} 集钩子/悬念/梗概三栏齐全`);
  },
  O12: (ctx) => {
    const offenders: string[] = [];
    let nodeId: string | undefined;
    for (const n of ctx.p.nodes) {
      for (const item of arr(n.data.trioScenes)) {
        if (!hasText(rec(item).splitPlan)) {
          offenders.push(`${n.title} 的三人同框「${text(rec(item).scene) || text(rec(item).title) || "未命名"}」无拆解方案`);
          nodeId ??= n.id;
        }
      }
    }
    return offenders.length ? bad(listOf(offenders), nodeId, "data.trioScenes")
      : ok("三人同框场次均有拆解方案（或无三人同框）");
  },
  O13: (ctx) => {
    const offenders: string[] = [];
    let nodeId: string | undefined;
    for (const n of ctx.p.nodes) {
      const hard = arr(n.data.hardScenes);
      if (hard.length && !arr(n.data.difficultyWarnings).length && !hasText(n.data.difficultyWarnings)) {
        offenders.push(`${n.title} 登记了 ${hard.length} 个生成难点但无难度预警`);
        nodeId ??= n.id;
      }
    }
    return offenders.length ? bad(listOf(offenders), nodeId, "data.difficultyWarnings")
      : ok("生成难点均有预警（或未登记难点）");
  },
  O14: (ctx) => {
    const referenced = new Set<string>();
    for (const e of ctx.p.edges) { referenced.add(e.source); referenced.add(e.target); }
    const placementNames = new Set(ctx.stagings.flatMap((s) => s.data.placements.map((pl) => pl.who)));
    const orphans: string[] = [];
    let nodeId: string | undefined;
    const check = (n: CanvasNode, label: string, excused: boolean) => {
      if (!referenced.has(n.id) && !excused) {
        orphans.push(`${label}「${n.title}」未被任何连线引用`); nodeId ??= n.id;
      }
    };
    ctx.characters.forEach((c, i) =>
      check(c, "角色", ctx.speakers.has(ctx.charNames[i]) || placementNames.has(ctx.charNames[i])));
    ctx.scenes.forEach((s) => check(s, "场景", false));
    ctx.props.forEach((pr) => check(pr, "道具", false));
    return orphans.length ? bad(listOf(orphans), nodeId, "edges")
      : ok("角色/场景/道具资产均被引用");
  },

  /* 角色 */
  C01: ({ characters }) => {
    if (!characters.length) return bad("缺角色节点，人物卡为空", undefined, "data.profile");
    const missing = characters
      .filter((c) => !hasText(c.data.profile) || !hasText(c.data.role))
      .map((c) => `${c.title} 缺${!hasText(c.data.profile) ? "profile" : "role"}`);
    return missing.length
      ? bad(listOf(missing), characters.find((c) => !hasText(c.data.profile) || !hasText(c.data.role))?.id, "data.profile")
      : ok(`${characters.length} 张人物卡 profile+role 齐全`);
  },
  C02: ({ characters }) => {
    const badRoles = characters.filter((c) => tierOf(text(c.data.role)) === "unknown");
    return badRoles.length
      ? bad(listOf(badRoles.map((c) => `${c.title} 的 role「${text(c.data.role) || "空"}」不在分档枚举内`)),
        badRoles[0].id, "data.role")
      : ok("角色分档枚举合法（主/配角/功能）");
  },
  C03: (ctx) => {
    const hay = normWs(ctx.p.novel?.text ?? "");
    const offenders: string[] = [];
    let nodeId: string | undefined;
    const checkQuotes = (quotes: unknown, owner: string, id?: string) => {
      for (const q of arr(quotes)) {
        const quote = typeof q === "string" ? q : text(rec(q).text) || text(rec(q).quote);
        if (quote && !hay.includes(normWs(quote))) {
          offenders.push(`${owner} 引文「${quote.slice(0, 24)}」不在原文中`);
          nodeId ??= id;
        }
      }
    };
    for (const c of ctx.characters) checkQuotes(c.data.quotes, c.title, c.id);
    for (const o of ctx.outlines)
      for (const card of arr(o.data.characterCards))
        checkQuotes(rec(card).quotes, text(rec(card).name) || "人物卡", o.id);
    return offenders.length ? bad(listOf(offenders), nodeId, "data.quotes")
      : ok("人物引文逐字出自原文（或无引文）");
  },
  C04: (ctx) => {
    const offenders: string[] = [];
    let nodeId: string | undefined;
    for (const c of ctx.characters) {
      for (const field of ["imagePrompt", "prompt"]) {
        const v = text(c.data[field]);
        const hit = ctx.charNames.find((n) => n.length >= 2 && v.includes(n));
        if (hit) { offenders.push(`${c.title} 的 ${field} 含人名「${hit}」`); nodeId ??= c.id; }
      }
    }
    return offenders.length ? bad(listOf(offenders), nodeId, "data.imagePrompt")
      : ok("角色出图提示词不含人名");
  },
  C05: ({ characters }) => {
    const offenders: string[] = [];
    let nodeId: string | undefined;
    for (const c of characters) {
      for (const field of ["imagePrompt", "voicePrompt"]) {
        if (CJK.test(text(c.data[field]))) {
          offenders.push(`${c.title} 的 ${field} 混有中文`); nodeId ??= c.id;
        }
      }
    }
    return offenders.length ? bad(listOf(offenders), nodeId, "data.imagePrompt")
      : ok("imagePrompt/voicePrompt 英文无中文");
  },
  C06: (ctx) => {
    const required = [...ctx.outlines, ...ctx.characters, ...ctx.scenes, ...ctx.props];
    const missing = required.filter((n) => sourceTagsOf(n).length === 0);
    const unverified = unverifiedStatedTags(collectSourceTags(ctx.p), ctx.p.novel?.text ?? "");
    const problems = [
      ...missing.map((n) => `${n.title} 缺来源标注`),
      ...unverified.map((t) => `「${t.label}」stated 证据在原文中找不到`),
    ];
    return problems.length
      ? bad(listOf(problems), missing[0]?.id, "data.sourceTags")
      : ok(`来源标注齐全，stated 证据逐字对账通过（共 ${collectSourceTags(ctx.p).length} 条）`);
  },

  /* 美术 */
  A01: ({ scenes }) => {
    if (!scenes.length) return bad("缺场景节点，锚点无从谈起", undefined, "data.anchors");
    const offenders = scenes.filter((s) => {
      const n = arr(s.data.anchors).length;
      return n < 3 || n > 5;
    });
    return offenders.length
      ? bad(listOf(offenders.map((s) => `${s.title} 锚点 ${arr(s.data.anchors).length} 个（须3-5）`)),
        offenders[0].id, "data.anchors")
      : ok(scenes.map((s) => `${s.title} 锚点 ${arr(s.data.anchors).length} 个`).join("；"));
  },
  A02: ({ scenes }) => {
    const offenders = scenes.filter((s) => arr(s.data.lightingVariants).length < 1);
    return offenders.length
      ? bad(listOf(offenders.map((s) => `${s.title} 无光照变体`)), offenders[0].id, "data.lightingVariants")
      : ok("场景光照变体均已登记");
  },
  A03: (ctx) => {
    const offenders: string[] = [];
    let nodeId: string | undefined;
    for (const s of ctx.scenes) {
      if (!hasText(s.data.emptyShot)) {
        offenders.push(`${s.title} 缺空景图`); nodeId ??= s.id; continue;
      }
      const prompt = text(s.data.emptyShotPrompt);
      const hit = ctx.charNames.find((n) => n.length >= 2 && prompt.includes(n));
      if (hit) { offenders.push(`${s.title} 空景提示词含人名「${hit}」，空景须无人`); nodeId ??= s.id; }
    }
    return offenders.length ? bad(listOf(offenders), nodeId, "data.emptyShot")
      : ok("场景空景图齐全且无人");
  },
  A04: (ctx) => {
    const offenders: string[] = [];
    let nodeId: string | undefined;
    for (const n of [...ctx.scenes, ...ctx.props]) {
      for (const field of ART_PROMPT_FIELDS) {
        if (CJK.test(text(n.data[field]))) {
          offenders.push(`${n.title} 的 ${field} 混有中文`); nodeId ??= n.id;
        }
      }
    }
    return offenders.length ? bad(listOf(offenders), nodeId, "data.imagePrompt")
      : ok("美术提示词全英文");
  },
  A05: (ctx) => {
    const offenders: string[] = [];
    let nodeId: string | undefined;
    for (const n of [...ctx.scenes, ...ctx.props]) {
      for (const field of ART_PROMPT_FIELDS) {
        const v = text(n.data[field]);
        const hit = ctx.charNames.find((name) => name.length >= 2 && v.includes(name));
        if (hit) { offenders.push(`${n.title} 的 ${field} 含角色名「${hit}」`); nodeId ??= n.id; }
      }
    }
    return offenders.length ? bad(listOf(offenders), nodeId, "data.imagePrompt")
      : ok("美术提示词不含角色名");
  },
  A06: (ctx) => {
    const offenders: string[] = [];
    let nodeId: string | undefined;
    const assetKeys = new Set<string>();
    for (const n of ctx.p.nodes) {
      assetKeys.add(n.id); assetKeys.add(n.title); assetKeys.add(cleanName(n.title));
      if (hasText(n.data.name)) assetKeys.add(text(n.data.name));
    }
    for (const n of [...ctx.characters, ...ctx.scenes, ...ctx.props]) {
      const raw = n.data.variantOf ?? n.data.variantOfId;
      if (raw !== undefined && raw !== null && raw !== "") {
        const target = typeof raw === "string" ? raw
          : text(rec(raw).id) || text(rec(raw).name) || text(rec(raw).title);
        if (!target || target === n.id || !assetKeys.has(target)) {
          offenders.push(`${n.title} 的 variantOf「${target || "空"}」指向不存在的资产`);
          nodeId ??= n.id;
        }
      }
    }
    for (const pr of ctx.props) {
      if (!arr(pr.data.variants).length) {
        offenders.push(`${pr.title} variants 为空`); nodeId ??= pr.id;
      }
    }
    for (const e of ctx.p.edges) {
      if (e.role !== "prop-ref" || !hasText(e.payload?.variant)) continue;
      const src = ctx.byId.get(e.source);
      if (src?.type === "prop" && !arr(src.data.variants).map(text).includes(text(e.payload?.variant))) {
        offenders.push(`连线引用道具变体「${text(e.payload?.variant)}」不在 ${src.title} 的 variants 内`);
        nodeId ??= src.id;
      }
    }
    return offenders.length ? bad(listOf(offenders), nodeId, "data.variantOf")
      : ok("变体引用完整，道具 variants 非空");
  },
  A07: ({ props }) => {
    const offenders: string[] = [];
    let nodeId: string | undefined;
    for (const pr of props) {
      const states = Math.max(arr(pr.data.states).length, arr(pr.data.variants).length);
      if (states < 1) { offenders.push(`${pr.title} 无道具状态`); nodeId ??= pr.id; }
      if (!hasText(pr.data.scalePhrase)) { offenders.push(`${pr.title} 缺 scalePhrase`); nodeId ??= pr.id; }
      if (!hasText(pr.data.whiteBg)) { offenders.push(`${pr.title} 缺白底图`); nodeId ??= pr.id; }
      if (hasText(pr.data.negativePrompt) && !/hand/i.test(text(pr.data.negativePrompt))) {
        offenders.push(`${pr.title} negativePrompt 未含 hand`); nodeId ??= pr.id;
      }
    }
    return offenders.length ? bad(listOf(offenders), nodeId, "data.variants")
      : ok("道具状态/scalePhrase/白底图齐全");
  },
  A08: (ctx) => {
    const missing: string[] = [];
    let nodeId: string | undefined;
    for (const c of ctx.characters)
      if (!hasText(c.data.anchor)) { missing.push(`${c.title} 缺锚点图`); nodeId ??= c.id; }
    for (const s of ctx.scenes)
      if (!hasText(s.data.emptyShot)) { missing.push(`${s.title} 缺空景图`); nodeId ??= s.id; }
    for (const pr of ctx.props)
      if (!hasText(pr.data.whiteBg)) { missing.push(`${pr.title} 缺白底图`); nodeId ??= pr.id; }
    return missing.length ? bad(`缺图清单：${listOf(missing)}`, nodeId, "data.anchor")
      : ok("资产图齐全，无缺图");
  },

  /* 剧本 */
  S01: (ctx) => {
    if (!ctx.scripts.length) return bad("缺剧本节点，时长无从折算", undefined, "data.beats");
    const offenders: string[] = [];
    let nodeId: string | undefined;
    const notes: string[] = [];
    for (const sc of ctx.scripts) {
      const est = estimateScriptSeconds(ctx.beatsOf(sc));
      const declared = Number(sc.data.declaredSeconds ?? 0);
      if (declared > 0) {
        const dev = Math.abs(est - declared) / declared;
        notes.push(`${sc.title} 折算 ${est.toFixed(1)}s / 申报 ${declared}s`);
        if (dev > 0.15) {
          offenders.push(`${sc.title} 折算 ${est.toFixed(1)}s 与申报 ${declared}s 偏差 ${(dev * 100).toFixed(0)}%>15%`);
          nodeId ??= sc.id;
        }
      } else if (est <= 0) {
        offenders.push(`${sc.title} 节拍折算时长为 0`); nodeId ??= sc.id;
      } else notes.push(`${sc.title} 折算约 ${est.toFixed(1)}s`);
    }
    return offenders.length ? bad(listOf(offenders), nodeId, "data.declaredSeconds")
      : ok(`${notes.join("；")}（台词4.5字/秒、动作2.5秒/拍）`);
  },
  S02: (ctx) => {
    const offenders: string[] = [];
    let nodeId: string | undefined;
    for (const sc of ctx.scripts) {
      ctx.beatsOf(sc).forEach((b, i) => {
        if (b.kind !== "action" && b.text.length > 35) {
          offenders.push(`${sc.title} 第${i + 1}拍台词 ${b.text.length} 字>35`);
          nodeId ??= sc.id;
        }
      });
    }
    return offenders.length ? bad(listOf(offenders), nodeId, "data.beats.text")
      : ok("单句台词均 ≤35 字");
  },
  S03: (ctx) => {
    const offenders: string[] = [];
    let nodeId: string | undefined;
    for (const sc of ctx.scripts) {
      const sceneChars = arr(sc.data.sceneCharacters)
        .map((x) => (typeof x === "string" ? x : text(rec(x).name))).filter(Boolean);
      const allowed = new Set(sceneChars.length ? sceneChars : ctx.charNames);
      ctx.beatsOf(sc).forEach((b, i) => {
        if (b.kind === "action" || isVoBeat(b)) return;
        if (!b.speaker) {
          offenders.push(`${sc.title} 第${i + 1}拍台词缺说话人`); nodeId ??= sc.id;
        } else if (!allowed.has(b.speaker)) {
          offenders.push(`${sc.title} 第${i + 1}拍说话人「${b.speaker}」不在本场`);
          nodeId ??= sc.id;
        }
      });
    }
    return offenders.length ? bad(listOf(offenders), nodeId, "data.beats.speaker")
      : ok("说话人均在本场（VO 除外）");
  },
  S04: (ctx) => {
    if (!ctx.scripts.length) return bad("缺剧本节点，钩子悬念未落纸", undefined, "data.hookBeat");
    const offenders: string[] = [];
    let nodeId: string | undefined;
    for (const sc of ctx.scripts) {
      const total = ctx.beatsOf(sc).length;
      for (const field of ["hookBeat", "suspenseBeat"] as const) {
        const v = sc.data[field];
        if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v >= total) {
          offenders.push(`${sc.title} ${field} 未落在节拍流内（共 ${total} 拍）`);
          nodeId ??= sc.id;
        }
      }
    }
    return offenders.length ? bad(listOf(offenders), nodeId, "data.hookBeat")
      : ok("钩子与悬念拍号已落纸");
  },
  S05: (ctx) => {
    const offenders = ctx.scripts.filter((sc) =>
      typeof sc.data.hookBeat === "number" && (sc.data.hookBeat as number) > 2);
    if (!ctx.scripts.length) return bad("缺剧本节点，钩子落点无从对账", undefined, "data.hookBeat");
    return offenders.length
      ? bad(listOf(offenders.map((sc) => `${sc.title} 钩子在第 ${Number(sc.data.hookBeat) + 1} 拍，超过前3拍`)),
        offenders[0].id, "data.hookBeat")
      : ok("钩子在前3拍内兑现");
  },
  S06: (ctx) => {
    const offenders = ctx.scripts.filter((sc) =>
      !ctx.beatsOf(sc).some((b) => b.kind === "action"));
    return offenders.length
      ? bad(listOf(offenders.map((sc) => `${sc.title} 无动作节拍`)), offenders[0].id, "data.beats")
      : ok("每场均有动作节拍");
  },
  S07: (ctx) => {
    const offenders: string[] = [];
    let nodeId: string | undefined;
    for (const sc of ctx.scripts) {
      ctx.beatsOf(sc).forEach((b, i) => {
        if (b.kind === "action" && /[“”「」]/.test(b.text)) {
          offenders.push(`${sc.title} 第${i + 1}拍动作混入引号台词`); nodeId ??= sc.id;
        }
      });
    }
    return offenders.length ? bad(listOf(offenders), nodeId, "data.beats.text")
      : ok("动作节拍不混引号台词");
  },
  S08: (ctx) => {
    if (!ctx.scripts.length) return bad("缺剧本节点，爽点无人认领", undefined, "data.hookClaim");
    const outlineHook = ctx.outlines.some((o) => hasText(o.data.hook))
      || hasText(ctx.contents[0]?.hook);
    const offenders = ctx.scripts.filter((sc) => {
      const claim = sc.data.hookClaim;
      return claim === false || !(outlineHook || claim);
    });
    return offenders.length
      ? bad(listOf(offenders.map((sc) => `${sc.title} 未认领大纲钩子`)), offenders[0].id, "data.hookClaim")
      : ok("剧本已认领大纲钩子");
  },
  S09: (ctx) => {
    const offenders: string[] = [];
    let nodeId: string | undefined;
    for (const sc of ctx.scripts) {
      ctx.beatsOf(sc).forEach((b, i) => {
        if (b.kind === "action" || isVoBeat(b) || !b.speaker) return;
        if (!ctx.roster.has(b.speaker)) {
          offenders.push(`${sc.title} 第${i + 1}拍说话人「${b.speaker}」不在人物表`);
          nodeId ??= sc.id;
        }
      });
    }
    return offenders.length ? bad(listOf(offenders), nodeId, "data.beats.speaker")
      : ok("说话人与人物表对账一致");
  },
  S10: (ctx) => {
    const offenders: string[] = [];
    let nodeId: string | undefined;
    const allVariants = new Set(ctx.scenes.flatMap((s) => arr(s.data.lightingVariants).map(text)));
    for (const e of ctx.p.edges) {
      if (e.role !== "scene-ref" || !hasText(e.payload?.lighting)) continue;
      const src = ctx.byId.get(e.source);
      if (src?.type !== "scene") continue; // 类型错误归 B14
      if (!arr(src.data.lightingVariants).map(text).includes(text(e.payload?.lighting))) {
        offenders.push(`连线光照「${text(e.payload?.lighting)}」不在 ${src.title} 的光照变体 ${[...arr(src.data.lightingVariants).map(text)].join("/")} 内`);
        nodeId ??= src.id;
      }
    }
    for (const sc of ctx.scripts) {
      const lighting = text(sc.data.lighting) || text(sc.data.lightingVariant);
      if (lighting && !allVariants.has(lighting)) {
        offenders.push(`${sc.title} 声明光照「${lighting}」不在场景光照变体内`);
        nodeId ??= sc.id;
      }
    }
    return offenders.length ? bad(listOf(offenders), nodeId, "data.lighting")
      : ok("光照声明与美术变体对账一致");
  },

  /* 站位 */
  T01: ({ stagings }) => {
    if (!stagings.length) return bad("缺站位节点，未认图", undefined, "data.recognized");
    const offenders = stagings.filter((s) =>
      s.data.recognized.length < 4 || s.data.recognized.length > 20);
    return offenders.length
      ? bad(listOf(offenders.map((s) => `${s.node.title} 认图 ${s.data.recognized.length} 件（须4-20）`)),
        offenders[0].node.id, "data.recognized")
      : ok(stagings.map((s) => `${s.node.title} 认图 ${s.data.recognized.length} 件`).join("；"));
  },
  T02: ({ stagings }) => {
    const offenders: string[] = [];
    let nodeId: string | undefined;
    for (const { node, data } of stagings) {
      const names = data.recognized.map((r) => r.name);
      const dup = names.filter((n, i) => names.indexOf(n) !== i);
      if (dup.length) {
        offenders.push(`${node.title} 认图物件名重复：${[...new Set(dup)].join("、")}`);
        nodeId ??= node.id;
      }
      for (const item of data.recognized) {
        const planBad = !(item.plan.x >= 0 && item.plan.x <= 1 && item.plan.y >= 0 && item.plan.y <= 1);
        const b = item.box;
        const boxBad = b !== undefined && !(b.x >= 0 && b.y >= 0 && b.w > 0 && b.h > 0
          && b.x + b.w <= 1.001 && b.y + b.h <= 1.001);
        if (planBad || boxBad) {
          offenders.push(`${node.title} 物件「${item.name}」框/坐标超出 0-1`);
          nodeId ??= node.id;
        }
      }
    }
    return offenders.length ? bad(listOf(offenders), nodeId, "data.recognized")
      : ok("认图物件名不重、框合法");
  },
  T03: (ctx) => {
    const offenders = ctx.stagings.filter(({ node, data }) => {
      const hasSceneEdge = ctx.p.edges.some((e) =>
        e.target === node.id && e.role === "scene-ref" && ctx.byId.get(e.source)?.type === "scene");
      return !hasSceneEdge && !hasText(data.sceneName) && !hasText(node.data.sceneName);
    });
    return offenders.length
      ? bad(listOf(offenders.map((s) => `${s.node.title} 无 scene-ref 连线也无 sceneName，认图无出处`)),
        offenders[0].node.id, "data.sceneName")
      : ok("每场站位地点均有认图出处");
  },
  T04: (ctx) => {
    const allowed = new Set([...ctx.charNames, ...ctx.speakers]);
    const offenders: string[] = [];
    let nodeId: string | undefined;
    for (const { node, data } of ctx.stagings) {
      for (const pl of data.placements) {
        if (!allowed.has(pl.who)) {
          offenders.push(`${node.title} 站位人物「${pl.who}」不在角色表/剧本说话人内`);
          nodeId ??= node.id;
        }
      }
    }
    return offenders.length ? bad(listOf(offenders), nodeId, "data.placements.who")
      : ok("站位出场人物与剧本一致");
  },
  T05: ({ stagings }) => {
    const offenders: string[] = [];
    let nodeId: string | undefined;
    for (const { node, data } of stagings) {
      const rawPlacements = arr(node.data.placements).map(rec);
      rawPlacements.forEach((raw, i) => {
        const determined = typeof raw.present === "boolean" || hasText(raw.where);
        if (!determined) {
          offenders.push(`${node.title}「${text(raw.who) || data.placements[i]?.who || `人物${i + 1}`}」未定开场在不在场`);
          nodeId ??= node.id;
        }
      });
      if (!data.placements.length || !data.placements.some((pl) => pl.present)) {
        offenders.push(`${node.title} 开场无一人在场`); nodeId ??= node.id;
      }
    }
    return offenders.length ? bad(listOf(offenders), nodeId, "data.placements.present")
      : ok("每人已定在不在场且至少一人在场");
  },
  T06: ({ stagings }) => {
    const offenders: string[] = [];
    let nodeId: string | undefined;
    for (const { node, data } of stagings) {
      const items = new Map(data.recognized.map((r) => [r.name, r]));
      for (const pl of data.placements) {
        if (!pl.present) continue;
        if (!(pl.plan.x >= 0 && pl.plan.x <= 1 && pl.plan.y >= 0 && pl.plan.y <= 1)) {
          offenders.push(`${node.title}「${pl.who}」坐标 (${pl.plan.x},${pl.plan.y}) 超出 0-1`);
          nodeId ??= node.id;
        }
        if (pl.item && !items.has(pl.item)) {
          offenders.push(`${node.title}「${pl.who}」落的物件「${pl.item}」不在认图内`);
          nodeId ??= node.id;
        } else if (pl.pose === "sitting" && pl.item && !items.get(pl.item)?.sittable) {
          offenders.push(`${node.title}「${pl.who}」坐姿落在不可坐物件「${pl.item}」上`);
          nodeId ??= node.id;
        }
      }
    }
    return offenders.length ? bad(listOf(offenders), nodeId, "data.placements.plan")
      : ok("在场者坐标/物件/坐姿合法");
  },
  T07: ({ stagings }) => {
    const offenders: string[] = [];
    let nodeId: string | undefined;
    for (const { node, data } of stagings) {
      const present = data.placements.filter((pl) => pl.present);
      for (let i = 0; i < present.length; i++) {
        for (let j = i + 1; j < present.length; j++) {
          const d = Math.hypot(present[i].plan.x - present[j].plan.x,
            present[i].plan.y - present[j].plan.y);
          if (d < 0.05) {
            offenders.push(`${node.title}「${present[i].who}」与「${present[j].who}」平面距离 ${d.toFixed(3)}<0.05 叠人`);
            nodeId ??= node.id;
          }
        }
      }
    }
    return offenders.length ? bad(listOf(offenders), nodeId, "data.placements.plan")
      : ok("在场者不叠人");
  },
  T08: ({ stagings }) => {
    const offenders: string[] = [];
    let nodeId: string | undefined;
    for (const { node, data } of stagings) {
      const extras = data.extras ?? { count: 0, where: "" };
      if (!Number.isInteger(extras.count) || extras.count < 0) {
        offenders.push(`${node.title} 群演数 ${extras.count} 不是 ≥0 的整数`);
        nodeId ??= node.id;
      } else if (extras.count > 0 && !hasText(extras.where)) {
        offenders.push(`${node.title} 群演 ${extras.count} 人未写明在哪`);
        nodeId ??= node.id;
      }
    }
    return offenders.length ? bad(listOf(offenders), nodeId, "data.extras")
      : ok("群演声明合法");
  },

  /* 分镜 */
  B01: (ctx) => {
    if (!ctx.scripts.length || !ctx.segments.length)
      return bad("缺剧本或分镜段，节拍认领无从对账", ctx.segments[0]?.id, "data.beatRange");
    const total = ctx.firstBeats.length;
    const claims: number[] = [];
    const invalid: string[] = [];
    for (const seg of ctx.segments) {
      const range = beatRangeOf(ctx, seg);
      if (!range) { invalid.push(`${seg.title} 无 beatRange`); continue; }
      if (!Number.isInteger(range[0]) || !Number.isInteger(range[1]) || range[0] < 0 || range[1] < range[0]) {
        invalid.push(`${seg.title} beatRange [${range.join(",")}] 不合法`); continue;
      }
      for (let i = range[0]; i <= range[1]; i++) claims.push(i);
    }
    const sorted = [...claims].sort((a, b) => a - b);
    const exact = sorted.length === total && sorted.every((v, i) => v === i);
    if (invalid.length || !exact)
      return bad([...invalid,
        ...(exact ? [] : [`节拍认领不完整或重复：认领 [${sorted.join(",")}] / 共 ${total} 拍`])].join("；"),
        ctx.segments[0].id, "data.beatRange");
    return ok(`节拍认领全覆盖恰好一次（${total} 拍）`);
  },
  B02: ({ segments }) => {
    const offenders = segments.filter((s) => {
      const d = Number(s.data.duration ?? 0);
      return !(d > 0 && d <= 15);
    });
    return offenders.length
      ? bad(listOf(offenders.map((s) => `${s.title} 段时长 ${Number(s.data.duration ?? 0)}s（硬门 ≤15s）`)),
        offenders[0].id, "data.duration")
      : ok(segments.map((s) => `${s.title} ${Number(s.data.duration)}s`).join("；") || "无分镜段");
  },
  B03: ({ segments }) => {
    const offenders: string[] = [];
    let nodeId: string | undefined;
    for (const seg of segments) {
      const shots = shotsOf(seg);
      if (!shots.length) { offenders.push(`${seg.title} 无切`); nodeId ??= seg.id; continue; }
      shots.forEach((shot, i) => {
        const d = Number(shot.duration ?? 0);
        if (!(d >= 2 && d <= 5.5)) {
          offenders.push(`${seg.title} 切${i + 1} 时长 ${d}s（硬门 2–5s）`);
          nodeId ??= seg.id;
        }
      });
    }
    return offenders.length ? bad(listOf(offenders), nodeId, "data.shots.duration")
      : ok("切时长均在 2–5s（容忍5.5）");
  },
  B04: (ctx) => {
    const offenders: string[] = [];
    let nodeId: string | undefined;
    for (const seg of ctx.segments) {
      const range = beatRangeOf(ctx, seg);
      if (!range) continue;
      const claimed = ctx.firstBeats.slice(range[0], range[1] + 1);
      const est = estimateScriptSeconds(claimed);
      const dur = Number(seg.data.duration ?? 0);
      if (est > dur + 1e-9) {
        offenders.push(`${seg.title} 认领节拍折算 ${est.toFixed(1)}s 装不进段时长 ${dur}s`);
        nodeId ??= seg.id;
      }
    }
    return offenders.length ? bad(listOf(offenders), nodeId, "data.duration")
      : ok("认领台词均装得进段时长");
  },
  B05: (ctx) => {
    const total = ctx.segments.reduce((s, seg) => s + Number(seg.data.duration ?? 0), 0);
    const declared = [ctx.scripts[0]?.data.declaredTotalSeconds,
      ctx.outlines[0]?.data.declaredTotalSeconds,
      ...ctx.segments.map((s) => s.data.declaredTotalSeconds)]
      .map(Number).find((v) => v > 0) ?? 0;
    if (declared > 0) {
      const dev = Math.abs(total - declared) / declared;
      return dev <= 0.15
        ? ok(`集总时长 ${total}s / 申报 ${declared}s，偏差 ${(dev * 100).toFixed(0)}%≤15%`)
        : bad(`集总时长 ${total}s 与申报 ${declared}s 偏差 ${(dev * 100).toFixed(0)}%>15%`,
          ctx.segments[0]?.id, "data.declaredTotalSeconds");
    }
    return total > 0 ? ok(`集总时长 ${total}s`)
      : bad("分镜段总时长为 0", ctx.segments[0]?.id, "data.duration");
  },
  B06: ({ segments }) => {
    const offenders: string[] = [];
    let nodeId: string | undefined;
    for (const seg of segments) {
      const segSplit = hasText(seg.data.splitPlan);
      if (arr(seg.data.subjects).length > 3 && !segSplit) {
        offenders.push(`${seg.title} 同框 ${arr(seg.data.subjects).length} 人>3 且无拆解方案`);
        nodeId ??= seg.id;
      }
      shotsOf(seg).forEach((shot, i) => {
        const n = arr(shot.subjects).length;
        if (n > 3 && !segSplit && !hasText(shot.splitPlan)) {
          offenders.push(`${seg.title} 切${i + 1} 同框 ${n} 人>3 且无拆解方案`);
          nodeId ??= seg.id;
        }
      });
    }
    return offenders.length ? bad(listOf(offenders), nodeId, "data.shots.subjects")
      : ok("同框均 ≤3 人（超框均有拆解方案）");
  },
  B07: (ctx) => {
    const broken = ctx.p.edges.filter((e) => !ctx.byId.has(e.source) || !ctx.byId.has(e.target));
    return broken.length === 0
      ? ok(`全部 ${ctx.p.edges.length} 条连线引用有效`)
      : bad(`${broken.length} 条连线指向不存在的节点：${listOf(broken.map((e) => e.id))}`,
        undefined, "edges");
  },
  B08: ({ segments }) => {
    const offenders: string[] = [];
    let nodeId: string | undefined;
    for (const seg of segments) {
      shotsOf(seg).forEach((shot, i) => {
        if (!hasText(rec(shot.composition).shotSize)) {
          offenders.push(`${seg.title} 切${i + 1} 未登记景别`); nodeId ??= seg.id;
        }
        if (!hasText(shot.frame)) {
          offenders.push(`${seg.title} 切${i + 1} frame 为空`); nodeId ??= seg.id;
        }
      });
    }
    return offenders.length ? bad(listOf(offenders), nodeId, "data.shots.frame")
      : ok("每切景别已登记且 frame 非空");
  },
  B09: ({ segments }) => {
    const vocab = ["固定", "缓推", "推近", "拉远", "摇镜", "跟拍", "升降",
      "环绕", "手持", "俯拍", "仰拍", "横移", "静止"];
    const offenders: string[] = [];
    let nodeId: string | undefined;
    for (const seg of segments) {
      shotsOf(seg).forEach((shot, i) => {
        const movement = text(rec(shot.composition).movement);
        if (movement && !vocab.some((v) => movement.includes(v))) {
          offenders.push(`${seg.title} 切${i + 1} 运镜「${movement}」不在词表内`);
          nodeId ??= seg.id;
        }
      });
    }
    return offenders.length ? bad(listOf(offenders), nodeId, "data.shots.composition.movement")
      : ok("运镜均在词表内");
  },
  B10: (ctx) => {
    const refRoles = new Set(["character-ref", "scene-ref", "prop-ref", "first-frame", "last-frame"]);
    const offenders: string[] = [];
    let nodeId: string | undefined;
    for (const seg of ctx.segments) {
      const edgeRefs = ctx.p.edges.filter((e) => e.target === seg.id && refRoles.has(e.role)).length;
      const declared = arr(seg.data.referenceImages).length;
      const n = Math.max(edgeRefs, declared);
      if (n > 9) {
        offenders.push(`${seg.title} 参考图 ${n} 张>9`); nodeId ??= seg.id;
      }
    }
    return offenders.length ? bad(listOf(offenders), nodeId, "data.referenceImages")
      : ok("单段参考图均 ≤9 张");
  },
  B11: (ctx) => {
    const offenders: string[] = [];
    let nodeId: string | undefined;
    for (const seg of ctx.segments) {
      const range = beatRangeOf(ctx, seg);
      if (!range) continue;
      const lines = ctx.firstBeats.slice(range[0], range[1] + 1)
        .filter((b) => b.kind !== "action" && b.text);
      if (!lines.length) continue;
      const { prompt } = compileSegment(ctx.p, seg, "seedance");
      for (const line of lines) {
        if (!prompt.includes(line.text)) {
          offenders.push(`${seg.title} 提示词缺台词「${line.text}」`);
          nodeId ??= seg.id;
        }
      }
    }
    return offenders.length ? bad(listOf(offenders), nodeId, "data.beatRange")
      : ok("认领台词逐字进 Seedance 提示词");
  },
  B12: ({ segments }) => {
    const offenders: string[] = [];
    let nodeId: string | undefined;
    for (const seg of segments) {
      shotsOf(seg).forEach((shot, i) => {
        if (hasText(shot.frame) && !CJK.test(text(shot.frame))) {
          offenders.push(`${seg.title} 切${i + 1} frame 非中文`); nodeId ??= seg.id;
        }
      });
    }
    return offenders.length ? bad(listOf(offenders), nodeId, "data.shots.frame")
      : ok("frame 均为中文描述");
  },
  B13: ({ segments }) => {
    const fields: [string, string][] = [
      ["shotSize", "景别"], ["angle", "机位"], ["movement", "运镜"],
      ["lighting", "光照"], ["subject", "主体"], ["background", "背景"],
    ];
    const offenders: string[] = [];
    let nodeId: string | undefined;
    for (const seg of segments) {
      shotsOf(seg).forEach((shot, i) => {
        const comp = rec(shot.composition);
        const missing = fields.filter(([k]) => !hasText(comp[k])).map(([, label]) => label);
        if (missing.length) {
          offenders.push(`${seg.title} 切${i + 1} 六构图缺${missing.join("、")}`);
          nodeId ??= seg.id;
        }
      });
    }
    return offenders.length ? bad(listOf(offenders), nodeId, "data.shots.composition")
      : ok("每切六构图字段齐全");
  },
  B14: (ctx) => {
    const offenders: string[] = [];
    let nodeId: string | undefined;
    const starts = new Map<number, string>();
    for (const seg of ctx.segments) {
      const range = beatRangeOf(ctx, seg);
      if (!range) continue;
      const prev = starts.get(range[0]);
      if (prev) {
        offenders.push(`${seg.title} 与 ${prev} beatRange 起点同为 ${range[0]}，段号重号`);
        nodeId ??= seg.id;
      } else starts.set(range[0], seg.title);
    }
    const sourceType: Record<string, string> = {
      "character-ref": "character", "scene-ref": "scene", "prop-ref": "prop",
      "beat-claim": "script", blocking: "staging", voice: "character",
    };
    for (const e of ctx.p.edges) {
      const expected = sourceType[e.role];
      if (!expected) continue;
      const src = ctx.byId.get(e.source);
      const tgt = ctx.byId.get(e.target);
      if (!src || !tgt) continue; // 断裂引用归 B07
      if (src.type !== expected) {
        offenders.push(`${e.role} 连线源「${src.title}」是 ${src.type}，须为 ${expected}`);
        nodeId ??= src.id;
      }
      if (e.role === "beat-claim" && tgt.type !== "segment") {
        offenders.push(`beat-claim 连线目标「${tgt.title}」是 ${tgt.type}，须为 segment`);
        nodeId ??= tgt.id;
      }
    }
    return offenders.length ? bad(listOf(offenders), nodeId, "edges")
      : ok("段号不重号，引用类型对账一致");
  },
};

/** 跑全部 60 道门：恰好 60 条聚合判定，按目录顺序 O01…B14 */
export function runGates(p: Project): GateResult[] {
  const ctx = buildCtx(p);
  return GATE_CATALOG.map((entry) => {
    let verdict: Verdict;
    try {
      const fn = GATES[entry.no];
      verdict = fn ? fn(ctx) : bad(`门 ${entry.no} 未实现`);
    } catch (err) {
      verdict = bad(`门 ${entry.no} 执行异常：${err instanceof Error ? err.message : String(err)}`);
    }
    return {
      gateId: entry.gateId,
      no: entry.no,
      name: entry.name,
      stage: entry.stage,
      passed: verdict.passed,
      message: verdict.message,
      nodeId: verdict.nodeId,
      field: verdict.field,
      fix: verdict.passed ? undefined : entry.fix,
      severity: "error" as const,
    };
  });
}
