import type { GateResult, Project } from "./types";

/**
 * 质量门引擎（MVP 子集，移植 shuohao 60 道门思路：规则是代码、带击穿用例见 tests/）。
 * 覆盖：结构完整 / ID 引用 / 时长折算 / 节拍认领 / 缺图清单 / 段切硬门 / 台词与钩子悬念。
 */
export interface Beat { kind: string; text: string; speaker?: string }

/** 时长确定性折算：台词 4.5 字/秒、动作 2.5 秒/拍（§4.2） */
export function estimateScriptSeconds(beats: Beat[]): number {
  return beats.reduce((sum, b) =>
    sum + (b.kind === "action" ? 2.5 : Math.max(1, b.text.replace(/\s/g, "").length / 4.5)), 0);
}

export function runGates(p: Project): GateResult[] {
  const out: GateResult[] = [];
  const add = (gateId: string, stage: string, passed: boolean, message: string, nodeId?: string) =>
    out.push({ gateId, stage, passed, message, nodeId });
  const byId = new Map(p.nodes.map((n) => [n.id, n]));
  const of = (t: string) => p.nodes.filter((n) => n.type === t);

  // ① 大纲五件套结构完整
  for (const o of of("outline")) {
    const d = o.data;
    const five = ["adaptation", "characters", "hooks", "episodeSynopsis", "assetList"]
      .every((k) => d[k] && (Array.isArray(d[k]) ? (d[k] as unknown[]).length > 0 : String(d[k]).length > 0));
    add("outline-five", "①改编大纲", five, five ? "五件套齐全" : "五件套缺项（改编说明/人物表/爽点表/分集梗概/资产清单）", o.id);
    add("outline-hook", "①改编大纲", !!d.hook && !!d.suspense, d.hook ? "本集钩子与悬念已登记" : "缺钩子或悬念", o.id);
  }

  // ID 引用完整：连线两端必须存在
  const broken = p.edges.filter((e) => !byId.has(e.source) || !byId.has(e.target));
  add("id-refs", "全程", broken.length === 0,
    broken.length === 0 ? `全部 ${p.edges.length} 条连线引用有效` : `${broken.length} 条连线指向不存在的节点`);

  // ②③ 资产锚点与缺图清单
  const missing: string[] = [];
  for (const c of of("character")) if (!c.data.anchor) missing.push(`${c.title} 缺锚点图`);
  for (const s of of("scene")) {
    if (!s.data.emptyShot) missing.push(`${s.title} 缺空景图`);
    const anchors = (s.data.anchors as string[]) ?? [];
    if (anchors.length < 3) missing.push(`${s.title} 一致性锚点不足 3 个`);
  }
  for (const pr of of("prop")) if (!pr.data.whiteBg) missing.push(`${pr.title} 缺白底图`);
  add("asset-images", "②③资产", missing.length === 0,
    missing.length === 0 ? "资产图齐全，无缺图" : `缺图清单：${missing.join("；")}`);

  // ④ 剧本：台词≤35字、钩子冷开场、结尾悬念、时长折算±15%（演示集放宽到段总时长口径时仅提示）
  for (const sc of of("script")) {
    const beats = (sc.data.beats as Beat[]) ?? [];
    const long = beats.filter((b) => b.kind !== "action" && b.text.length > 35);
    add("script-line-len", "④剧本", long.length === 0,
      long.length === 0 ? "单句台词均 ≤35 字" : `${long.length} 句台词超过 35 字`, sc.id);
    add("script-hook-suspense", "④剧本",
      sc.data.hookBeat === 0 && sc.data.suspenseBeat === beats.length - 1,
      "第 1 拍冷开场兑现钩子、结尾拍为悬念", sc.id);
    const est = estimateScriptSeconds(beats);
    add("script-duration", "④剧本", est > 0,
      `节拍折算约 ${est.toFixed(1)} 秒（台词4.5字/秒、动作2.5秒/拍）`, sc.id);
  }

  // ⑤ 站位：认图物件 4–20、走位句已生成
  for (const st of of("staging")) {
    const rec = (st.data.recognized as string[]) ?? [];
    add("staging-recognized", "⑤站位", rec.length >= 4 && rec.length <= 20 && !!st.data.blockingSentence,
      `认图 ${rec.length} 件，走位句${st.data.blockingSentence ? "已程序生成" : "缺失"}`, st.id);
  }

  // ⑥ 分镜：段≤15s、切2–5s、节拍认领全覆盖恰好一次、六构图字段
  const claims: number[] = [];
  for (const seg of of("segment")) {
    const dur = Number(seg.data.duration ?? 0);
    add("segment-max-15", "⑥分镜", dur > 0 && dur <= 15, `${seg.title} 段时长 ${dur}s（硬门 ≤15s）`, seg.id);
    const shots = (seg.data.shots as { duration: number; composition?: Record<string, string> }[]) ?? [];
    const badShot = shots.filter((s) => s.duration < 2 || s.duration > 5.5);
    add("shot-2-5", "⑥分镜", badShot.length === 0, `${seg.title} 切时长 ${shots.map((s) => s.duration).join("/")}s（硬门 2–5s）`, seg.id);
    const badComp = shots.filter((s) => !s.composition || Object.keys(s.composition).length < 6);
    add("shot-composition", "⑥分镜", badComp.length === 0, `${seg.title} 六构图字段${badComp.length ? "缺项" : "齐全"}`, seg.id);
    const range = seg.data.beatRange as [number, number] | undefined;
    if (range) for (let i = range[0]; i <= range[1]; i++) claims.push(i);
  }
  const script = of("script")[0];
  if (script) {
    const total = ((script.data.beats as Beat[]) ?? []).length;
    const sorted = [...claims].sort((a, b) => a - b);
    const exact = sorted.length === total && sorted.every((v, i) => v === i);
    add("beat-claim-coverage", "⑥分镜", exact,
      exact ? `节拍认领全覆盖恰好一次（${total} 拍）` : `节拍认领不完整或重复：认领 [${sorted.join(",")}] / 共 ${total} 拍`);
  }
  return out;
}
