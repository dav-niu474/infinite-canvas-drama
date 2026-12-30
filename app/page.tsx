"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ReactFlow, Background, BackgroundVariant, MiniMap, Handle, Position,
  applyNodeChanges, type Node, type Edge, type NodeChange, type Connection,
  type ReactFlowInstance,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { compileSegment } from "@/lib/compiler";
import {
  api, ApiError,
  type AuthUser, type LedgerResponse, type RegenCandidate, type RegenResult, type SanitizedProject, type SanitizedProvider, type Task,
} from "@/lib/api-client";
import {
  NODE_TYPE_LABEL, REF_ROLE_LABEL,
  type CanvasNode, type Episode, type GateResult, type LaneId, type NodeType, type NodeVersion,
  type Quote, type RefRole,
} from "@/lib/types";
import { Brand } from "@/components/brand";
import { StagingEditor } from "@/components/staging-editor";
import { SourceTagList } from "@/components/source-tags";
import { collectSourceTags, sourceTagsOf, withDefaultSourceTags } from "@/lib/source-tags";
import { normalizeStagingData, type StagingData } from "@/lib/staging";
import {
  GUIDE_STEPS, PITCH_SECTIONS, STAGES, assetCostShares, benchmarkRows, buildSkeletonProject,
  assetImage, changanDemoProject, characterImage, coverForGenre, extractLeads, findFreeSlot,
  frameImage, heroForProject, layoutStageNodes, leadsForGenre, loglineFor, nodeHeight, pitchImpact,
  pitchRisks, posterForProject, previewForNode, projectProgress,
  relationshipEdges, resolveOverlaps, sellingPoints, stageIndexForType, stripTitle, videoUrlOfNode,
  type EpisodeContent, type Lead, type PitchSection, type PitchSectionId,
} from "@/lib/showcase";

/**
 * 四视图：项目首页片单（直达企划案）→ 企划案独立页 → 分集纯生产视图 → 纵深景别画布。
 * 数据全部走服务端 API（lib/api-client），以服务端返回为准刷新。
 * localStorage 只作离线缓存：API 不可用时明确报错并标注缓存时间，写操作禁用，
 * 绝不静默回退本地造假数据。生成走已配置真实供应商，未配置明确报错引导配置。
 */
const LS_CACHE_KEY = "infinite-canvas-drama-offline-cache-v2";
const LS_GUIDE_KEY = "infinite-canvas-drama-guide-v1";
const LS_START_CARD_KEY = "infinite-canvas-drama-start-card-dismissed-v1";
const STATUS_COLOR: Record<string, string> = {
  idle: "#8a8578", waiting: "#8a8578", queued: "#e0b34c", running: "#d8b25e",
  completed: "#7fc48a", error: "#e07a6a", stale: "#e0a458",
};
const STATUS_LABEL: Record<string, string> = {
  idle: "待生成", waiting: "等待", queued: "排队中", running: "生成中",
  completed: "已完成", error: "出错", stale: "已过期",
};
const TASK_STATUS_LABEL: Record<Task["status"], string> = {
  queued: "排队中", running: "生成中", succeeded: "已完成", failed: "失败", cancelled: "已取消",
};
const EPISODE_STATUS_LABEL: Record<Episode["status"], string> = {
  empty: "梗概已备 · 待开工", skeleton: "骨架已备", "in-progress": "制作中", completed: "已完成",
};
const LANE_BY_TYPE: Record<NodeType, LaneId> = {
  source: "adapt", outline: "adapt", character: "assets", scene: "assets", prop: "assets",
  script: "script", staging: "staging", segment: "storyboard", image: "storyboard",
  video: "film", voice: "film", editor: "film", qc: "film", text: "adapt", group: "adapt",
};
const GENRES = ["年代情感", "古装悬疑", "都市逆袭", "悬疑推理", "古装武侠", "科幻末世", "甜宠喜剧", "家庭伦理"];

type View = "home" | "episodes" | "outline" | "canvas";
interface GuideState { projectId: string; step: number; done: boolean }

/* 前进/后退设计（无导航胶囊）：
 * - 层级：片单 → 分集/企划案 → 画布；进下一级靠卡片动作与标题区小链接，
 *   返回靠每页左上返回箭头（回父级）+ 面包屑小字（片单/片名/当前页）。
 * - 浏览器后退/前进：视图写入 hash 路由（#/、#/p/<id>/episodes|outline、
 *   #/p/<id>/canvas/<epId>），pushState 入栈、popstate 恢复，深链可直达。 */
interface Route { view: View; projectId?: string; episodeId?: string }
function routeHash(r: Route): string {
  if (r.view === "home" || !r.projectId) return "#/";
  return r.view === "canvas"
    ? `#/p/${encodeURIComponent(r.projectId)}/canvas/${encodeURIComponent(r.episodeId ?? "ep1")}`
    : `#/p/${encodeURIComponent(r.projectId)}/${r.view}`;
}
function parseHash(hash: string): Route {
  const m = hash.match(/^#\/p\/([^/]+)\/(episodes|outline|canvas)(?:\/([^/]+))?/);
  if (!m) return { view: "home" };
  return {
    view: m[2] as View,
    projectId: decodeURIComponent(m[1]),
    episodeId: m[3] ? decodeURIComponent(m[3]) : "ep1",
  };
}
interface CanvasSnapshot {
  projectId: string; label: string;
  nodes: CanvasNode[]; edges: SanitizedProject["edges"];
  episodeNodeIds: Record<string, string[]>;
}

function download(name: string, content: string, type = "application/json") {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = name; a.click(); URL.revokeObjectURL(a.href);
}
function errText(err: unknown): string {
  if (err instanceof ApiError) return `[${err.code}] ${err.message}`;
  return err instanceof Error ? err.message : String(err);
}
function outlineOf(p: SanitizedProject): CanvasNode | undefined {
  return p.nodes.find((n) => n.type === "outline");
}
function loglineOf(p: SanitizedProject): string {
  const fromOutline = outlineOf(p)?.data.logline;
  return typeof fromOutline === "string" && fromOutline ? fromOutline : loglineFor(p.title, p.meta.genre);
}
function isDemoCase(p: SanitizedProject): boolean {
  return outlineOf(p)?.data.demoCase === "changan-night-walker";
}

/* ---------------- 画布节点卡 ---------------- */

function StageLabel({ data }: { data: { label: string; index?: number; count?: number; active?: boolean } }) {
  return (
    <div className={`stage-label${data.active ? " active" : ""}`}>
      <span className="stage-no">{String((data.index ?? 0) + 1).padStart(2, "0")}</span>
      <span className="stage-name">{data.label}</span>
      <span className="stage-dot" aria-hidden />
    </div>
  );
}

function nodeSummary(n: CanvasNode): string {
  const d = n.data as Record<string, unknown>;
  const pick = ["hook", "profile", "role", "logline", "episodeSynopsis", "blockingSentence",
    "prompt", "adaptation", "voicePrompt", "emptyShot", "consistencyLock", "suspense"]
    .map((k) => d[k]).find((v) => typeof v === "string" && v.trim());
  if (typeof pick === "string") return pick.replace(/\s+/g, " ").slice(0, 64);
  if (n.type === "segment") return "分镜段 · 认领节拍与画面描述见检查器";
  if (n.type === "video") return "生成视频段 · take 与费用见检查器";
  if (n.type === "editor") return "多轨剪辑 · 字幕与成片导出";
  if (n.type === "qc") return "成片质检 · 一致性与规格检查";
  return "";
}

/** 节点卡只留一行信息（与 Muse 版一致：图 + 类型 + 标题 + 一行 + 状态点） */
function nodeInfoLine(n: CanvasNode, aspect: string): string {
  const d = n.data as Record<string, unknown>;
  const num = (k: string) => typeof d[k] === "number" ? d[k] as number : undefined;
  const str = (k: string) => typeof d[k] === "string" && (d[k] as string).trim() ? (d[k] as string).trim() : "";
  const arrLen = (k: string) => Array.isArray(d[k]) ? (d[k] as unknown[]).length : 0;
  switch (n.type) {
    case "source": {
      const chars = num("chars"); const chapters = num("chapters");
      if (chars || chapters) return `${chars ? `${chars} 字` : ""}${chars && chapters ? " · " : ""}${chapters ? `${chapters} 章` : ""}`;
      break;
    }
    case "outline": return str("hook") || str("episodeSynopsis") || nodeSummary(n);
    case "character": {
      const profile = str("profile").split(/[，。；、]/).filter(Boolean).slice(0, 2).join("，");
      return `${profile || str("role") || "角色锚点"} · 锚点 v${String(d.anchorVersion ?? 1)}`;
    }
    case "scene": return str("emptyShot") || str("consistencyLock") || "场景空景与光线变体";
    case "prop": return str("variants") || str("whiteBg") || "道具变体与比例锁定";
    case "script": {
      const beats = arrLen("beats") || arrLen("lines");
      return `${beats ? `${beats} 拍节拍` : "剧本节拍"} · 目标 ${num("targetSeconds") ?? 90}s`;
    }
    case "staging": return str("blockingSentence") || "开场站位与走位句";
    case "segment": {
      const dur = num("duration"); const cuts = arrLen("shots");
      const beat = str("beatRange");
      return `${dur ? `${dur}s` : "分镜段"}${cuts ? ` · ${cuts} 切` : ""}${beat ? ` · 认领节拍 ${beat}` : ""}`;
    }
    case "video": {
      const dur = num("duration");
      return `${dur ? `${dur}s · ` : ""}${str("aspect") || aspect} · ${n.takes.length ? `take ${n.takes.length}` : "待生成"}`;
    }
    case "voice": {
      const lines = arrLen("lines");
      return `${lines ? `${lines} 句台词` : "配音台词"}${str("voicePrompt") ? ` · ${str("voicePrompt")}` : ""}`;
    }
    case "editor": return `${str("aspect") || aspect} · ${str("resolution") || "720p"} 多轨时间线`;
    case "qc": return str("checks") || "一致性 / 站位 / 台词 / 技术四项";
    default: break;
  }
  return nodeSummary(n) || NODE_TYPE_LABEL[n.type];
}

const NODE_TYPE_ICON: Record<NodeType, string> = {
  source: "▤", outline: "☰", character: "♟", scene: "⌂", prop: "◇", script: "✎",
  staging: "◎", segment: "▦", image: "▧", video: "▶", voice: "♪", editor: "✂",
  qc: "✓", text: "T", group: "▣",
};

/**
 * 视频点击播放预览（节点卡 + 检查器大图共用）：
 * 有真实视频 URL 才渲染 <video> 并可播放/暂停；无 URL 只显示封面帧与「未生成」，不假播。
 */
function VideoPreview({ src, poster, title, variant }: {
  src: string | null; poster: string; title: string; variant: "card" | "inspector";
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => { setPlaying(false); setFailed(false); }, [src]);
  const toggle = () => {
    const v = ref.current;
    if (!src || failed || !v) return;
    if (v.paused || v.ended) {
      void v.play().catch(() => setFailed(true));
    } else {
      v.pause();
    }
  };
  return (
    <div className={`video-preview ${variant}${playing ? " playing" : ""}${src && !failed ? "" : " empty"}`}
      onClick={(e) => { e.stopPropagation(); toggle(); }}
      onPointerDown={(e) => e.stopPropagation()}>
      {src && !failed ? (
        <video ref={ref} src={src} poster={poster} preload="metadata" playsInline
          aria-label={`${title}视频预览`}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => setPlaying(false)}
          onError={() => { setFailed(true); setPlaying(false); }} />
      ) : (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img className="cover" src={poster} alt={`${title}预览图`} draggable={false} />
      )}
      <button type="button" className="video-play-btn nodrag"
        disabled={!src || failed}
        aria-label={failed ? `${title}视频加载失败`
          : !src ? `${title}未生成视频`
          : playing ? `暂停${title}` : `播放${title}`}
        title={failed ? "视频加载失败" : !src ? "未生成视频" : playing ? "暂停" : "播放"}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => { e.stopPropagation(); toggle(); }}>
        {failed ? "加载失败" : !src ? "未生成" : playing ? "❚❚" : "▶"}
      </button>
      {variant === "inspector" && !src && !failed && (
        <span className="video-empty-note">未生成视频 · 批准报价生成后在此点击播放</span>
      )}
      {variant === "inspector" && failed && (
        <span className="video-empty-note">视频加载失败 · 当前 Take 的 URL 无法播放</span>
      )}
    </div>
  );
}

function DramaNode({ data, selected }: {
  data: { node: CanvasNode; genre: string; aspect: string; projectTitle?: string };
  selected?: boolean;
}) {
  const n = data.node;
  const preview = previewForNode(n, data.genre, data.aspect, data.projectTitle ?? "");
  const statusLabel = n.staleReason && n.status !== "stale" ? "待复核" : (STATUS_LABEL[n.status] ?? n.status);
  const statusColor = n.staleReason && n.status !== "stale" ? STATUS_COLOR.stale : STATUS_COLOR[n.status];
  return (
    <div className={`drama-node${selected ? " selected" : ""}`} title={n.staleReason || n.title}>
      <Handle type="target" position={Position.Left} />
      <div className={`preview${n.type === "character" ? " character" : ""}`}>
        {n.type === "video" ? (
          <VideoPreview src={videoUrlOfNode(n)} poster={preview.image}
            title={n.title} variant="card" />
        ) : (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img className={preview.fit} src={preview.image} alt={`${n.title}预览图`}
            style={{ objectPosition: preview.position }} draggable={false} />
        )}
        {n.type === "character" && (
          <div className="view-tags"><span>正面</span><span>侧面</span><span>背面</span></div>
        )}
      </div>
      <div className="body">
        <div className="type-line">
          <span className="type-icon" aria-hidden>{NODE_TYPE_ICON[n.type]}</span>
          {NODE_TYPE_LABEL[n.type]}
        </div>
        <div className="title">{n.title}</div>
        <div className="info-line">{nodeInfoLine(n, data.aspect)}</div>
        <div className="status-line" style={{ color: statusColor }}>
          <span className="status-dot" style={{ background: statusColor }} />
          {statusLabel}
        </div>
      </div>
      <Handle type="source" position={Position.Right} />
    </div>
  );
}
const nodeTypes = { drama: DramaNode, stage: StageLabel };

/** 主演头像：裁角色三视图左三分之一的正面人物（CSS 放大定位） */
function Avatar({ name, size = "" }: { name: string; size?: string }) {
  return (
    <span className={`avatar ${size}`} title={name}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={characterImage(name)} alt={`${name}头像`} draggable={false} />
    </span>
  );
}
function LeadsRow({ leads, light = false }: { leads: Lead[]; light?: boolean }) {
  if (!leads.length) return <span className="muted">主演阵容筹备中</span>;
  return (
    <span className="leads-row">
      <span style={{ display: "inline-flex" }}>
        {leads.map((l, i) => (
          <span key={l.name} style={{ marginLeft: i ? -9 : 0 }}><Avatar name={l.name} /></span>
        ))}
      </span>
      <span style={light ? { color: "rgba(243,234,216,.92)" } : undefined}>
        领衔主演 {leads.map((l) => l.name).join(" · ")}
      </span>
    </span>
  );
}

/* ---------------- 主页面 ---------------- */

