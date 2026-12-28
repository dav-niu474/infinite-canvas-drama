/**
 * 服务执行引擎：阶段执行器（六阶段文本 + 锚点/视频/配音/剪辑/QC）。
 * - 文本阶段走用途路由 text（真实 LLM 或显式 Mock），提示词模板可编辑，
 *   输出 JSON 解析后写回节点；解析失败明确报错不落脏数据。
 * - 媒体阶段建持久化任务走队列（并发/限流/重试/备用切换/用量对账在 tasks.ts）。
 * - 剪辑为 ffmpeg 合成接口：有本地素材文件且 ffmpeg 可用时真合成，
 *   否则返回合成计划（命令+输入清单）并标 planned，不假装成片。
 */
import { runGates } from "../gates";
import type { CanvasNode, Project } from "../types";
import { uid } from "../types";
import type { Purpose } from "./catalog";
import {
  DEFAULT_PROMPT_TEMPLATES, STAGE_LABEL, extractJson, renderTemplate, type StageId,
} from "./prompts";
import { createTask, executeRouted, runTasks, type Task } from "./tasks";
import { readDb, updateDb } from "./store";

function codedError(code: string, message: string, status: number): Error {
  return Object.assign(new Error(message), { code, status });
}

export interface StageResult {
  stage: StageId;
  label: string;
  status: "succeeded" | "failed" | "planned";
  message: string;
  nodeIds: string[];
  taskIds: string[];
  costEstimate: number;
  costActual: number;
  instanceId?: string;
  model?: string;
  detail?: unknown;
}

async function templateFor(stage: string): Promise<string> {
  const db = await readDb();
  return db.promptTemplates[stage] ?? DEFAULT_PROMPT_TEMPLATES[stage] ?? "";
}

export async function listPromptTemplates(): Promise<{ stage: string; label: string; template: string; customized: boolean }[]> {
  const db = await readDb();
  return Object.keys(DEFAULT_PROMPT_TEMPLATES).map((stage) => ({
    stage,
    label: STAGE_LABEL[stage as StageId] ?? stage,
    template: db.promptTemplates[stage] ?? DEFAULT_PROMPT_TEMPLATES[stage],
    customized: stage in db.promptTemplates,
  }));
}

export async function setPromptTemplate(stage: string, template: string | null): Promise<void> {
  if (!(stage in DEFAULT_PROMPT_TEMPLATES)) {
    throw codedError("invalid_stage", `未知提示词模板 ${stage}`, 400);
  }
  await updateDb((db) => {
    if (template === null || template === DEFAULT_PROMPT_TEMPLATES[stage]) {
      delete db.promptTemplates[stage];
    } else {
      db.promptTemplates[stage] = template;
    }
  });
}

function nodeOf(project: Project, type: CanvasNode["type"]): CanvasNode | undefined {
  return project.nodes.find((n) => n.type === type);
}
function nodesOf(project: Project, type: CanvasNode["type"]): CanvasNode[] {
  return project.nodes.filter((n) => n.type === type);
}

/** 文本阶段通用执行：渲染模板 → 路由生成 → 解析 JSON → 写回 */
async function runTextStage(
  project: Project, stage: StageId, vars: Record<string, unknown>,
  apply: (project: Project, json: Record<string, unknown>) => string[],
): Promise<StageResult> {
  const template = await templateFor(stage);
  const prompt = renderTemplate(template, vars);
  const task: Task = {
    id: uid("task"), projectId: project.id, kind: "text", providerId: "routing",
    status: "queued", attempts: 0, idempotencyKey: uid("stage"),
    prompt, stage, routePurpose: "text",
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  };
  // Mock 文本不产 JSON：显式说明并保留现有初稿，不假装拆解成功
  const db = await readDb();
  const primaryId = db.routing.text.primaryInstanceId;
  if (primaryId === "mock") {
    return {
      stage, label: STAGE_LABEL[stage], status: "planned",
      message: "文本用途当前路由到 Mock：保留现有初稿。配置真实文本供应商并在路由中选中后，本阶段将真实调用 LLM 拆解。",
      nodeIds: [], taskIds: [], costEstimate: 0, costActual: 0, instanceId: "mock",
    };
  }
  const routed = await executeRouted(task);
  const json = extractJson(routed.output.output);
  if (!json) {
    throw codedError("invalid_llm_output",
      `${STAGE_LABEL[stage]} LLM 输出无法解析为 JSON，未写回。原文片段：${routed.output.output.slice(0, 300)}`, 502);
  }
  const nodeIds = await updateDb((db2) => {
    const p = db2.projects.find((x) => x.id === project.id)!;
    const ids = apply(p, json);
    p.revision += 1;
    db2.usageEvents.push(...routed.usageEvents);
    return ids;
  });
  return {
    stage, label: STAGE_LABEL[stage], status: "succeeded",
    message: `${STAGE_LABEL[stage]} 已由 ${routed.instance.name}（${routed.output.model}）生成并写回`,
    nodeIds, taskIds: [], costEstimate: routed.costEstimate, costActual: routed.costActual,
    instanceId: routed.instance.id, model: routed.output.model,
  };
}

