import type { CanvasNode, Project } from "./types";

/**
 * 来源标注（shuohao character-refs / novel-characters 的 stated/inferred/default）：
 * 每个关键字段标明来历，stated 必须带原文逐字证据片段，inferred/default 如实承认是补的，
 * 防模型脑补与替用户做决定不说。数据挂在 node.data.sourceTags: SourceTag[]。
 */
export type SourceKind = "stated" | "inferred" | "default";

export const SOURCE_KIND_LABEL: Record<SourceKind, string> = {
  stated: "原文写明",
  inferred: "合理推断",
  default: "系统默认",
};

export interface SourceTag {
  /** 字段路径，如 profile / adaptation / hook / characterCards.0.arc */
  field: string;
  /** 展示名，如「沈青禾 · 人物设定」 */
  label: string;
  kind: SourceKind;
  /** stated 必填：原文逐字片段；inferred 填推断依据；default 填默认值来源 */
  evidence?: string;
  /** 字段当前值摘要（展示用） */
  value?: string;
}

export interface LocatedSourceTag extends SourceTag {
  nodeId: string;
  nodeTitle: string;
  nodeType: CanvasNode["type"];
}

const KINDS: SourceKind[] = ["stated", "inferred", "default"];

export function isSourceTag(v: unknown): v is SourceTag {
  if (!v || typeof v !== "object") return false;
  const t = v as Record<string, unknown>;
  return typeof t.field === "string" && typeof t.label === "string"
    && KINDS.includes(t.kind as SourceKind);
}

/** 读节点上的来源标注（容忍脏数据：非法条目丢弃） */
export function sourceTagsOf(node: Pick<CanvasNode, "data">): SourceTag[] {
  const raw = node.data?.sourceTags;
  return Array.isArray(raw) ? raw.filter(isSourceTag) : [];
}

/** 全项目来源标注汇总（企划案/检查器共用） */
export function collectSourceTags(p: Pick<Project, "nodes">): LocatedSourceTag[] {
  return p.nodes.flatMap((n) =>
    sourceTagsOf(n).map((t) => ({ ...t, nodeId: n.id, nodeTitle: n.title, nodeType: n.type })));
}

export function filterSourceTags<T extends SourceTag>(
  tags: T[], filter: SourceKind | "all",
): T[] {
  return filter === "all" ? tags : tags.filter((t) => t.kind === filter);
}

export function sourceTagStats(tags: SourceTag[]): Record<SourceKind, number> {
  const out: Record<SourceKind, number> = { stated: 0, inferred: 0, default: 0 };
  for (const t of tags) out[t.kind]++;
  return out;
}

/**
 * 证据对账：stated 的 evidence 必须能在小说原文中逐字找到（空白归一后比对）。
 * 返回对不上的标注（质量门 source-evidence-verbatim 用）。
 */
export function unverifiedStatedTags(
  tags: SourceTag[], novelText: string,
): SourceTag[] {
  const norm = (s: string) => s.replace(/\s+/g, "");
  const hay = norm(novelText ?? "");
  return tags.filter((t) => {
    if (t.kind !== "stated") return false;
    if (!t.evidence?.trim()) return true;
    // 原文缺失（未粘贴）时不判死：无从对账，交给 source-tags-present 门提示补原文
    if (!hay) return false;
    return !hay.includes(norm(t.evidence));
  });
}

/**
 * 给骨架/Mock 初稿补默认来源标注（确定性生成，不冒充原文）：
 * 角色设定、场景锚点、道具、钩子悬念、改编说明各一条；
 * 若原文里能找到角色名/道具名，stated 并附逐字片段，否则 inferred/default 如实标。
 * 已有标注的节点不覆盖。返回新 Project（不改入参）。
 */
export function withDefaultSourceTags(p: Project): Project {
  const novel = p.novel?.text ?? "";
  const snippet = (needle: string): string | undefined => {
    const i = novel.indexOf(needle);
    if (i < 0 || !needle) return undefined;
    return novel.slice(Math.max(0, i - 12), i + needle.length + 18).replace(/\s+/g, " ").trim();
  };
  const cleanName = (title: string) => title.replace(/[（(].*?[）)]/g, "").trim();
  const nodes = p.nodes.map((n) => {
    if (sourceTagsOf(n).length) return n;
    const tags: SourceTag[] = [];
    const name = cleanName(n.title);
    const ev = snippet(name);
    if (n.type === "character") {
      tags.push({
        field: "profile", label: `${name} · 人物设定`,
        kind: ev ? "stated" : "inferred",
        evidence: ev ?? "原文未直接描写该角色外貌，按题材与定位推断补全，锚点确认时请核对",
        value: String(n.data.profile ?? ""),
      });
      tags.push({
        field: "voicePrompt", label: `${name} · 音色提示`, kind: "default",
        evidence: "系统按主/配角定位给的默认音色，配音前可在检查器改",
        value: String(n.data.voicePrompt ?? ""),
      });
    } else if (n.type === "scene") {
      tags.push({
        field: "anchors", label: `${name} · 一致性锚点`,
        kind: ev ? "stated" : "inferred",
        evidence: ev ?? "场景锚点按题材推断，认图后以场景图实有物件为准",
        value: ((n.data.anchors as string[]) ?? []).join("、"),
      });
    } else if (n.type === "prop") {
      tags.push({
        field: "variants", label: `${name} · 道具变体`,
        kind: ev ? "stated" : "inferred",
        evidence: ev ?? "道具变体按叙事功能推断，特写集数确认后锁定",
        value: ((n.data.variants as string[]) ?? []).join("、"),
      });
    } else if (n.type === "outline") {
      tags.push({
        field: "adaptation", label: "改编说明 · 取舍依据", kind: "inferred",
        evidence: "改编取舍由系统按集数/时长推导，骨架拍板时确认砍线与合并人物",
        value: String(n.data.adaptation ?? "").slice(0, 60),
      });
      tags.push({
        field: "hook", label: "第1集钩子", kind: "inferred",
        evidence: "钩子从分集梗概推导，冷开场兑现点在剧本第1拍",
        value: String(n.data.hook ?? ""),
      });
      tags.push({
        field: "suspense", label: "第1集结尾悬念", kind: "inferred",
        evidence: "悬念从分集梗概推导，落在剧本结尾拍",
        value: String(n.data.suspense ?? ""),
      });
    } else if (n.type === "script") {
      tags.push({
        field: "beats", label: "剧本节拍流", kind: "inferred",
        evidence: "节拍由大纲钩子/悬念推导成戏，台词为改编创作，非原文逐字",
      });
    } else if (n.type === "staging") {
      tags.push({
        field: "placements", label: "开场站位", kind: "default",
        evidence: "系统默认站位，认图后拖拽调整，走位句程序生成",
      });
    }
    if (!tags.length) return n;
    return { ...n, data: { ...n.data, sourceTags: tags } };
  });
  return { ...p, nodes };
}