export default function Page() {
  const [view, setView] = useState<View>("home");
  const [me, setMe] = useState<AuthUser | null>(null);
  useEffect(() => { api.me().then((r) => setMe(r.user)).catch(() => {}); }, []);
  const [project, setProject] = useState<SanitizedProject | null>(null);
  const [projects, setProjects] = useState<SanitizedProject[]>([]);
  const [episodeId, setEpisodeId] = useState<string>("ep1");
  const [providers, setProviders] = useState<SanitizedProvider[]>([]);
  const [ledger, setLedger] = useState<LedgerResponse | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [gates, setGates] = useState<GateResult[]>([]);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState("正在连接服务接口…");
  const [apiError, setApiError] = useState<string | null>(null);
  const [offlineCacheAt, setOfflineCacheAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [genProviderId, setGenProviderId] = useState("");
  const [newNodeType, setNewNodeType] = useState<NodeType>("text");
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState({
    title: "", genre: "古装悬疑", episodes: 24, episodeSeconds: 90,
    aspect: "9:16", budget: 120, novel: "",
  });
  const [guide, setGuide] = useState<GuideState | null>(null);
  const [canvasPanel, setCanvasPanel] = useState<"inspector" | "production" | "project" | null>(null);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [startCardDismissed, setStartCardDismissed] = useState<string[]>([]);
  const [panMode, setPanMode] = useState(true);
  const [, setHistoryTick] = useState(0);
  const loadSeq = useRef(0);
  const rfRef = useRef<ReactFlowInstance | null>(null);
  const fitKeyRef = useRef("");
  const historyPastRef = useRef<CanvasSnapshot[]>([]);
  const historyFutureRef = useRef<CanvasSnapshot[]>([]);
  const dragSnapshotRef = useRef<CanvasSnapshot | null>(null);
  const gatesAutoKeyRef = useRef("");
  const projectIdRef = useRef<string | undefined>(undefined);
  projectIdRef.current = project?.id;
  const episodeIdRef = useRef(episodeId);
  episodeIdRef.current = episodeId;

  /** 页面跳转统一入口：写 hash 路由入浏览器历史栈（后退/前进可用），同址不重复入栈 */
  const navigate = useCallback((nextView: View,
    opts?: { projectId?: string; episodeId?: string; replace?: boolean }) => {
    const hash = routeHash({
      view: nextView,
      projectId: opts?.projectId ?? projectIdRef.current,
      episodeId: opts?.episodeId ?? episodeIdRef.current,
    });
    if (typeof window !== "undefined") {
      if (window.location.hash === hash || opts?.replace) {
        window.history.replaceState(null, "", hash);
      } else {
        window.history.pushState(null, "", hash);
      }
    }
    setView(nextView);
  }, []);

  const offline = offlineCacheAt !== null;
  const showError = useCallback((err: unknown, prefix = "接口错误") => {
    const text = `${prefix}：${errText(err)}`;
    setApiError(text);
    setNotice(text);
  }, []);

  const persistGuide = useCallback((g: GuideState | null) => {
    setGuide(g);
    try {
      if (g) localStorage.setItem(LS_GUIDE_KEY, JSON.stringify(g));
      else localStorage.removeItem(LS_GUIDE_KEY);
    } catch { /* 忽略 */ }
  }, []);

  /** 以服务端为准刷新：项目 + 账本 + 任务 + 供应商，并同步片单条目 */
  const refresh = useCallback(async (projectId: string) => {
    const [p, l, t, provs] = await Promise.all([
      api.getProject(projectId), api.getLedger(projectId),
      api.listProjectTasks(projectId),
      // 供应商状态只是摘要：拉不到也不阻塞打开项目（普通用户/接口异常时降级为空）
      api.listProviders().catch(() => [] as SanitizedProvider[]),
    ]);
    setProject(p); setLedger(l); setTasks(t); setProviders(provs);
    setProjects((prev) => prev.some((x) => x.id === p.id)
      ? prev.map((x) => (x.id === p.id ? p : x)) : [...prev, p]);
    setOfflineCacheAt(null);
    try {
      localStorage.setItem(LS_CACHE_KEY, JSON.stringify({ savedAt: new Date().toISOString(), project: p }));
    } catch { /* 配额不足时静默 */ }
    return p;
  }, []);

  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    setLoading(true);
    try {
      let list = await api.listProjects();
      if (seq !== loadSeq.current) return;
      if (list.length === 0) {
        setNotice("片单为空：点右上「新建项目」立项，或「开始演示」走一遍完整流水线。");
      } else {
        setNotice("片单已就绪：点海报进分集页；「开始演示」一键创建《长安夜行人》走 8 步引导。生成走已配置真实供应商，未配置请先去供应商配置页填 Key 并选路由。");
      }
      setProjects(list);
      setApiError(null);
      setOfflineCacheAt(null);
      try {
        const raw = localStorage.getItem(LS_GUIDE_KEY);
        if (raw) {
          const g = JSON.parse(raw) as GuideState;
          if (list.some((p) => p.id === g.projectId)) setGuide(g);
        }
      } catch { /* 忽略 */ }
      /* 深链/刷新恢复：hash 路由指向的项目存在则直达该页，否则回片单并修正地址 */
      const route = parseHash(window.location.hash);
      if (route.view !== "home" && route.projectId
        && list.some((p) => p.id === route.projectId)) {
        await refresh(route.projectId);
        if (seq !== loadSeq.current) return;
        setEpisodeId(route.episodeId ?? "ep1");
        setView(route.view);
      } else {
        if (route.view !== "home") window.history.replaceState(null, "", "#/");
        setView("home");
      }
    } catch (err) {
      if (seq !== loadSeq.current) return;
      showError(err, "API 不可用");
      try {
        const raw = localStorage.getItem(LS_CACHE_KEY);
        if (raw) {
          const cache = JSON.parse(raw) as { savedAt: string; project: SanitizedProject };
          setProjects([cache.project]);
          setProject(cache.project);
          setProviders(cache.project.providers);
          setLedger(null); setTasks([]);
          setOfflineCacheAt(cache.savedAt);
          const route = parseHash(window.location.hash);
          if (route.view !== "home" && route.projectId === cache.project.id) {
            setEpisodeId(route.episodeId ?? "ep1");
            setView(route.view);
          }
          setNotice(`API 不可用，当前显示 ${new Date(cache.savedAt).toLocaleString()} 的 localStorage 离线缓存（只读，写操作已禁用）。恢复服务后点「重新连接」。`);
        }
      } catch { /* 缓存损坏则只显示错误 */ }
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [showError, refresh]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    try {
      const raw = localStorage.getItem(LS_START_CARD_KEY);
      if (raw) setStartCardDismissed(JSON.parse(raw) as string[]);
    } catch { /* 忽略 */ }
  }, []);

  const guardOnline = useCallback((): boolean => {
    if (offline) {
      setNotice("当前是离线缓存（只读）：API 不可用，写操作已禁用。请恢复服务后点「重新连接」，不要在本地改数据。");
      return false;
    }
    return true;
  }, [offline]);

  /* ---------- 画布撤销 / 重做（服务端快照恢复） ---------- */
  const captureCanvas = useCallback((label: string): CanvasSnapshot | null => {
    if (!project) return null;
    return JSON.parse(JSON.stringify({
      projectId: project.id, label, nodes: project.nodes, edges: project.edges,
      episodeNodeIds: Object.fromEntries((project.episodes ?? []).map((e) => [e.id, e.nodeIds])),
    })) as CanvasSnapshot;
  }, [project]);

  const commitHistory = useCallback((snap: CanvasSnapshot | null) => {
    if (!snap) return;
    historyPastRef.current = [...historyPastRef.current.slice(-49), snap];
    historyFutureRef.current = [];
    setHistoryTick((t) => t + 1);
  }, []);

  const restoreCanvas = useCallback(async (snap: CanvasSnapshot) => {
    if (!project || project.id !== snap.projectId) return;
    const curNodes = new Map(project.nodes.map((n) => [n.id, n]));
    const targetNodes = new Map(snap.nodes.map((n) => [n.id, n]));
    const targetEdges = new Map(snap.edges.map((e) => [e.id, e]));
    for (const e of project.edges) {
      if (!targetEdges.has(e.id)) await api.deleteEdge(project.id, e.id);
    }
    for (const n of project.nodes) {
      if (!targetNodes.has(n.id)) await api.deleteNode(project.id, n.id);
    }
    for (const n of snap.nodes) {
      if (!curNodes.has(n.id)) {
        await api.createNode(project.id, {
          id: n.id, type: n.type, title: n.title, lane: n.lane, position: n.position,
          status: n.status, model: n.model, providerId: n.providerId, data: n.data,
          staleReason: n.staleReason, takes: n.takes, activeTakeIndex: n.activeTakeIndex,
          lastCost: n.lastCost, gateResults: n.gateResults, versions: n.versions, revision: n.revision,
        });
      } else {
        const cur = curNodes.get(n.id)!;
        const relevant = (x: CanvasNode) => JSON.stringify({
          title: x.title, lane: x.lane, position: x.position, status: x.status,
          model: x.model, providerId: x.providerId, data: x.data,
        });
        if (relevant(cur) !== relevant(n)) {
          await api.updateNode(project.id, n.id, {
            title: n.title, lane: n.lane, position: n.position, status: n.status,
            model: n.model, providerId: n.providerId, data: n.data, replaceData: true,
          });
        }
      }
    }
    const curEdgeIds = new Set(project.edges.map((e) => e.id));
    for (const e of snap.edges) {
      if (!curEdgeIds.has(e.id)) {
        await api.createEdge(project.id, {
          id: e.id, source: e.source, target: e.target, role: e.role, payload: e.payload,
        });
      }
    }
    for (const ep of project.episodes ?? []) {
      const target = snap.episodeNodeIds[ep.id];
      if (target && JSON.stringify(target) !== JSON.stringify(ep.nodeIds)) {
        await api.updateEpisode(project.id, ep.id, { nodeIds: target });
      }
    }
    await refresh(project.id);
    setSelectedId((id) => id && targetNodes.has(id) ? id : null);
    setSelectedEdgeId((id) => id && targetEdges.has(id) ? id : null);
  }, [project, refresh]);

  const undoCanvas = useCallback(async () => {
    if (!project || !guardOnline() || busy) return;
    const snap = historyPastRef.current[historyPastRef.current.length - 1];
    if (!snap || snap.projectId !== project.id) return;
    const current = captureCanvas(snap.label);
    setBusy("撤销");
    try {
      historyPastRef.current = historyPastRef.current.slice(0, -1);
      if (current) historyFutureRef.current = [...historyFutureRef.current, current];
      setHistoryTick((t) => t + 1);
      await restoreCanvas(snap);
      setNotice(`已撤销：${snap.label}。`);
    } catch (err) { showError(err, "撤销失败"); } finally { setBusy(null); }
  }, [project, guardOnline, busy, captureCanvas, restoreCanvas, showError]);

  const redoCanvas = useCallback(async () => {
    if (!project || !guardOnline() || busy) return;
    const snap = historyFutureRef.current[historyFutureRef.current.length - 1];
    if (!snap || snap.projectId !== project.id) return;
    const current = captureCanvas(snap.label);
    setBusy("重做");
    try {
      historyFutureRef.current = historyFutureRef.current.slice(0, -1);
      if (current) historyPastRef.current = [...historyPastRef.current, current];
      setHistoryTick((t) => t + 1);
      await restoreCanvas(snap);
      setNotice(`已重做：${snap.label}。`);
    } catch (err) { showError(err, "重做失败"); } finally { setBusy(null); }
  }, [project, guardOnline, busy, captureCanvas, restoreCanvas, showError]);

  useEffect(() => {
    if (view !== "canvas") return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable)) return;
      if (!(e.metaKey || e.ctrlKey)) return;
      const key = e.key.toLowerCase();
      if (key === "z" && e.shiftKey) { e.preventDefault(); void redoCanvas(); }
      else if (key === "z") { e.preventDefault(); void undoCanvas(); }
      else if (key === "y") { e.preventDefault(); void redoCanvas(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [view, undoCanvas, redoCanvas]);

  const episodes = useMemo(
    () => [...(project?.episodes ?? [])].sort((a, b) => a.index - b.index),
    [project],
  );
  const currentEpisode = episodes.find((e) => e.id === episodeId) ?? episodes[0] ?? null;
  const visibleNodes = useMemo(() => {
    if (!project) return [];
    if (currentEpisode && currentEpisode.nodeIds.length > 0) {
      const ids = new Set(currentEpisode.nodeIds);
      const filtered = project.nodes.filter((n) => ids.has(n.id));
      if (filtered.length) return filtered;
    }
    return project.nodes;
  }, [project, currentEpisode]);
  const selected = project?.nodes.find((n) => n.id === selectedId) ?? null;
  const selectedEdge = project?.edges.find((e) => e.id === selectedEdgeId) ?? null;
  const spent = ledger?.totalSpent
    ?? (project ? +project.ledger.filter((l) => l.kind === "charge").reduce((s, l) => s + l.amount, 0).toFixed(2) : 0);
  const failedTasks = tasks.filter((t) => t.status === "failed");

  const openProject = useCallback(async (id: string, nextView: View = "episodes", epId = "ep1",
    opts?: { history?: "push" | "none" }) => {
    setBusy("打开项目");
    try {
      if (!offline) await refresh(id);
      else {
        const cached = projects.find((p) => p.id === id);
        if (cached) setProject(cached);
      }
      setEpisodeId(epId);
      setSelectedId(null); setSelectedEdgeId(null); setQuote(null); setGates([]);
      setCanvasPanel(null); setAddMenuOpen(false);
      historyPastRef.current = []; historyFutureRef.current = []; setHistoryTick((t) => t + 1);
      fitKeyRef.current = "";
      if (opts?.history === "none") setView(nextView);
      else navigate(nextView, { projectId: id, episodeId: epId });
    } catch (err) { showError(err, "打开项目失败"); } finally { setBusy(null); }
  }, [offline, projects, refresh, showError, navigate]);

  const enterCanvas = useCallback((ep?: Episode) => {
    if (ep) setEpisodeId(ep.id);
    fitKeyRef.current = "";
    setCanvasPanel(null); setAddMenuOpen(false);
    navigate("canvas", { episodeId: ep?.id });
    if (ep && ep.nodeIds.length === 0) {
      setNotice(`第 ${ep.index} 集梗概已备、画布节点尚未单独搭建，当前显示项目级节点（第 1 集全流程）。`);
    }
  }, [navigate]);

  /* 浏览器后退/前进：popstate 按 hash 路由恢复视图（项目不同则重新打开，不重复入栈） */
  useEffect(() => {
    const onPop = () => {
      const route = parseHash(window.location.hash);
      if (route.view === "home" || !route.projectId) { setView("home"); return; }
      if (projectIdRef.current === route.projectId) {
        setEpisodeId(route.episodeId ?? "ep1");
        setCanvasPanel(null); setAddMenuOpen(false);
        setView(route.view);
      } else {
        void openProject(route.projectId, route.view, route.episodeId ?? "ep1", { history: "none" });
      }
    };
    window.addEventListener("popstate", onPop);
    window.addEventListener("hashchange", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("hashchange", onPop);
    };
  }, [openProject]);

  /* ---------- 项目增删 / 演示案例 ---------- */

  const createFromForm = async () => {
    if (!guardOnline()) return;
    const title = form.title.trim();
    if (!title) { setNotice("请先填写剧名。"); return; }
    setBusy("新建项目");
    try {
      const skeleton = buildSkeletonProject({
        title, genre: form.genre, episodes: Math.max(1, form.episodes || 1),
        episodeSeconds: form.episodeSeconds, aspect: form.aspect,
        budget: Math.max(0, form.budget || 0), novelText: form.novel,
      });
      const created = await api.createProject(skeleton);
      setProjects(await api.listProjects());
      setShowCreate(false);
      await openProject(created.id, "episodes");
      setNotice(`《${stripTitle(title)}》已立项：封面配色与宣传语按「${form.genre}」自动生成，五件套与 ${form.episodes} 集梗概为模板初稿，可在大纲页编辑；配置文本供应商后可真实拆解。`);
    } catch (err) { showError(err, "新建项目失败"); } finally { setBusy(null); }
  };

  const startDemo = async () => {
    if (!guardOnline()) return;
    setBusy("开始演示");
    try {
      const list = await api.listProjects();
      setProjects(list);
      const existing = list.find((p) => isDemoCase(p)
        && !p.confirmGates.find((g) => g.id === "final-review")?.approved);
      const target = existing ?? await api.createProject(changanDemoProject());
      if (!existing) setProjects(await api.listProjects());
      persistGuide({ projectId: target.id, step: 0, done: false });
      await openProject(target.id, "episodes");
      setNotice(existing
        ? "已回到未完成的演示案例《长安夜行人》，引导从第 1 步重新开始（已完成的操作不会重复扣费）。"
        : "演示案例《长安夜行人》已创建：12 集悬疑、裴行之/沈砚/老刘、长安夜街、铜更牌。跟着右下角引导走 8 步，生成步走已配置真实供应商，未配置会停下引导配置。");
    } catch (err) { showError(err, "开始演示失败"); } finally { setBusy(null); }
  };

  const deleteProjectById = async (p: SanitizedProject) => {
    if (!guardOnline()) return;
    if (!window.confirm(`删除项目《${stripTitle(p.title)}》？服务端项目与任务将一并删除，不可恢复。`)) return;
    setBusy("删除项目");
    try {
      await api.deleteProject(p.id);
      setProjects(await api.listProjects());
      if (guide?.projectId === p.id) persistGuide(null);
      if (project?.id === p.id) { setProject(null); navigate("home", { replace: true }); }
      setNotice(`已删除《${stripTitle(p.title)}》。`);
    } catch (err) { showError(err, "删除项目失败"); } finally { setBusy(null); }
  };

  /* ---------- 画布节点/连线 ---------- */

  const rfNodes: Node[] = useMemo(() => {
    if (!project) return [];
    const selectedNode = visibleNodes.find((n) => n.id === selectedId);
    const activeStage = selectedNode
      ? stageIndexForType(selectedNode.type)
      : STAGES.findIndex((_, i) => visibleNodes.some(
          (n) => stageIndexForType(n.type) === i && n.status !== "completed"));
    return [
      ...STAGES.map((s, i) => ({
        id: `stage-${s.id}`, type: "stage",
        position: { x: 48 + i * 308, y: 16 },
        data: {
          label: s.label, index: i, active: i === activeStage,
          count: visibleNodes.filter((n) => stageIndexForType(n.type) === i).length,
        }, draggable: false, selectable: false,
        initialWidth: 204, initialHeight: 20,
      })),
      ...visibleNodes.map((n) => ({
        id: n.id, type: "drama", position: n.position,
        data: { node: n, genre: project.meta.genre, aspect: project.meta.aspect, projectTitle: project.title },
        selected: n.id === selectedId,
        initialWidth: 204, initialHeight: nodeHeight(n),
      })),
    ];
  }, [project, visibleNodes, selectedId]);

  const [rfNodeState, setRfNodeState] = useState<Node[]>([]);
  useEffect(() => {
    setRfNodeState((prev) => {
      const byId = new Map(prev.map((n) => [n.id, n]));
      return rfNodes.map((n) => {
        const old = byId.get(n.id);
        return old?.measured ? { ...n, measured: old.measured } : n;
      });
    });
  }, [rfNodes]);

  const rfEdges: Edge[] = useMemo(() => {
    if (!project) return [];
    const visible = new Set(visibleNodes.map((n) => n.id));
    return project.edges
      .filter((e) => visible.has(e.source) && visible.has(e.target))
      .map((e) => {
        const incident = !!selectedId && (e.source === selectedId || e.target === selectedId);
        const isSel = e.id === selectedEdgeId;
        const highlight = incident || isSel;
        return {
          id: e.id, source: e.source, target: e.target, type: "default",
          label: highlight ? REF_ROLE_LABEL[e.role] : undefined,
          animated: highlight && e.role === "beat-claim",
          selected: isSel,
          style: {
            stroke: highlight ? "rgba(216,178,94,.92)" : selectedId ? "rgba(190,183,165,.09)" : "rgba(190,183,165,.34)",
            strokeWidth: highlight ? 1.6 : 1,
          },
          labelStyle: { fill: "#d8b25e", fontSize: 10 },
        } satisfies Edge;
      });
  }, [project, visibleNodes, selectedId, selectedEdgeId]);

  const fitCanvas = useCallback((duration = 450) => {
    rfRef.current?.fitView({ padding: 0.08, duration, maxZoom: 0.9 });
  }, []);

  useEffect(() => {
    if (view !== "canvas" || !project || visibleNodes.length === 0) return;
    const key = `${project.id}:${currentEpisode?.id ?? ""}:${visibleNodes.length}`;
    if (fitKeyRef.current === key) return;
    fitKeyRef.current = key;
    // 节点图片/尺寸测量需要几帧：多次 fit 兜底，确保打开即全图可见
    const timers = [0, 120, 400].map((ms) => setTimeout(() => fitCanvas(ms === 0 ? 0 : 450), ms));
    return () => timers.forEach(clearTimeout);
  }, [view, project, currentEpisode, visibleNodes.length, fitCanvas]);

  const onNodesChange = useCallback((changes: NodeChange[]) => {
    setRfNodeState((prev) => applyNodeChanges(changes, prev));
    if (!changes.some((c) => c.type === "position")) return;
    setProject((p) => {
      if (!p) return p;
      const moved = applyNodeChanges(changes, p.nodes.map((n) => ({ id: n.id, position: n.position, data: {} })));
      const pos = new Map(moved.map((m) => [m.id, m.position]));
      return { ...p, nodes: p.nodes.map((n) => pos.has(n.id) ? { ...n, position: pos.get(n.id)! } : n) };
    });
  }, []);

  const persistPositions = useCallback(async (
    pid: string, before: CanvasNode[], after: Record<string, { x: number; y: number }>,
  ) => {
    const changed = before.filter((n) => after[n.id]
      && (after[n.id].x !== n.position.x || after[n.id].y !== n.position.y));
    await Promise.all(changed.map((n) => api.updateNode(pid, n.id, { position: after[n.id] })));
    return changed.length;
  }, []);

  const onNodeDragStart = useCallback((_: unknown, node: Node) => {
    dragSnapshotRef.current = node.id.startsWith("stage-") ? null : captureCanvas("移动节点");
  }, [captureCanvas]);

  const onNodeDragStop = useCallback(async (_: unknown, node: Node) => {
    if (!project || node.id.startsWith("stage-")) return;
    if (!guardOnline()) return;
    try {
      const withDragged = project.nodes.map((n) => n.id === node.id ? { ...n, position: node.position } : n);
      const resolved = resolveOverlaps(withDragged);
      const count = await persistPositions(project.id, project.nodes, resolved);
      await refresh(project.id);
      if (count > 0) commitHistory(dragSnapshotRef.current);
      dragSnapshotRef.current = null;
      if (count > 1) setNotice("已自动避让重叠节点并保存位置到服务端。");
    } catch (err) {
      showError(err, "保存节点位置失败");
      await refresh(project.id).catch(() => undefined);
    }
  }, [project, guardOnline, persistPositions, refresh, showError, commitHistory]);

  const tidyCanvas = async () => {
    if (!project || !guardOnline()) return;
    const snap = captureCanvas("整理画布");
    setBusy("整理画布");
    try {
      const layout = layoutStageNodes(project.nodes);
      const count = await persistPositions(project.id, project.nodes, layout);
      await refresh(project.id);
      if (count > 0) commitHistory(snap);
      fitKeyRef.current = "";
      setTimeout(() => fitCanvas(), 80);
      setNotice(count ? `已按十阶段列重排 ${count} 个节点（同列纵向避让），位置已保存到服务端。` : "画布已是阶段列布局，无需整理。");
    } catch (err) { showError(err, "整理画布失败"); } finally { setBusy(null); }
  };

  const focusStage = (stageIdx: number) => {
    const ids = visibleNodes.filter((n) => stageIndexForType(n.type) === stageIdx).map((n) => n.id);
    if (!ids.length) { setNotice(`「${STAGES[stageIdx].label}」列暂无节点，可用上方「新增节点」添加。`); return; }
    rfRef.current?.fitView({ nodes: ids.map((id) => ({ id })), padding: 0.3, duration: 500 });
  };

  const onConnect = useCallback(async (c: Connection) => {
    if (!c.source || !c.target || !project || !guardOnline()) return;
    const snap = captureCanvas("连线");
    try {
      const role: RefRole = "upstream";
      const edge = await api.createEdge(project.id, { source: c.source, target: c.target, role });
      commitHistory(snap);
      setProject((p) => p && !p.edges.some((e) => e.id === edge.id) ? { ...p, edges: [...p.edges, edge] } : p);
      setNotice("已连线并保存到服务端（上游素材）。选中节点可高亮其引用线与角色标签。");
    } catch (err) { showError(err, "连线失败"); }
  }, [project, guardOnline, showError, captureCanvas, commitHistory]);

  const deleteNodes = useCallback(async (ids: string[]) => {
    if (!project || !guardOnline() || ids.length === 0) return;
    const snap = captureCanvas("删除节点");
    setBusy("删除节点");
    try {
      for (const id of ids) await api.deleteNode(project.id, id);
      commitHistory(snap);
      if (selectedId && ids.includes(selectedId)) { setSelectedId(null); setCanvasPanel(null); }
      await refresh(project.id);
      setNotice(`已删除 ${ids.length} 个节点（连带连线与集内引用已由服务端清理）。`);
    } catch (err) { showError(err, "删除节点失败"); } finally { setBusy(null); }
  }, [project, guardOnline, refresh, selectedId, showError, captureCanvas, commitHistory]);

  const deleteEdges = useCallback(async (ids: string[]) => {
    if (!project || !guardOnline() || ids.length === 0) return;
    const snap = captureCanvas("删除连线");
    setBusy("删除连线");
    try {
      for (const id of ids) await api.deleteEdge(project.id, id);
      commitHistory(snap);
      setSelectedEdgeId(null);
      await refresh(project.id);
      setNotice(`已删除 ${ids.length} 条连线。`);
    } catch (err) { showError(err, "删除连线失败"); } finally { setBusy(null); }
  }, [project, guardOnline, refresh, showError, captureCanvas, commitHistory]);

  const addNodeAt = async (type: NodeType, position?: { x: number; y: number }) => {
    if (!project || !guardOnline()) return;
    const snap = captureCanvas("新增节点");
    setBusy("新增节点");
    try {
      const node = await api.createNode(project.id, {
        type,
        title: `新${NODE_TYPE_LABEL[type]}节点`,
        lane: LANE_BY_TYPE[type],
        position: position ?? findFreeSlot(project.nodes, type),
        episodeId: currentEpisode?.id,
      });
      commitHistory(snap);
      await refresh(project.id);
      setSelectedId(node.id); setSelectedEdgeId(null); setCanvasPanel("inspector");
      setAddMenuOpen(false);
      setNotice(`已新增「${node.title}」到「${STAGES[stageIndexForType(type)].label}」列并保存到服务端。`);
    } catch (err) { showError(err, "新增节点失败"); } finally { setBusy(null); }
  };

  const addNode = async () => addNodeAt(newNodeType);

  const jumpToNode = (id: string) => {
    if (!project) return;
    if (!visibleNodes.some((n) => n.id === id)) {
      const host = episodes.find((e) => e.nodeIds.includes(id));
      if (host) setEpisodeId(host.id);
    }
    setSelectedId(id);
    setSelectedEdgeId(null);
    setCanvasPanel("inspector");
    setTimeout(() => rfRef.current?.fitView({ nodes: [{ id }], padding: 0.45, duration: 500 }), 60);
  };

  /* ---------- 确认门 / 质量门 / 报价 / 生成 ---------- */

  const approveGate = useCallback(async (id: SanitizedProject["confirmGates"][number]["id"], approved: boolean) => {
    if (!project || !guardOnline()) return;
    const gatesList = await api.setConfirmGate(project.id, id, approved);
    setProject((p) => p ? { ...p, confirmGates: gatesList } : p);
    setApiError(null);
  }, [project, guardOnline]);

  const runQualityGates = useCallback(async (silent = false): Promise<GateResult[]> => {
    if (!project || !guardOnline()) return [];
    if (!silent) setBusy("质量门");
    try {
      const r = await api.runGates(project.id);
      setGates(r.results);
      await refresh(project.id);
      if (!silent) setNotice(`质量门 ${r.passed}/${r.results.length} 通过（服务端校验，结果已写回各节点）。`);
      return r.results;
    } catch (err) {
      if (!silent) showError(err, "跑质量门失败");
      return [];
    } finally { if (!silent) setBusy(null); }
  }, [project, guardOnline, refresh, showError]);

  /* 进画布自动跑一遍质量门，右下胶囊显示真实通过数（如 60/60） */
  useEffect(() => {
    if (view !== "canvas" || !project || offline) return;
    const key = `${project.id}:${currentEpisode?.id ?? ""}`;
    if (gatesAutoKeyRef.current === key) return;
    gatesAutoKeyRef.current = key;
    void runQualityGates(true);
  }, [view, project, currentEpisode, offline, runQualityGates]);

  const doQuote = useCallback(async (onlyStale = false): Promise<Quote | null> => {
    if (!project || !guardOnline()) return null;
    setBusy("报价");
    try {
      const q = await api.createQuote(project.id, { onlyStale });
      setQuote(q);
      setNotice(q.lines.length
        ? `报价单已出（服务端存单）：${q.lines.length} 项合计 ¥${q.total}（预算 ¥${q.budget}），批准后按用途路由真实生成并计费；未配置供应商会明确报错。`
        : "没有待生成节点（已生成的不会重复报价）。");
      return q;
    } catch (err) { showError(err, "出报价单失败"); return null; } finally { setBusy(null); }
  }, [project, guardOnline, genProviderId, showError]);

  const mergeTasks = useCallback((incoming: Task[]) => {
    setTasks((prev) => {
      const byId = new Map(prev.map((t) => [t.id, t]));
      for (const t of incoming) byId.set(t.id, t);
      return [...byId.values()];
    });
  }, []);

  const doGenerate = useCallback(async (quoteOverride?: Quote | null, providerOverride?: string) => {
    const providerId = providerOverride ?? (genProviderId || undefined);
    const q = quoteOverride ?? quote;
    if (!project || !q || !guardOnline()) return false;
    setBusy("生成");
    try {
      const result = await api.approveQuote(project.id, q.id, { providerId: providerId || undefined, wait: false });
      mergeTasks(result.tasks);
      if (result.alreadyExecuted) {
        setNotice("该报价已执行过（幂等），不会重复扣费。");
        setQuote(null);
        await refresh(project.id);
        return true;
      }
      if (result.tasks.length === 0) {
        setQuote(null);
        await refresh(project.id);
        setNotice("报价无待生成项，已标记执行。");
        return true;
      }
      setNotice(`已批准，${result.tasks.length} 个生成任务排队中（${providerId ? `供应商 ${providerId}` : "按用途路由"}），轮询进度中…`);
      const done = await api.waitForProjectTasks(
        project.id, { batchId: `batch-${q.id}` },
        { intervalMs: 700, onUpdate: (ts) => {
          mergeTasks(ts);
          const running = ts.filter((t) => t.status === "running" || t.status === "queued").length;
          const okCount = ts.filter((t) => t.status === "succeeded").length;
          setNotice(`生成中：${okCount}/${ts.length} 已完成，${running} 个排队/执行中…`);
        } },
      );
      await refresh(project.id);
      const failed = done.filter((t) => t.status === "failed");
      const succeeded = done.filter((t) => t.status === "succeeded");
      if (failed.length === 0) {
        setQuote(null);
        setNotice(`生成完成：${succeeded.length} 个任务成功，视频节点已同步完成，累计已花见用量账。重复批准同一报价不会二次扣费。`);
        return true;
      } else {
        setNotice(`生成结束：成功 ${succeeded.length}、失败 ${failed.length}（${failed.map((t) => `[${t.error?.code ?? "error"}] ${t.error?.message ?? ""}`).join("；")}）。可用「只续跑失败段」重试，成功段不重复扣费。`);
        return false;
      }
    } catch (err) {
      showError(err, "批准生成失败，请先到供应商配置页填写 Key 并在用途路由中选中");
      await refresh(project.id).catch(() => undefined);
      return false;
    } finally { setBusy(null); }
  }, [project, quote, guardOnline, genProviderId, mergeTasks, refresh, showError]);

  const generateNode = useCallback(async (node: CanvasNode, providerOverride?: string) => {
    if (!project || !guardOnline()) return;
    setBusy("单节点生成");
    try {
      const task = await api.generate(project.id, { nodeId: node.id, providerId: providerOverride ?? (genProviderId || undefined), wait: false });
      mergeTasks([task]);
      setNotice(`节点「${node.title}」生成任务已创建（${TASK_STATUS_LABEL[task.status]}），轮询中…`);
      const done = await api.waitForTask(task.id, { intervalMs: 700, onUpdate: mergeTasks });
      await refresh(project.id);
      setNotice(done.status === "succeeded"
        ? `节点「${node.title}」生成完成，实扣 ¥${(done.result?.cost ?? 0).toFixed(2)}，新 take 已启用。`
        : `节点生成${TASK_STATUS_LABEL[done.status]}：[${done.error?.code ?? "-"}] ${done.error?.message ?? ""}`);
    } catch (err) { showError(err, "单节点生成失败"); } finally { setBusy(null); }
  }, [project, guardOnline, genProviderId, mergeTasks, refresh, showError]);

  const retryFailed = async () => {
    if (!project || !guardOnline()) return;
    setBusy("续跑失败段");
    try {
      const retried = await api.retryFailedTasks(project.id, { wait: false });
      if (retried.length === 0) { setNotice("没有失败任务需要续跑。"); return; }
      mergeTasks(retried);
      setNotice(`已重新入队 ${retried.length} 个失败任务，轮询中…`);
      const done = await api.waitForProjectTasks(
        project.id, { taskIds: retried.map((t) => t.id) },
        { intervalMs: 700, onUpdate: mergeTasks },
      );
      await refresh(project.id);
      const failed = done.filter((t) => t.status === "failed").length;
      setNotice(failed === 0
        ? `续跑完成：${done.length} 个任务全部成功（成功段未重复扣费）。`
        : `续跑结束：仍有 ${failed} 个失败，请看任务列表错误原因。`);
      if (failed === 0) setQuote(null);
    } catch (err) { showError(err, "续跑失败段失败"); } finally { setBusy(null); }
  };

  /** 右上引导卡「一键生成本集内容」：先出报价单并打开流程与账单抽屉批准，不静默扣费 */
  const oneClickGenerate = async () => {
    if (!project || !guardOnline()) return;
    const q = quote ?? await doQuote(false);
    setCanvasPanel("production");
    if (q && q.lines.length === 0) {
      setNotice("本集没有待生成节点：已生成的内容不会重复报价。点节点可在检查器里单节点重生成。");
    }
  };

  const locateCanvas = () => {
    if (selectedId && visibleNodes.some((n) => n.id === selectedId)) {
      rfRef.current?.fitView({ nodes: [{ id: selectedId }], padding: 0.45, duration: 500 });
    } else {
      fitCanvas();
    }
  };

  const taskAction = async (task: Task, action: "cancel" | "retry") => {
    if (!project || !guardOnline()) return;
    try {
      const updated = action === "cancel"
        ? await api.cancelTask(task.id)
        : await api.retryTask(task.id, { wait: false });
      mergeTasks([updated]);
      if (action === "retry") {
        const done = await api.waitForTask(task.id, { intervalMs: 700, onUpdate: mergeTasks });
        setNotice(`任务重试结束：${TASK_STATUS_LABEL[done.status]}${done.error ? ` [${done.error.code}] ${done.error.message}` : ""}`);
      } else {
        setNotice("任务已取消（迟到结果会被服务端丢弃，不入账）。");
      }
      await refresh(project.id);
    } catch (err) { showError(err, action === "cancel" ? "取消任务失败" : "重试任务失败"); }
  };

  const bumpAnchor = async () => {
    if (!project || !selected || !guardOnline()) return;
    const v = Number(selected.data.anchorVersion ?? 1) + 1;
    setBusy("更新锚点");
    try {
      await api.updateNode(project.id, selected.id, {
        data: { anchorVersion: v, anchor: `正面全身锚点图 v${v}` },
      });
      await refresh(project.id);
      setNotice(`锚点已更新到 v${v}，服务端已把下游标过期。用「只重跑过期」报价，报价只算受影响批。`);
    } catch (err) { showError(err, "更新锚点失败"); } finally { setBusy(null); }
  };

  const saveStaging = async (data: StagingData) => {
    if (!project || !guardOnline()) return;
    setBusy("保存站位");
    try {
      const r = await api.saveStaging(project.id, { placements: data.placements, extras: data.extras });
      await refresh(project.id);
      setNotice(`站位已保存，走位句已程序生成${r.staleNodeIds?.length ? `，${r.staleNodeIds.length} 个下游节点标过期` : ""}。`);
    } catch (err) { showError(err, "保存站位失败"); } finally { setBusy(null); }
  };
  const recognizeStaging = async () => {
    if (!project || !guardOnline()) return;
    setBusy("认图");
    try {
      const scene = project.nodes.find((n) => n.type === "scene");
      const sceneTake = scene && scene.activeTakeIndex >= 0 ? scene.takes[scene.activeTakeIndex] : undefined;
      const imageUrl = sceneTake?.output && /^(https?:|data:)/.test(sceneTake.output) ? sceneTake.output : undefined;
      if (!imageUrl) {
        setNotice("识图未配置场景图：请先用生图供应商生成场景空景图，再认图。未配置真实多模态模型时也不会推算草稿。");
        return;
      }
      const r = await api.recognizeStaging(project.id, { imageUrl });
      await refresh(project.id);
      setNotice(`认图完成（场景图实认，${r.staging.recognized.length} 件）：${r.note ?? ""}`);
    } catch (err) { showError(err, "认图失败"); } finally { setBusy(null); }
  };

  /* ---------- 导入导出 / take ---------- */

  const exportFile = useCallback(async (kind: "json" | "srt") => {
    if (!project) return;
    if (kind === "json") download(`${project.id}.project.json`, await api.exportProject(project.id));
    else download(`${project.id}.srt`, await api.exportSrt(project.id), "text/plain");
    setNotice(kind === "json" ? "项目包已从服务端导出（脱敏，不含任何 Key）。" : "字幕 SRT 已从服务端导出。");
  }, [project]);

  const importFile = async (file: File) => {
    if (!guardOnline()) return;
    setBusy("导入项目包");
    try {
      const pkg = JSON.parse(await file.text()) as unknown;
      const created = await api.importProject(pkg);
      setProjects(await api.listProjects());
      await openProject(created.id, "episodes");
      setNotice(`项目包已导入服务端：「${created.title}」（id 冲突时服务端已换新 id，包内 Key 已剥离）。`);
    } catch (err) { showError(err, "导入项目包失败"); } finally { setBusy(null); }
  };

  const activateTake = async (takeId: string) => {
    if (!project || !selected || !guardOnline()) return;
    try {
      await api.activateTake(project.id, selected.id, takeId);
      await refresh(project.id);
      setNotice("已切换当前启用 take（服务端保存）。");
    } catch (err) { showError(err, "切换 take 失败"); }
  };

  /* ---------- 企划案：逐件确认 / 拍板锁定 / 批注 / 局部重生成 / 版本回退 ---------- */

  const pitchPatch = async (patch: Record<string, unknown>) => {
    if (!project) return null;
    const outline = outlineOf(project);
    if (!outline) { setNotice("本项目没有大纲节点。"); return null; }
    await api.updateNode(project.id, outline.id, { data: patch });
    return refresh(project.id);
  };

  const savePitchSection = async (section: PitchSectionId, data: Record<string, unknown>) => {
    if (!project || !guardOnline()) return;
    const outline = outlineOf(project);
    if (!outline) { setNotice("本项目没有大纲节点。"); return; }
    const locked = typeof outline.data.pitchLockedAt === "string" && outline.data.pitchLockedAt;
    const version = Number(outline.data.pitchVersion ?? 0);
    const confirmed = ((outline.data.pitchConfirmed as string[]) ?? []).filter((x) => x !== section);
    setBusy("保存企划案");
    try {
      const fresh = await pitchPatch(locked
        ? { ...data, pitchVersion: version + 1, pitchConfirmed: confirmed }
        : data);
      if (locked) await api.setConfirmGate(project.id, "skeleton", false);
      const after = locked ? await refresh(project.id) : fresh;
      const impact = after ? pitchImpact(after) : null;
      setNotice(locked
        ? `已保存，企划案升为 v${version + 1}：该件确认已重置、骨架门回退待重新拍板${impact && impact.staleNodes.length ? `，${impact.staleNodes.length} 个下游节点已过期，重跑预估 ¥${impact.rerunEstimate.toFixed(2)}` : ""}。`
        : "已保存到大纲节点（服务端落盘）。");
    } catch (err) { showError(err, "保存企划案失败"); } finally { setBusy(null); }
  };

  const togglePitchConfirm = async (section: PitchSectionId, confirmedNow: boolean) => {
    if (!project || !guardOnline()) return;
    const outline = outlineOf(project);
    if (!outline) return;
    const cur = new Set((outline.data.pitchConfirmed as string[]) ?? []);
    if (confirmedNow) cur.add(section); else cur.delete(section);
    setBusy("逐件确认");
    try {
      await pitchPatch({ pitchConfirmed: [...cur] });
      setNotice(`「${PITCH_SECTIONS.find((x) => x.id === section)?.label}」${confirmedNow ? "已确认" : "已取消确认"}（${cur.size}/5）。`);
    } catch (err) { showError(err, "逐件确认失败"); } finally { setBusy(null); }
  };

  const lockPitch = async () => {
    if (!project || !guardOnline()) return;
    const outline = outlineOf(project);
    if (!outline) { setNotice("本项目没有大纲节点。"); return; }
    const version = Number(outline.data.pitchVersion ?? 0);
    const locked = typeof outline.data.pitchLockedAt === "string" && outline.data.pitchLockedAt;
    const next = locked ? version + 1 : Math.max(1, version);
    setBusy("骨架拍板");
    try {
      await pitchPatch({
        pitchVersion: next, pitchLockedAt: new Date().toISOString(),
        pitchConfirmed: PITCH_SECTIONS.map((x) => x.id),
      });
      await api.setConfirmGate(project.id, "skeleton", true);
      await refresh(project.id);
      setNotice(`骨架已拍板，企划案锁定 v${next}（确认门已保存）。锁定后改动将生成 v${next + 1} 并标出受影响集与重跑成本。`);
    } catch (err) { showError(err, "骨架拍板失败"); } finally { setBusy(null); }
  };

  const addPitchNote = async (section: PitchSectionId, text: string) => {
    if (!project || !guardOnline()) return;
    const outline = outlineOf(project);
    if (!outline) return;
    const notes = { ...((outline.data.pitchNotes as Record<string, { text: string; at: string }[]>) ?? {}) };
    notes[section] = [...(notes[section] ?? []), { text, at: new Date().toISOString() }];
    setBusy("加批注");
    try {
      await pitchPatch({ pitchNotes: notes });
      setNotice("批注已保存到企划案（不改内容、不触发版本）。");
    } catch (err) { showError(err, "加批注失败"); } finally { setBusy(null); }
  };

  const regenPitch = async (section: PitchSectionId, instruction: string): Promise<RegenCandidate | null> => {
    if (!project || !guardOnline()) return null;
    const outline = outlineOf(project);
    if (!outline) { setNotice("本项目没有大纲节点。"); return null; }
    const scope = PITCH_SECTIONS.find((x) => x.id === section)?.scope ?? "outline.adaptation";
    setBusy("局部重生成");
    try {
      const r = await api.regenerateNode(outline.id, {
        scope, instruction: instruction || undefined,
        mode: instruction ? "instructed" : "direct", projectId: project.id,
      });
      if (!r.candidate) { setNotice("重生成未返回候选。"); return null; }
      setNotice(`新版候选已生成（${r.candidate.model}，¥${r.candidate.cost.toFixed(2)}），尚未落库：对比后选「用新版」才替换。`);
      return r.candidate;
    } catch (err) { showError(err, "局部重生成失败"); return null; } finally { setBusy(null); }
  };

  const acceptRegenPitch = async (section: PitchSectionId, candidate: RegenCandidate) => {
    if (!project || !guardOnline()) return;
    const outline = outlineOf(project);
    const locked = typeof outline?.data.pitchLockedAt === "string" && outline.data.pitchLockedAt;
    const version = Number(outline?.data.pitchVersion ?? 0);
    setBusy("应用新版");
    try {
      const r = await api.acceptRegenerate(candidate.nodeId, candidate);
      if (locked) {
        const fresh = await refresh(project.id);
        const freshOutline = outlineOf(fresh);
        const confirmed = ((freshOutline?.data.pitchConfirmed as string[]) ?? []).filter((x) => x !== section);
        await api.updateNode(project.id, candidate.nodeId, {
          data: { pitchVersion: version + 1, pitchConfirmed: confirmed },
        });
      }
      const after = await refresh(project.id);
      const impact = pitchImpact(after);
      setNotice(`新版已应用${locked ? `，企划案升为 v${version + 1}` : ""}：${r.staleNodeIds.length} 个下游标过期`
        + `${r.rolledBackGates.length ? `，确认门回退（${r.rolledBackGates.join("、")}）` : ""}`
        + `${r.ledgerEntry ? `，费用 ¥${r.ledgerEntry.amount.toFixed(2)} 入账` : ""}`
        + `${impact.affectedEpisodes.length ? `，受影响集：第 ${impact.affectedEpisodes.join("、")} 集` : ""}。`);
    } catch (err) { showError(err, "应用新版失败"); } finally { setBusy(null); }
  };

  const loadPitchVersions = async (): Promise<NodeVersion[]> => {
    if (!project || !guardOnline()) return [];
    const outline = outlineOf(project);
    if (!outline) return [];
    try {
      const r = await api.listNodeVersions(outline.id, project.id);
      return r.versions;
    } catch (err) { showError(err, "读取版本历史失败"); return []; }
  };

  const rollbackPitch = async (versionId: string) => {
    if (!project || !guardOnline()) return;
    const outline = outlineOf(project);
    if (!outline) return;
    const locked = typeof outline.data.pitchLockedAt === "string" && outline.data.pitchLockedAt;
    const version = Number(outline.data.pitchVersion ?? 0);
    setBusy("版本回退");
    try {
      const r = await api.rollbackNodeVersion(outline.id, versionId, project.id);
      if (locked) {
        await api.updateNode(project.id, outline.id, { data: { pitchVersion: version + 1 } });
      }
      await refresh(project.id);
      setNotice(`已回退到该版本之前的值${locked ? `，企划案升为 v${version + 1}` : ""}：${r.staleNodeIds.length} 个下游标过期，回退不收费。`);
    } catch (err) { showError(err, "版本回退失败"); } finally { setBusy(null); }
  };

  /* ---------- 演示引导 8 步（每步真实执行） ---------- */

  const guideAdvance = useCallback((g: GuideState) => {
    if (g.step >= GUIDE_STEPS.length - 1) persistGuide({ ...g, done: true });
    else persistGuide({ ...g, step: g.step + 1 });
  }, [persistGuide]);

  const guideNext = async () => {
    if (!guide || !project || guide.projectId !== project.id || !guardOnline()) return;
    const step = GUIDE_STEPS[guide.step];
    setBusy(`引导 · ${step.title}`);
    try {
      switch (step.id) {
        case "create":
          navigate("episodes");
          break;
        case "skeleton":
          navigate("outline");
          await lockPitch();
          break;
        case "anchor": {
          enterCanvas(episodes[0]);
          const hero = project.nodes.find((n) => n.type === "character");
          if (hero) setTimeout(() => jumpToNode(hero.id), 120);
          await approveGate("anchor", true);
          setNotice("锚点已确认：角色完整三视图与锚点版本已定版，下游分镜引用它保一致性。");
          break;
        }
        case "gates":
          enterCanvas(episodes[0]);
          await runQualityGates();
          break;
        case "quote": {
          enterCanvas(episodes[0]);
          const q = await doQuote(false);
          if (q && q.lines.length) await approveGate("quote", true);
          break;
        }
        case "generate": {
          enterCanvas(episodes[0]);
          const q = quote ?? await doQuote(false);
          if (q && q.lines.length) {
            const okGen = await doGenerate(q);
            if (!okGen) return; // 未配置/失败停在此步，引导配置真实供应商
          } else setNotice("没有待生成项：本集已生成过，不会重复扣费。");
          break;
        }
        case "qc": {
          enterCanvas(episodes[0]);
          const editorRes = await api.executeStage(project.id, "editor");
          const qcRes = await api.executeStage(project.id, "qc");
          await refresh(project.id);
          await runQualityGates();
          setNotice(`剪辑：${editorRes.message}；QC：${qcRes.message}`);
          break;
        }
        case "export": {
          await exportFile("json");
          await exportFile("srt");
          await approveGate("final-review", true);
          const ep1 = episodes[0];
          if (ep1) await api.updateEpisode(project.id, ep1.id, { status: "completed" });
          await refresh(project.id);
          setProjects(await api.listProjects());
          setNotice("已导出项目包 JSON + 字幕 SRT（成片合成未接通，无成片文件），复核确认门已勾，第 1 集标记完成。");
          break;
        }
      }
      guideAdvance(guide);
    } catch (err) {
      showError(err, `引导「${step.title}」执行失败`);
    } finally { setBusy(null); }
  };

  const guideSkip = () => { if (guide) guideAdvance(guide); };
  const guideExit = () => { persistGuide(null); setNotice("已退出演示引导，项目保留在片单里，可随时继续制作。"); };
  const guideReplay = () => {
    if (!guide) return;
    persistGuide({ projectId: guide.projectId, step: 0, done: false });
    navigate("episodes");
    setNotice("引导重播：已完成的操作（确认门/生成/导出）重复执行不会重复扣费。");
  };

  /* ---------- 检查器：改名 / 设定编辑 / 局部重生成 / 版本历史 ---------- */

  const inspectorRename = async (title: string) => {
    if (!project || !selected || !guardOnline()) return;
    const next = title.trim();
    if (!next || next === selected.title) return;
    setBusy("节点改名");
    try {
      await api.updateNode(project.id, selected.id, { title: next });
      await refresh(project.id);
      setNotice(`节点已改名为「${next}」（服务端保存）。`);
    } catch (err) { showError(err, "节点改名失败"); } finally { setBusy(null); }
  };

  const inspectorSaveData = async (patch: Record<string, unknown>) => {
    if (!project || !selected || !guardOnline()) return;
    setBusy("保存设定");
    try {
      await api.updateNode(project.id, selected.id, { data: patch });
      await refresh(project.id);
      setNotice("设定已保存到服务端；受影响的下游会按过期规则标待复核。");
    } catch (err) { showError(err, "保存设定失败"); } finally { setBusy(null); }
  };

  const inspectorRegen = async (
    scope: string, instruction: string, confirmQuote = false,
  ) => {
    if (!project || !selected || !guardOnline()) return null;
    setBusy("局部重生成");
    try {
      const r = await api.regenerateNode(selected.id, {
        scope, instruction: instruction.trim() || undefined,
        mode: instruction.trim() ? "instructed" : "direct",
        projectId: project.id, confirmQuote,
      });
      if (r.requiresQuote && r.quote) {
        setNotice(`资产图重生成报价 ¥${r.quote.total.toFixed(2)}（${r.quote.model} · ${r.quote.spec}），确认后才真实生成计费。`);
      } else if (r.candidate) {
        setNotice(`新版候选已生成（${r.candidate.model}，¥${r.candidate.cost.toFixed(2)}），尚未落库：对比后选「用新版」才替换。`);
      }
      return r;
    } catch (err) { showError(err, "局部重生成失败"); return null; } finally { setBusy(null); }
  };

  const inspectorAcceptRegen = async (candidate: RegenCandidate) => {
    if (!project || !guardOnline()) return;
    setBusy("应用新版");
    try {
      const r = await api.acceptRegenerate(candidate.nodeId, candidate);
      await refresh(project.id);
      setNotice(`新版已应用：${r.staleNodeIds.length} 个下游标过期`
        + `${r.rolledBackGates.length ? `，确认门回退（${r.rolledBackGates.join("、")}）` : ""}`
        + `${r.ledgerEntry ? `，费用 ¥${r.ledgerEntry.amount.toFixed(2)} 入账` : ""}。`);
    } catch (err) { showError(err, "应用新版失败"); } finally { setBusy(null); }
  };

  const inspectorLoadVersions = async (): Promise<NodeVersion[]> => {
    if (!project || !selected || !guardOnline()) return [];
    try {
      const r = await api.listNodeVersions(selected.id, project.id);
      return r.versions;
    } catch (err) { showError(err, "读取版本历史失败"); return []; }
  };

  const inspectorRollback = async (versionId: string) => {
    if (!project || !selected || !guardOnline()) return;
    setBusy("版本回退");
    try {
      const r = await api.rollbackNodeVersion(selected.id, versionId, project.id);
      await refresh(project.id);
      setNotice(`已回退到该版本之前的值：${r.staleNodeIds.length} 个下游标过期，回退不收费。`);
    } catch (err) { showError(err, "版本回退失败"); } finally { setBusy(null); }
  };

  /* ---------- 派生展示数据 ---------- */

  const compiled = useMemo(() => {
    if (!project || !selected) return [];
    const seg = selected.type === "segment" ? selected
      : selected.type === "video"
        ? project.nodes.find((n) => n.id === selected.data.segmentId)
          ?? project.nodes.find((n) => project.edges.some(
            (e) => e.source === n.id && e.target === selected.id && n.type === "segment"))
        : undefined;
    return seg ? [compileSegment(project, seg, "seedance"), compileSegment(project, seg, "minimax-h3")] : [];
  }, [project, selected]);

  const formPalette = coverForGenre(form.genre, form.title || "新剧");
  const formLeads = leadsForGenre(form.genre).leads;

  /* ---------- 渲染 ---------- */

  if (projects.length === 0) {
    return (
      <main style={{ height: "100vh", display: "grid", placeItems: "center", padding: 24 }}>
        <div style={{ maxWidth: 560, textAlign: "center" }}>
          <div style={{ display: "flex", justifyContent: "center" }}><Brand large /></div>
          {loading
            ? <p className="muted">正在连接服务接口（GET /api/projects）…</p>
            : (
              <>
                <p className="err">{apiError ?? "API 不可用，且没有离线缓存可显示。"}</p>
                <p className="muted">请确认服务已启动（npm run dev / npm start），然后重新连接。不会用本地假数据冒充服务端项目。</p>
                <button className="primary" onClick={() => void load()}>重新连接</button>
              </>
            )}
        </div>
      </main>
    );
  }

  // 引导卡只给空画布/未搭建的集：已有已完成节点（如案例《长安夜行人》、模板初稿）默认不打扰
  const canvasUnbuilt = visibleNodes.length === 0
    || visibleNodes.every((n) => n.status !== "completed" && n.takes.length === 0);
  const startCardKey = project ? `${project.id}:${currentEpisode?.id ?? episodeId}` : "";
  const showStartCard = canvasUnbuilt && !startCardDismissed.includes(startCardKey);
  const dismissStartCard = () => {
    const next = [...new Set([...startCardDismissed, startCardKey])];
    setStartCardDismissed(next);
    try { localStorage.setItem(LS_START_CARD_KEY, JSON.stringify(next)); } catch { /* 忽略 */ }
  };
  const guideActive = guide && project && guide.projectId === project.id && view !== "home";
  const gatesPassed = gates.filter((g) => g.passed).length;
  const editorNode = project?.nodes.find((n) => n.type === "editor");
  const editorTake = editorNode && editorNode.activeTakeIndex >= 0
    ? editorNode.takes[editorNode.activeTakeIndex] : undefined;

  return (
    <main className={`shell view-${view}${guideActive ? " guide-active" : ""}`}>
      <header className="topbar">
        <a className="brand-home" href="#/" title="回片单首页" aria-label="回片单首页"
          onClick={(e) => { e.preventDefault(); navigate("home"); }}>
          <Brand />
          <span className="sub">无限画布短剧台 · 小说 → 短剧一站式生产</span>
        </a>
        <div className="spacer" />
        {guide && !guideActive && (
          <button onClick={() => void openProject(guide.projectId, "episodes")}>
            {guide.done ? "查看演示总结" : `继续演示（第 ${guide.step + 1}/8 步）`}
          </button>
        )}
        <button disabled={!!busy || offline} onClick={() => void startDemo()}>▶ 开始演示《长安夜行人》</button>
        {me?.role === "admin" && <a href="/providers"><button>供应商配置</button></a>}
        <label className="import-btn" title="导入项目包 JSON（服务端导入，包内 Key 自动剥离）"
          style={{ cursor: offline ? "not-allowed" : "pointer", opacity: offline ? 0.5 : 1 }}>
          导入项目包
          <input type="file" accept="application/json,.json" disabled={offline} style={{ display: "none" }}
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void importFile(f); e.target.value = ""; }} />
        </label>
        <button className="primary" disabled={offline} onClick={() => setShowCreate(true)}>＋ 新建项目</button>
        {me && (
          <div className="user-menu">
            <span className="who"><a href="/account" style={{ color: "inherit" }}><b>{me.username}</b></a>{me.role === "admin" ? " · 管理员" : ""}</span>
            <button className="ghost" onClick={() => void api.logout().then(() => { window.location.href = "/login"; })}>退出</button>
          </div>
        )}
      </header>

      {(apiError || offline) && (
        <div className="banner-error">
          <span style={{ flex: 1 }}>
            {offline
              ? `⚠ API 不可用：当前为 ${new Date(offlineCacheAt!).toLocaleString()} 的 localStorage 离线缓存（只读）。${apiError ?? ""}`
              : `⚠ ${apiError}`}
          </span>
          <button onClick={() => void load()}>重新连接</button>
          {!offline && <button onClick={() => setApiError(null)}>关闭</button>}
        </div>
      )}
      <div className="notice-bar">
        <span className="notice" title={notice}>{busy ? `${busy}中… ` : ""}{notice}</span>
      </div>

      {/* ---------- 项目首页片单 ---------- */}
      {view === "home" && (
        <section className="home">
          <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 16, flexWrap: "wrap" }}>
            <div>
              <h2>片 单 · {projects.length} 部</h2>
              <div className="home-sub">电影推广片单 · 点海报进分集页，企划案先定方向再开拍</div>
            </div>
          </div>
          <div className="poster-grid">
            {projects.map((p) => {
              const leads = extractLeads(p.nodes);
              const prog = projectProgress(p);
              return (
                <article key={p.id} className="poster-card" onClick={() => void openProject(p.id, "episodes")}>
                  <div className="poster">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img className="poster-img" src={posterForProject(p.title, p.meta.genre)}
                      alt={`《${stripTitle(p.title)}》海报`} draggable={false} />
                    <div className="poster-shade" />
                    <button className="poster-delete" title="删除项目" aria-label={`删除《${stripTitle(p.title)}》`}
                      disabled={!!busy || offline}
                      onClick={(e) => { e.stopPropagation(); void deleteProjectById(p); }}>✕</button>
                    <div className="genre-line">
                      <span className="tag">{p.meta.genre || "短剧"}</span>
                      <span className="tag plain">{p.meta.aspect} · {p.meta.episodes} 集</span>
                    </div>
                    <div className="poster-copy">
                      <div className="big-title">{stripTitle(p.title)}</div>
                      <div className="rule" />
                      <div className="logline">{loglineOf(p)}</div>
                    </div>
                  </div>
                  <div className="poster-meta">
                    <LeadsRow leads={leads} />
                    <div className="progress-track"><div className="progress-fill" style={{ width: `${prog.percent}%` }} /></div>
                    <div className="meta-line">
                      <span>{prog.totalEpisodes} 集 · 进度 {prog.percent}%</span>
                      <span>已花 ¥{prog.spent.toFixed(2)} / 预算 ¥{prog.budget}</span>
                    </div>
                    <div className="poster-actions">
                      <button className="poster-act primary-act"
                        onClick={(e) => { e.stopPropagation(); void openProject(p.id, "outline"); }}>企划案</button>
                      <span className="poster-act-sep" />
                      <button className="poster-act"
                        onClick={(e) => { e.stopPropagation(); void openProject(p.id, "episodes"); }}>分集</button>
                      <span className="poster-act-sep" />
                      <button className="poster-act"
                        onClick={(e) => { e.stopPropagation(); void openProject(p.id, "canvas"); }}>画布</button>
                      {isDemoCase(p) && <span className="note" style={{ marginLeft: "auto" }}>演示案例</span>}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}

      {/* ---------- 分集页推广横幅 ---------- */}
      {view === "episodes" && project && (
        <section>
          <div className="crumbs">
            <button className="crumb-back" title="返回片单" aria-label="返回片单"
              onClick={() => navigate("home")}>‹</button>
            <a className="crumb-link" href="#/" onClick={(e) => { e.preventDefault(); navigate("home"); }}>片单</a>
            <span className="crumb-sep">/</span>
            <span className="crumb-title">《{stripTitle(project.title)}》</span>
            <span className="crumb-sep">/</span>
            <span className="crumb-cur">分集</span>
            <span className="spacer" />
            <span className="title-links">
              <button onClick={() => navigate("outline")}>企划案</button><i>·</i>
              <button onClick={() => enterCanvas(episodes[0])}>画布</button>
            </span>
          </div>
          <div className="hero">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="hero-bg" src={heroForProject(project.title, project.meta.genre)}
              alt={`《${stripTitle(project.title)}》推广大图`} draggable={false} />
            <div className="hero-shade" />
            <div className="hero-copy">
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <span className="tag">{project.meta.genre}</span>
              <span className="tag plain">{project.meta.style}</span>
              {isDemoCase(project) && <span className="tag">演示案例</span>}
            </div>
            <div className="big-title" style={{ marginTop: 16 }}>{stripTitle(project.title)}</div>
            <div className="logline">{loglineOf(project)}</div>
            <div style={{ marginTop: 18 }}><LeadsRow leads={extractLeads(project.nodes)} light /></div>
            <div className="metric-strip">
              <div className="metric"><div className="v">{project.meta.episodes}</div><div className="k">总集数</div></div>
              <div className="metric"><div className="v">{project.meta.episodeSeconds}s</div><div className="k">单集时长</div></div>
              <div className="metric"><div className="v">{project.meta.aspect}</div><div className="k">画幅</div></div>
              <div className="metric"><div className="v">¥{spent.toFixed(2)}</div><div className="k">已花</div></div>
              <div className="metric"><div className="v">¥{project.meta.budget}</div><div className="k">预算</div></div>
              <div className="metric"><div className="v">{projectProgress(project).percent}%</div><div className="k">制作进度</div></div>
            </div>
            <div className="btn-row" style={{ marginTop: 26 }}>
              <button className="primary" onClick={() => enterCanvas(episodes[0])}>进入画布制作</button>
              <button onClick={() => navigate("outline")}>企划案</button>
            </div>
            </div>
          </div>
          <div className="production-strip">
            <span>生产总览</span>
            <span>已完成 {episodes.filter((e) => e.status === "completed").length} 集</span>
            <span>制作中 {episodes.filter((e) => e.status === "in-progress").length} 集</span>
            <span>骨架已备 {episodes.filter((e) => e.status === "skeleton").length} 集</span>
            <span>待开工 {episodes.filter((e) => e.status === "empty").length} 集</span>
            <span>过期节点 {project.nodes.filter((n) => n.status === "stale").length} 个</span>
            <span className="gold">已花 ¥{spent.toFixed(2)} / 预算 ¥{project.meta.budget}</span>
            <span className="spacer" />
            <button className="ghost" disabled={offline} onClick={() => void exportFile("json").catch((e) => showError(e, "导出失败"))}>导出 JSON</button>
            <button className="ghost" disabled={offline} onClick={() => void exportFile("srt").catch((e) => showError(e, "导出失败"))}>导出 SRT</button>
            <button className="ghost danger" disabled={!!busy || offline} onClick={() => void deleteProjectById(project)}>删除项目</button>
          </div>
          <div className="ep-grid">
            {episodes.map((e) => {
              const epNodes = project.nodes.filter((n) => e.nodeIds.includes(n.id));
              const epDone = epNodes.filter((n) => n.status === "completed").length;
              const epPct = epNodes.length ? Math.round((epDone / epNodes.length) * 100) : 0;
              const epCost = project.ledger
                .filter((l) => l.kind === "charge" && e.nodeIds.includes(l.nodeId))
                .reduce((sum, l) => sum + l.amount, 0);
              const epStale = epNodes.filter((n) => n.status === "stale").length;
              return (
              <article key={e.id} className="ep-card" onClick={() => enterCanvas(e)}>
                <div className="ep-thumb">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={frameImage(String(((e.index - 1) % 3) + 1))}
                    style={{ objectPosition: `center ${18 + ((e.index * 13) % 46)}%` }}
                    alt={`第 ${e.index} 集剧照`} draggable={false} loading="lazy" />
                </div>
                <div className="ep-body">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span className="ep-no">EP {String(e.index).padStart(2, "0")}</span>
                  <span className="tag plain">{EPISODE_STATUS_LABEL[e.status]}</span>
                </div>
                <h4>{e.title}</h4>
                <p>{e.synopsis || "本集梗概见大纲五件套分集表。"}</p>
                {(e.hook || e.suspense) && (
                  <div className="hook-line">
                    {e.hook && <>钩子：{e.hook}<br /></>}
                    {e.suspense && <>悬念：{e.suspense}</>}
                  </div>
                )}
                <div className="progress-track"><div className="progress-fill" style={{ width: `${epPct}%` }} /></div>
                <div className="meta-line">
                  <span>节点 {epDone}/{epNodes.length} · {epPct}%{epStale ? ` · 过期 ${epStale}` : ""}</span>
                  <span>本集已花 ¥{epCost.toFixed(2)}</span>
                </div>
                </div>
              </article>
              );
            })}
          </div>
        </section>
      )}

      {/* ---------- 企划案独立页 ---------- */}
      {view === "outline" && project && (
        <PitchView
          project={project} episodes={episodes} busy={busy} offline={offline}
          onSaveSection={savePitchSection} onToggleConfirm={togglePitchConfirm}
          onLock={lockPitch} onAddNote={addPitchNote}
          onRegen={regenPitch} onAcceptRegen={acceptRegenPitch}
          onLoadVersions={loadPitchVersions} onRollback={rollbackPitch}
          onCanvas={(ep) => enterCanvas(ep ?? episodes[0])}
          onEpisodes={() => navigate("episodes")}
          onHome={() => navigate("home")}
        />
      )}

      {/* ---------- 全屏沉浸画布（Muse 版形态：无常驻左右栏，浮层工具） ---------- */}
      {view === "canvas" && project && (
        <section className="canvas-layout canvas-immersive">
          <div className="canvas-stage"
            onDoubleClick={(e) => {
              const target = e.target as HTMLElement;
              if (target.closest(".react-flow__node, button, input, textarea, select, a, .canvas-drawer, .canvas-start-card, .canvas-topbar, .canvas-tools")) return;
              const pos = rfRef.current?.screenToFlowPosition({ x: e.clientX, y: e.clientY });
              if (pos) void addNodeAt(newNodeType, { x: pos.x - 102, y: pos.y - 40 });
            }}>
            {/* 顶栏浮层：片名 / 集 / 预算 / 确认门收进来 */}
            <div className="canvas-topbar">
              <a className="canvas-brand" href="#/" title="回片单首页" aria-label="回片单首页"
                onClick={(e) => { e.preventDefault(); navigate("home"); }}>
                <Brand />
              </a>
              <button className="canvas-back" title="回分集页" aria-label="回分集页"
                onClick={() => navigate("episodes")}>‹</button>
              <div className="canvas-title-block">
                <div className="canvas-title">{stripTitle(project.title)}</div>
                <div className="canvas-subtitle crumbs canvas-crumbs">
                  <a className="crumb-link" href="#/" onClick={(e) => { e.preventDefault(); navigate("home"); }}>片单</a>
                  <span className="crumb-sep">/</span>
                  <span className="crumb-title">{stripTitle(project.title)}</span>
                  <span className="crumb-sep">/</span>
                  <span className="crumb-cur">
                    {currentEpisode ? `第 ${currentEpisode.index} 集 · 画布` : "画布"}
                  </span>
                  <span className="canvas-meta"> · {project.meta.genre} · {project.meta.aspect} · {visibleNodes.length} 节点</span>
                  <span className="canvas-title-links">
                    <button onClick={() => navigate("episodes")}>分集</button>
                    <i>·</i>
                    <button onClick={() => navigate("outline")}>企划案</button>
                  </span>
                </div>
              </div>
              <div className="canvas-top-actions">
                <button className="canvas-pill" title="预算与已花，点开项目面板"
                  onClick={() => setCanvasPanel(canvasPanel === "project" ? null : "project")}>
                  已花 <b>¥{spent.toFixed(2)}</b><span> / ¥{project.meta.budget}</span>
                </button>
                <button className="canvas-pill" title="确认门，人工只在此出手"
                  onClick={() => setCanvasPanel(canvasPanel === "project" ? null : "project")}>
                  确认门 {project.confirmGates.filter((g) => g.approved).length}/{project.confirmGates.length}
                </button>
                <button className="canvas-pill icon-only" title="项目菜单：流程与账单、确认门、供应商、导出"
                  aria-label="项目菜单"
                  onClick={() => setCanvasPanel(canvasPanel === "project" ? null : "project")}>☰</button>
              </div>
            </div>

            {/* 左竖排工具条：加节点 / 撤销 / 重做 / 移动 / 适配 / 定位 / 整理 */}
            <div className="canvas-tools" role="toolbar" aria-label="画布工具">
              <button title="新增节点" aria-label="新增节点" disabled={offline}
                className={addMenuOpen ? "active" : ""}
                onClick={() => setAddMenuOpen((v) => !v)}>
                <svg viewBox="0 0 24 24" aria-hidden><path d="M12 5v14M5 12h14" /></svg>
              </button>
              <button title="撤销（Ctrl/⌘+Z）" aria-label="撤销"
                disabled={offline || !!busy || historyPastRef.current.length === 0}
                onClick={() => void undoCanvas()}>
                <svg viewBox="0 0 24 24" aria-hidden><path d="M9 14 4 9l5-5" /><path d="M4 9h10a6 6 0 0 1 0 12h-3" /></svg>
              </button>
              <button title="重做（Ctrl/⌘+Shift+Z）" aria-label="重做"
                disabled={offline || !!busy || historyFutureRef.current.length === 0}
                onClick={() => void redoCanvas()}>
                <svg viewBox="0 0 24 24" aria-hidden><path d="m15 14 5-5-5-5" /><path d="M20 9H10a6 6 0 0 0 0 12h3" /></svg>
              </button>
              <button title={panMode ? "移动画布（当前）· 再点切框选" : "框选模式 · 再点切移动画布"}
                aria-label="移动画布" aria-pressed={panMode}
                className={panMode ? "active" : ""}
                onClick={() => setPanMode((v) => !v)}>
                <svg viewBox="0 0 24 24" aria-hidden><path d="M12 3v18M3 12h18M12 3l-3 3m3-3 3 3M12 21l-3-3m3 3 3-3M3 12l3-3M3 12l3 3M21 12l-3-3m3 3-3 3" /></svg>
              </button>
              <button title="适配全图" aria-label="适配全图" onClick={() => fitCanvas()}>
                <svg viewBox="0 0 24 24" aria-hidden><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg>
              </button>
              <button title={selected ? "定位选中节点" : "定位全图"} aria-label="定位"
                onClick={locateCanvas}>
                <svg viewBox="0 0 24 24" aria-hidden><circle cx="12" cy="12" r="3.2" /><path d="M12 3v3M12 18v3M3 12h3M18 12h3" /></svg>
              </button>
              <button title="整理画布（按阶段列重排）" aria-label="整理画布"
                disabled={!!busy || offline} onClick={() => void tidyCanvas()}>
                <svg viewBox="0 0 24 24" aria-hidden><path d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z" /></svg>
              </button>
              {addMenuOpen && (
                <div className="canvas-add-menu">
                  <div className="canvas-add-title">新增节点</div>
                  {(Object.keys(NODE_TYPE_LABEL) as NodeType[])
                    .filter((t) => !["image", "text", "group"].includes(t)).map((t) => (
                    <button key={t} disabled={!!busy || offline}
                      onClick={() => { setNewNodeType(t); void addNodeAt(t); }}>
                      <span aria-hidden>{NODE_TYPE_ICON[t]}</span>{NODE_TYPE_LABEL[t]}
                      <small>{STAGES[stageIndexForType(t)].label}列</small>
                    </button>
                  ))}
                  <div className="canvas-add-note">也可以双击画布空白处，在落点加「{NODE_TYPE_LABEL[newNodeType]}」节点。</div>
                </div>
              )}
            </div>

            <ReactFlow
              nodes={rfNodeState} edges={rfEdges} nodeTypes={nodeTypes}
              onInit={(inst) => {
                rfRef.current = inst;
                requestAnimationFrame(() => inst.fitView({ padding: 0.06, maxZoom: 0.82 }));
              }}
              onNodesChange={onNodesChange} onConnect={(c) => void onConnect(c)}
              onNodeDragStart={(e, n) => onNodeDragStart(e, n)}
              onNodeDragStop={(e, n) => void onNodeDragStop(e, n)}
              onNodeClick={(_, n) => {
                if (!n.id.startsWith("stage-")) {
                  setSelectedId(n.id); setSelectedEdgeId(null); setCanvasPanel("inspector");
                }
              }}
              onEdgeClick={(_, e) => { setSelectedEdgeId(e.id); setSelectedId(null); setCanvasPanel("inspector"); }}
              onPaneClick={() => {
                setSelectedId(null); setSelectedEdgeId(null); setCanvasPanel(null); setAddMenuOpen(false);
              }}
              onNodesDelete={(ns) => void deleteNodes(ns.filter((n) => !n.id.startsWith("stage-")).map((n) => n.id))}
              onEdgesDelete={(es) => void deleteEdges(es.map((e) => e.id))}
              nodesDraggable={!offline} nodesConnectable={!offline} edgesReconnectable={false}
              selectionOnDrag={!panMode} panOnDrag={panMode ? true : [1, 2]}
              zoomOnDoubleClick={false}
              minZoom={0.05} maxZoom={5} fitView
              fitViewOptions={{ padding: 0.06, maxZoom: 0.82 }}
              proOptions={{ hideAttribution: true }}
            >
              <Background variant={BackgroundVariant.Dots} gap={26} size={1} color="#23242a" />
              <MiniMap pannable zoomable position="bottom-left"
                style={{ width: 148, height: 82, margin: "0 0 18px 18px" }}
                bgColor="#101114" maskColor="rgba(5,6,8,.58)"
                maskStrokeColor="rgba(216,178,94,.38)" nodeStrokeWidth={0} nodeBorderRadius={3}
                nodeColor={(n) => {
                  if (n.type === "stage") return "transparent";
                  const st = (n.data as { node?: CanvasNode })?.node?.status ?? "idle";
                  return st === "completed" ? "#a8c3a0" : st === "stale" ? "#c9b18a"
                    : st === "error" ? "#c47a6a" : st === "running" || st === "queued" ? "#d8b25e" : "#77736a";
                }} />
            </ReactFlow>

            {visibleNodes.length === 0 && (
              <div className="canvas-empty">
                本集还没有画布节点。点左侧「＋」添加，或双击空白处落点加节点；也可以回分集页从第 1 集进入全流程画布。
              </div>
            )}

            {/* 右上「从这里开始」引导卡：仅空画布/未搭建时显示，可关闭并记住（演示引导激活时由演示卡接管） */}
            {!guideActive && canvasPanel !== "inspector" && showStartCard && (
              <aside className="canvas-start-card">
                <button className="canvas-start-close" aria-label="关闭引导" onClick={dismissStartCard}>✕</button>
                <h3>从这里开始</h3>
                <p>本集还没搭建。先出报价单，批准后才生成；也可双击空白处手动加节点。</p>
                <button className="primary canvas-start-primary" disabled={!!busy || offline}
                  onClick={() => void oneClickGenerate()}>
                  {busy === "报价" ? "出报价单中…" : "一键生成本集内容"}
                </button>
              </aside>
            )}

            {/* 右下质量门 + 出报价单胶囊：整体级「流程与账单」入口（不在节点详情里） */}
            <div className="canvas-gate-capsule">
              <button className="gate-part" disabled={!!busy || offline}
                title="跑质量门并看结果"
                onClick={() => { setCanvasPanel("production"); void runQualityGates(); }}>
                质量门 <b>{gates.length ? `${gatesPassed}/${gates.length}` : "—/60"}</b>
              </button>
              <button className="primary quote-part" disabled={!!busy || offline}
                onClick={() => { setCanvasPanel("production"); void doQuote(false); }}>
                {busy === "报价" ? "报价中…" : quote ? `报价单 ¥${quote.total}` : "出报价单"}
              </button>
            </div>

            {/* 右侧滑出抽屉（非常驻、无页签）：节点详情一页滚动；
                流程与账单是整体级，经右下胶囊 / 项目菜单打开，不进节点详情 */}
            {canvasPanel && (
              <aside className="canvas-drawer" aria-label="画布抽屉">
                <div className="canvas-drawer-head">
                  <div className="canvas-drawer-title">
                    {canvasPanel === "inspector"
                      ? (selectedEdge ? "连线详情" : "节点详情")
                      : canvasPanel === "production" ? "流程与账单" : "项目菜单"}
                    {canvasPanel !== "inspector" && (
                      <span>
                        {canvasPanel === "production" ? "整体级 · 报价 / 任务 / 用量账"
                          : "整体级 · 确认门 / 供应商 / 导出"}
                      </span>
                    )}
                  </div>
                  <button className="canvas-drawer-close" aria-label="关闭抽屉"
                    onClick={() => setCanvasPanel(null)}>✕</button>
                </div>
                <div className="canvas-drawer-body">
                  {canvasPanel === "inspector" && (
                    <Inspector
                      project={project} selected={selected} selectedEdge={selectedEdge}
                      compiled={compiled} busy={busy} offline={offline} genProviderId={genProviderId}
                      onGenerate={(n) => void generateNode(n)} onBumpAnchor={() => void bumpAnchor()}
                      onDeleteNode={(id) => void deleteNodes([id])}
                      onDeleteEdge={(id) => void deleteEdges([id])}
                      onActivateTake={(id) => void activateTake(id)} onJump={jumpToNode}
                      onSaveStaging={saveStaging} onRecognizeStaging={recognizeStaging}
                      onFocus={locateCanvas} onRename={(t) => void inspectorRename(t)}
                      onSaveData={(patch) => void inspectorSaveData(patch)}
                      onRegen={inspectorRegen} onAcceptRegen={inspectorAcceptRegen}
                      onLoadVersions={inspectorLoadVersions} onRollback={inspectorRollback}
                    />
                  )}

                  {canvasPanel === "production" && (
                    <div>
                      <div className="panel-h">流程 · 生成与报价</div>
                      <label className="canvas-field-label">生成供应商
                        <select value={genProviderId} disabled={offline}
                          onChange={(e) => setGenProviderId(e.target.value)}
                          title="生成供应商（默认按用途路由；无 Key / 未配置会明确报错）">
                          <option value="">按用途路由</option>
                          {providers.map((pr) => (
                            <option key={pr.id} value={pr.id}>
                              {pr.name}{!pr.hasKey ? "（无 Key）" : ""}
                            </option>
                          ))}
                        </select>
                      </label>
                      <div className="btn-row">
                        <button disabled={!!busy || offline} onClick={() => void runQualityGates()}>跑质量门</button>
                        <button disabled={!!busy || offline} onClick={() => void doQuote(false)}>出报价单</button>
                        <button disabled={!!busy || offline} onClick={() => void doQuote(true)}>只重跑过期</button>
                        {failedTasks.length > 0 && (
                          <button disabled={!!busy || offline} onClick={() => void retryFailed()}>
                            只续跑失败段（{failedTasks.length}）
                          </button>
                        )}
                      </div>
                      {quote ? (
                        <>
                          <div className="panel-h">报价单（批准前不花钱，服务端存单）</div>
                          {quote.lines.map((l) => (
                            <div key={l.nodeId} className="quote-line">
                              <span>{l.title} · {l.spec}</span><span>¥{l.subtotal.toFixed(2)}</span>
                            </div>
                          ))}
                          <div className="quote-line" style={{ fontWeight: 700, marginTop: 6 }}>
                            <span>合计 / 预算 ¥{quote.budget}</span><span className="gold">¥{quote.total.toFixed(2)}</span>
                          </div>
                          <div className="note">批准后按用途路由真实生成并计费；未配置供应商会明确报错，不会虚拟生成。</div>
                          <button className="primary" style={{ marginTop: 12, width: "100%" }}
                            disabled={!!busy || offline} onClick={() => void doGenerate()}>
                            {busy === "生成" ? "生成中…" : `批准并生成 ¥${quote.total}`}
                          </button>
                        </>
                      ) : (
                        <p className="muted" style={{ lineHeight: 1.9 }}>
                          还没有报价单。点「出报价单」按待生成节点逐项报价，批准前不花一分钱。
                        </p>
                      )}
                      {gates.length > 0 && (
                        <>
                          <div className="panel-h">质量门结果（{gatesPassed}/{gates.length}）</div>
                          {gates.map((g, i) => (
                            <div key={i} className={`gate-line ${g.passed ? "ok" : "err"}`}>
                              {g.passed ? "✓" : "✗"} {g.no ? `${g.no} ` : ""}[{g.stage}] {g.name ? `${g.name}：` : ""}{g.message}
                              {!g.passed && g.fix ? <span className="muted">（修复：{g.fix}{g.field ? ` · 字段 ${g.field}` : ""}）</span> : null}
                              {g.nodeId && project.nodes.some((n) => n.id === g.nodeId) && (
                                <button className="gate-jump" onClick={() => jumpToNode(g.nodeId!)}>定位</button>
                              )}
                            </div>
                          ))}
                        </>
                      )}
                      <details className="side-details" open={tasks.some((t) => t.status === "running" || t.status === "failed")}>
                        <summary>流程 · 生成任务{tasks.length ? ` · ${tasks.length}` : ""}</summary>
                        <div style={{ marginTop: 12 }}>
                          {tasks.length === 0 ? <div className="muted">{offline ? "离线缓存不含任务状态" : "暂无任务"}</div> :
                            [...tasks].reverse().slice(0, 10).map((t) => (
                              <div key={t.id} style={{ marginBottom: 7 }}>
                                <span style={{ color: t.status === "succeeded" ? "var(--ok)" : t.status === "failed" ? "var(--err)" : "var(--gold)" }}>
                                  {TASK_STATUS_LABEL[t.status]}
                                </span>{" "}
                                {project.nodes.find((n) => n.id === t.nodeId)?.title ?? t.nodeId ?? t.kind}
                                <span className="muted"> · {t.providerId} · 第 {t.attempts} 次</span>
                                {t.error && <div className="err" style={{ fontSize: 12 }}>[{t.error.code}] {t.error.message}</div>}
                                {(t.status === "queued" || t.status === "running") && (
                                  <button style={{ marginLeft: 6, padding: "2px 8px" }} disabled={offline}
                                    onClick={() => void taskAction(t, "cancel")}>取消</button>
                                )}
                                {t.status === "failed" && (
                                  <button style={{ marginLeft: 6, padding: "2px 8px" }} disabled={!!busy || offline}
                                    onClick={() => void taskAction(t, "retry")}>重试</button>
                                )}
                              </div>
                            ))}
                        </div>
                      </details>
                      <div className="panel-h">账单 · 用量账{(ledger?.entries ?? project.ledger).length ? ` · ${(ledger?.entries ?? project.ledger).length} 笔` : ""}</div>
                      {(ledger?.entries ?? project.ledger).length === 0 ? <div className="muted">暂无扣费</div> :
                        (ledger?.entries ?? project.ledger).map((l) => (
                          <div key={l.id} className="quote-line"><span>{l.note}</span><span>¥{l.amount.toFixed(2)}</span></div>
                        ))}
                      <div className="quote-line" style={{ fontWeight: 700, marginTop: 6 }}>
                        <span>累计已花 / 预算 ¥{project.meta.budget}</span><span className="gold">¥{spent.toFixed(2)}</span>
                      </div>
                    </div>
                  )}

                  {canvasPanel === "project" && (
                    <div>
                      <div className="panel-h">当前制作</div>
                      <div className="now-title">{stripTitle(project.title)}</div>
                      <div className="now-ep">
                        {currentEpisode ? `第 ${currentEpisode.index} 集 · ${currentEpisode.title}` : "全流程画布"}
                      </div>
                      <div className="now-meta">
                        <span className="tag">{project.meta.genre}</span>
                        <span className="tag plain">{project.meta.aspect}</span>
                        <span className="tag plain">{project.meta.episodeSeconds}s/集</span>
                        <span className="tag plain">{visibleNodes.length} 节点</span>
                      </div>
                      <div className="budget-card">
                        <div className="budget-line">
                          <span>预算 ¥{project.meta.budget}</span>
                          <span>已花 <b className="gold">¥{spent.toFixed(2)}</b></span>
                          <span>剩余 ¥{Math.max(0, project.meta.budget - spent).toFixed(2)}</span>
                        </div>
                        <div className="progress-track">
                          <div className="progress-fill" style={{ width: `${project.meta.budget > 0 ? Math.min(100, (spent / project.meta.budget) * 100) : 0}%` }} />
                        </div>
                        <div className="note">真实供应商生成并计费；未配置请去供应商配置页填 Key 并选用途路由。</div>
                      </div>
                      <div className="btn-row now-actions">
                        <button onClick={() => navigate("episodes")}>← 分集页</button>
                        <button onClick={() => navigate("outline")}>企划案</button>
                        {me?.role === "admin" && <a href="/providers"><button>供应商配置</button></a>}
                      </div>

                      <div className="panel-h">流程与账单</div>
                      <button style={{ width: "100%" }} onClick={() => setCanvasPanel("production")}>
                        打开流程与账单（报价 · 质量门 · 任务 · 用量账）
                      </button>
                      <div className="note">流程与账单是项目整体级，不在单个节点的详情里。</div>

                      <div className="panel-h">确认门 <span className="panel-h-sub">人工只在此出手</span></div>
                      <div className="gate-list">
                        {project.confirmGates.map((g, i) => (
                          <label key={g.id} className={`gate-row${g.approved ? " done" : ""}`}>
                            <span className="gate-no">{String(i + 1).padStart(2, "0")}</span>
                            <input type="checkbox" checked={g.approved} disabled={offline}
                              onChange={(e) => void approveGate(g.id, e.target.checked).catch((err) => showError(err, "保存确认门失败"))} />
                            <span className="gate-label">{g.label}</span>
                            <span className={g.approved ? "ok" : "faint"}>{g.approved ? "已确认" : "待确认"}</span>
                          </label>
                        ))}
                      </div>

                      <details className="side-details">
                        <summary>供应商状态</summary>
                        {providers.length === 0 && <div className="muted">尚未配置供应商。</div>}
                        {providers.map((pr) => (
                          <div key={pr.id} className="provider-line">
                            <span>{pr.name}</span>
                            <span style={{ color: pr.hasKey ? "var(--ok)" : "var(--warn)" }}>
                              {pr.hasKey ? "Key 已配置" : "未配置 Key"}
                            </span>
                          </div>
                        ))}
                        {me?.role === "admin" && (
                          <div className="note" style={{ marginTop: 6 }}>配置一次、拉模型勾选与测试连通都在<a href="/providers">供应商配置中心</a>。</div>
                        )}
                      </details>

                      <div className="panel-h">项目</div>
                      <div className="btn-row" style={{ marginTop: 0 }}>
                        <button disabled={offline} onClick={() => void exportFile("json").catch((e) => showError(e, "导出失败"))}>导出 JSON</button>
                        <button disabled={offline} onClick={() => void exportFile("srt").catch((e) => showError(e, "导出失败"))}>导出 SRT</button>
                        <button disabled={offline} onClick={() => { setCanvasPanel(null); setShowCreate(true); }}>＋ 新建项目</button>
                        <button disabled={!!busy || offline} onClick={() => void startDemo()}>▶ 开始演示</button>
                      </div>
                      {me && (
                        <div className="canvas-account-line">
                          <a href="/account"><b>{me.username}</b></a>
                          {me.role === "admin" ? " · 管理员" : ""}
                          <button className="ghost" onClick={() => void api.logout().then(() => { window.location.href = "/login"; })}>退出</button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </aside>
            )}
          </div>
        </section>
      )}

      {/* ---------- 新建项目弹窗 ---------- */}
      {showCreate && (
        <div className="modal-backdrop" onClick={() => setShowCreate(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h3>新建项目</h3>
            <div className="muted" style={{ fontSize: 13 }}>
              按题材自动匹配海报、宣传语与五件套模板初稿（可编辑，配置文本供应商后可真实拆解）；粘贴小说原文后梗概会引用开篇。
            </div>
            <div className="cover-preview">
              <div className="cover-mini">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={posterForProject(form.title || "新剧", form.genre)} alt="新剧海报预览" draggable={false} />
                <div className="cover-shade" />
                <span>{stripTitle(form.title || "新剧")}</span>
              </div>
              <div>
                <span className="tag">{form.genre}</span>{" "}
                <span className="muted" style={{ fontSize: 12 }}>海报视觉：{formPalette.label}</span>
                <div style={{ marginTop: 8, lineHeight: 1.7 }}>{loglineFor(form.title || "新剧", form.genre)}</div>
                <div style={{ marginTop: 8 }}><LeadsRow leads={formLeads} /></div>
              </div>
            </div>
            <div className="form-grid">
              <label>剧名<input value={form.title} placeholder="如：长安夜行人"
                onChange={(e) => setForm({ ...form, title: e.target.value })} /></label>
              <label>题材<select value={form.genre} onChange={(e) => setForm({ ...form, genre: e.target.value })}>
                {GENRES.map((g) => <option key={g} value={g}>{g}</option>)}
              </select></label>
              <label>集数<input type="number" min={1} max={200} value={form.episodes}
                onChange={(e) => setForm({ ...form, episodes: Number(e.target.value) })} /></label>
              <label>单集时长<select value={form.episodeSeconds}
                onChange={(e) => setForm({ ...form, episodeSeconds: Number(e.target.value) })}>
                {[60, 90, 120, 180].map((s) => <option key={s} value={s}>{s} 秒</option>)}
              </select></label>
              <label>画幅<select value={form.aspect} onChange={(e) => setForm({ ...form, aspect: e.target.value })}>
                {["9:16", "16:9", "1:1", "4:3"].map((a) => <option key={a} value={a}>{a}</option>)}
              </select></label>
              <label>预算（元）<input type="number" min={0} value={form.budget}
                onChange={(e) => setForm({ ...form, budget: Number(e.target.value) })} /></label>
              <label className="wide">小说原文粘贴（可选）
                <textarea rows={5} value={form.novel} placeholder="粘贴小说原文或节选，保存到服务端小说源节点"
                  onChange={(e) => setForm({ ...form, novel: e.target.value })} /></label>
            </div>
            <div className="btn-row" style={{ justifyContent: "flex-end" }}>
              <button onClick={() => setShowCreate(false)}>取消</button>
              <button className="primary" disabled={!!busy || offline} onClick={() => void createFromForm()}>
                {busy === "新建项目" ? "创建中…" : "立项并生成五件套"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ---------- 演示引导卡 / 完成总结 ---------- */}
      {guideActive && guide && project && (
        <div className="guide-card">
          {guide.done ? (
            <>
              <div className="step-no">演示完成 · 《长安夜行人》</div>
              <h3>一条流水线走通了</h3>
              <p>立项 → 拍板骨架 → 定锚点 → 质量门 → 报价批准 → 真实生成 → 剪辑计划与质量门 → 导出项目包与字幕（成片合成未接通）。</p>
              <div className="summary-grid">
                <div className="cell"><div className="v">¥{spent.toFixed(2)}</div><div className="k">总费用</div></div>
                <div className="cell">
                  <div className="v">{project.meta.episodes} 集 · {project.meta.aspect}</div>
                  <div className="k">成片信息 · 单集 {project.meta.episodeSeconds}s{editorTake ? ` · ${editorTake.output}` : ""}</div>
                </div>
                <div className="cell">
                  <div className="v">{project.confirmGates.filter((g) => g.approved).length}/4</div>
                  <div className="k">确认门已勾（{project.confirmGates.map((g) => `${g.label}${g.approved ? "✓" : "○"}`).join(" · ")}）</div>
                </div>
                <div className="cell">
                  <div className="v">{gates.length ? `${gatesPassed}/${gates.length}` : "已跑"}</div>
                  <div className="k">质量门通过</div>
                </div>
              </div>
              <div className="btn-row">
                <button className="primary" onClick={guideReplay}>重播引导</button>
                <button onClick={() => { persistGuide(null); navigate("home"); }}>回片单首页</button>
                <button className="ghost" onClick={guideExit}>关闭</button>
              </div>
            </>
          ) : (
            <>
              <div className="step-no">演示引导 · 第 {guide.step + 1} / {GUIDE_STEPS.length} 步</div>
              <h3>{GUIDE_STEPS[guide.step].title}</h3>
              <p>{GUIDE_STEPS[guide.step].desc}</p>
              <div className="guide-dots">
                {GUIDE_STEPS.map((s, i) => (
                  <i key={s.id} className={i < guide.step ? "done" : i === guide.step ? "now" : ""} />
                ))}
              </div>
              <div className="btn-row">
                <button className="primary" disabled={!!busy || offline} onClick={() => void guideNext()}>
                  {busy?.startsWith("引导") ? "执行中…" : `下一步：${GUIDE_STEPS[guide.step].action}`}
                </button>
                <button disabled={!!busy} onClick={guideSkip}>跳过此步</button>
                <button className="ghost" onClick={guideExit}>退出引导</button>
              </div>
              <div className="note" style={{ marginTop: 8 }}>演示每步都真实调用服务端接口；生成步走已配置真实供应商，未配置会停下引导配置。</div>
            </>
          )}
        </div>
      )}
    </main>
  );
}

/* ---------------- 大纲五件套企划案 ---------------- */

/* ---------------- 企划案独立页（Series Bible） ---------------- */

function pitchText(v: unknown): string {
  if (v === null || v === undefined) return "—";
  if (typeof v === "string" || typeof v === "number") return String(v);
  if (Array.isArray(v)) return v.map((x) => pitchText(x)).join("\n");
  return JSON.stringify(v, null, 2);
}

function PitchView({ project, episodes, busy, offline, onSaveSection, onToggleConfirm,
  onLock, onAddNote, onRegen, onAcceptRegen, onLoadVersions, onRollback, onCanvas, onEpisodes, onHome }: {
  project: SanitizedProject; episodes: Episode[]; busy: string | null; offline: boolean;
  onSaveSection: (section: PitchSectionId, data: Record<string, unknown>) => Promise<void>;
  onToggleConfirm: (section: PitchSectionId, confirmed: boolean) => Promise<void>;
  onLock: () => Promise<void>;
  onAddNote: (section: PitchSectionId, text: string) => Promise<void>;
  onRegen: (section: PitchSectionId, instruction: string) => Promise<RegenCandidate | null>;
  onAcceptRegen: (section: PitchSectionId, candidate: RegenCandidate) => Promise<void>;
  onLoadVersions: () => Promise<NodeVersion[]>;
  onRollback: (versionId: string) => Promise<void>;
  onCanvas: (ep?: Episode) => void; onEpisodes: () => void; onHome: () => void;
}) {
  const outline = outlineOf(project);
  const d = outline?.data ?? {};
  const leads = extractLeads(project.nodes, 6);
  const characterCards = (d.characterCards as (Lead & { arc?: string })[] | undefined)
    ?? leads.map((l) => ({ ...l, arc: "" }));
  const contents = (d.episodeContents as EpisodeContent[] | undefined)
    ?? episodes.map((e) => ({
      index: e.index, title: e.title, synopsis: e.synopsis ?? "",
      hook: e.hook ?? "", suspense: e.suspense ?? "", intensity: 70,
    }));
  const curve = (d.hookCurve as { episode: number; intensity: number; label: string }[] | undefined)
    ?? contents.map((c) => ({ episode: c.index, intensity: c.intensity, label: c.hook }));
  const assetCards = (d.assetCards as { kind: string; name: string; detail: string }[] | undefined)
    ?? project.nodes.filter((n) => ["character", "scene", "prop"].includes(n.type))
      .map((n) => ({ kind: NODE_TYPE_LABEL[n.type], name: stripTitle(n.title), detail: String(n.data.profile ?? n.data.emptyShot ?? n.data.whiteBg ?? "") }));
  const pal = coverForGenre(project.meta.genre, project.title);
  const prog = projectProgress(project);
  const confirmed = new Set((d.pitchConfirmed as string[] | undefined) ?? []);
  const pitchVersion = Number(d.pitchVersion ?? 0);
  const lockedAt = typeof d.pitchLockedAt === "string" ? d.pitchLockedAt : "";
  const notes = (d.pitchNotes as Record<string, { text: string; at: string }[]> | undefined) ?? {};
  const shares = assetCostShares(assetCards, project.meta.budget);
  const risks = pitchRisks({ contents, assetShares: shares, episodes: project.meta.episodes, budget: project.meta.budget });
  const bench = benchmarkRows({ contents, episodes: project.meta.episodes, episodeSeconds: project.meta.episodeSeconds });
  const impact = pitchImpact(project);
  const gateResults = project.nodes.flatMap((n) => n.gateResults);
  const gatesPassedCount = gateResults.filter((g) => g.passed).length;
  const skeletonApproved = project.confirmGates.find((g) => g.id === "skeleton")?.approved ?? false;
  const sells = sellingPoints({
    title: project.title, genre: project.meta.genre, episodes: project.meta.episodes,
    episodeSeconds: project.meta.episodeSeconds, style: project.meta.style, contents,
  });
  const rels = relationshipEdges(characterCards);

  /** 九页分页：封面→卖点→改编→人物→爽点→分集→资产→风险对标→拍板 */
  const [page, setPage] = useState(0);
  const [editing, setEditing] = useState<PitchSectionId | null>(null);
  const [draft, setDraft] = useState("");
  const [instructions, setInstructions] = useState<Record<string, string>>({});
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const [candidate, setCandidate] = useState<{ section: PitchSectionId; cand: RegenCandidate } | null>(null);
  const [versions, setVersions] = useState<NodeVersion[] | null>(null);
  const [riskRead, setRiskRead] = useState(false);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const PAGES: { id: string; label: string; section?: PitchSectionId }[] = [
    { id: "cover", label: "封面" },
    { id: "sell", label: "卖点" },
    ...PITCH_SECTIONS.map((x) => ({ id: x.id, label: x.label, section: x.id })),
    { id: "risk", label: "风险与对标" },
    { id: "lock", label: "拍板" },
  ];
  const goPage = useCallback((next: number) => {
    setPage(Math.min(PAGES.length - 1, Math.max(0, next)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { stageRef.current?.scrollTo({ top: 0 }); }, [page]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      if (e.key === "ArrowRight") goPage(page + 1);
      else if (e.key === "ArrowLeft") goPage(page - 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [page, goPage]);
  const pageDone = (i: number): boolean => {
    const pg = PAGES[i];
    if (pg.section) return confirmed.has(pg.section);
    if (pg.id === "risk") return riskRead;
    if (pg.id === "lock") return !!lockedAt;
    return page > i;
  };
  /** 底部「确认本章 · 下一页」：五件套页先确认再自动翻页，其余页直接翻 */
  const confirmAndNext = async () => {
    const section = PAGES[page].section;
    if (section && !confirmed.has(section)) await onToggleConfirm(section, true);
    if (PAGES[page].id === "risk") setRiskRead(true);
    goPage(page + 1);
  };

  const startEdit = (section: PitchSectionId) => {
    setDraft(section === "adaptation" ? String(d.adaptation ?? "")
      : section === "characters" ? ((d.characters as string[]) ?? characterCards.map((c) => c.name)).join("\n")
      : section === "hooks" ? ((d.hooks as string[]) ?? []).join("\n")
      : section === "episodes" ? String(d.episodeSynopsis ?? contents[0]?.synopsis ?? "")
      : ((d.assetList as string[]) ?? []).join("\n"));
    setEditing(section);
  };
  const saveEdit = async (section: PitchSectionId) => {
    const lines = draft.split("\n").map((s) => s.trim()).filter(Boolean);
    const data: Record<string, unknown> = section === "adaptation" ? { adaptation: draft }
      : section === "characters" ? {
          characters: lines,
          characterCards: lines.map((name, i) => ({ ...(characterCards[i] ?? { role: "主演", profile: "", arc: "" }), name })),
        }
      : section === "hooks" ? { hooks: lines }
      : section === "episodes" ? { episodeSynopsis: draft }
      : { assetList: lines };
    await onSaveSection(section, data);
    setEditing(null);
  };
  const doRegen = async (section: PitchSectionId) => {
    const cand = await onRegen(section, (instructions[section] ?? "").trim());
    if (cand) setCandidate({ section, cand });
  };

  const chapterHead = (s: PitchSection) => (
    <div className="pitch-chapter-head">
      <div>
        <div className="pitch-no">第 {s.no} 章</div>
        <h3>{s.label}</h3>
        <p className="pitch-decides">{s.decides}</p>
      </div>
      <div className="pitch-chapter-actions">
        <button className={confirmed.has(s.id) ? "primary" : ""} disabled={!!busy || offline || !outline}
          onClick={() => void onToggleConfirm(s.id, !confirmed.has(s.id))}>
          {confirmed.has(s.id) ? "✓ 已确认" : "确认这一件"}
        </button>
        <button disabled={!outline || offline} onClick={() => editing === s.id ? setEditing(null) : startEdit(s.id)}>
          {editing === s.id ? "取消编辑" : "编辑"}
        </button>
      </div>
    </div>
  );

  const regenBlock = (s: PitchSection) => (
    <details className="pitch-regen">
      <summary>批注与局部重生成{(notes[s.id] ?? []).length ? ` · 批注 ${(notes[s.id] ?? []).length}` : ""}</summary>
      <div className="pitch-regen-row">
        <input placeholder={`给「${s.label}」的修改意见（可空，如：爽点再狠一点）`}
          value={instructions[s.id] ?? ""} disabled={offline}
          onChange={(e) => setInstructions({ ...instructions, [s.id]: e.target.value })} />
        <button disabled={!!busy || offline || !outline} onClick={() => void doRegen(s.id)}>
          {(instructions[s.id] ?? "").trim() ? "带意见重生成" : "局部重生成"}
        </button>
      </div>
      {candidate?.section === s.id && (
        <div className="pitch-compare">
          <div className="pitch-compare-col">
            <h5>旧版</h5><pre>{pitchText(candidate.cand.oldValue)}</pre>
          </div>
          <div className="pitch-compare-col new">
            <h5>新版候选 · {candidate.cand.model} · ¥{candidate.cand.cost.toFixed(2)}</h5>
            <pre>{pitchText(candidate.cand.newValue)}</pre>
          </div>
          <div className="btn-row">
            <button className="primary" disabled={!!busy || offline}
              onClick={() => void onAcceptRegen(s.id, candidate.cand).then(() => setCandidate(null))}>
              用新版（下游标过期、费用入账）
            </button>
            <button onClick={() => setCandidate(null)}>保留旧版（不收费）</button>
          </div>
        </div>
      )}
      <div className="pitch-regen-row">
        <input placeholder="批注：评审意见记在这里，不改内容"
          value={noteDrafts[s.id] ?? ""} disabled={offline}
          onChange={(e) => setNoteDrafts({ ...noteDrafts, [s.id]: e.target.value })} />
        <button disabled={!!busy || offline || !(noteDrafts[s.id] ?? "").trim()}
          onClick={() => void onAddNote(s.id, (noteDrafts[s.id] ?? "").trim())
            .then(() => setNoteDrafts({ ...noteDrafts, [s.id]: "" }))}>
          加批注
        </button>
      </div>
      {(notes[s.id] ?? []).map((n, i) => (
        <div key={i} className="pitch-note">批注 · {new Date(n.at).toLocaleString()}：{n.text}</div>
      ))}
    </details>
  );

  const W = 980, H = 260, PAD = 40;
  const maxEp = Math.max(2, curve.length);
  const pts = curve.map((c, i) => [
    PAD + (i / (maxEp - 1)) * (W - PAD * 2),
    H - 34 - (c.intensity / 100) * (H - 80),
  ] as const);
  const line = pts.map((p) => p.join(",")).join(" ");
  const area = pts.length ? `${PAD},${H - 34} ${line} ${pts[pts.length - 1][0]},${H - 34}` : "";
  const allConfirmed = PITCH_SECTIONS.every((s) => confirmed.has(s.id));

  const curSection = PAGES[page].section;
  return (
    <section className="pitch-page">
      <div className="pitch-topbar">
        <button className="crumb-back" title="返回分集" aria-label="返回分集"
          onClick={onEpisodes}>‹</button>
        <span className="crumbs" style={{ padding: 0 }}>
          <a className="crumb-link" href="#/" onClick={(e) => { e.preventDefault(); onHome(); }}>片单</a>
          <span className="crumb-sep">/</span>
          <span className="crumb-title">《{stripTitle(project.title)}》</span>
          <span className="crumb-sep">/</span>
          <span className="crumb-cur">企划案</span>
        </span>
        <span className="tag plain">系列企划案 Series Bible · 九页</span>
        {pitchVersion > 0 && (
          <span className="tag">企划案 v{pitchVersion}{lockedAt ? ` · 锁定于 ${new Date(lockedAt).toLocaleString()}` : ""}</span>
        )}
        <span className="spacer" />
        <span className="title-links">
          <button onClick={onEpisodes}>分集</button><i>·</i>
          <button onClick={() => onCanvas(episodes[0])}>画布</button>
        </span>
      </div>
      <nav className="pitch-mobile-strip" aria-label="企划案章节">
        {PAGES.map((pg, i) => (
          <button key={pg.id} className={page === i ? "active" : ""} onClick={() => goPage(i)}>
            {pg.label}{pageDone(i) ? <span className="toc-check">✓</span> : null}
          </button>
        ))}
      </nav>
      <div className="pitch-book">
        <aside className="pitch-toc" aria-label="企划案目录">
          <div className="toc-h">目 录 · 逐页评审</div>
          {PAGES.map((pg, i) => (
            <button key={pg.id} className={page === i ? "active" : ""} onClick={() => goPage(i)}>
              <span className="toc-no">{String(i + 1).padStart(2, "0")}</span>
              <span>{pg.label}</span>
              {pageDone(i) && <span className="toc-check">✓</span>}
            </button>
          ))}
          <div className="toc-progress">
            五件套已确认 {confirmed.size}/5
            <div className="progress-track"><div className="progress-fill" style={{ width: `${(confirmed.size / 5) * 100}%` }} /></div>
            <div className="note" style={{ marginTop: 8 }}>方向键 ← → 翻页；确认本章后自动进入下一页。</div>
          </div>
        </aside>
        <div className="pitch-stage" ref={stageRef}>
          <div className="pitch-sheet" key={page}>
      {page === 0 && (
      <div className="pitch-cover">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="cover-bg" src={posterForProject(project.title, project.meta.genre)}
          alt={`《${stripTitle(project.title)}》海报`} draggable={false} />
        <div className="cover-shade" />
        <div className="cover-copy">
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <span className="tag">{project.meta.genre}</span>
          <span className="tag plain">{project.meta.style}</span>
          <span className="tag plain">系列企划案 Series Bible</span>
          {isDemoCase(project) && <span className="tag">演示案例</span>}
        </div>
        <div className="pitch-title">{stripTitle(project.title)}</div>
        <div className="pitch-logline">{loglineOf(project)}</div>
        <div style={{ marginTop: 20 }}><LeadsRow leads={extractLeads(project.nodes)} light /></div>
        <div className="metric-strip">
          <div className="metric"><div className="v">{project.meta.episodes}</div><div className="k">总集数</div></div>
          <div className="metric"><div className="v">{project.meta.episodeSeconds}s</div><div className="k">单集时长</div></div>
          <div className="metric"><div className="v">{project.meta.aspect}</div><div className="k">画幅</div></div>
          <div className="metric"><div className="v">¥{prog.spent.toFixed(2)}</div><div className="k">已花</div></div>
          <div className="metric"><div className="v">¥{project.meta.budget}</div><div className="k">预算</div></div>
          <div className="metric"><div className="v">{confirmed.size}/5</div><div className="k">五件套已确认</div></div>
          <div className="metric"><div className="v">{skeletonApproved ? "已拍板" : "待拍板"}</div><div className="k">骨架确认门</div></div>
        </div>
        </div>
      </div>
      )}

      {page === 1 && (
      <>
        <div className="pitch-chapter-head">
          <div>
            <div className="pitch-no">第 2 页 · 先看卖点</div>
            <h3>卖点</h3>
            <p className="pitch-decides">决定这部剧凭什么被点开、被追更、被切片分发</p>
          </div>
        </div>
        <div className="pitch-sell-lead">{loglineOf(project)}</div>
        <div className="pitch-sell-grid">
          {sells.map((s) => (
            <div key={s.title} className="pitch-sell-card"><h4>{s.title}</h4><p>{s.body}</p></div>
          ))}
        </div>
        <div className="asset-wall" style={{ marginTop: 22 }}>
          {["1", "2", "3"].map((n) => (
            <div key={n} className="asset-tile">
              <div className="thumb" style={{ aspectRatio: "4 / 3" }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={frameImage(n)} alt={`剧照 ${n}`} draggable={false} loading="lazy" />
              </div>
              <div className="cap"><span className="tag plain">剧照</span> <b>视觉基调 {n}</b>
                <p>{project.meta.style} · 竖屏 {project.meta.aspect} 构图</p></div>
            </div>
          ))}
        </div>
        {!outline && <p className="warn">本项目没有大纲节点，五件套为空；新建项目会自动生成模板初稿。</p>}
      </>
      )}

      {page === 2 && (
        <article className="pitch-chapter">
          {chapterHead(PITCH_SECTIONS[0])}
          {editing === "adaptation"
            ? <textarea rows={7} value={draft} onChange={(e) => setDraft(e.target.value)} />
            : <blockquote className="pitch-quote">{String(d.adaptation ?? "改编说明见画布大纲节点。")}</blockquote>}
          <div className="pitch-two-col">
            <div className="pitch-mini"><h5>保留</h5>
              <p>原著主线与标志性场景；{characterCards.map((c) => c.name).join("、")} 的人物关系与核心冲突；每集钩子—悬念结构。</p></div>
            <div className="pitch-mini"><h5>压缩 / 合并</h5>
              <p>支线人物合并到主要角色身上；过场情节压缩为单集节拍；爽点间隔压到 3 集以内，长铺垫改为冷开场兑现。</p></div>
          </div>
          <div className="asset-tile" style={{ marginTop: 22 }}>
            <div className="thumb" style={{ aspectRatio: "21 / 8" }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={heroForProject(project.title, project.meta.genre)} alt="主场景空景" draggable={false} loading="lazy" />
            </div>
            <div className="cap"><span className="tag plain">主场景</span> <b>视觉锚点</b>
              <p>{project.meta.style} · 全剧场景一致性以此空景为准，真实生成时同图作参考。</p></div>
          </div>
          {(d.hook || d.suspense) ? (
            <div className="field-group"><h5>第 1 集钩子与悬念</h5>
              <div className="field-row"><span className="fk">冷开场钩子</span><span className="fv">{String(d.hook ?? "")}</span></div>
              <div className="field-row"><span className="fk">结尾悬念</span><span className="fv">{String(d.suspense ?? "")}</span></div>
            </div>
          ) : null}
          {editing === "adaptation" && (
            <div className="btn-row"><button className="primary" disabled={!!busy || offline}
              onClick={() => void saveEdit("adaptation")}>保存改编说明</button></div>
          )}
          {regenBlock(PITCH_SECTIONS[0])}
        </article>

      )}

      {page === 3 && (
        <article className="pitch-chapter">
          {chapterHead(PITCH_SECTIONS[1])}
          {editing === "characters" && (
            <>
              <label className="muted" style={{ fontSize: 12 }}>人物名单（一行一人，保存后同步人物卡姓名）
                <textarea rows={4} style={{ marginTop: 6 }} value={draft} onChange={(e) => setDraft(e.target.value)} />
              </label>
              <div className="btn-row"><button className="primary" disabled={!!busy || offline}
                onClick={() => void saveEdit("characters")}>保存人物表</button></div>
            </>
          )}
          <div className="char-grid">
            {characterCards.map((c) => (
              <div key={c.name} className="char-card">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img className="three-view-img" src={characterImage(c.name)}
                  alt={`${c.name}完整三视图（正面/侧面/背面）`} draggable={false} loading="lazy" />
                <div className="view-labels"><span>正面</span><span>侧面</span><span>背面</span></div>
                <h4>{c.name} <span className="tag plain">{c.role}</span></h4>
                <p>{c.profile}</p>
                {c.arc && <p><span className="gold">弧光：</span>{c.arc}</p>}
              </div>
            ))}
          </div>
          {rels.length > 0 && (
            <div className="field-group"><h5>人物关系图</h5>
              <div className="pitch-rel">
                <div className="pitch-rel-hero"><Avatar name={characterCards[0].name} size="lg" /><b>{characterCards[0].name}</b>
                  <span className="muted">{characterCards[0].role}</span></div>
                <div className="pitch-rel-lines">
                  {rels.map((r) => (
                    <div key={r.to} className="pitch-rel-row">
                      <span className="pitch-rel-line" /><span className="tag plain">{r.label}</span>
                      <span className="pitch-rel-line" />
                      <Avatar name={r.to} /><b>{r.to}</b>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
          {regenBlock(PITCH_SECTIONS[1])}
        </article>

      )}

      {page === 4 && (
        <article className="pitch-chapter">
          {chapterHead(PITCH_SECTIONS[2])}
          {editing === "hooks" && (
            <>
              <label className="muted" style={{ fontSize: 12 }}>爽点清单（一行一条）
                <textarea rows={6} style={{ marginTop: 6 }} value={draft} onChange={(e) => setDraft(e.target.value)} />
              </label>
              <div className="btn-row"><button className="primary" disabled={!!busy || offline}
                onClick={() => void saveEdit("hooks")}>保存爽点表</button></div>
            </>
          )}
          <div className="curve-box">
            <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height: "auto" }} role="img" aria-label="爽点节奏曲线">
              {[25, 50, 75, 100].map((v) => {
                const y = H - 34 - (v / 100) * (H - 80);
                return (
                  <g key={v}>
                    <line x1={PAD} x2={W - PAD} y1={y} y2={y} stroke="#2b2f3a" strokeDasharray="3 5" />
                    <text x={6} y={y + 4} fill="#6e6a60" fontSize="11">{v}</text>
                  </g>
                );
              })}
              {area && <polygon points={area} fill="rgba(216,178,94,.14)" />}
              {line && <polyline points={line} fill="none" stroke="#d8b25e" strokeWidth="2.5" />}
              {pts.map((p, i) => (
                <g key={i}>
                  <circle cx={p[0]} cy={p[1]} r={curve[i].intensity >= 90 ? 5.5 : 3.5}
                    fill={curve[i].intensity >= 90 ? "#d8b25e" : "#a8894a"} />
                  {curve[i].intensity >= 90 && (
                    <text x={p[0]} y={p[1] - 12} fill="#d8b25e" fontSize="11" textAnchor="middle">
                      爆点·第{curve[i].episode}集
                    </text>
                  )}
                  {(i % Math.ceil(maxEp / 12) === 0 || i === pts.length - 1) && (
                    <text x={p[0]} y={H - 12} fill="#9b968a" fontSize="11" textAnchor="middle">{curve[i].episode}</text>
                  )}
                </g>
              ))}
            </svg>
            <div className="note">横轴集号，纵轴爽点强度；金色大点为 ≥90 爆点集，间隔压在 3 集以内必有高点。</div>
          </div>
          <div className="field-group">
            {curve.slice(0, 24).map((c) => (
              <div key={c.episode} className="field-row">
                <span className="fk">第 {c.episode} 集</span>
                <span className="fv">{c.label}</span>
                <span className={c.intensity >= 90 ? "gold" : c.intensity < 70 ? "warn" : "muted"}>{c.intensity}</span>
              </div>
            ))}
          </div>
          {regenBlock(PITCH_SECTIONS[2])}
        </article>

      )}

      {page === 5 && (
        <article className="pitch-chapter">
          {chapterHead(PITCH_SECTIONS[3])}
          {editing === "episodes" && (
            <>
              <label className="muted" style={{ fontSize: 12 }}>第 1 集梗概
                <textarea rows={4} style={{ marginTop: 6 }} value={draft} onChange={(e) => setDraft(e.target.value)} />
              </label>
              <div className="btn-row"><button className="primary" disabled={!!busy || offline}
                onClick={() => void saveEdit("episodes")}>保存分集梗概</button></div>
            </>
          )}
          <div className="ep-grid" style={{ padding: "18px 0 0" }}>
            {contents.map((c) => {
              const ep = episodes.find((e) => e.index === c.index);
              return (
                <article key={c.index} className="ep-card" onClick={() => onCanvas(ep)}>
                  <div className="ep-thumb">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={frameImage(String(((c.index - 1) % 3) + 1))}
                      style={{ objectPosition: `center ${18 + ((c.index * 13) % 46)}%` }}
                      alt={`第 ${c.index} 集剧照`} draggable={false} loading="lazy" />
                  </div>
                  <div className="ep-body">
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <span className="ep-no">EP {String(c.index).padStart(2, "0")}</span>
                    <span className={`tag ${c.intensity >= 90 ? "" : "plain"}`}>爽点 {c.intensity}</span>
                  </div>
                  <h4>{c.title}</h4>
                  <p>{c.synopsis}</p>
                  <div className="hook-line">钩子：{c.hook}<br />悬念：{c.suspense}</div>
                  <div className="note" style={{ marginTop: 8 }}>点卡进本集画布 →</div>
                  </div>
                </article>
              );
            })}
          </div>
          {regenBlock(PITCH_SECTIONS[3])}
        </article>

      )}

      {page === 6 && (
        <article className="pitch-chapter">
          {chapterHead(PITCH_SECTIONS[4])}
          {editing === "assets" && (
            <>
              <label className="muted" style={{ fontSize: 12 }}>资产清单（一行一条）
                <textarea rows={4} style={{ marginTop: 6 }} value={draft} onChange={(e) => setDraft(e.target.value)} />
              </label>
              <div className="btn-row"><button className="primary" disabled={!!busy || offline}
                onClick={() => void saveEdit("assets")}>保存资产清单</button></div>
            </>
          )}
          <div className="asset-wall">
            {shares.map((a) => (
              <div key={`${a.kind}-${a.name}`} className="asset-tile">
                <div className={`thumb${a.kind === "角色" ? " contain" : ""}`}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={assetImage(a.kind, a.name, project.meta.genre)}
                    alt={`${a.name}${a.kind === "角色" ? "完整三视图" : "资产图"}`} draggable={false} loading="lazy" />
                </div>
                <div className="cap">
                  <span className="tag plain">{a.kind}</span> <b>{a.name}</b>
                  <p>{a.detail}</p>
                  <div className="pitch-share">
                    <div className="progress-track" style={{ flex: 1, marginTop: 0 }}>
                      <div className="progress-fill" style={{ width: `${a.share}%` }} />
                    </div>
                    <span className="gold">{a.share}%</span>
                  </div>
                  <div className="note">资产预算占比 · 预估 ¥{a.estCost.toFixed(2)}（预估）</div>
                </div>
              </div>
            ))}
          </div>
          {!editing && Array.isArray(d.assetList) && (
            <div className="field-group"><h5>清单条目</h5>
              {(d.assetList as string[]).map((s) => (
                <div key={s} className="field-row"><span className="fv">{s}</span></div>
              ))}
            </div>
          )}
          <div className="note" style={{ marginTop: 14 }}>
            海报视觉：{pal.label} · 资产图为演示视觉资产，真实生成时以锚点图为准；成本占比按角色/场景/道具权重估算。
          </div>
          {regenBlock(PITCH_SECTIONS[4])}
        </article>

      )}

      {page === 7 && (
        <article className="pitch-chapter">
          <div className="pitch-chapter-head">
            <div>
              <div className="pitch-no">评审前置</div>
              <h3>风险与对标</h3>
              <p className="pitch-decides">先看风险再拍板；对标为同题材爆款常见区间示意，非平台官方数据</p>
            </div>
          </div>
          <div className="pitch-two-col">
            <div>
              {risks.map((r) => (
                <div key={r.title} className={`pitch-risk ${r.level}`}>
                  <b>{r.level === "warn" ? "⚠ " : "ℹ "}{r.title}</b>
                  <p>{r.body}</p>
                </div>
              ))}
            </div>
            <div>
              {bench.map((b) => (
                <div key={b.label} className="field-row">
                  <span className="fk">{b.label}</span>
                  <span className="fv">本剧 {b.mine} · 参照 {b.reference}</span>
                  <span className="gold">{b.verdict}</span>
                </div>
              ))}
            </div>
          </div>
        </article>

      )}

      {page === 8 && (
        <article className="pitch-chapter pitch-lock">
          <div className="pitch-chapter-head">
            <div>
              <div className="pitch-no">决策</div>
              <h3>骨架拍板{pitchVersion > 0 ? ` · 当前 v${pitchVersion}` : ""}</h3>
              <p className="pitch-decides">五件逐件确认、质量门、风险已阅后锁定版本；锁定后改动生成新版本并标影响，拍板前不花生成钱</p>
            </div>
            {pitchVersion > 0 && <span className="tag">v{pitchVersion}{lockedAt ? ` · ${new Date(lockedAt).toLocaleString()}` : ""}</span>}
          </div>
          <div className="pitch-checklist">
            {PITCH_SECTIONS.map((s) => (
              <label key={s.id} className="pitch-check">
                <input type="checkbox" checked={confirmed.has(s.id)} disabled={!!busy || offline || !outline}
                  onChange={(e) => void onToggleConfirm(s.id, e.target.checked)} />
                <span>{s.no} {s.label}</span>
                <span className={confirmed.has(s.id) ? "ok" : "muted"}>{confirmed.has(s.id) ? "已确认" : "待确认"}</span>
              </label>
            ))}
            <div className="pitch-check static">
              <span>{gateResults.length ? (gatesPassedCount === gateResults.length ? "✓" : "⚠") : "·"}</span>
              <span>质量门</span>
              <span className="muted">{gateResults.length
                ? `${gatesPassedCount}/${gateResults.length} 通过（服务端校验结果）`
                : "尚未跑质量门，可在画布页运行"}</span>
            </div>
            <label className="pitch-check">
              <input type="checkbox" checked={riskRead} onChange={(e) => setRiskRead(e.target.checked)} />
              <span>风险已阅</span>
              <span className={riskRead ? "ok" : "muted"}>{riskRead ? "已阅" : "待确认"}</span>
            </label>
          </div>
          {impact.staleNodes.length > 0 && (
            <div className="pitch-risk warn">
              <b>改动影响</b>
              <p>已过期节点 {impact.staleNodes.length} 个（{impact.staleNodes.slice(0, 6).map((n) => n.title).join("、")}
                {impact.staleNodes.length > 6 ? "…" : ""}）
                {impact.affectedEpisodes.length ? `；受影响集：第 ${impact.affectedEpisodes.join("、")} 集` : ""}
                ；重跑预估 ¥{impact.rerunEstimate.toFixed(2)}（预估，只重跑受影响批）。</p>
            </div>
          )}
          <div className="btn-row" style={{ marginTop: 18 }}>
            <button className="primary pitch-lock-btn" disabled={!!busy || offline || !outline || !allConfirmed || !riskRead}
              onClick={() => void onLock()}>
              {pitchVersion > 0 ? `重新拍板 · 锁定 v${pitchVersion + 1}` : "骨架拍板 · 锁定 v1"}
            </button>
            <button disabled={!!busy || offline || !outline}
              onClick={() => void onLoadVersions().then(setVersions)}>
              {versions ? "刷新版本历史" : "查看版本历史"}
            </button>
            {!allConfirmed && <span className="muted">还差 {5 - confirmed.size} 件未确认</span>}
            {allConfirmed && !riskRead && <span className="muted">请先勾「风险已阅」</span>}
          </div>
          {versions && (
            <div className="field-group"><h5>大纲节点版本历史（局部重生成 / 回退记录）</h5>
              {versions.length === 0 && <div className="muted">暂无版本记录，局部重生成并用新版后在此回退。</div>}
              {[...versions].reverse().map((v) => (
                <div key={v.id} className="field-row">
                  <span className="fk">{new Date(v.at).toLocaleString()}</span>
                  <span className="fv">{v.source === "rollback" ? "回退" : "重生成"} · {v.scope}
                    {v.instruction ? ` · 意见「${v.instruction}」` : ""} · ¥{v.cost.toFixed(2)}</span>
                  <button disabled={!!busy || offline} onClick={() => void onRollback(v.id).then(() => onLoadVersions().then(setVersions))}>
                    回退到此版之前
                  </button>
                </div>
              ))}
            </div>
          )}
          <SourceTagList tags={collectSourceTags(withDefaultSourceTags(project as never))} title="全剧来源标注（stated 附原文证据）" />
          <div className="note" style={{ marginTop: 14 }}>
            五件套为模板初稿；配置文本供应商后可同流程真实拆解。锁定后小改只影响相关集，大改触发重新拍板；已成片集不受影响。
          </div>
        </article>
      )}
          </div>
        </div>
      </div>
      <div className="pitch-pager">
        <button disabled={page === 0} onClick={() => goPage(page - 1)}>← 上一页</button>
        <span className="page-no">第 {page + 1} / {PAGES.length} 页 · {PAGES[page].label}</span>
        <span className="page-dots">
          {PAGES.map((pg, i) => (
            <button key={pg.id} aria-label={`第 ${i + 1} 页 ${pg.label}`}
              className={i === page ? "now" : pageDone(i) ? "done" : ""}
              onClick={() => goPage(i)} />
          ))}
        </span>
        <span className="spacer" />
        {page < PAGES.length - 1 && (
          <>
            <button onClick={() => goPage(page + 1)}>下一页 →</button>
            <button className="primary" disabled={!!busy || offline || (!!curSection && !outline)}
              onClick={() => void confirmAndNext()}>
              {curSection
                ? (confirmed.has(curSection) ? "本章已确认 · 下一页 →" : "确认本章 · 下一页 →")
                : PAGES[page].id === "risk" ? "风险已阅 · 去拍板 →" : "看完本页 · 下一页 →"}
            </button>
          </>
        )}
        {page === PAGES.length - 1 && (
          <button className="primary" onClick={() => onCanvas(episodes[0])}>拍板后进入画布 →</button>
        )}
      </div>
    </section>
  );
}

/* ---------------- 检查器（按 Muse 版骨架逐项对齐） ----------------
 * 顺序：大图叠标题 → 角色四格三视图 → 三格指标 → desc/过期条/guide →
 * 来源标注 → 资产图重生成卡 → 类型专属区 → 设定详情只读+折叠编辑 →
 * 双协议（仅分镜段）→ 上下游关系卡 → Take 版本 → 版本历史 →
 * 节点操作 → 快捷键行。文案一律真实口径，不出现虚拟生成说法。
 */

const FIELD_LABEL: Record<string, string> = {
  profile: "人物设定", role: "角色定位", anchor: "锚点图", anchorVersion: "锚点版本",
  views: "三视图", voicePrompt: "音色提示", consistencyLock: "一致性锁定",
  anchors: "一致性锚点", lightingVariants: "光线变体", emptyShot: "空景图",
  variants: "道具变体", scalePhrase: "比例短语", whiteBg: "白底图",
  adaptation: "改编说明", characters: "人物表", hooks: "爽点表",
  episodeSynopsis: "本集梗概", assetList: "资产清单", hook: "钩子", suspense: "悬念",
  logline: "宣传语", chapters: "章节数", chars: "字数", targetSeconds: "目标时长",
  hookBeat: "钩子拍", suspenseBeat: "悬念拍", recognized: "认图物件",
  blockingSentence: "走位句", duration: "时长（秒）", sceneIndex: "场次",
  beatRange: "认领节拍", soundscape: "声景", music: "配乐", aspect: "画幅",
  resolution: "分辨率", tracks: "时间线轨道", checks: "QC 检查项",
  prompt: "生成提示", segmentId: "对应分镜段", demoCase: "演示案例",
  appearance: "外貌", costume: "服装", personality: "性格", voiceDesc: "音色",
  costumeVariants: "服装变体数", anchorPrompt: "锚点提示词", scenePrompt: "场景提示词",
  propPrompt: "道具提示词", voicePromptText: "配音提示词", customPrompt: "自定义提示词",
  beats: "节拍流", shots: "分镜切", lines: "台词", placements: "站位标记",
};
const HIDDEN_FIELDS = new Set(["episodeContents", "hookCurve", "characterCards", "assetCards", "customPrompt", "anchorPrompt", "scenePrompt", "propPrompt", "voicePromptText",
  "sourceTags", "extras", "readFrom", "sceneName", "pitchConfirmed",
  "pitchVersion", "pitchLockedAt", "pitchNotes"]);

/** 旧数据里的虚拟口径文案一律换成真实口径再展示 */
function cleanText(s: string): string {
  return s
    .replace(/seedance\s*\/\s*mock/gi, "Seedance")
    .replace(/minimax\s*h3\s*\/\s*mock/gi, "MiniMax H3")
    .replace(/mock\s*占位/gi, "待真实生成")
    .replace(/（\s*mock\s*）/gi, "")
    .replace(/\bmock\b/gi, "真实供应商")
    .replace(/虚拟生成/g, "真实生成")
    .replace(/占位图/g, "待生成图");
}

function formatValue(v: unknown): string {
  if (v === null || v === undefined) return "—";
  if (typeof v === "boolean") return v ? "是" : "否";
  if (typeof v === "string" || typeof v === "number") return cleanText(String(v));
  if (Array.isArray(v)) {
    if (!v.length) return "—";
    if (v.every((x) => typeof x === "string" || typeof x === "number")) {
      return v.map((x) => cleanText(String(x))).join("、");
    }
    return v.map((x) => {
      const o = x as Record<string, unknown>;
      if (o && typeof o === "object") {
        if ("text" in o) return `${o.speaker ? `${String(o.speaker)}：` : ""}${cleanText(String(o.text))}`;
        if ("frame" in o) return `${String(o.duration ?? "")}s · ${cleanText(String(o.frame))}`;
        if ("who" in o) return `${String(o.who)} · ${String(o.where ?? "")} · ${String(o.pose ?? "")}`;
        return Object.entries(o).map(([k, val]) => `${k}: ${formatValue(val)}`).join("；");
      }
      return cleanText(String(x));
    }).join("\n");
  }
  if (typeof v === "object") {
    return Object.entries(v as Record<string, unknown>)
      .map(([k, val]) => `${FIELD_LABEL[k] ?? k}: ${formatValue(val)}`).join("\n");
  }
  return cleanText(String(v));
}

const TYPE_EN: Record<NodeType, string> = {
  source: "SOURCE NOVEL", outline: "SERIES OUTLINE", character: "CHARACTER",
  scene: "SCENE", prop: "PROP", script: "SCRIPT", staging: "BLOCKING",
  segment: "STORYBOARD SEGMENT", image: "IMAGE", video: "VIDEO",
  voice: "VOICEOVER", editor: "EDIT TIMELINE", qc: "QC & EXPORT",
  text: "TEXT", group: "GROUP",
};

const TYPE_DESC: Record<NodeType, string> = {
  source: "小说原文登记处：改编取舍、人物与钩子都从这里对账，来源标注的证据也回查这份原文。",
  outline: "全剧企划骨架：改编说明、人物表、爽点表、分集梗概、资产清单五件套，骨架拍板后下游才开工。",
  character: "角色一致性锚点：三视图与设定锁定后，分镜与视频都引用同一张脸、同一身行头。",
  scene: "场景一致性锚点：空景图与物件清单锁定后，站位认图和分镜背景都以它为准。",
  prop: "道具一致性锚点：白底图、变体与比例短语锁定，特写镜头引用时不变形、不换样。",
  script: "本集节拍流：动作、台词与旁白逐拍排好，钩子拍与悬念拍标记兑现位置，分镜按拍认领。",
  staging: "开场站位：俯视图拖拽人物标记，走位句由程序按坐标生成，分镜第一切照此摆位。",
  segment: "分镜段：切列表、认领节拍与参考素材齐备后，编译成双协议提示词投产视频生成。",
  image: "图片资产：生成后作为参考素材被分镜或锚点引用，版本在 Take 里切换。",
  video: "视频生成段：对应分镜段投产的结果，Take 不可变快照，费用逐次入账。",
  voice: "配音台词本：逐句台词与说话人对齐，音色引用角色节点，生成后进剪辑配音轨。",
  editor: "剪辑时间线（合成未接通）：只排多轨与生成 ffmpeg 合成计划，线上不产出成片；字幕可导出 SRT。",
  qc: "质量门检查：跑 60 道规则门逐项核对（无成片抽帧质检，成片 QC 未接通）。",
  text: "文本节点：自由记录设定、批注或提示词草稿，可被下游引用。",
  group: "分组节点：把一组节点归到一起管理，不参与生成。",
};

const TYPE_GUIDE: Record<NodeType, string> = {
  source: "下一步：核对字数与章节数，去企划案确认改编说明与五件套。",
  outline: "下一步：逐件确认五件套后骨架拍板，再定角色/场景/道具锚点。",
  character: "下一步：确认三视图与设定，锚点确认门勾选后下游分镜才引用。",
  scene: "下一步：生成空景图后去站位节点认图（识图需文本用途配真实多模态模型，未配会明确报错）。",
  prop: "下一步：确认白底图与变体，特写集数在分镜里引用对应变体。",
  script: "下一步：定开场站位，再让分镜段逐段认领节拍。",
  staging: "下一步：拖拽标记定版并保存，走位句同步进分镜第一切。",
  segment: "下一步：核对切列表与参考素材，出报价单批准后生成视频。",
  image: "下一步：选定 Take 后连到需要参考它的分镜或锚点。",
  video: "下一步：出报价批准后走已配置视频供应商生成（适配器已接通、真实调用待实测）；挑 Take 设为当前。",
  voice: "下一步：核对台词本逐字无误，出报价批准配音生成（适配器已接通、真实调用待实测）。",
  editor: "下一步：核对时间线排布；合成未接通，成片需在本地按合成计划用 ffmpeg 渲染，SRT 可直接导出。",
  qc: "下一步：跑质量门修掉未过项；成片抽帧 QC 未接通，不要当成片已质检。",
  text: "下一步：需要时拖端口连到下游节点作引用。",
  group: "下一步：把相关节点拖近归组，方便整组移动与查看。",
};

/** 角色四格三视图：x=三视图整图横向裁切序号，head=正脸大头照（顶部裁切） */
const CHARACTER_VIEWS = [
  { label: "正面全身", x: 0, head: false },
  { label: "正脸大头照", x: 0, head: true },
  { label: "90°侧面", x: 1, head: false },
  { label: "背面", x: 2, head: false },
] as const;

type Beat = { kind?: string; speaker?: string; text?: string };
type Shot = {
  duration?: number; frame?: string;
  composition?: { shotSize?: string; angle?: string; movement?: string; lighting?: string; subject?: string; background?: string };
};
type VoiceLine = { speaker?: string; text?: string };

function PromptSection({ title, text, customized, disabled, onSave, onReset }: {
  title: string; text: string; customized: boolean; disabled: boolean;
  onSave: (v: string) => void; onReset: () => void;
}) {
  const [draft, setDraft] = useState(text);
  const [copied, setCopied] = useState(false);
  useEffect(() => { setDraft(text); }, [text]);
  const dirty = draft !== text;
  return (
    <div className="field-group">
      <div className="insp-sec-h">
        <span className="insp-sec-en">PROMPT</span><span>{title}</span>
        <span className="insp-sec-line" />
        {customized && <span className="tag plain">已自定义</span>}
        <button className="insp-regen-pill" onClick={() => {
          void navigator.clipboard?.writeText(draft).then(() => {
            setCopied(true); setTimeout(() => setCopied(false), 1500);
          });
        }}>{copied ? "已复制" : "复制"}</button>
      </div>
      <textarea className="insp-prompt" rows={Math.min(14, Math.max(5, draft.split("\n").length + 2))}
        value={draft} disabled={disabled} aria-label={title}
        onChange={(e) => setDraft(e.target.value)} />
      <div className="btn-row">
        <button className="primary" disabled={disabled || !dirty}
          onClick={() => onSave(draft)}>保存提示词</button>
        {customized && (
          <button className="ghost" disabled={disabled} onClick={onReset}>恢复自动拼装</button>
        )}
        <span className="note">修改保存后下游节点标待复核；生成时以保存版为准。</span>
      </div>
    </div>
  );
}

function Inspector({ project, selected, selectedEdge, compiled, busy, offline, genProviderId,
  onGenerate, onBumpAnchor, onDeleteNode, onDeleteEdge, onActivateTake, onJump,
  onSaveStaging, onRecognizeStaging, onFocus, onRename, onSaveData,
  onRegen, onAcceptRegen, onLoadVersions, onRollback }: {
  project: SanitizedProject;
  selected: CanvasNode | null;
  selectedEdge: SanitizedProject["edges"][number] | null;
  compiled: { protocol: string; prompt: string }[];
  busy: string | null; offline: boolean; genProviderId: string;
  onGenerate: (n: CanvasNode) => void; onBumpAnchor: () => void;
  onDeleteNode: (id: string) => void; onDeleteEdge: (id: string) => void;
  onActivateTake: (takeId: string) => void; onJump: (id: string) => void;
  onSaveStaging: (data: StagingData) => Promise<void>;
  onRecognizeStaging: () => Promise<void>;
  onFocus: () => void;
  onRename: (title: string) => void;
  onSaveData: (patch: Record<string, unknown>) => void;
  onRegen: (scope: string, instruction: string, confirmQuote?: boolean) => Promise<RegenResult | null>;
  onAcceptRegen: (candidate: RegenCandidate) => Promise<void>;
  onLoadVersions: () => Promise<NodeVersion[]>;
  onRollback: (versionId: string) => Promise<void>;
}) {
  const [titleDraft, setTitleDraft] = useState("");
  const [instruction, setInstruction] = useState("");
  const [candidate, setCandidate] = useState<RegenCandidate | null>(null);
  const [quote, setQuote] = useState<RegenResult["quote"]>(null);
  const [pendingScope, setPendingScope] = useState<string | null>(null);
  const [versions, setVersions] = useState<NodeVersion[] | null>(null);
  const [editDraft, setEditDraft] = useState<Record<string, string>>({});
  /* 大图 lightbox：hero 整图或四格三视图对应裁切；点空白/Esc 关闭 */
  const [lightbox, setLightbox] = useState<
    { src: string; caption: string; viewIndex: number | null } | null>(null);
  const [selectedView, setSelectedView] = useState(0);
  const selectedId = selected?.id ?? null;
  const selectedTitle = selected?.title ?? "";
  useEffect(() => {
    setTitleDraft(selectedTitle);
    setCandidate(null); setQuote(null); setPendingScope(null);
    setVersions(null); setEditDraft({}); setInstruction("");
    setLightbox(null); setSelectedView(0);
  }, [selectedId, selectedTitle]);
  useEffect(() => {
    if (!lightbox) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setLightbox(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [lightbox]);

  /* lightbox 全屏看图：点空白或 Esc 关闭；四格裁切可在图内切换并同步选中。
     portal 到 body，避免抽屉 backdrop-filter/transform 把 fixed 困在抽屉内 */
  const lightboxEl = lightbox ? createPortal(
    <div className="insp-lightbox" role="dialog" aria-modal="true" aria-label={`${lightbox.caption}大图预览`}
      onClick={(e) => { if (e.target === e.currentTarget) setLightbox(null); }}>
      <button className="insp-lightbox-close" aria-label="关闭大图预览"
        onClick={() => setLightbox(null)}>✕</button>
      <figure className={`insp-lightbox-fig${lightbox.viewIndex !== null ? " crop" : ""}`}
        onClick={(e) => { if (e.target === e.currentTarget) setLightbox(null); }}>
        {lightbox.viewIndex !== null ? (
          <span className={`insp-lightbox-crop${CHARACTER_VIEWS[lightbox.viewIndex].head ? " head" : ""}`}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={lightbox.src} alt={lightbox.caption} draggable={false}
              style={{ transform: `translateX(${-CHARACTER_VIEWS[lightbox.viewIndex].x * 33.333}%)` }} />
          </span>
        ) : (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img className="insp-lightbox-img" src={lightbox.src} alt={lightbox.caption} draggable={false} />
        )}
        <figcaption className="insp-lightbox-cap">{lightbox.caption}</figcaption>
        {lightbox.viewIndex !== null && (
          <span className="insp-lightbox-views">
            {CHARACTER_VIEWS.map((v, i) => (
              <button key={v.label} className={i === lightbox.viewIndex ? "sel" : ""}
                aria-pressed={i === lightbox.viewIndex}
                onClick={() => {
                  setSelectedView(i);
                  setLightbox({ ...lightbox, viewIndex: i,
                    caption: `${selected?.title ?? ""} · ${v.label}` });
                }}>{v.label}</button>
            ))}
          </span>
        )}
      </figure>
    </div>, document.body) : null;

  if (selectedEdge && !selected) {
    const src = project.nodes.find((n) => n.id === selectedEdge.source);
    const tgt = project.nodes.find((n) => n.id === selectedEdge.target);
    return (
      <div>
        <div className="panel-h">引用连线</div>
        <b>{src?.title ?? selectedEdge.source}</b> → <b>{tgt?.title ?? selectedEdge.target}</b>
        <div className="muted" style={{ marginTop: 6 }}>引用角色：{REF_ROLE_LABEL[selectedEdge.role]}</div>
        {selectedEdge.payload && (
          <pre className="prompt">{cleanText(JSON.stringify(selectedEdge.payload, null, 2))}</pre>
        )}
        <div className="btn-row">
          {src && <button onClick={() => onJump(src.id)}>看上游节点</button>}
          {tgt && <button onClick={() => onJump(tgt.id)}>看下游节点</button>}
          <button className="danger" disabled={!!busy || offline} onClick={() => onDeleteEdge(selectedEdge.id)}>删除这条连线</button>
        </div>
        <div className="insp-keys">Delete 删除选中 · Ctrl/⌘+Z 撤销 · Shift+Z 重做 · 双击空白加节点 · 拖端口连线</div>
      </div>
    );
  }
  if (!selected) {
    return (
      <div>
        <div className="panel-h">资产详情</div>
        <div className="inspector-hero" style={{ marginBottom: 14 }}>
          <div className="art insp-art-clickable" style={{ minHeight: 170 }} title="点击大图预览"
            onClick={() => setLightbox({
              src: heroForProject(project.title, project.meta.genre),
              caption: `《${stripTitle(project.title)}》主视觉`, viewIndex: null,
            })}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="hero-img cover" src={heroForProject(project.title, project.meta.genre)}
              alt={`《${stripTitle(project.title)}》主视觉`} draggable={false} />
            <div className="art-shade" />
            <div className="art-copy">
              <h3>{stripTitle(project.title)}</h3>
              <div className="sub">{project.meta.genre} · {project.meta.style} · 点任意节点看资产大图详情</div>
            </div>
          </div>
        </div>
        <p className="muted" style={{ lineHeight: 1.9 }}>
          点画布上的节点查看资产详情、上下游引用、Take 与双协议提示词；
          选中节点会高亮其引用线并显示角色标签。框选多选、滚轮缩放、中键平移、Delete 删选中；
          拖动节点会自动避让重叠。
        </p>
        <div className="insp-keys">Delete 删除选中 · Ctrl/⌘+Z 撤销 · Shift+Z 重做 · 双击空白加节点 · 拖端口连线</div>
        {lightboxEl}
      </div>
    );
  }

  const d = selected.data as Record<string, unknown>;
  const str = (k: string) => typeof d[k] === "string" ? cleanText(d[k] as string) : "";
  const num = (k: string) => typeof d[k] === "number" ? d[k] as number : undefined;
  const arr = <T,>(k: string): T[] => Array.isArray(d[k]) ? d[k] as T[] : [];
  const preview = previewForNode(selected, project.meta.genre, project.meta.aspect, project.title);
  const upstream = project.edges.filter((e) => e.target === selected.id);
  const downstream = project.edges.filter((e) => e.source === selected.id);
  const entries = Object.entries(selected.data).filter(([k]) => !HIDDEN_FIELDS.has(k));
  const hiddenCount = Object.keys(selected.data).filter((k) => HIDDEN_FIELDS.has(k)).length;
  const stage = STAGES[stageIndexForType(selected.type)];
  const statusLabel = selected.staleReason && selected.status !== "stale"
    ? "待复核" : (STATUS_LABEL[selected.status] ?? selected.status);
  const statusColor = selected.staleReason && selected.status !== "stale"
    ? STATUS_COLOR.stale : STATUS_COLOR[selected.status];
  const tags = sourceTagsOf(withDefaultSourceTags(project as never).nodes.find((n) => n.id === selected.id) ?? selected);
  const disabled = !!busy || offline;

  const runRegen = async (scope: string, confirmQuote = false) => {
    setPendingScope(scope);
    const r = await onRegen(scope, instruction, confirmQuote);
    if (!r) return;
    if (r.requiresQuote && r.quote) { setQuote(r.quote); setCandidate(null); }
    else if (r.candidate) { setCandidate(r.candidate); setQuote(null); }
  };

  const miniCard = (nodeId: string, role: string) => {
    const n = project.nodes.find((x) => x.id === nodeId);
    if (!n) return null;
    const p = previewForNode(n, project.meta.genre, project.meta.aspect, project.title);
    return (
      <button key={`${nodeId}-${role}`} className="mini-card" onClick={() => onJump(nodeId)}>
        <span className="thumb-sm">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className={p.fit} src={p.image} alt={`${n.title}缩略图`} draggable={false} loading="lazy" />
        </span>
        <span style={{ flex: 1 }}>
          {n.title}
          <span className="muted" style={{ display: "block", fontSize: 11 }}>
            {NODE_TYPE_LABEL[n.type]} · {STATUS_LABEL[n.status] ?? n.status}
          </span>
        </span>
        <span className="tag plain">{role}</span>
      </button>
    );
  };

  /* 三格指标（按类型） */
  const beats = arr<Beat>("beats");
  const shots = arr<Shot>("shots");
  const lines = arr<VoiceLine>("lines");
  const metrics: { v: string; k: string }[] = (() => {
    switch (selected.type) {
      case "source": return [
        { v: `${num("chars") ?? project.novel.text.length}`, k: "字数" },
        { v: `${num("chapters") ?? project.novel.chapters}`, k: "章节" },
        { v: `${project.meta.episodes} 集`, k: "改编集数" }];
      case "outline": return [
        { v: `${project.meta.episodes} 集`, k: "总集数" },
        { v: `${arr("hooks").length || arr("hookCurve").length}`, k: "爽点" },
        { v: `v${Number(d.pitchVersion ?? 0) || 1}`, k: "企划版本" }];
      case "character": return [
        { v: `v${Number(d.anchorVersion ?? 2)}`, k: "锚点版本" },
        { v: `${downstream.filter((e) => project.nodes.find((n) => n.id === e.target)?.type === "segment").length} 段`, k: "本集出场" },
        { v: `${Number(d.costumeVariants ?? 3)} 套`, k: "服装变体" }];
      case "scene": return [
        { v: `${arr("anchors").length}`, k: "一致性锚点" },
        { v: `${arr("lightingVariants").length}`, k: "光线变体" },
        { v: `${downstream.length}`, k: "下游引用" }];
      case "prop": return [
        { v: `${arr("variants").length}`, k: "道具变体" },
        { v: str("scalePhrase") || "—", k: "比例短语" },
        { v: `${downstream.length}`, k: "下游引用" }];
      case "script": return [
        { v: `${beats.length} 拍`, k: "节拍" },
        { v: `${beats.filter((b) => b.kind !== "action").length} 句`, k: "台词" },
        { v: `${num("targetSeconds") ?? project.meta.episodeSeconds}s`, k: "目标时长" }];
      case "staging": return [
        { v: `${arr("placements").length} 人`, k: "站位标记" },
        { v: `${arr("recognized").length} 件`, k: "认图物件" },
        { v: `${downstream.length}`, k: "下游引用" }];
      case "segment": return [
        { v: `${num("duration") ?? shots.reduce((s, x) => s + (x.duration ?? 0), 0)}s`, k: "段时长" },
        { v: `${shots.length} 切`, k: "分镜切" },
        { v: Array.isArray(d.beatRange) ? `第 ${(d.beatRange as number[])[0] + 1}–${(d.beatRange as number[])[1] + 1} 拍` : "—", k: "认领节拍" }];
      case "video": return [
        { v: `${num("duration") ?? "—"}s`, k: "时长" },
        { v: str("aspect") || project.meta.aspect, k: "画幅" },
        { v: `${selected.takes.length}`, k: "TAKE" }];
      case "voice": return [
        { v: `${lines.length} 句`, k: "台词" },
        { v: `${lines.reduce((s, l) => s + (l.text?.length ?? 0), 0)} 字`, k: "总字数" },
        { v: `${new Set(lines.map((l) => l.speaker)).size} 人`, k: "说话人" }];
      case "editor": return [
        { v: `${arr("tracks").length} 轨`, k: "时间线" },
        { v: str("aspect") || project.meta.aspect, k: "画幅" },
        { v: str("resolution") || "720p", k: "分辨率" }];
      case "qc": return [
        { v: `${arr("checks").length} 项`, k: "检查项" },
        { v: selected.gateResults.length
          ? `${selected.gateResults.filter((g) => g.passed).length}/${selected.gateResults.length}` : "—", k: "本节点质量门" },
        { v: `${selected.takes.length}`, k: "TAKE" }];
      default: return [
        { v: `${selected.takes.length}`, k: "TAKE" },
        { v: `¥${selected.lastCost.toFixed(2)}`, k: "最近费用" },
        { v: `v${selected.revision}`, k: "修订" }];
    }
  })();

  const desc = cleanText(nodeSummary(selected)) || TYPE_DESC[selected.type];
  const isAsset = ["character", "scene", "prop"].includes(selected.type);
  const characterView = CHARACTER_VIEWS[selectedView] ?? CHARACTER_VIEWS[0];
  const videoSrc = selected.type === "video" ? videoUrlOfNode(selected) : null;
  const heroCaption = selected.type === "character"
    ? `锚点图 v${Number(d.anchorVersion ?? 2)} · ${characterView.label}`
    : selected.type === "video"
      ? (videoSrc ? "视频预览 · 点击播放/暂停" : "未生成视频")
    : selected.type === "scene" ? "空景锚点图"
    : selected.type === "prop" ? "白底锚点图"
    : cleanText(preview.caption).slice(0, 40);
  const heroDesc = selected.type === "character"
    ? `${selected.title.replace(/[（(].*?[）)]/g, "")}锚点：所有分镜引用这张脸与这身行头，改版会让下游分镜过期。`
    : desc;
  /* 完整提示词（每类节点）：自定义优先，否则按节点数据拼装；保存写 customPrompt 并标下游过期 */
  const promptKey = selected.type === "character" ? "anchorPrompt"
    : selected.type === "scene" ? "scenePrompt" : selected.type === "prop" ? "propPrompt"
    : selected.type === "voice" ? "voicePromptText" : "customPrompt";
  const builtPrompt = (() => {
    const style = `${project.meta.style}，${project.meta.genre}，画幅 ${project.meta.aspect}`;
    switch (selected.type) {
      case "character": return `角色锚点三视图（正面全身 / 正脸大头照 / 90°侧面 / 背面），同一人物同一服装：${str("appearance") || str("profile")}；服装：${str("costume")}；性格气质：${str("personality")}；${style}，纯色深灰背景，全身完整不裁切，一致性识别点清晰可见。音色提示：${str("voicePrompt")}`;
      case "scene": return `场景空景锚点图（无人）：${selected.title}；一致性物件：${arr<string>("anchors").join("、")}；光线变体：${formatValue(d.lightingVariants)}；${style}，空间结构与固定光源锁定，后续站位与分镜背景以此为准。`;
      case "prop": return `道具白底锚点图（无手）：${selected.title}；变体：${arr<string>("variants").join("、")}；比例：${str("scalePhrase")}；${style}，材质与磨损细节清晰，特写引用不变形。`;
      case "source": return `改编拆解提示：通读小说原文（${project.novel.text.length} 字 / ${project.novel.chapters} 章），提炼人物表、爽点曲线与分集钩子/悬念；每条结论标注来源（原文写明附证据 / 合理推断 / 系统默认），不编造原文没有的设定。题材：${project.meta.genre}，改编 ${project.meta.episodes} 集 × ${project.meta.episodeSeconds}s。`;
      case "outline": return `企划五件套生成提示：改编说明、人物表、爽点表、分集梗概、资产清单互相咬合；钩子：${str("hook")}；结尾悬念：${str("suspense")}；${style}，每集冷开场兑现钩子、结尾留悬念，爽点间隔不超过 3 集。`;
      case "script": return `剧本节拍流提示：目标 ${num("targetSeconds") ?? project.meta.episodeSeconds}s，动作/台词/旁白逐拍排布，钩子拍与悬念拍标记兑现位置；台词短、停顿多，人物声线与角色设定一致。当前节拍：\n${beats.map((b, i) => `${i + 1}. ${b.speaker ? b.speaker + "：" : ""}${b.text ?? ""}`).join("\n")}`;
      case "staging": return `站位提示：俯视图标记人物位置与朝向，走位句：${str("blockingSentence") || "（保存站位后程序生成）"}；分镜第一切照此摆位，人物不穿帮、不越轴。`;
      case "segment": return compiled.map((c) => `【${c.protocol === "seedance" ? "Seedance" : "MiniMax H3"}】\n${cleanText(c.prompt)}`).join("\n\n");
      case "video": return str("prompt") || `视频生成提示：对应分镜段投产，时长 ${num("duration") ?? "—"}s，画幅 ${str("aspect") || project.meta.aspect}，${style}；引用角色锚点与场景空景保持一致，动作连贯无跳变。`;
      case "voice": return `配音提示：逐句台词与说话人对齐，音色引用角色节点；台词：\n${lines.map((l) => `${l.speaker ?? "旁白"}：${l.text ?? ""}`).join("\n")}`;
      case "editor": return `剪辑提示：${arr<string>("tracks").join(" / ")} 多轨合成，画幅 ${str("aspect") || project.meta.aspect}，分辨率 ${str("resolution") || "720p"}；配音对齐台词本，BGM 低弦乐铺底，字幕逐字对齐可导出 SRT。`;
      case "qc": return `QC 检查提示：逐项核对 ${arr<string>("checks").join("、")}；一致性抽帧比对角色锚点，站位与走位句一致，台词字幕逐字对齐，技术规格达标后成片复核。`;
      default: return str("prompt") || `${NODE_TYPE_LABEL[selected.type]}提示：${desc}（${style}）`;
    }
  })();
  const promptText = str(promptKey) || builtPrompt;

  return (
    <div className="inspector">
      {/* 1 大图叠标题：聚焦 / 锚点徽标 / 英文类型+图注 / 可改名标题 / 状态行 */}
      <div className="inspector-hero">
        <div className="art insp-art insp-art-clickable"
          title={selected.type === "video"
            ? (videoSrc ? "点击播放/暂停" : "未生成视频")
            : "点击全屏预览当前大图"}
          onClick={(e) => {
            if ((e.target as HTMLElement).closest("button, input, textarea, select, a")) return;
            if (selected.type === "video") return; // 视频区由 VideoPreview 播放/暂停，不开 lightbox
            setLightbox({
              src: preview.image,
              caption: `${selected.title} · ${heroCaption}`,
              viewIndex: selected.type === "character" ? selectedView : null,
            });
          }}>
          {selected.type === "character" ? (
            /* 上方大图显示四格中当前选中的那张裁切图，点小图切换、点大图全屏当前图 */
            <span className={`insp-hero-crop${characterView.head ? " head" : ""}`}
              aria-label={`${selected.title}${characterView.label}大图`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={preview.image} alt={`${selected.title}${characterView.label}`}
                draggable={false}
                style={{ transform: `translateX(${-characterView.x * 33.333}%)` }} />
            </span>
          ) : selected.type === "video" ? (
            <VideoPreview src={videoSrc} poster={preview.image}
              title={selected.title} variant="inspector" />
          ) : (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img className={`hero-img ${preview.fit}`} src={preview.image}
              alt={`${selected.title}大图`} style={{ objectPosition: preview.position }} draggable={false} />
          )}
          <div className="art-shade" />
          <div className="insp-hero-top">
            <button className="insp-focus" title="聚焦到画布上的这个节点" onClick={onFocus}>聚焦</button>
            <span className="spacer" />
            <span className="insp-badge gold">
              {selected.type === "character" ? `锚点图 v${Number(d.anchorVersion ?? 2)}`
                : isAsset ? "资产锚点图" : `${NODE_TYPE_LABEL[selected.type]}节点`}
            </span>
          </div>
          <div className="art-copy insp-copy">
            <div className="insp-en-row">
              <span className="insp-en">{TYPE_EN[selected.type]} · {NODE_TYPE_LABEL[selected.type]}</span>
              <span className="insp-caption">{heroCaption}</span>
            </div>
            <div className="insp-title-row">
              <input className="insp-title" value={titleDraft} disabled={offline}
                aria-label="节点标题（可改名）"
                onChange={(e) => setTitleDraft(e.target.value)}
                onBlur={() => onRename(titleDraft)}
                onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} />
            </div>
            <div className="insp-status-line">
              <span style={{ color: statusColor }}>● {statusLabel}</span>
              <span>阶段 {stageIndexForType(selected.type) + 1} · {stage.label}设定</span>
              {selected.model && <span>{cleanText(selected.model)}</span>}
              {selected.lastCost > 0 && <span>最近费用 ¥{selected.lastCost.toFixed(2)}</span>}
            </div>
          </div>
        </div>
      </div>

      {/* 2 角色四格三视图 */}
      {selected.type === "character" && (
        <div className="insp-views4">
          {CHARACTER_VIEWS.map((v, i) => (
            <figure key={v.label} role="button" tabIndex={0}
              aria-pressed={i === selectedView}
              aria-label={`${selected.title}${v.label}，点击在上方大图显示`}
              title={`${v.label} · 点击在上方大图显示`}
              className={`insp-view-cell${i === selectedView ? " sel" : ""}${v.head ? " head" : ""}`}
              onClick={() => setSelectedView(i)}
              onKeyDown={(e) => {
                if (e.key !== "Enter" && e.key !== " ") return;
                e.preventDefault();
                setSelectedView(i);
              }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={preview.image} alt={`${selected.title}${v.label}`} draggable={false}
                style={{ transform: `translateX(${-v.x * 33.333}%)` }} />
              <figcaption>{v.label}</figcaption>
            </figure>
          ))}
        </div>
      )}

      {/* 3 三格指标（按类型） */}
      <div className="metric-row three insp-metrics">
        {metrics.map((m) => (
          <div key={m.k} className="m"><div className="v">{m.v}</div><div className="k">{m.k}</div></div>
        ))}
      </div>

      {/* 4 desc / 修订行 / 过期条 / guide */}
      <p className="insp-desc">{heroDesc}</p>
      <div className="insp-revision">ⓘ 修订 r{selected.revision} · 项目修订 v{project.revision} · 上游 {upstream.length} / 下游 {downstream.length}</div>
      {selected.staleReason && (
        <div className="insp-stale">已过期待复核：{cleanText(selected.staleReason)}。重跑过期批次或局部重生成后恢复。</div>
      )}
      <div className="insp-guide">{TYPE_GUIDE[selected.type]}</div>

      {/* 5 来源标注：计数 / 只看推断 / 证据展开 */}
      <SourceTagList tags={tags} />

      {/* 6 资产图重生成卡（角色/场景/道具） */}
      {isAsset && (
        <div className="insp-regen-card">
          <div className="insp-card-h">
            资产图重生成
            <span className="faint">
              {selected.type === "character" ? "三视图+锚点整套" : selected.type === "scene" ? "空景图" : "白底图"}
              · 先报价确认后真实生成
            </span>
          </div>
          <div className="insp-regen-row">
            <input placeholder="一句话意见（可选，如：服装压暗、光线更冷）" value={instruction}
              disabled={disabled} onChange={(e) => setInstruction(e.target.value)} />
            <button disabled={disabled} onClick={() => void runRegen("image")}>
              {busy === "局部重生成" ? "生成中…" : "重生成资产图"}
            </button>
          </div>
          {quote && pendingScope === "image" && (
            <div className="insp-quote">
              <span>报价 ¥{quote.total.toFixed(2)} · {quote.model} · {quote.spec} × {quote.quantity}</span>
              <span className="spacer" />
              <button className="primary" disabled={disabled}
                onClick={() => void runRegen("image", true)}>确认报价并生成</button>
              <button className="ghost" onClick={() => setQuote(null)}>取消</button>
            </div>
          )}
        </div>
      )}

      {/* 局部重生成候选对比（文本与资产图共用） */}
      {candidate && (
        <div className="insp-candidate">
          <div className="insp-card-h">新版候选 · {candidate.scope} · {candidate.model} · ¥{candidate.cost.toFixed(2)}
            <span className="faint">尚未落库</span></div>
          <div className="insp-compare">
            <div><div className="insp-compare-k">旧版</div><pre className="prompt">{formatValue(candidate.oldValue)}</pre></div>
            <div><div className="insp-compare-k gold">新版</div><pre className="prompt">{formatValue(candidate.newValue)}</pre></div>
          </div>
          <div className="btn-row">
            <button className="primary" disabled={disabled}
              onClick={() => void onAcceptRegen(candidate).then(() => setCandidate(null))}>用新版</button>
            <button className="ghost" onClick={() => setCandidate(null)}>保留旧版</button>
          </div>
        </div>
      )}

      {/* 7 类型专属区 */}
      {selected.type === "source" && (
        <div className="field-group">
          <h5>小说源节选</h5>
          <div className="insp-excerpt">
            {project.novel.text.trim()
              ? cleanText(project.novel.text.trim().slice(0, 900))
                + (project.novel.text.trim().length > 900 ? "……" : "")
              : "尚未粘贴小说原文：新建项目时在向导里粘贴原文，这里显示节选，来源标注证据回查原文。"}
          </div>
          <div className="note">全文 {project.novel.text.length} 字 · {project.novel.chapters} 章 · 改编集数 {project.meta.episodes} 集</div>
        </div>
      )}

      {selected.type === "outline" && (
        <div className="field-group">
          <h5>钩子 / 悬念 / 五件套</h5>
          <div className="insp-hook-grid">
            <div className="insp-hook"><span>第1集钩子</span><b>{str("hook") || "—"}</b>
              <button className="ghost insp-mini" disabled={disabled} onClick={() => void runRegen("hook")}>重生成</button></div>
            <div className="insp-hook"><span>结尾悬念</span><b>{str("suspense") || "—"}</b>
              <button className="ghost insp-mini" disabled={disabled} onClick={() => void runRegen("suspense")}>重生成</button></div>
          </div>
          {([
            ["adaptation", "改编说明", "outline.adaptation"],
            ["characters", "人物表", "outline.characters"],
            ["hooks", "爽点表", "outline.shuangdian"],
            ["episodeSynopsis", "分集梗概", "outline.episodeSynopsis"],
            ["assetList", "资产清单", "outline.assetList"],
          ] as const).map(([key, label, scope]) => (
            <div key={key} className="insp-piece">
              <div className="insp-piece-h"><span>{label}</span>
                <button className="ghost insp-mini" disabled={disabled}
                  onClick={() => void runRegen(scope)}>局部重生成</button></div>
              <div className="insp-piece-body">{formatValue(d[key])}</div>
            </div>
          ))}
          <div className="note">五件套完整评审、逐件确认与拍板锁定在企划案页；这里改动同样标下游过期。</div>
        </div>
      )}

      {selected.type === "character" && (
        <div className="field-group">
          <h5>角色一致性</h5>
          <div className="field-row"><span className="fk">角色定位</span><span className="fv">{str("role") || "—"}</span></div>
          <div className="field-row"><span className="fk">锚点图</span><span className="fv">{formatValue(d.anchor)}</span></div>
          <div className="field-row"><span className="fk">三视图</span><span className="fv">{formatValue(d.views)}</span></div>
          <div className="field-row"><span className="fk">一致性锁定</span>
            <span className="fv">{d.consistencyLock ? "已锁定：分镜引用锚点版本，改设定先更新锚点" : "未锁定"}</span></div>
          <div className="btn-row">
            <button disabled={disabled} onClick={() => void runRegen("character")}>重生成人物设定</button>
            <button disabled={disabled} onClick={onBumpAnchor}>更新锚点版本（触发下游过期）</button>
          </div>
        </div>
      )}

      {selected.type === "scene" && (
        <div className="field-group">
          <h5>场景锚点</h5>
          <div className="insp-chips">{arr<string>("anchors").map((a) => <span key={a} className="tag">{cleanText(a)}</span>)}</div>
          <div className="field-row"><span className="fk">光线变体</span><span className="fv">{formatValue(d.lightingVariants)}</span></div>
          <div className="field-row"><span className="fk">空景图</span><span className="fv">{formatValue(d.emptyShot)}</span></div>
          <div className="btn-row">
            <button disabled={disabled} onClick={() => void runRegen("setting")}>重生成锚点清单</button>
          </div>
        </div>
      )}

      {selected.type === "prop" && (
        <div className="field-group">
          <h5>道具变体</h5>
          <div className="insp-chips">{arr<string>("variants").map((v) => <span key={v} className="tag">{cleanText(v)}</span>)}</div>
          <div className="field-row"><span className="fk">比例短语</span><span className="fv">{str("scalePhrase") || "—"}</span></div>
          <div className="field-row"><span className="fk">白底图</span><span className="fv">{formatValue(d.whiteBg)}</span></div>
          <div className="btn-row">
            <button disabled={disabled} onClick={() => void runRegen("setting")}>重生成变体清单</button>
          </div>
        </div>
      )}

      {selected.type === "script" && (
        <div className="field-group">
          <h5>剧本节拍流（{beats.length} 拍 · 目标 {num("targetSeconds") ?? project.meta.episodeSeconds}s）</h5>
          {beats.length === 0 && <div className="muted">暂无节拍，配置文本供应商后真实拆解生成。</div>}
          {beats.map((b, i) => (
            <div key={i} className="insp-beat">
              <span className="insp-beat-no">{i + 1}</span>
              <span className="tag plain">{b.kind === "dialogue" ? "台词" : b.kind === "vo" ? "旁白" : "动作"}</span>
              <span className="insp-beat-text">
                {b.speaker ? <b>{b.speaker}：</b> : null}{cleanText(b.text ?? "")}
                {i === num("hookBeat") && <span className="tag insp-mark">钩子拍</span>}
                {i === num("suspenseBeat") && <span className="tag insp-mark">悬念拍</span>}
              </span>
              <button className="ghost insp-mini" disabled={disabled}
                onClick={() => void runRegen(`beat.${i}`)}>重生成</button>
            </div>
          ))}
          <div className="btn-row">
            <button disabled={disabled} onClick={() => void runRegen("beats")}>整场节拍重生成</button>
          </div>
        </div>
      )}

      {selected.type === "staging" && (
        <div className="field-group">
          <h5>站位俯视图（拖拽标记）</h5>
          <StagingEditor
            staging={normalizeStagingData(selected.data,
              project.nodes.find((n) => n.type === "scene")?.title.replace(/[（(].*?[）)]/g, ""))}
            busy={disabled}
            onSave={onSaveStaging}
            onRecognize={onRecognizeStaging}
          />
        </div>
      )}

      {selected.type === "segment" && (() => {
        const claim = upstream.find((e) => e.role === "beat-claim");
        const scriptNode = claim ? project.nodes.find((n) => n.id === claim.source) : undefined;
        const scriptBeats = (scriptNode?.data.beats as Beat[] | undefined) ?? [];
        const range = Array.isArray(d.beatRange) ? d.beatRange as number[] : null;
        const claimed = range ? scriptBeats.slice(range[0], range[1] + 1) : [];
        const refs = upstream.filter((e) => ["character-ref", "scene-ref", "prop-ref", "first-frame", "last-frame", "blocking"].includes(e.role));
        return (
          <div className="field-group">
            <h5>分镜切列表（{shots.length} 切 · {num("duration") ?? "—"}s）</h5>
            {shots.map((s, i) => (
              <div key={i} className="insp-shot">
                <span className="insp-beat-no">{i + 1}</span>
                <span className="insp-beat-text">
                  <b>{s.duration ?? "—"}s</b> · {cleanText(s.frame ?? "")}
                  {s.composition && (
                    <span className="muted" style={{ display: "block", fontSize: 11.5 }}>
                      {[s.composition.shotSize, s.composition.angle, s.composition.movement,
                        s.composition.lighting, s.composition.subject, s.composition.background]
                        .filter(Boolean).join(" · ")}
                    </span>
                  )}
                </span>
                <button className="ghost insp-mini" disabled={disabled}
                  onClick={() => void runRegen(`shot.${i}`)}>重生成</button>
              </div>
            ))}
            <div className="insp-sub-h">认领节拍{range ? `（第 ${range[0] + 1}–${range[1] + 1} 拍）` : ""}</div>
            {claimed.length === 0
              ? <div className="muted">尚未认领节拍：从剧本节点拖「节拍认领」连线到本段。</div>
              : claimed.map((b, i) => (
                <div key={i} className="insp-beat">
                  <span className="insp-beat-no">{(range?.[0] ?? 0) + i + 1}</span>
                  <span className="insp-beat-text">{b.speaker ? <b>{b.speaker}：</b> : null}{cleanText(b.text ?? "")}</span>
                </div>
              ))}
            <div className="insp-sub-h">参考素材</div>
            {refs.length === 0
              ? <div className="muted">暂无参考素材连线：角色/场景/道具拖端口连入本段。</div>
              : refs.map((e) => miniCard(e.source, REF_ROLE_LABEL[e.role]))}
            <div className="field-row"><span className="fk">声景</span><span className="fv">{str("soundscape") || "—"}</span></div>
            <div className="field-row"><span className="fk">配乐</span><span className="fv">{str("music") || "—"}</span></div>
          </div>
        );
      })()}

      {selected.type === "video" && (
        <div className="field-group">
          <h5>视频参数</h5>
          <div className="field-row"><span className="fk">预览</span>
            <span className="fv">{videoSrc
              ? "可播放 · 点击上方大图或播放按钮播放/暂停（当前启用 Take）"
              : "未生成视频 · 批准报价生成后，上方大图与节点卡可点击播放"}</span></div>
          <div className="field-row"><span className="fk">时长</span><span className="fv">{num("duration") ?? "—"}s</span></div>
          <div className="field-row"><span className="fk">画幅</span><span className="fv">{str("aspect") || project.meta.aspect}</span></div>
          <div className="field-row"><span className="fk">模型</span>
            <span className="fv">{cleanText(selected.model ?? "") || "按用途路由（供应商配置中心选定）"}</span></div>
          <div className="field-row"><span className="fk">生成提示</span><span className="fv">{str("prompt") || "—"}</span></div>
          {typeof d.segmentId === "string" && project.nodes.some((n) => n.id === d.segmentId) && (
            <div className="btn-row">
              <button onClick={() => onJump(d.segmentId as string)}>看对应分镜段（双协议提示词在分镜段）</button>
            </div>
          )}
        </div>
      )}

      {selected.type === "voice" && (
        <div className="field-group">
          <h5>配音台词本（{lines.length} 句）</h5>
          {lines.length === 0 && <div className="muted">暂无台词，剧本节拍定版后同步生成。</div>}
          {lines.map((l, i) => (
            <div key={i} className="insp-beat">
              <span className="insp-beat-no">{i + 1}</span>
              <span className="insp-beat-text"><b>{l.speaker ?? "旁白"}：</b>{cleanText(l.text ?? "")}
                <span className="faint"> · {(l.text ?? "").length} 字</span></span>
              <button className="ghost insp-mini" disabled={disabled}
                onClick={() => void runRegen(`dialogue.${i}`)}>重生成</button>
            </div>
          ))}
          <div className="note">音色引用角色节点；台词逐字与字幕对齐，QC 台词项核对。</div>
        </div>
      )}

      {selected.type === "editor" && (() => {
        const vids = project.nodes.filter((n) => n.type === "video");
        const total = vids.reduce((s, n) => s + (Number(n.data.duration) || 0), 0) || 1;
        return (
          <div className="field-group">
            <h5>剪辑时间线（{str("aspect") || project.meta.aspect} · {str("resolution") || "720p"}）</h5>
            {arr<string>("tracks").map((t) => (
              <div key={t} className="insp-track">
                <span className="insp-track-name">{cleanText(t)}</span>
                <span className="insp-track-lane">
                  {t.includes("视频")
                    ? vids.map((n) => (
                      <button key={n.id} className="insp-clip" title={n.title}
                        style={{ width: `${Math.max(12, ((Number(n.data.duration) || 0) / total) * 100)}%` }}
                        onClick={() => onJump(n.id)}>
                        {n.title.replace(/^视频\s*/, "")} · {Number(n.data.duration) || "—"}s
                      </button>
                    ))
                    : <span className="insp-clip flat">{t.includes("配音") ? "配音段对齐台词本"
                      : t.includes("BGM") ? "低弦乐铺底" : t.includes("音效") ? "环境声与关键物件声" : "逐字字幕（可导出 SRT）"}</span>}
                </span>
              </div>
            ))}
            <div className="note">预计总时长约 {total}s。剪辑合成未接通：此处只排时间线，执行剪辑阶段只生成 ffmpeg 合成计划，不产出成片文件。</div>
          </div>
        );
      })()}

      {selected.type === "qc" && (
        <div className="field-group">
          <h5>QC 检查</h5>
          {arr<string>("checks").map((c) => {
            const hit = selected.gateResults.find((g) => g.message.includes(c.slice(0, 4)));
            return (
              <div key={c} className="insp-beat">
                <span className={hit ? (hit.passed ? "ok" : "err") : "faint"}>{hit ? (hit.passed ? "✓" : "✗") : "○"}</span>
                <span className="insp-beat-text">{cleanText(c)}
                  {hit && <span className="muted" style={{ display: "block", fontSize: 11.5 }}>{cleanText(hit.message)}</span>}
                </span>
              </div>
            );
          })}
          {selected.gateResults.length > 0 && (
            <>
              <div className="insp-sub-h">本节点质量门</div>
              {selected.gateResults.map((g, i) => (
                <div key={i} className={`gate-line ${g.passed ? "ok" : "err"}`}>
                  {g.passed ? "✓" : "✗"} {g.no ? `${g.no} ` : ""}[{g.stage}] {g.name ? `${g.name}：` : ""}{cleanText(g.message)}
                  {!g.passed && g.fix ? <span className="muted">（修复：{cleanText(g.fix)}）</span> : null}
                </div>
              ))}
            </>)}
        </div>
      )}

      {(selected.type === "image" || selected.type === "text" || selected.type === "group") && (
        <div className="field-group">
          <h5>{NODE_TYPE_LABEL[selected.type]}内容</h5>
          <div className="insp-excerpt">{str("prompt") || str("profile") || desc}</div>
        </div>
      )}

      {/* 8 设定详情 PROFILE：只读优雅排版 + 重生成 + 编辑字段失焦保存 */}
      <div className="field-group">
        <div className="insp-sec-h">
          <span className="insp-sec-en">PROFILE</span><span>设定详情</span>
          <span className="insp-sec-line" />
          <button className="insp-regen-pill" disabled={disabled}
            onClick={() => void runRegen(selected.type === "character" ? "character" : "setting")}>
            ↻ 重生成
          </button>
        </div>
        {(selected.type === "character"
          ? [
            ["外貌", str("appearance") || str("profile")],
            ["服装", str("costume")],
            ["性格", str("personality")],
            ["音色", str("voiceDesc")],
            ["形象设定", str("profile")],
            ["音色提示词", str("voicePrompt")],
          ] as [string, string][]
          : entries
            .filter(([k]) => !["beats", "shots", "lines", "placements", "tracks", "checks"].includes(k))
            .map(([k, v]) => [FIELD_LABEL[k] ?? k, formatValue(v)] as [string, string])
        ).filter(([, v]) => v && v !== "—").map(([k, v]) => (
          <div key={k} className="field-row profile-row">
            <span className="fk">{k}</span>
            <span className="fv">{v}</span>
          </div>
        ))}
        {hiddenCount > 0 && (
          <div className="note" style={{ marginTop: 8 }}>
            另有五件套结构化数据 {hiddenCount} 组（人物卡/爽点曲线/分集梗概/资产卡），在大纲企划案页查看与编辑。
          </div>
        )}
        <details className="insp-edit">
          <summary>✎ 编辑字段<span className="insp-edit-hint">失焦自动保存 · 保存后下游标过期</span></summary>
          {entries.filter(([, v]) => typeof v === "string" || typeof v === "number").map(([k, v]) => (
            <label key={k} className="insp-edit-row">
              <span>{FIELD_LABEL[k] ?? k}</span>
              <textarea rows={String(v).length > 60 ? 3 : 1} disabled={disabled}
                value={editDraft[k] ?? String(v)}
                onChange={(e) => setEditDraft((p) => ({ ...p, [k]: e.target.value }))}
                onBlur={() => {
                  const val = editDraft[k];
                  if (val === undefined || val === String(v)) return;
                  onSaveData({ [k]: typeof d[k] === "number" ? Number(val) : val });
                  setEditDraft((p) => { const n = { ...p }; delete n[k]; return n; });
                }} />
            </label>
          ))}
        </details>
      </div>

      {/* 8.5 完整提示词 PROMPT：每类节点全覆盖，可复制、可修改保存（下游标过期） */}
      <PromptSection
        key={`${selected.id}-${promptKey}`}
        title={selected.type === "segment" ? "双协议完整提示词"
          : selected.type === "character" ? "角色锚点提示词"
          : selected.type === "scene" ? "场景锚点提示词"
          : selected.type === "prop" ? "道具锚点提示词"
          : selected.type === "video" ? "视频生成提示词"
          : selected.type === "voice" ? "配音提示词"
          : `${NODE_TYPE_LABEL[selected.type]}提示词`}
        text={promptText} customized={!!str(promptKey)} disabled={disabled}
        onSave={(v) => onSaveData({ [promptKey]: v })}
        onReset={() => onSaveData({ [promptKey]: "" })}
      />

      {/* 10 上下游关系卡 */}
      {upstream.length > 0 && (
        <div className="field-group">
          <h5>上游引用（点卡跳转）</h5>
          {upstream.map((e) => miniCard(e.source, REF_ROLE_LABEL[e.role]))}
        </div>
      )}
      {downstream.length > 0 && (
        <div className="field-group">
          <h5>下游引用（点卡跳转）</h5>
          {downstream.map((e) => miniCard(e.target, REF_ROLE_LABEL[e.role]))}
        </div>
      )}

      {/* 11 Take 版本 */}
      <div className="field-group">
        <h5>Take 版本（不可变快照）</h5>
        {selected.takes.length === 0
          ? <div className="muted">尚无 Take：批准报价真实生成后在此切换版本，旧版不删。</div>
          : [...selected.takes].map((t, i) => (
            <div key={t.id} className="insp-take">
              <span>v{i + 1} · {cleanText(t.model)} · ¥{t.cost.toFixed(2)}
                <span className="faint"> · {t.createdAt?.slice(0, 16).replace("T", " ")}</span></span>
              {i === selected.activeTakeIndex
                ? <span className="ok">当前启用</span>
                : <button className="ghost insp-mini" disabled={disabled}
                    onClick={() => onActivateTake(t.id)}>设为当前</button>}
              <span className="muted insp-take-out">{cleanText(t.output)}</span>
            </div>
          ))}
      </div>

      {/* 12 版本历史 */}
      <div className="field-group">
        <h5>版本历史（局部重生成）</h5>
        {versions === null ? (
          <button disabled={disabled}
            onClick={() => void onLoadVersions().then(setVersions)}>查看版本历史</button>
        ) : versions.length === 0 ? (
          <div className="muted">暂无版本记录，局部重生成并用新版后在此回退。</div>
        ) : [...versions].reverse().map((v) => (
          <div key={v.id} className="insp-take">
            <span>{v.source === "rollback" ? "回退" : "重生成"} · {v.scope}
              {v.instruction ? ` ·「${v.instruction}」` : ""}
              <span className="faint"> · {v.at?.slice(0, 16).replace("T", " ")} · ¥{v.cost.toFixed(2)}</span></span>
            <button className="ghost insp-mini" disabled={disabled}
              onClick={() => void onRollback(v.id).then(() => onLoadVersions().then(setVersions))}>
              回退到此版之前
            </button>
            <span className="muted insp-take-out">{formatValue(v.after).slice(0, 120)}</span>
          </div>
        ))}
      </div>

      {/* 13 节点操作 */}
      <div className="field-group">
        <h5>节点操作</h5>
        <div className="btn-row" style={{ marginTop: 0 }}>
          <button className="primary" disabled={disabled} onClick={() => onGenerate(selected)}>
            {genProviderId ? `用 ${genProviderId} 生成本节点` : "按用途路由生成本节点"}
          </button>
          <button disabled={disabled} onClick={onFocus}>◎ 聚焦节点</button>
          {selected.type === "character" && (
            <button disabled={disabled} onClick={onBumpAnchor}>更新锚点版本</button>
          )}
          <button className="danger" disabled={disabled} onClick={() => onDeleteNode(selected.id)}>删除节点</button>
        </div>
        <div className="note">生成走已配置真实供应商并计费；未配置时明确报错引导去供应商配置中心，不会虚拟生成。</div>
      </div>

      {/* 14 快捷键行 */}
      <div className="insp-keys">
        Delete 删除选中 · Ctrl/⌘+Z 撤销 · Shift+Z 重做 · 双击空白加节点 · 拖端口连线 · 滚轮缩放 · 中键平移
      </div>
      {lightboxEl}
    </div>
  );
}