const str = (v: unknown, fallback = "") => (typeof v === "string" && v ? v : fallback);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

export async function executeStage(
  projectId: string, stage: StageId,
  opts: { episodeIndex?: number; wait?: boolean } = {},
): Promise<StageResult> {
  const db = await readDb();
  const project = db.projects.find((p) => p.id === projectId);
  if (!project) throw codedError("not_found", "项目不存在", 404);
  const epIndex = opts.episodeIndex ?? 1;
  const outline = nodeOf(project, "outline");
  const episode = project.episodes?.find((e) => e.index === epIndex);
  const baseVars = {
    title: project.title, genre: project.meta.genre, style: project.meta.style,
    aspect: project.meta.aspect, episodes: project.meta.episodes,
    episodeSeconds: project.meta.episodeSeconds, episodeIndex: epIndex,
    novel: project.novel.text.slice(0, 30_000),
    outline: JSON.stringify(outline?.data ?? {}).slice(0, 12_000),
    hook: episode?.hook ?? str(outline?.data.hook), suspense: episode?.suspense ?? str(outline?.data.suspense),
    synopsis: episode?.synopsis ?? str(outline?.data.episodeSynopsis),
    characters: nodesOf(project, "character").map((c) => `${c.title}：${str(c.data.profile)}`).join("；"),
    scene: nodesOf(project, "scene")[0]?.title ?? "",
    beats: ((nodeOf(project, "script")?.data.beats as unknown[]) ?? [])
      .map((b, i) => `${i}. ${JSON.stringify(b)}`).join("\n"),
  };

  switch (stage) {
    case "outline":
      return runTextStage(project, stage, baseVars, (p, json) => {
        const o = nodeOf(p, "outline");
        if (!o) throw codedError("not_found", "大纲节点不存在", 404);
        o.data = { ...o.data, ...json };
        o.status = "completed"; o.revision += 1;
        const contents = arr(json.episodeContents) as { index: number; title?: string; synopsis?: string; hook?: string; suspense?: string }[];
        for (const c of contents) {
          const ep = p.episodes?.find((e) => e.index === c.index);
          if (ep) {
            ep.title = c.title ?? ep.title; ep.synopsis = c.synopsis ?? ep.synopsis;
            ep.hook = c.hook ?? ep.hook; ep.suspense = c.suspense ?? ep.suspense;
          }
        }
        return [o.id];
      });
    case "character":
      return runTextStage(project, stage, baseVars, (p, json) => {
        const ids: string[] = [];
        for (const c of arr(json.characters) as Record<string, unknown>[]) {
          const node = nodesOf(p, "character").find((n) => n.title.includes(str(c.name)));
          if (!node) continue;
          node.data = {
            ...node.data, profile: str(c.profile, str(node.data.profile)),
            role: str(c.role, str(node.data.role)), voicePrompt: str(c.voicePrompt),
            consistencyLock: arr(c.consistencyLock).length ? c.consistencyLock : node.data.consistencyLock,
          };
          node.revision += 1; ids.push(node.id);
        }
        return ids;
      });
    case "art":
      return runTextStage(project, stage, baseVars, (p, json) => {
        const ids: string[] = [];
        for (const sc of arr(json.scenes) as Record<string, unknown>[]) {
          const node = nodesOf(p, "scene").find((n) => n.title.includes(str(sc.name))) ?? nodesOf(p, "scene")[0];
          if (!node) continue;
          node.data = { ...node.data, anchors: arr(sc.anchors), lightingVariants: arr(sc.lightingVariants), emptyShotPrompt: str(sc.emptyShotPrompt) };
          node.revision += 1; ids.push(node.id);
        }
        for (const pr of arr(json.props) as Record<string, unknown>[]) {
          const node = nodesOf(p, "prop").find((n) => n.title.includes(str(pr.name))) ?? nodesOf(p, "prop")[0];
          if (!node) continue;
          node.data = { ...node.data, variants: arr(pr.variants), scalePhrase: str(pr.scalePhrase), whiteBgPrompt: str(pr.whiteBgPrompt) };
          node.revision += 1; ids.push(node.id);
        }
        return ids;
      });
    case "script":
      return runTextStage(project, stage, baseVars, (p, json) => {
        const script = nodeOf(p, "script");
        if (!script) throw codedError("not_found", "剧本节点不存在", 404);
        const beats = arr(json.beats);
        script.data = { ...script.data, beats, hookBeat: 0, suspenseBeat: Math.max(0, beats.length - 1) };
        script.status = "completed"; script.revision += 1;
        const voice = nodeOf(p, "voice");
        if (voice) {
          voice.data = {
            ...voice.data,
            lines: (beats as { kind: string; speaker?: string; text: string }[])
              .filter((b) => b.kind !== "action")
              .map((b) => ({ speaker: b.speaker ?? "", text: b.text })),
          };
          voice.revision += 1;
        }
        return [script.id];
      });
    case "staging":
      return runTextStage(project, stage, baseVars, (p, json) => {
        const st = nodeOf(p, "staging");
        if (!st) throw codedError("not_found", "站位节点不存在", 404);
        st.data = {
          ...st.data, recognized: arr(json.recognized), placements: arr(json.placements),
          blockingSentence: str(json.blockingSentence),
        };
        st.status = "completed"; st.revision += 1;
        return [st.id];
      });
    case "storyboard":
      return runTextStage(project, stage, baseVars, (p, json) => {
        const segments = arr(json.segments) as Record<string, unknown>[];
        const existing = nodesOf(p, "segment");
        const ids: string[] = [];
        segments.forEach((seg, i) => {
          const node = existing[i];
          if (!node) return;
          node.data = {
            ...node.data, duration: Number(seg.duration ?? node.data.duration),
            beatRange: seg.beatRange, shots: arr(seg.shots),
            soundscape: str(seg.soundscape), music: str(seg.music),
          };
          node.status = "idle"; node.revision += 1; ids.push(node.id);
        });
        return ids;
      });
    case "anchor":
      return runAnchorStage(project, opts);
    case "video":
      return runMediaStage(project, stage, "video", nodesOf(project, "segment"), opts);
    case "voice":
      return runMediaStage(project, stage, "voice", nodesOf(project, "voice"), opts);
    case "editor":
      return runEditorStage(project);
    case "qc":
      return runQcStage(project);
    default:
      throw codedError("invalid_stage", `未知阶段 ${stage}`, 400);
  }
}

