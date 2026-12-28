import type { CanvasNode, Project } from "./types";

/**
 * 双协议提示词编译器（§7.3）：同一份协议无关镜头数据 → Seedance / MiniMax H3 两种提示词。
 * 规则：frame 直呼角色名指向参考图；视频正文用通用身份不写人名；参考素材按引用角色编号。
 */
export interface CompiledPrompt { protocol: "seedance" | "minimax-h3"; prompt: string; references: string[] }

function referencesOf(p: Project, seg: CanvasNode): { label: string; role: string }[] {
  const byId = new Map(p.nodes.map((n) => [n.id, n]));
  return p.edges
    .filter((e) => e.target === seg.id && ["character-ref", "scene-ref", "prop-ref"].includes(e.role))
    .map((e) => ({ label: byId.get(e.source)?.title ?? e.source, role: e.role }));
}

export function compileSegment(p: Project, seg: CanvasNode, protocol: "seedance" | "minimax-h3"): CompiledPrompt {
  const refs = referencesOf(p, seg);
  const shots = (seg.data.shots as { duration: number; frame: string }[]) ?? [];
  const blocking = p.edges.find((e) => e.target === seg.id && e.role === "blocking");
  const blockingNode = blocking ? p.nodes.find((n) => n.id === blocking.source) : undefined;
  const refText = refs.map((r, i) => `@图${i + 1}=${r.label}`).join("，");
  const shotText = shots.map((s, i) => `切${i + 1}（${s.duration}s）：${s.frame}`).join("；");
  // 台词逐字进提示词（节拍认领对账）：Seedance 用 {}、H3 用 <d>[Chinese]…</d>
  const scriptNode = p.nodes.find((n) => n.type === "script");
  const beats = (scriptNode?.data.beats as { kind: string; text: string; speaker?: string }[]) ?? [];
  const range = seg.data.beatRange as [number, number] | undefined;
  const lines = range
    ? beats.slice(range[0], range[1] + 1).filter((b) => b.kind !== "action")
    : [];
  const dialogueText = lines.length
    ? protocol === "seedance"
      ? `台词：${lines.map((l) => `{${l.text}}`).join(" ")}`
      : `台词：${lines.map((l) => `<d>[Chinese]${l.text}</d>`).join(" ")}`
    : "";
  const common = [
    refText && `参考素材：${refText}`,
    blockingNode && `开场站位：${String(blockingNode.data.blockingSentence ?? "")}`,
    shotText,
    dialogueText,
    seg.data.soundscape && `声景：${String(seg.data.soundscape)}`,
    seg.data.music && `配乐：${String(seg.data.music)}`,
    `画幅 ${p.meta.aspect}，${p.meta.style}，人物面孔与参考图保持一致`,
  ].filter(Boolean).join("\n");
  const prompt = protocol === "seedance"
    ? `[Seedance 参考生视频]\n${common}\n时长 ${String(seg.data.duration)}s，镜头运动平稳，禁止多余文字与水印。`
    : `[MiniMax H3 全能参考]\n${common}\n总时长 ${String(seg.data.duration)}s，按切顺序生成，禁止多余文字与水印。`;
  return { protocol, prompt, references: refs.map((r) => r.label) };
}

/** SRT 字幕：由台词本程序生成、时间码按句序均分段时长（MVP 简化对齐） */
export function buildSrt(p: Project): string {
  const voice = p.nodes.find((n) => n.type === "voice");
  const lines = (voice?.data.lines as { speaker: string; text: string }[]) ?? [];
  const fmt = (s: number) => {
    const m = Math.floor(s / 60), sec = Math.floor(s % 60), ms = Math.floor((s % 1) * 1000);
    return `00:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")},${String(ms).padStart(3, "0")}`;
  };
  let t = 0;
  return lines.map((l, i) => {
    const dur = Math.max(1.5, l.text.length / 4.5);
    const block = `${i + 1}\n${fmt(t)} --> ${fmt(t + dur)}\n${l.text}\n`;
    t += dur;
    return block;
  }).join("\n");
}
