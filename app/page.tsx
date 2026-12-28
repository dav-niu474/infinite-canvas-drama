"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ReactFlow, Background, Controls, MiniMap, Handle, Position,
  applyNodeChanges, type Node, type Edge, type NodeChange, type Connection,
  type ReactFlowInstance,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { demoProject } from "@/lib/demo";
import { compileSegment } from "@/lib/compiler";
import {
  api, ApiError,
  type LedgerResponse, type SanitizedProject, type SanitizedProvider, type Task,
} from "@/lib/api-client";
import {
  NODE_TYPE_LABEL, REF_ROLE_LABEL,
  type CanvasNode, type Episode, type GateResult, type LaneId, type NodeType, type Quote, type RefRole,
} from "@/lib/types";
import {
  GUIDE_STEPS, STAGES, buildSkeletonProject, changanDemoProject, coverForGenre, coverGradient,
  extractLeads, findFreeSlot, layoutStageNodes, leadsForGenre, loglineFor, previewForNode,
  projectProgress, resolveOverlaps, stageIndexForType, stripTitle,
  type EpisodeContent, type Lead,
} from "@/lib/showcase";

/**
 * 四视图：项目首页片单 → 分集页推广横幅 → 大纲五件套企划案 → 纵深景别画布。
 * 数据全部走服务端 API（lib/api-client），以服务端返回为准刷新。
 * localStorage 只作离线缓存：API 不可用时明确报错并标注缓存时间，写操作禁用，
 * 绝不静默回退本地造假数据。生成默认 Mock（界面明说），真实供应商走 BYOK。
 */
const LS_CACHE_KEY = "infinite-canvas-drama-offline-cache-v2";
const LS_GUIDE_KEY = "infinite-canvas-drama-guide-v1";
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

function StageLabel({ data }: { data: { label: string } }) {
  return <div className="stage-label">{data.label}</div>;
}

function DramaNode({ data }: { data: { node: CanvasNode; genre: string; aspect: string } }) {
  const n = data.node;
  const preview = previewForNode(n, data.genre, data.aspect);
  const pal = coverForGenre(data.genre, n.title);
  const [rw, rh] = preview.ratio.split(":").map(Number);
  const previewH = Math.min(150, Math.max(74, Math.round(236 * (rh / rw) * 0.62)));
  return (
    <div className="drama-node">
      <Handle type="target" position={Position.Left} />
      {n.type === "character" ? (
        <div className="three-view" style={{ background: preview.gradient }}>
          {["正面", "侧面", "背面"].map((v, i) => (
            <div key={v} className="cell" style={{
              background: `linear-gradient(180deg, transparent, rgba(0,0,0,${0.12 + i * 0.14}))`,
            }}>
              <div className="face">{stripTitle(n.title).slice(0, 1)}</div>
              <div className="view-name">{v}</div>
            </div>
          ))}
        </div>
      ) : (
        <div className="preview" style={{ background: preview.gradient, height: previewH }}>
          <div className="glyph">{preview.glyph}</div>
          <span className="ratio">{preview.ratio}</span>
          <div className="cap">{preview.caption}</div>
        </div>
      )}
      <div className="body">
        <div className="type-line">
          <span>{NODE_TYPE_LABEL[n.type]}</span>
          <span>
            <span className="status-dot" style={{ background: STATUS_COLOR[n.status] }} />
            {STATUS_LABEL[n.status] ?? n.status}
          </span>
        </div>
        <div className="title">{n.title}</div>
        <div className="foot" style={{ borderTop: `1px solid ${pal.accent}33`, paddingTop: 6 }}>
          take {n.takes.length} · 已花 ¥{n.lastCost.toFixed(2)}
          {n.type === "character" ? ` · 锚点 v${String(n.data.anchorVersion ?? 1)} · 三视图完整` : ""}
          {n.staleReason ? <div className="warn">{n.staleReason}</div> : null}
        </div>
      </div>
      <Handle type="source" position={Position.Right} />
    </div>
  );
}
const nodeTypes = { drama: DramaNode, stage: StageLabel };