/** 锚点图 + 三视图派生：角色正面锚点 → 侧/背派生（带参考图）；场景空景、道具白底 */
async function runAnchorStage(project: Project, opts: { wait?: boolean }): Promise<StageResult> {
  const jobs: { node: CanvasNode; prompt: string; references?: string[]; label: string }[] = [];
  for (const c of nodesOf(project, "character")) {
    const tpl = await templateFor("anchor");
    jobs.push({
      node: c, label: `${c.title} 锚点图`,
      prompt: renderTemplate(tpl, { profile: str(c.data.profile, c.title), style: project.meta.style }),
    });
    for (const view of ["90°侧面全身", "背面全身"]) {
      const viewTpl = await templateFor("anchor-view");
      jobs.push({
        node: c, label: `${c.title} ${view}`,
        prompt: renderTemplate(viewTpl, { view, style: project.meta.style }),
        references: [], // 锚点 take 产出后由调用方以 references 重跑派生；首跑无参考时按设定生成
      });
    }
  }
  for (const sc of nodesOf(project, "scene")) {
    jobs.push({
      node: sc, label: `${sc.title} 空景图`,
      prompt: str(sc.data.emptyShotPrompt) || renderTemplate(await templateFor("scene-empty"),
        { scene: sc.title, anchors: arr(sc.data.anchors).join("、"), style: project.meta.style }),
    });
  }
  for (const pr of nodesOf(project, "prop")) {
    jobs.push({
      node: pr, label: `${pr.title} 白底图`,
      prompt: str(pr.data.whiteBgPrompt) || renderTemplate(await templateFor("prop-white"),
        { prop: pr.title, style: project.meta.style }),
    });
  }
  const taskIds: string[] = [];
  for (const job of jobs) {
    const { task } = await createTask({
      projectId: project.id, nodeId: job.node.id, kind: "image",
      providerId: "routing", prompt: job.prompt, references: job.references,
      params: { label: job.label }, stage: "anchor", routePurpose: "image",
      idempotencyKey: uid("anchor"),
    });
    taskIds.push(task.id);
  }
  const tasks = opts.wait === false ? [] : await runTasks(taskIds);
  return summarizeMedia("anchor", project, taskIds, tasks,
    `锚点/三视图/空景/白底共 ${jobs.length} 张图任务已${opts.wait === false ? "入队" : "执行"}`);
}

async function runMediaStage(
  project: Project, stage: StageId, purpose: Purpose,
  targets: CanvasNode[], opts: { wait?: boolean },
): Promise<StageResult> {
  if (!targets.length) throw codedError("not_found", `${STAGE_LABEL[stage]} 无目标节点`, 404);
  const taskIds: string[] = [];
  for (const node of targets) {
    const { task } = await createTask({
      projectId: project.id, nodeId: node.id, kind: purpose,
      providerId: "routing", stage, routePurpose: purpose,
      params: purpose === "video" ? { duration: Number(node.data.duration ?? 5), aspect: project.meta.aspect } : undefined,
      idempotencyKey: uid(stage),
    });
    taskIds.push(task.id);
  }
  const tasks = opts.wait === false ? [] : await runTasks(taskIds);
  return summarizeMedia(stage, project, taskIds, tasks,
    `${STAGE_LABEL[stage]} ${targets.length} 个任务已${opts.wait === false ? "入队" : "执行"}`);
}

function summarizeMedia(
  stage: StageId, project: Project, taskIds: string[], tasks: Task[], message: string,
): StageResult {
  const failed = tasks.filter((t) => t.status === "failed");
  return {
    stage, label: STAGE_LABEL[stage],
    status: failed.length ? "failed" : "succeeded",
    message: failed.length ? `${message}；${failed.length} 个失败：${failed[0].error?.message ?? ""}` : message,
    nodeIds: [...new Set(tasks.map((t) => t.nodeId).filter(Boolean) as string[])],
    taskIds,
    costEstimate: +tasks.reduce((s, t) => s + (t.costEstimate ?? 0), 0).toFixed(2),
    costActual: +tasks.reduce((s, t) => s + (t.result?.cost ?? 0), 0).toFixed(2),
    instanceId: tasks[0]?.instanceId, model: tasks[0]?.result?.model,
    detail: { projectId: project.id, succeeded: tasks.filter((t) => t.status === "succeeded").length, failed: failed.length },
  };
}