function Avatar({ name, size = "" }: { name: string; size?: string }) {
  return <span className={`avatar ${size}`}>{name.slice(0, 1)}</span>;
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
  const [novelText, setNovelText] = useState("");
  const [notice, setNotice] = useState("正在连接服务接口…");
  const [apiError, setApiError] = useState<string | null>(null);
  const [offlineCacheAt, setOfflineCacheAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [genProviderId, setGenProviderId] = useState("mock");
  const [newNodeType, setNewNodeType] = useState<NodeType>("text");
  const [keyDrafts, setKeyDrafts] = useState<Record<string, string>>({});
  const [enabledDrafts, setEnabledDrafts] = useState<Record<string, boolean>>({});
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState({
    title: "", genre: "古装悬疑", episodes: 24, episodeSeconds: 90,
    aspect: "9:16", budget: 120, novel: "",
  });
  const [guide, setGuide] = useState<GuideState | null>(null);
  const loadSeq = useRef(0);
  const rfRef = useRef<ReactFlowInstance | null>(null);
  const fitKeyRef = useRef("");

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
      api.listProjectTasks(projectId), api.listProviders(),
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
        const created = await api.createProject(demoProject());
        list = [created];
        setNotice("服务端暂无项目，已创建演示集《渡口》。点海报进入分集页，或点「开始演示」走一遍完整流水线。");
      } else {
        setNotice("片单已就绪：点海报进分集页；「开始演示」一键创建《长安夜行人》走 8 步引导。生成默认 Mock，真实供应商走 BYOK。");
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
      setView("home");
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
          setNotice(`API 不可用，当前显示 ${new Date(cache.savedAt).toLocaleString()} 的 localStorage 离线缓存（只读，写操作已禁用）。恢复服务后点「重新连接」。`);
        }
      } catch { /* 缓存损坏则只显示错误 */ }
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [showError]);

  useEffect(() => { void load(); }, [load]);

  const guardOnline = useCallback((): boolean => {
    if (offline) {
      setNotice("当前是离线缓存（只读）：API 不可用，写操作已禁用。请恢复服务后点「重新连接」，不要在本地改数据。");
      return false;
    }
    return true;
  }, [offline]);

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

  const openProject = useCallback(async (id: string, nextView: View = "episodes", epId = "ep1") => {
    setBusy("打开项目");
    try {
      if (!offline) await refresh(id);
      else {
        const cached = projects.find((p) => p.id === id);
        if (cached) setProject(cached);
      }
      setEpisodeId(epId);
      setSelectedId(null); setSelectedEdgeId(null); setQuote(null); setGates([]);
      fitKeyRef.current = "";
      setView(nextView);
    } catch (err) { showError(err, "打开项目失败"); } finally { setBusy(null); }
  }, [offline, projects, refresh, showError]);

  const enterCanvas = useCallback((ep?: Episode) => {
    if (ep) setEpisodeId(ep.id);
    fitKeyRef.current = "";
    setView("canvas");
    if (ep && ep.nodeIds.length === 0) {
      setNotice(`第 ${ep.index} 集梗概已备、画布节点尚未单独搭建，当前显示项目级节点（第 1 集全流程）。`);
    }
  }, []);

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
      setNotice(`《${stripTitle(title)}》已立项：封面配色与宣传语按「${form.genre}」自动生成，五件套与 ${form.episodes} 集梗概为 Mock 初稿，可在大纲页编辑。`);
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
        : "演示案例《长安夜行人》已创建：12 集悬疑、裴行之/沈砚/老刘、长安夜街、铜更牌。跟着右下角引导走 8 步，全程 Mock。");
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
      if (project?.id === p.id) { setProject(null); setView("home"); }
      setNotice(`已删除《${stripTitle(p.title)}》。`);
    } catch (err) { showError(err, "删除项目失败"); } finally { setBusy(null); }
  };

  /* ---------- 画布节点/连线 ---------- */

  const rfNodes: Node[] = useMemo(() => {
    if (!project) return [];
    return [
      ...STAGES.map((s, i) => ({
        id: `stage-${s.id}`, type: "stage",
        position: { x: 48 + i * 308, y: 34 },
        data: { label: s.label }, draggable: false, selectable: false,
      })),
      ...visibleNodes.map((n) => ({
        id: n.id, type: "drama", position: n.position,
        data: { node: n, genre: project.meta.genre, aspect: project.meta.aspect },
        selected: n.id === selectedId,
      })),
    ];
  }, [project, visibleNodes, selectedId]);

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
          id: e.id, source: e.source, target: e.target,
          label: highlight ? REF_ROLE_LABEL[e.role] : undefined,
          animated: highlight && e.role === "beat-claim",
          selected: isSel,
          style: {
            stroke: highlight ? "#d8b25e" : "rgba(154,150,138,.30)",
            strokeWidth: highlight ? 2 : 1,
          },
          labelStyle: { fill: "#d8b25e", fontSize: 10 },
        } satisfies Edge;
      });
  }, [project, visibleNodes, selectedId, selectedEdgeId]);

  useEffect(() => {
    if (view !== "canvas" || !project) return;
    const key = `${project.id}:${currentEpisode?.id ?? ""}`;
    if (fitKeyRef.current === key) return;
    fitKeyRef.current = key;
    const t = setTimeout(() => rfRef.current?.fitView({ padding: 0.1, duration: 450 }), 60);
    return () => clearTimeout(t);
  }, [view, project, currentEpisode]);

  const onNodesChange = useCallback((changes: NodeChange[]) => {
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

  const onNodeDragStop = useCallback(async (_: unknown, node: Node) => {
    if (!project || node.id.startsWith("stage-")) return;
    if (!guardOnline()) return;
    try {
      const withDragged = project.nodes.map((n) => n.id === node.id ? { ...n, position: node.position } : n);
      const resolved = resolveOverlaps(withDragged);
      const count = await persistPositions(project.id, project.nodes, resolved);
      await refresh(project.id);
      if (count > 1) setNotice("已自动避让重叠节点并保存位置到服务端。");
    } catch (err) {
      showError(err, "保存节点位置失败");
      await refresh(project.id).catch(() => undefined);
    }
  }, [project, guardOnline, persistPositions, refresh, showError]);

  const tidyCanvas = async () => {
    if (!project || !guardOnline()) return;
    setBusy("整理画布");
    try {
      const layout = layoutStageNodes(project.nodes);
      const count = await persistPositions(project.id, project.nodes, layout);
      await refresh(project.id);
      fitKeyRef.current = "";
      setTimeout(() => rfRef.current?.fitView({ padding: 0.1, duration: 450 }), 80);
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
    try {
      const role: RefRole = "upstream";
      const edge = await api.createEdge(project.id, { source: c.source, target: c.target, role });
      setProject((p) => p && !p.edges.some((e) => e.id === edge.id) ? { ...p, edges: [...p.edges, edge] } : p);
      setNotice("已连线并保存到服务端（上游素材）。选中节点可高亮其引用线与角色标签。");
    } catch (err) { showError(err, "连线失败"); }
  }, [project, guardOnline, showError]);

  const deleteNodes = useCallback(async (ids: string[]) => {
    if (!project || !guardOnline() || ids.length === 0) return;
    setBusy("删除节点");
    try {
      for (const id of ids) await api.deleteNode(project.id, id);
      if (selectedId && ids.includes(selectedId)) setSelectedId(null);
      await refresh(project.id);
      setNotice(`已删除 ${ids.length} 个节点（连带连线与集内引用已由服务端清理）。`);
    } catch (err) { showError(err, "删除节点失败"); } finally { setBusy(null); }
  }, [project, guardOnline, refresh, selectedId, showError]);

  const deleteEdges = useCallback(async (ids: string[]) => {
    if (!project || !guardOnline() || ids.length === 0) return;
    setBusy("删除连线");
    try {
      for (const id of ids) await api.deleteEdge(project.id, id);
      setSelectedEdgeId(null);
      await refresh(project.id);
      setNotice(`已删除 ${ids.length} 条连线。`);
    } catch (err) { showError(err, "删除连线失败"); } finally { setBusy(null); }
  }, [project, guardOnline, refresh, showError]);

  const addNode = async () => {
    if (!project || !guardOnline()) return;
    setBusy("新增节点");
    try {
      const node = await api.createNode(project.id, {
        type: newNodeType,
        title: `新${NODE_TYPE_LABEL[newNodeType]}节点`,
        lane: LANE_BY_TYPE[newNodeType],
        position: findFreeSlot(project.nodes, newNodeType),
        episodeId: currentEpisode?.id,
      });
      await refresh(project.id);
      setSelectedId(node.id);
      setNotice(`已新增「${node.title}」到「${STAGES[stageIndexForType(newNodeType)].label}」列空位并保存到服务端。`);
    } catch (err) { showError(err, "新增节点失败"); } finally { setBusy(null); }
  };

  const jumpToNode = (id: string) => {
    if (!project) return;
    if (!visibleNodes.some((n) => n.id === id)) {
      const host = episodes.find((e) => e.nodeIds.includes(id));
      if (host) setEpisodeId(host.id);
    }
    setSelectedId(id);
    setSelectedEdgeId(null);
    setTimeout(() => rfRef.current?.fitView({ nodes: [{ id }], padding: 0.45, duration: 500 }), 60);
  };

  /* ---------- 确认门 / 质量门 / 报价 / 生成 ---------- */

  const approveGate = useCallback(async (id: SanitizedProject["confirmGates"][number]["id"], approved: boolean) => {
    if (!project || !guardOnline()) return;
    const gatesList = await api.setConfirmGate(project.id, id, approved);
    setProject((p) => p ? { ...p, confirmGates: gatesList } : p);
    setApiError(null);
  }, [project, guardOnline]);

  const runQualityGates = useCallback(async (): Promise<GateResult[]> => {
    if (!project || !guardOnline()) return [];
    setBusy("质量门");
    try {
      const r = await api.runGates(project.id);
      setGates(r.results);
      await refresh(project.id);
      setNotice(`质量门 ${r.passed}/${r.results.length} 通过（服务端校验，结果已写回各节点）。`);
      return r.results;
    } catch (err) { showError(err, "跑质量门失败"); return []; } finally { setBusy(null); }
  }, [project, guardOnline, refresh, showError]);

  const doQuote = useCallback(async (onlyStale = false): Promise<Quote | null> => {
    if (!project || !guardOnline()) return null;
    setBusy("报价");
    try {
      const q = await api.createQuote(project.id, { onlyStale });
      setQuote(q);
      setNotice(q.lines.length
        ? `报价单已出（服务端存单）：${q.lines.length} 项合计 ¥${q.total}（预算 ¥${q.budget}），批准后才生成。${genProviderId === "mock" ? "当前为 Mock，只记账不真实扣费。" : ""}`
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
    const providerId = providerOverride ?? genProviderId;
    const q = quoteOverride ?? quote;
    if (!project || !q || !guardOnline()) return;
    setBusy("生成");
    try {
      const result = await api.approveQuote(project.id, q.id, { providerId, wait: false });
      mergeTasks(result.tasks);
      if (result.alreadyExecuted) {
        setNotice("该报价已执行过（幂等），不会重复扣费。");
        setQuote(null);
        await refresh(project.id);
        return;
      }
      if (result.tasks.length === 0) {
        setQuote(null);
        await refresh(project.id);
        setNotice("报价无待生成项，已标记执行。");
        return;
      }
      setNotice(`已批准，${result.tasks.length} 个生成任务排队中（供应商 ${providerId}${providerId === "mock" ? "，Mock 演示" : ""}），轮询进度中…`);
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
      } else {
        setNotice(`生成结束：成功 ${succeeded.length}、失败 ${failed.length}（${failed.map((t) => `[${t.error?.code ?? "error"}] ${t.error?.message ?? ""}`).join("；")}）。可用「只续跑失败段」重试，成功段不重复扣费。`);
      }
    } catch (err) {
      showError(err, "批准生成失败");
      await refresh(project.id).catch(() => undefined);
    } finally { setBusy(null); }
  }, [project, quote, guardOnline, genProviderId, mergeTasks, refresh, showError]);

  const generateNode = useCallback(async (node: CanvasNode, providerOverride?: string) => {
    if (!project || !guardOnline()) return;
    setBusy("单节点生成");
    try {
      const task = await api.generate(project.id, { nodeId: node.id, providerId: providerOverride ?? genProviderId, wait: false });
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

  const importNovel = async () => {
    if (!project || !novelText.trim() || !guardOnline()) return;
    const chapters = (novelText.match(/第[0-9一二三四五六七八九十百千]+章/g) ?? []).length;
    setBusy("导入小说");
    try {
      await api.updateProject(project.id, { novel: { text: novelText, chapters } });
      const source = project.nodes.find((n) => n.type === "source");
      if (source) {
        await api.updateNode(project.id, source.id, {
          title: `导入小说（${novelText.length} 字 / 约 ${chapters} 章）`,
          data: { chapters, chars: novelText.length },
        });
      }
      await refresh(project.id);
      setNotice(`小说已导入服务端：${novelText.length} 字、识别约 ${chapters} 章。下一步走大纲五件套与骨架拍板门。`);
    } catch (err) { showError(err, "导入小说失败"); } finally { setBusy(null); }
  };

  /* ---------- 供应商 BYOK / 导入导出 / take ---------- */

  const saveProvider = async (pr: SanitizedProvider) => {
    if (!guardOnline()) return;
    const draft = (keyDrafts[pr.id] ?? "").trim();
    setBusy(`保存供应商 ${pr.id}`);
    try {
      const r = await api.saveProvider({
        id: pr.id, apiKey: draft, enabled: enabledDrafts[pr.id] ?? pr.enabled,
      });
      setProviders(r.providers);
      setKeyDrafts((d) => ({ ...d, [pr.id]: "" }));
      if (project) await refresh(project.id);
      const saved = r.providers.find((x) => x.id === pr.id);
      setNotice(`供应商 ${pr.name} 已保存到服务端（Key ${saved?.hasKey ? "已配置，响应不回显" : "未配置"}）。`);
    } catch (err) { showError(err, "保存供应商失败"); } finally { setBusy(null); }
  };

  const clearProviderKey = async (pr: SanitizedProvider) => {
    if (!guardOnline()) return;
    setBusy(`清除 Key ${pr.id}`);
    try {
      const r = await api.saveProvider({ id: pr.id, clearKey: true, enabled: false });
      setProviders(r.providers);
      if (project) await refresh(project.id);
      setNotice(`供应商 ${pr.name} 的服务端 Key 已清除并禁用。`);
    } catch (err) { showError(err, "清除 Key 失败"); } finally { setBusy(null); }
  };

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

  const saveOutline = async (data: Record<string, unknown>) => {
    if (!project || !guardOnline()) return;
    const outline = outlineOf(project);
    if (!outline) { setNotice("本项目没有大纲节点。"); return; }
    setBusy("保存大纲");
    try {
      await api.updateNode(project.id, outline.id, { data });
      await refresh(project.id);
      setNotice("大纲五件套已保存到大纲节点（服务端落盘）。");
    } catch (err) { showError(err, "保存大纲失败"); } finally { setBusy(null); }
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
          setView("episodes");
          break;
        case "skeleton":
          setView("outline");
          await approveGate("skeleton", true);
          setNotice("骨架已拍板（确认门已保存到服务端）。五件套可在本页逐项查看、点「编辑」修改。");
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
          setGenProviderId("mock");
          const q = quote ?? await doQuote(false);
          if (q && q.lines.length) await doGenerate(q, "mock");
          else setNotice("没有待生成项：本集已生成过，不会重复扣费。");
          break;
        }
        case "qc": {
          enterCanvas(episodes[0]);
          const fresh = await refresh(project.id);
          for (const type of ["editor", "qc"] as NodeType[]) {
            const node = fresh.nodes.find((n) => n.type === type);
            if (node) await generateNode(node, "mock");
          }
          await runQualityGates();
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
          setNotice("成片已导出（项目包 JSON + 字幕 SRT），成片复核确认门已勾，第 1 集标记完成。");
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
    setView("episodes");
    setNotice("引导重播：已完成的操作（确认门/生成/导出）重复执行不会重复扣费。");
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
          <h1 style={{ fontSize: 22, letterSpacing: 3 }}>无限画布<em className="gold" style={{ fontStyle: "normal" }}>短剧台</em></h1>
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

  const guideActive = guide && project && guide.projectId === project.id && view !== "home";
  const gatesPassed = gates.filter((g) => g.passed).length;
  const editorNode = project?.nodes.find((n) => n.type === "editor");
  const editorTake = editorNode && editorNode.activeTakeIndex >= 0
    ? editorNode.takes[editorNode.activeTakeIndex] : undefined;

  return (
    <main className="shell">
      <header className="topbar">
        <div>
          <div className="brand">无限画布<em>短剧台</em></div>
          <div className="sub">小说 → 短剧一站式生产 · 生成默认 Mock，真实供应商 BYOK</div>
        </div>
        <nav style={{ display: "flex", gap: 6, marginLeft: 18 }}>
          <button className={view === "home" ? "primary" : "ghost"} onClick={() => setView("home")}>片单首页</button>
          {project && view !== "home" && (
            <>
              <button className={view === "episodes" ? "primary" : "ghost"} onClick={() => setView("episodes")}>分集</button>
              <button className={view === "outline" ? "primary" : "ghost"} onClick={() => setView("outline")}>大纲五件套</button>
              <button className={view === "canvas" ? "primary" : "ghost"} onClick={() => enterCanvas(currentEpisode ?? undefined)}>画布</button>
            </>
          )}
        </nav>
        <div className="spacer" />
        {guide && !guideActive && (
          <button onClick={() => void openProject(guide.projectId, "episodes")}>
            {guide.done ? "查看演示总结" : `继续演示（第 ${guide.step + 1}/8 步）`}
          </button>
        )}
        <button disabled={!!busy || offline} onClick={() => void startDemo()}>▶ 开始演示《长安夜行人》</button>
        <button className="primary" disabled={offline} onClick={() => setShowCreate(true)}>＋ 新建项目</button>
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
      <div style={{ padding: "8px 26px 0" }}>
        <span className="notice">{busy ? `${busy}中… ` : ""}{notice}</span>
      </div>

      {/* ---------- 项目首页片单 ---------- */}
      {view === "home" && (
        <section className="home">
          <h2>片 单 · {projects.length} 部</h2>
          <div className="poster-grid">
            {projects.map((p) => {
              const pal = coverForGenre(p.meta.genre, p.title);
              const leads = extractLeads(p.nodes);
              const prog = projectProgress(p);
              return (
                <article key={p.id} className="poster-card" onClick={() => void openProject(p.id, "episodes")}>
                  <div className="poster" style={{ background: coverGradient(pal) }}>
                    <div className="genre-line">
                      <span className="tag">{p.meta.genre || "短剧"}</span>
                      <span className="tag plain" style={{ color: "rgba(243,234,216,.85)" }}>{p.meta.aspect}</span>
                    </div>
                    <div className="big-title">{stripTitle(p.title)}</div>
                    <div className="rule" />
                    <div className="logline">{loglineOf(p)}</div>
                  </div>
                  <div className="poster-meta">
                    <LeadsRow leads={leads} />
                    <div className="progress-track"><div className="progress-fill" style={{ width: `${prog.percent}%` }} /></div>
                    <div className="meta-line">
                      <span>{prog.totalEpisodes} 集 · 进度 {prog.percent}%</span>
                      <span>已花 ¥{prog.spent.toFixed(2)} / 预算 ¥{prog.budget}</span>
                    </div>
                    <div className="meta-line">
                      <span className="mock-note">{isDemoCase(p) ? "演示案例 · Mock 生成" : "Mock 初稿 · 可接 BYOK"}</span>
                      <button className="ghost danger" style={{ padding: "2px 8px" }} disabled={!!busy || offline}
                        onClick={(e) => { e.stopPropagation(); void deleteProjectById(p); }}>删除</button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
          <div className="btn-row" style={{ marginTop: 26 }}>
            <label className="muted" style={{ fontSize: 12 }}>
              导入项目包 JSON（服务端导入，包内 Key 自动剥离）
              <input type="file" accept="application/json,.json" disabled={offline} style={{ marginTop: 6, maxWidth: 340 }}
                onChange={(e) => { const f = e.target.files?.[0]; if (f) void importFile(f); e.target.value = ""; }} />
            </label>
          </div>
        </section>
      )}

      {/* ---------- 分集页推广横幅 ---------- */}
      {view === "episodes" && project && (
        <section>
          <div className="hero" style={{ background: coverGradient(coverForGenre(project.meta.genre, project.title)) }}>
            <div style={{ display: "flex", gap: 8 }}>
              <span className="tag">{project.meta.genre}</span>
              <span className="tag plain" style={{ color: "rgba(243,234,216,.85)" }}>{project.meta.style}</span>
              {isDemoCase(project) && <span className="tag">演示案例 · Mock</span>}
            </div>
            <div className="big-title" style={{ marginTop: 16 }}>{stripTitle(project.title)}</div>
            <div className="logline">{loglineOf(project)}</div>
            <div style={{ marginTop: 18 }}><LeadsRow leads={extractLeads(project.nodes)} light /></div>
            <div className="metric-strip">
              <div className="metric"><div className="v">{project.meta.episodes}</div><div className="k">总集数</div></div>
              <div className="metric"><div className="v">{project.meta.episodeSeconds}s</div><div className="k">单集时长</div></div>
              <div className="metric"><div className="v">{project.meta.aspect}</div><div className="k">画幅</div></div>
              <div className="metric"><div className="v">¥{spent.toFixed(2)}</div><div className="k">已花（Mock 记账）</div></div>
              <div className="metric"><div className="v">¥{project.meta.budget}</div><div className="k">预算</div></div>
              <div className="metric"><div className="v">{projectProgress(project).percent}%</div><div className="k">制作进度</div></div>
            </div>
            <div className="btn-row" style={{ marginTop: 26 }}>
              <button className="primary" onClick={() => enterCanvas(episodes[0])}>进入画布制作</button>
              <button onClick={() => setView("outline")}>大纲五件套企划案</button>
              <button disabled={offline} onClick={() => void exportFile("json").catch((e) => showError(e, "导出失败"))}>导出项目 JSON</button>
              <button disabled={offline} onClick={() => void exportFile("srt").catch((e) => showError(e, "导出失败"))}>导出字幕 SRT</button>
              <button className="danger" disabled={!!busy || offline} onClick={() => void deleteProjectById(project)}>删除项目</button>
            </div>
          </div>
          <div className="ep-grid">
            {episodes.map((e) => (
              <article key={e.id} className="ep-card" onClick={() => enterCanvas(e)}>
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
              </article>
            ))}
          </div>
        </section>
      )}

      {/* ---------- 大纲五件套企划案 ---------- */}
      {view === "outline" && project && (
        <OutlineView
          project={project} episodes={episodes} busy={busy} offline={offline}
          onSave={saveOutline} onCanvas={() => enterCanvas(episodes[0])}
        />
      )}

      {/* ---------- 纵深景别画布 ---------- */}
      {view === "canvas" && project && (
        <section className="canvas-layout">
          <aside className="side-panel left">
            <div className="panel-h">当前制作</div>
            <div style={{ fontSize: 17, fontWeight: 700, letterSpacing: 2 }}>{stripTitle(project.title)}</div>
            <div className="muted">
              {currentEpisode ? `第 ${currentEpisode.index} 集 · ${currentEpisode.title}` : ""}
              <br />{project.meta.genre} · {project.meta.aspect} · {project.meta.episodeSeconds}s/集
            </div>
            <div style={{ marginTop: 8 }}>
              预算 ¥{project.meta.budget} · 已花 <b className="gold">¥{spent.toFixed(2)}</b>
              {ledger ? ` · 剩余 ¥${ledger.remaining.toFixed(2)}` : "（离线缓存估算）"}
              <div className="mock-note">Mock 生成只记账不真实扣费；真实供应商需 BYOK 配置 Key。</div>
            </div>
            <div className="btn-row">
              <button onClick={() => setView("episodes")}>← 分集页</button>
              <button onClick={() => setView("outline")}>大纲五件套</button>
            </div>

            <div className="panel-h">确认门（人工只在此出手）</div>
            {project.confirmGates.map((g) => (
              <label key={g.id} style={{ display: "flex", gap: 8, alignItems: "center", margin: "7px 0" }}>
                <input type="checkbox" style={{ width: "auto" }} checked={g.approved} disabled={offline}
                  onChange={(e) => void approveGate(g.id, e.target.checked).catch((err) => showError(err, "保存确认门失败"))} />
                {g.label}{g.approved ? <span className="ok">✓</span> : ""}
              </label>
            ))}

            <div className="panel-h">导入小说</div>
            <textarea rows={4} placeholder="粘贴小说原文（识别章节数，保存到服务端）" value={novelText}
              onChange={(e) => setNovelText(e.target.value)} />
            <button style={{ marginTop: 6 }} disabled={!!busy || offline} onClick={() => void importNovel()}>
              导入并登记到小说源节点
            </button>

            <div className="panel-h">供应商（BYOK，Key 只存服务端）</div>
            {providers.map((pr) => (
              <div key={pr.id} style={{ marginBottom: 12 }}>
                <div>
                  {pr.name} <span className="muted">{pr.channel}/{pr.group}</span>{" "}
                  <span style={{ color: pr.id === "mock" || pr.hasKey ? "var(--ok)" : "var(--warn)", fontSize: 11 }}>
                    {pr.id === "mock" ? "无需 Key" : pr.hasKey ? "Key 已配置" : "未配置 Key"}
                  </span>
                </div>
                {pr.model && <div className="muted" style={{ fontSize: 11 }}>模型 {pr.model}</div>}
                {pr.id !== "mock" && (
                  <>
                    <input type="password" autoComplete="off"
                      placeholder={pr.hasKey ? "已配置（留空保留，填新值覆盖）" : "API Key（留空则不可用，不静默降档）"}
                      value={keyDrafts[pr.id] ?? ""}
                      onChange={(e) => setKeyDrafts((d) => ({ ...d, [pr.id]: e.target.value }))} />
                    <div style={{ display: "flex", gap: 6, marginTop: 4, alignItems: "center" }}>
                      <label style={{ display: "flex", gap: 4, alignItems: "center" }}>
                        <input type="checkbox" style={{ width: "auto" }}
                          checked={enabledDrafts[pr.id] ?? pr.enabled}
                          onChange={(e) => setEnabledDrafts((d) => ({ ...d, [pr.id]: e.target.checked }))} />
                        启用
                      </label>
                      <button disabled={!!busy || offline} onClick={() => void saveProvider(pr)}>保存到服务端</button>
                      {pr.hasKey && (
                        <button disabled={!!busy || offline} onClick={() => void clearProviderKey(pr)}>清除 Key</button>
                      )}
                    </div>
                  </>
                )}
              </div>
            ))}

            <div className="panel-h">项目</div>
            <div className="btn-row" style={{ marginTop: 0 }}>
              <button disabled={offline} onClick={() => void exportFile("json").catch((e) => showError(e, "导出失败"))}>导出项目 JSON</button>
              <button disabled={offline} onClick={() => void exportFile("srt").catch((e) => showError(e, "导出失败"))}>导出字幕 SRT</button>
            </div>
            <div style={{ marginTop: 10 }}>
              <label className="muted" style={{ fontSize: 12 }}>导入项目包 JSON（服务端导入）</label>
              <input type="file" accept="application/json,.json" disabled={offline}
                onChange={(e) => { const f = e.target.files?.[0]; if (f) void importFile(f); e.target.value = ""; }} />
            </div>
          </aside>

          <div className="canvas-stage">
            <div className="horizon" />
            <div className="canvas-toolbar">
              <button disabled={!!busy || offline} onClick={() => void runQualityGates()}>跑质量门</button>
              <button disabled={!!busy || offline} onClick={() => void doQuote(false)}>出报价单</button>
              <button disabled={!!busy || offline} onClick={() => void doQuote(true)}>只重跑过期</button>
              <select value={genProviderId} disabled={offline}
                onChange={(e) => setGenProviderId(e.target.value)}
                title="生成供应商（真实供应商无 Key 会明确报错，不降档 Mock）">
                {providers.map((pr) => (
                  <option key={pr.id} value={pr.id}>
                    {pr.name}{pr.id !== "mock" && !pr.hasKey ? "（无 Key）" : ""}
                  </option>
                ))}
              </select>
              <button className="primary" disabled={!quote || !!busy || offline} onClick={() => void doGenerate()}>
                {busy === "生成" ? "生成中…" : quote ? `批准并生成 ¥${quote.total}` : "批准并生成"}
              </button>
              <select value={newNodeType} disabled={offline}
                onChange={(e) => setNewNodeType(e.target.value as NodeType)} title="新节点类型">
                {(Object.keys(NODE_TYPE_LABEL) as NodeType[]).map((t) => (
                  <option key={t} value={t}>{NODE_TYPE_LABEL[t]}</option>
                ))}
              </select>
              <button disabled={!!busy || offline} onClick={() => void addNode()}>＋ 新增节点</button>
              <button disabled={!!busy || offline} onClick={() => void tidyCanvas()}>一键整理画布</button>
              {failedTasks.length > 0 && (
                <button disabled={!!busy || offline} onClick={() => void retryFailed()}>
                  只续跑失败段（{failedTasks.length}）
                </button>
              )}
            </div>
            <ReactFlow
              nodes={rfNodes} edges={rfEdges} nodeTypes={nodeTypes}
              onInit={(inst) => { rfRef.current = inst; }}
              onNodesChange={onNodesChange} onConnect={(c) => void onConnect(c)}
              onNodeDragStop={(e, n) => void onNodeDragStop(e, n)}
              onNodeClick={(_, n) => { if (!n.id.startsWith("stage-")) { setSelectedId(n.id); setSelectedEdgeId(null); } }}
              onEdgeClick={(_, e) => { setSelectedEdgeId(e.id); setSelectedId(null); }}
              onPaneClick={() => { setSelectedId(null); setSelectedEdgeId(null); }}
              onNodesDelete={(ns) => void deleteNodes(ns.filter((n) => !n.id.startsWith("stage-")).map((n) => n.id))}
              onEdgesDelete={(es) => void deleteEdges(es.map((e) => e.id))}
              nodesDraggable={!offline} nodesConnectable={!offline} edgesReconnectable={false}
              selectionOnDrag panOnDrag={[1, 2]} minZoom={0.05} maxZoom={5} fitView
              proOptions={{ hideAttribution: true }}
            >
              <Background gap={28} color="#22252f" />
              <Controls />
              <MiniMap pannable zoomable
                nodeColor={(n) => STATUS_COLOR[(n.data as { node?: CanvasNode })?.node?.status ?? "idle"] ?? "#555"} />
            </ReactFlow>
            <div className="process-rail">
              {STAGES.map((s, i) => (
                <span key={s.id} style={{ display: "inline-flex", alignItems: "center" }}>
                  {i > 0 && <span className="dot">●</span>}
                  <button onClick={() => focusStage(i)}>{s.label}</button>
                </span>
              ))}
            </div>
          </div>

          <aside className="side-panel right">
            <Inspector
              project={project} selected={selected} selectedEdge={selectedEdge}
              compiled={compiled} busy={busy} offline={offline} genProviderId={genProviderId}
              onGenerate={(n) => void generateNode(n)} onBumpAnchor={() => void bumpAnchor()}
              onDeleteNode={(id) => void deleteNodes([id])}
              onDeleteEdge={(id) => void deleteEdges([id])}
              onActivateTake={(id) => void activateTake(id)} onJump={jumpToNode}
            />
            {quote && (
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
                {genProviderId === "mock" && <div className="mock-note">Mock 生成：金额只入账演示，不真实扣费。</div>}
              </>
            )}
            {gates.length > 0 && (
              <>
                <div className="panel-h">质量门结果（{gatesPassed}/{gates.length}）</div>
                {gates.map((g, i) => (
                  <div key={i} className={`gate-line ${g.passed ? "ok" : "err"}`}>
                    {g.passed ? "✓" : "✗"} [{g.stage}] {g.message}
                  </div>
                ))}
              </>
            )}
            <div className="panel-h">生成任务（服务端持久化，可断线恢复）</div>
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
            <div className="panel-h">用量账（逐笔，服务端账本）</div>
            {(ledger?.entries ?? project.ledger).length === 0 ? <div className="muted">暂无扣费</div> :
              (ledger?.entries ?? project.ledger).map((l) => (
                <div key={l.id} className="quote-line"><span>{l.note}</span><span>¥{l.amount.toFixed(2)}</span></div>
              ))}
          </aside>
        </section>
      )}

      {/* ---------- 新建项目弹窗 ---------- */}
      {showCreate && (
        <div className="modal-backdrop" onClick={() => setShowCreate(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h3>新建项目</h3>
            <div className="muted" style={{ fontSize: 13 }}>
              按题材自动生成封面配色、宣传语与五件套初稿（Mock 初稿，可编辑）；粘贴小说原文后梗概会引用开篇。
            </div>
            <div className="cover-preview">
              <div className="cover-mini" style={{ background: coverGradient(formPalette) }}>
                <span>{stripTitle(form.title || "新剧")}</span>
              </div>
              <div>
                <span className="tag">{form.genre}</span>{" "}
                <span className="muted" style={{ fontSize: 12 }}>封面配色：{formPalette.label}</span>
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
              <p>立项 → 拍板骨架 → 定锚点 → 质量门 → 报价批准 → Mock 生成 → 剪辑 QC → 成片导出，全部真实执行并落服务端。</p>
              <div className="summary-grid">
                <div className="cell"><div className="v">¥{spent.toFixed(2)}</div><div className="k">总费用（Mock 记账）</div></div>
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
                <button onClick={() => { persistGuide(null); setView("home"); }}>回片单首页</button>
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
              <div className="mock-note" style={{ marginTop: 8 }}>演示全程 Mock 生成，只记账不真实扣费；每步都真实调用服务端接口。</div>
            </>
          )}
        </div>
      )}
    </main>
  );
}

/* ---------------- 大纲五件套企划案 ---------------- */

const OUTLINE_SECTIONS = [
  { id: "adaptation", label: "改编说明" },
  { id: "characters", label: "人物表" },
  { id: "hooks", label: "爽点表" },
  { id: "episodes", label: "分集梗概" },
  { id: "assets", label: "资产清单" },
] as const;
type OutlineSection = typeof OUTLINE_SECTIONS[number]["id"];

function OutlineView({ project, episodes, busy, offline, onSave, onCanvas }: {
  project: SanitizedProject; episodes: Episode[]; busy: string | null; offline: boolean;
  onSave: (data: Record<string, unknown>) => Promise<void>; onCanvas: () => void;
}) {
  const outline = outlineOf(project);
  const [section, setSection] = useState<OutlineSection>("adaptation");
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState({ adaptation: "", characters: "", hooks: "", episodeSynopsis: "", assetList: "" });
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

  const startEdit = () => {
    setDraft({
      adaptation: String(d.adaptation ?? ""),
      characters: ((d.characters as string[]) ?? []).join("\n"),
      hooks: ((d.hooks as string[]) ?? []).join("\n"),
      episodeSynopsis: String(d.episodeSynopsis ?? ""),
      assetList: ((d.assetList as string[]) ?? []).join("\n"),
    });
    setEditing(true);
  };
  const save = async () => {
    const names = draft.characters.split("\n").map((s) => s.trim()).filter(Boolean);
    await onSave({
      adaptation: draft.adaptation,
      characters: names,
      characterCards: names.map((name, i) => ({ ...(characterCards[i] ?? { role: "主演", profile: "", arc: "" }), name })),
      hooks: draft.hooks.split("\n").map((s) => s.trim()).filter(Boolean),
      episodeSynopsis: draft.episodeSynopsis,
      assetList: draft.assetList.split("\n").map((s) => s.trim()).filter(Boolean),
    });
    setEditing(false);
  };

  const W = 920, H = 230, PAD = 36;
  const maxEp = Math.max(2, curve.length);
  const pts = curve.map((c, i) => [
    PAD + (i / (maxEp - 1)) * (W - PAD * 2),
    H - 30 - (c.intensity / 100) * (H - 70),
  ] as const);
  const line = pts.map((p) => p.join(",")).join(" ");
  const area = pts.length ? `${PAD},${H - 30} ${line} ${pts[pts.length - 1][0]},${H - 30}` : "";

  return (
    <section style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
      <div style={{ padding: "20px 36px 0" }}>
        <div style={{ display: "flex", alignItems: "baseline", gap: 14, flexWrap: "wrap" }}>
          <h2 style={{ margin: 0, fontSize: 26, letterSpacing: 4 }}>{stripTitle(project.title)} · 企划案</h2>
          <span className="tag">{project.meta.genre}</span>
          <span className="muted">{loglineOf(project)}</span>
          <span className="spacer" />
          {editing ? (
            <>
              <button onClick={() => setEditing(false)}>取消</button>
              <button className="primary" disabled={!!busy || offline} onClick={() => void save()}>
                {busy === "保存大纲" ? "保存中…" : "保存到大纲节点"}
              </button>
            </>
          ) : (
            <>
              <button disabled={!outline || offline} onClick={startEdit}>编辑五件套</button>
              <button className="primary" onClick={onCanvas}>进入画布</button>
            </>
          )}
        </div>
        <div className="metric-strip" style={{ marginTop: 16 }}>
          <div className="metric"><div className="v">{project.meta.episodes}</div><div className="k">总集数</div></div>
          <div className="metric"><div className="v">{project.meta.episodeSeconds}s</div><div className="k">单集时长</div></div>
          <div className="metric"><div className="v">{project.meta.aspect}</div><div className="k">画幅</div></div>
          <div className="metric"><div className="v">¥{prog.spent.toFixed(2)}</div><div className="k">已花（Mock 记账）</div></div>
          <div className="metric"><div className="v">¥{project.meta.budget}</div><div className="k">预算</div></div>
          <div className="metric"><div className="v">{characterCards.length} 人</div><div className="k">主要角色</div></div>
          <div className="metric"><div className="v">{assetCards.length} 项</div><div className="k">资产清单</div></div>
        </div>
        {!outline && <p className="warn">本项目没有大纲节点，五件套为空；新建项目会自动生成 Mock 初稿。</p>}
      </div>

      <div className="outline-wrap">
        <nav className="outline-nav">
          {OUTLINE_SECTIONS.map((s) => (
            <button key={s.id} className={section === s.id ? "active" : ""} onClick={() => setSection(s.id)}>
              {s.label}
            </button>
          ))}
          <div className="mock-note" style={{ padding: "16px 24px", lineHeight: 1.8 }}>
            五件套为 Mock 初稿，默认只读；点「编辑五件套」修改后保存到大纲节点。
          </div>
        </nav>

        <div className="outline-body">
          {section === "adaptation" && (
            <>
              <h3>改编说明</h3>
              <p className="muted">怎么改、保留什么、节奏如何排。</p>
              {editing
                ? <textarea rows={7} value={draft.adaptation} onChange={(e) => setDraft({ ...draft, adaptation: e.target.value })} />
                : <p className="lead-text">{String(d.adaptation ?? "改编说明见画布大纲节点。")}</p>}
              <div className="field-group">
                <h5>第 1 集梗概</h5>
                {editing
                  ? <textarea rows={4} value={draft.episodeSynopsis} onChange={(e) => setDraft({ ...draft, episodeSynopsis: e.target.value })} />
                  : <p className="lead-text">{String(d.episodeSynopsis ?? contents[0]?.synopsis ?? "")}</p>}
              </div>
              {(d.hook || d.suspense) ? (
                <div className="field-group">
                  <h5>钩子与悬念</h5>
                  <div className="field-row"><span className="fk">冷开场钩子</span><span className="fv">{String(d.hook ?? "")}</span></div>
                  <div className="field-row"><span className="fk">结尾悬念</span><span className="fv">{String(d.suspense ?? "")}</span></div>
                </div>
              ) : null}
            </>
          )}

          {section === "characters" && (
            <>
              <h3>人物表</h3>
              <p className="muted">领衔主演与人物弧光；完整三视图与锚点在画布角色列。</p>
              {editing && (
                <label className="muted" style={{ fontSize: 12 }}>人物名单（一行一人，保存后同步人物卡姓名）
                  <textarea rows={4} style={{ marginTop: 6 }} value={draft.characters}
                    onChange={(e) => setDraft({ ...draft, characters: e.target.value })} />
                </label>
              )}
              <div className="char-grid">
                {characterCards.map((c) => (
                  <div key={c.name} className="char-card">
                    <Avatar name={c.name} size="lg" />
                    <h4>{c.name} <span className="tag plain">{c.role}</span></h4>
                    <p>{c.profile}</p>
                    {c.arc && <p><span className="gold">弧光：</span>{c.arc}</p>}
                  </div>
                ))}
              </div>
            </>
          )}

          {section === "hooks" && (
            <>
              <h3>爽点表 · 节奏曲线</h3>
              <p className="muted">每集爽点强度（0–100），间隔不超过 3 集必有高点；曲线按集分布。</p>
              {editing && (
                <label className="muted" style={{ fontSize: 12 }}>爽点清单（一行一条）
                  <textarea rows={6} style={{ marginTop: 6 }} value={draft.hooks}
                    onChange={(e) => setDraft({ ...draft, hooks: e.target.value })} />
                </label>
              )}
              <div className="curve-box">
                <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height: "auto" }} role="img" aria-label="爽点节奏曲线">
                  {[25, 50, 75, 100].map((v) => {
                    const y = H - 30 - (v / 100) * (H - 70);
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
                      <circle cx={p[0]} cy={p[1]} r={curve[i].intensity >= 90 ? 5 : 3.5}
                        fill={curve[i].intensity >= 90 ? "#d8b25e" : "#a8894a"} />
                      {(i % Math.ceil(maxEp / 12) === 0 || i === pts.length - 1) && (
                        <text x={p[0]} y={H - 10} fill="#9b968a" fontSize="11" textAnchor="middle">
                          {curve[i].episode}
                        </text>
                      )}
                    </g>
                  ))}
                </svg>
                <div className="mock-note">横轴为集号，纵轴为爽点强度；金色大点为 ≥90 的爆点集。</div>
              </div>
              <div className="field-group">
                {curve.slice(0, 24).map((c) => (
                  <div key={c.episode} className="field-row">
                    <span className="fk">第 {c.episode} 集</span>
                    <span className="fv">{c.label}</span>
                    <span className="gold">{c.intensity}</span>
                  </div>
                ))}
              </div>
            </>
          )}

          {section === "episodes" && (
            <>
              <h3>分集梗概</h3>
              <p className="muted">每集标题、梗概、钩子与悬念；点分集页卡片可进对应集画布。</p>
              <div className="ep-grid" style={{ padding: "18px 0 0" }}>
                {contents.map((c) => (
                  <article key={c.index} className="ep-card" style={{ cursor: "default" }}>
                    <span className="ep-no">EP {String(c.index).padStart(2, "0")} · 爽点 {c.intensity}</span>
                    <h4>{c.title}</h4>
                    <p>{c.synopsis}</p>
                    <div className="hook-line">钩子：{c.hook}<br />悬念：{c.suspense}</div>
                  </article>
                ))}
              </div>
            </>
          )}

          {section === "assets" && (
            <>
              <h3>资产清单</h3>
              <p className="muted">角色 / 场景 / 道具资产墙（渐变缩略占位，锚点图生成后替换）。</p>
              {editing && (
                <label className="muted" style={{ fontSize: 12 }}>资产清单（一行一条）
                  <textarea rows={4} style={{ marginTop: 6 }} value={draft.assetList}
                    onChange={(e) => setDraft({ ...draft, assetList: e.target.value })} />
                </label>
              )}
              <div className="asset-wall">
                {assetCards.map((a) => (
                  <div key={`${a.kind}-${a.name}`} className="asset-tile">
                    <div className="thumb" style={{ background: coverGradient(coverForGenre(project.meta.genre, a.name)) }}>
                      {a.name.slice(0, 1)}
                    </div>
                    <div className="cap">
                      <span className="tag plain">{a.kind}</span> <b>{a.name}</b>
                      <p>{a.detail}</p>
                    </div>
                  </div>
                ))}
              </div>
              {!editing && Array.isArray(d.assetList) && (
                <div className="field-group">
                  <h5>清单条目</h5>
                  {(d.assetList as string[]).map((s) => (
                    <div key={s} className="field-row"><span className="fv">{s}</span></div>
                  ))}
                </div>
              )}
              <div className="mock-note" style={{ marginTop: 14 }}>封面配色：{pal.label} · 资产缩略为占位，真实锚点图走 BYOK 图像供应商生成。</div>
            </>
          )}
        </div>
      </div>
    </section>
  );
}

/* ---------------- 检查器（资产详情页式） ---------------- */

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
  prompt: "生成提示", segmentId: "对应分镜段", mock: "Mock 占位", demoCase: "演示案例",
};
const HIDDEN_FIELDS = new Set(["episodeContents", "hookCurve", "characterCards", "assetCards"]);

function formatValue(v: unknown): string {
  if (v === null || v === undefined) return "—";
  if (typeof v === "boolean") return v ? "是" : "否";
  if (typeof v === "string" || typeof v === "number") return String(v);
  if (Array.isArray(v)) {
    if (!v.length) return "—";
    if (v.every((x) => typeof x === "string" || typeof x === "number")) return v.join("、");
    return v.map((x) => {
      const o = x as Record<string, unknown>;
      if (o && typeof o === "object") {
        if ("text" in o) return `${o.speaker ? `${String(o.speaker)}：` : ""}${String(o.text)}`;
        if ("frame" in o) return `${String(o.duration ?? "")}s · ${String(o.frame)}`;
        if ("who" in o) return `${String(o.who)} · ${String(o.where ?? "")} · ${String(o.pose ?? "")}`;
        return Object.entries(o).map(([k, val]) => `${k}: ${formatValue(val)}`).join("；");
      }
      return String(x);
    }).join("\n");
  }
  if (typeof v === "object") {
    return Object.entries(v as Record<string, unknown>)
      .map(([k, val]) => `${FIELD_LABEL[k] ?? k}: ${formatValue(val)}`).join("\n");
  }
  return String(v);
}

function Inspector({ project, selected, selectedEdge, compiled, busy, offline, genProviderId,
  onGenerate, onBumpAnchor, onDeleteNode, onDeleteEdge, onActivateTake, onJump }: {
  project: SanitizedProject;
  selected: CanvasNode | null;
  selectedEdge: SanitizedProject["edges"][number] | null;
  compiled: { protocol: string; prompt: string }[];
  busy: string | null; offline: boolean; genProviderId: string;
  onGenerate: (n: CanvasNode) => void; onBumpAnchor: () => void;
  onDeleteNode: (id: string) => void; onDeleteEdge: (id: string) => void;
  onActivateTake: (takeId: string) => void; onJump: (id: string) => void;
}) {
  if (selectedEdge && !selected) {
    const src = project.nodes.find((n) => n.id === selectedEdge.source);
    const tgt = project.nodes.find((n) => n.id === selectedEdge.target);
    return (
      <div>
        <div className="panel-h">引用连线</div>
        <b>{src?.title ?? selectedEdge.source}</b> → <b>{tgt?.title ?? selectedEdge.target}</b>
        <div className="muted" style={{ marginTop: 6 }}>引用角色：{REF_ROLE_LABEL[selectedEdge.role]}</div>
        {selectedEdge.payload && (
          <pre className="prompt">{JSON.stringify(selectedEdge.payload, null, 2)}</pre>
        )}
        <div className="btn-row">
          {src && <button onClick={() => onJump(src.id)}>看上游节点</button>}
          {tgt && <button onClick={() => onJump(tgt.id)}>看下游节点</button>}
          <button className="danger" disabled={!!busy || offline} onClick={() => onDeleteEdge(selectedEdge.id)}>删除这条连线</button>
        </div>
      </div>
    );
  }
  if (!selected) {
    return (
      <div>
        <div className="panel-h">资产详情</div>
        <p className="muted" style={{ lineHeight: 1.9 }}>
          点画布上的节点查看资产详情、上下游引用、take 与双协议提示词；
          选中节点会高亮其引用线并显示角色标签。框选多选、滚轮缩放、中键平移、Delete 删选中；
          底部流程轨点阶段定位，拖动节点会自动避让重叠。
        </p>
      </div>
    );
  }
  const preview = previewForNode(selected, project.meta.genre, project.meta.aspect);
  const upstream = project.edges.filter((e) => e.target === selected.id);
  const downstream = project.edges.filter((e) => e.source === selected.id);
  const entries = Object.entries(selected.data).filter(([k]) => !HIDDEN_FIELDS.has(k));
  const hiddenCount = Object.keys(selected.data).filter((k) => HIDDEN_FIELDS.has(k)).length;
  const miniCard = (nodeId: string, role: string) => {
    const n = project.nodes.find((x) => x.id === nodeId);
    if (!n) return null;
    const p = previewForNode(n, project.meta.genre, project.meta.aspect);
    return (
      <button key={`${nodeId}-${role}`} className="mini-card" onClick={() => onJump(nodeId)}>
        <span className="thumb-sm" style={{ background: p.gradient }}>{p.glyph}</span>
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
  return (
    <div>
      <div className="inspector-hero">
        <div className="art" style={{ background: preview.gradient }}>
          <div className="glyph-big">{preview.glyph}</div>
          <div>
            <h3>{selected.title}</h3>
            <div className="sub">
              {NODE_TYPE_LABEL[selected.type]} · {STAGES[stageIndexForType(selected.type)].label}列
              · {STATUS_LABEL[selected.status] ?? selected.status}
              {selected.type === "character" ? " · 完整三视图（正面/侧面/背面）" : ` · 预览 ${preview.ratio} 占位`}
            </div>
          </div>
        </div>
        <div className="metric-row">
          <div className="m"><div className="v">{selected.takes.length}</div><div className="k">TAKE</div></div>
          <div className="m"><div className="v">¥{selected.lastCost.toFixed(2)}</div><div className="k">最近费用</div></div>
          <div className="m"><div className="v">v{selected.revision}</div><div className="k">修订</div></div>
          <div className="m"><div className="v">{upstream.length}/{downstream.length}</div><div className="k">上游/下游</div></div>
        </div>
      </div>
      {selected.staleReason && <div className="warn" style={{ marginTop: 10 }}>{selected.staleReason}</div>}
      <div className="btn-row">
        <button disabled={!!busy || offline} onClick={() => onGenerate(selected)}>
          用 {genProviderId} 生成本节点{genProviderId === "mock" ? "（Mock）" : ""}
        </button>
        {selected.type === "character" && (
          <button disabled={!!busy || offline} onClick={onBumpAnchor}>更新锚点版本（触发下游过期）</button>
        )}
        <button className="danger" disabled={!!busy || offline} onClick={() => onDeleteNode(selected.id)}>删除节点</button>
      </div>

      <div className="field-group">
        <h5>设定字段（只读）</h5>
        {entries.length === 0 && <div className="muted">暂无字段</div>}
        {entries.map(([k, v]) => (
          <div key={k} className="field-row">
            <span className="fk">{FIELD_LABEL[k] ?? k}</span>
            <span className="fv">{formatValue(v)}</span>
          </div>
        ))}
        {hiddenCount > 0 && (
          <div className="mock-note" style={{ marginTop: 8 }}>
            另有五件套结构化数据 {hiddenCount} 组（人物卡/爽点曲线/分集梗概/资产卡），在大纲企划案页查看与编辑。
          </div>
        )}
      </div>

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

      {compiled.map((c) => (
        <div key={c.protocol} className="field-group">
          <h5>{c.protocol === "seedance" ? "Seedance" : "MiniMax H3"} 编译提示词</h5>
          <pre className="prompt">{c.prompt}</pre>
        </div>
      ))}

      <div className="field-group">
        <h5>take 版本（不可变快照）</h5>
        {selected.takes.length === 0 ? <div className="muted">尚无 take，生成后在此切换版本。</div> :
          selected.takes.map((t, i) => (
            <div key={t.id} style={{ marginBottom: 8 }}>
              v{i + 1} · {t.model} · ¥{t.cost.toFixed(2)}
              {i === selected.activeTakeIndex
                ? <span className="ok"> · 当前启用</span>
                : <button style={{ marginLeft: 6, padding: "2px 8px" }} disabled={!!busy || offline}
                    onClick={() => onActivateTake(t.id)}>设为当前</button>}
              <br /><span className="muted">{t.output}</span>
            </div>
          ))}
      </div>
      {selected.gateResults.length > 0 && (
        <div className="field-group">
          <h5>本节点质量门</h5>
          {selected.gateResults.map((g, i) => (
            <div key={i} className={`gate-line ${g.passed ? "ok" : "err"}`}>
              {g.passed ? "✓" : "✗"} [{g.stage}] {g.message}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