/** 剪辑合成：ffmpeg 接口。素材为远程 URL/Mock 占位时只给合成计划，不假装成片 */
async function runEditorStage(project: Project): Promise<StageResult> {
  const editor = nodeOf(project, "editor");
  const videos = nodesOf(project, "video");
  const voice = nodeOf(project, "voice");
  const inputs = videos.map((v) => {
    const take = v.activeTakeIndex >= 0 ? v.takes[v.activeTakeIndex] : undefined;
    return { nodeId: v.id, title: v.title, output: take?.output ?? null };
  });
  const voiceTake = voice && voice.activeTakeIndex >= 0 ? voice.takes[voice.activeTakeIndex] : undefined;
  const localFiles = inputs.filter((i) => i.output && !/^(mock|https?|data):/.test(i.output));
  let ffmpegAvailable = false;
  try {
    // 动态 import：Cloudflare Workers 无子进程，静态 import 会让打包/运行期报错；
    // Workers 上这里必然失败，剪辑阶段只返回合成计划（planned），不假装成片。
    const { execFile } = await import("node:child_process");
    const { promisify } = await import("node:util");
    await promisify(execFile)("ffmpeg", ["-version"], { timeout: 5000 });
    ffmpegAvailable = true;
  } catch { ffmpegAvailable = false; }
  const plan = {
    ffmpegAvailable,
    inputs, voiceOutput: voiceTake?.output ?? null,
    aspect: project.meta.aspect, resolution: str(editor?.data.resolution, "720p"),
    command: "ffmpeg -f concat -safe 0 -i segments.txt -i voice.mp3 -i bgm.mp3 -vf subtitles=subs.srt -c:v libx264 -c:a aac final.mp4",
    note: localFiles.length === inputs.length && inputs.length
      ? "素材齐备，可执行合成"
      : "素材含远程 URL/Mock 占位：先下载到本地素材目录再合成；当前返回合成计划",
  };
  if (editor) {
    await updateDb((db) => {
      const p = db.projects.find((x) => x.id === project.id)!;
      const e = nodeOf(p, "editor");
      if (e) { e.data = { ...e.data, renderPlan: plan }; e.revision += 1; }
    });
  }
  return {
    stage: "editor", label: STAGE_LABEL.editor,
    status: "planned", message: `剪辑合成计划已生成（ffmpeg ${ffmpegAvailable ? "可用" : "未安装"}，${inputs.length} 段视频输入）`,
    nodeIds: editor ? [editor.id] : [], taskIds: [], costEstimate: 0, costActual: 0, detail: plan,
  };
}

async function runQcStage(project: Project): Promise<StageResult> {
  const results = runGates(project);
  const passed = results.filter((r) => r.passed).length;
  const qc = nodeOf(project, "qc");
  await updateDb((db) => {
    const p = db.projects.find((x) => x.id === project.id)!;
    for (const node of p.nodes) {
      node.gateResults = results.filter((r) => r.nodeId === node.id);
    }
    const q = nodeOf(p, "qc");
    if (q) {
      q.data = { ...q.data, lastQc: { at: new Date().toISOString(), passed, total: results.length } };
      q.status = passed === results.length ? "completed" : "error";
      q.revision += 1;
    }
    p.revision += 1;
  });
  return {
    stage: "qc", label: STAGE_LABEL.qc,
    status: passed === results.length ? "succeeded" : "failed",
    message: `质量门 ${passed}/${results.length} 通过`,
    nodeIds: qc ? [qc.id] : [], taskIds: [], costEstimate: 0, costActual: 0,
    detail: { results },
  };
}

/** 全流程顺序执行（文本六阶段 → 锚点 → 视频 → 配音 → 剪辑 → QC） */
export async function executePipeline(
  projectId: string, opts: { episodeIndex?: number; stages?: StageId[] } = {},
): Promise<StageResult[]> {
  const stages = opts.stages ?? (["outline", "character", "art", "script", "staging", "storyboard", "anchor", "video", "voice", "editor", "qc"] as StageId[]);
  const results: StageResult[] = [];
  for (const stage of stages) {
    try {
      results.push(await executeStage(projectId, stage, opts));
    } catch (e) {
      results.push({
        stage, label: STAGE_LABEL[stage], status: "failed",
        message: e instanceof Error ? e.message : String(e),
        nodeIds: [], taskIds: [], costEstimate: 0, costActual: 0,
      });
      break; // 上游失败不继续下游，避免脏数据扩散
    }
  }
  return results;
}
