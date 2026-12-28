"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ReactFlow, Background, Controls, MiniMap, Handle, Position,
  applyNodeChanges, type Node, type Edge, type NodeChange, type Connection,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { demoProject } from "@/lib/demo";
import { compileSegment } from "@/lib/compiler";
import {
  api, ApiError,
  type LedgerResponse, type SanitizedProject, type SanitizedProvider, type Task,
} from "@/lib/api-client";
import {
  LANES, NODE_TYPE_LABEL, REF_ROLE_LABEL,
  type CanvasNode, type GateResult, type NodeType, type Quote, type RefRole,
} from "@/lib/types";

/**
 * 数据全部走服务端 API（lib/api-client），以服务端返回为准刷新。
 * localStorage 只作离线缓存：API 不可用时明确报错并标注缓存时间，写操作禁用，
 * 绝不静默回退本地造假数据。
 */
const LS_CACHE_KEY = "infinite-canvas-drama-offline-cache-v2";
const STATUS_COLOR: Record<string, string> = {
  idle: "#8a93a6", waiting: "#8a93a6", queued: "#e0b34c", running: "#4f6df5",
  completed: "#3fb970", error: "#e05252", stale: "#e08a3c",
};
const TASK_STATUS_LABEL: Record<Task["status"], string> = {
  queued: "排队中", running: "生成中", succeeded: "已完成", failed: "失败", cancelled: "已取消",
};

function DramaNode({ data }: { data: { node: CanvasNode } }) {
  const n = data.node;
  return (
    <div style={{
      width: 220, background: "#1a1e28", border: `2px solid ${STATUS_COLOR[n.status]}`,
      borderRadius: 12, padding: "10px 12px", fontSize: 13,
    }}>
      <Handle type="target" position={Position.Left} />
      <div style={{ display: "flex", justifyContent: "space-between", color: "#9aa4bb", fontSize: 11 }}>
        <span>{NODE_TYPE_LABEL[n.type]}</span><span>{n.status}{n.status === "stale" ? " 过期" : ""}</span>
      </div>
      <div style={{ fontWeight: 600, margin: "4px 0" }}>{n.title}</div>
      <div style={{ color: "#9aa4bb", fontSize: 11 }}>
        take {n.takes.length} · 已花 ¥{n.lastCost.toFixed(2)}
        {n.staleReason ? <div style={{ color: "#e08a3c" }}>{n.staleReason}</div> : null}
      </div>
      <Handle type="source" position={Position.Right} />
    </div>
  );
}
const nodeTypes = { drama: DramaNode };

function download(name: string, content: string, type = "application/json") {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = name; a.click(); URL.revokeObjectURL(a.href);
}

function errText(err: unknown): string {
  if (err instanceof ApiError) return `[${err.code}] ${err.message}`;
  return err instanceof Error ? err.message : String(err);
}

export default function Page() {
  const [project, setProject] = useState<SanitizedProject | null>(null);
  const [projects, setProjects] = useState<SanitizedProject[]>([]);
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
  const loadSeq = useRef(0);

  const offline = offlineCacheAt !== null;

  const showError = useCallback((err: unknown, prefix = "接口错误") => {
    const text = `${prefix}：${errText(err)}`;
    setApiError(text);
    setNotice(text);
  }, []);

  /** 以服务端为准刷新：项目 + 账本 + 任务 + 供应商 */
  const refresh = useCallback(async (projectId: string) => {
    const [p, l, t, provs] = await Promise.all([
      api.getProject(projectId),
      api.getLedger(projectId),
      api.listProjectTasks(projectId),
      api.listProviders(),
    ]);
    setProject(p);
    setLedger(l);
    setTasks(t);
    setProviders(provs);
    setOfflineCacheAt(null);
    try {
      localStorage.setItem(LS_CACHE_KEY, JSON.stringify({ savedAt: new Date().toISOString(), project: p }));
    } catch { /* 配额不足时静默，缓存只是离线兜底 */ }
    return p;
  }, []);

  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    setLoading(true);
    try {
      let list = await api.listProjects();
      if (seq !== loadSeq.current) return;
      if (list.length === 0) {
        // 服务端无项目：POST 创建演示集作为起点
        const created = await api.createProject(demoProject());
        list = [created];
        setNotice("服务端暂无项目，已创建演示集《渡口》第 1 集。");
      } else {
        setNotice("已连接服务接口：先过质量门 → 出报价单 → 批准生成 → 成片复核。");
      }
      setProjects(list);
      setApiError(null);
      await refresh(list[0].id);
    } catch (err) {
      if (seq !== loadSeq.current) return;
      // API 不可用：明确报错；有离线缓存则只读展示并标注，绝不造假数据
      showError(err, "API 不可用");
      try {
        const raw = localStorage.getItem(LS_CACHE_KEY);
        if (raw) {
          const cache = JSON.parse(raw) as { savedAt: string; project: SanitizedProject };
          setProject(cache.project);
          setProviders(cache.project.providers);
          setLedger(null);
          setTasks([]);
          setOfflineCacheAt(cache.savedAt);
          setNotice(`API 不可用，当前显示 ${new Date(cache.savedAt).toLocaleString()} 的 localStorage 离线缓存（只读，写操作已禁用）。恢复服务后点「重新连接」。`);
        }
      } catch { /* 缓存损坏则只显示错误 */ }
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [refresh, showError]);

  useEffect(() => { void load(); }, [load]);

  /** 写操作前置检查：离线缓存状态下禁止本地改数据冒充已保存 */
  const guardOnline = useCallback((): boolean => {
    if (!project) { setNotice("项目尚未加载完成。"); return false; }
    if (offline) {
      setNotice("当前是离线缓存（只读）：API 不可用，写操作已禁用。请恢复服务后点「重新连接」，不要在本地改数据。");
      return false;
    }
    return true;
  }, [project, offline]);

  const selected = project?.nodes.find((n) => n.id === selectedId) ?? null;
  const selectedEdge = project?.edges.find((e) => e.id === selectedEdgeId) ?? null;
  const spent = ledger?.totalSpent
    ?? (project ? +project.ledger.filter((l) => l.kind === "charge").reduce((s, l) => s + l.amount, 0).toFixed(2) : 0);

  const rfNodes: Node[] = useMemo(() => {
    if (!project) return [];
    return [
      ...LANES.map((l) => ({
        id: `lane-${l.id}`, type: "default", position: { x: -190, y: l.y + 30 },
        data: { label: l.label }, draggable: false, selectable: false,
        style: { background: "transparent", border: "none", color: "#5f6b84", fontWeight: 700, width: 160 },
      })),
      ...project.nodes.map((n) => ({
        id: n.id, type: "drama", position: n.position, data: { node: n },
        selected: n.id === selectedId,
      })),
    ];
  }, [project, selectedId]);

  const rfEdges: Edge[] = useMemo(() => (project?.edges ?? []).map((e) => ({
    id: e.id, source: e.source, target: e.target,
    label: REF_ROLE_LABEL[e.role], animated: e.role === "beat-claim",
    selected: e.id === selectedEdgeId,
    style: { stroke: e.id === selectedEdgeId ? "#e0b34c" : e.role === "beat-claim" ? "#4f6df5" : "#4a5266" },
    labelStyle: { fill: "#9aa4bb", fontSize: 10 },
  })), [project, selectedEdgeId]);

  // 拖动中只做本地位置预览，松手（onNodeDragStop）才 PATCH 落服务端
  const onNodesChange = useCallback((changes: NodeChange[]) => {
    setProject((p) => {
      if (!p) return p;
      const moved = applyNodeChanges(changes, p.nodes.map((n) => ({ id: n.id, position: n.position, data: {} })));
      const pos = new Map(moved.map((m) => [m.id, m.position]));
      return { ...p, nodes: p.nodes.map((n) => pos.has(n.id) ? { ...n, position: pos.get(n.id)! } : n) };
    });
  }, []);

  const onNodeDragStop = useCallback(async (_: unknown, node: Node) => {
    if (!project || node.id.startsWith("lane-")) return;
    if (!guardOnline()) return;
    try {
      const updated = await api.updateNode(project.id, node.id, { position: node.position });
      setProject((p) => p ? { ...p, nodes: p.nodes.map((n) => n.id === updated.id ? updated : n) } : p);
    } catch (err) {
      showError(err, "保存节点位置失败");
      await refresh(project.id).catch(() => undefined);
    }
  }, [project, guardOnline, refresh, showError]);

  const onConnect = useCallback(async (c: Connection) => {
    if (!c.source || !c.target || !project || !guardOnline()) return;
    try {
      const role: RefRole = "upstream";
      const edge = await api.createEdge(project.id, { source: c.source, target: c.target, role });
      setProject((p) => p && !p.edges.some((e) => e.id === edge.id)
        ? { ...p, edges: [...p.edges, edge] } : p);
      setNotice("已连线并保存到服务端（上游素材）。类型化引用角色可在检查器中核对。");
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
        position: { x: 40 + (project.nodes.length % 4) * 300, y: 30 + Math.floor(project.nodes.length / 4) * 210 },
        episodeId: project.episodes?.[0]?.id,
      });
      await refresh(project.id);
      setSelectedId(node.id);
      setNotice(`已新增「${node.title}」并保存到服务端。`);
    } catch (err) { showError(err, "新增节点失败"); } finally { setBusy(null); }
  };

  const approveGate = async (id: SanitizedProject["confirmGates"][number]["id"], approved: boolean) => {
    if (!project || !guardOnline()) return;
    try {
      const gatesList = await api.setConfirmGate(project.id, id, approved);
      setProject((p) => p ? { ...p, confirmGates: gatesList } : p);
      setApiError(null);
    } catch (err) { showError(err, "保存确认门失败"); }
  };

  const runQualityGates = async () => {
    if (!project || !guardOnline()) return;
    setBusy("质量门");
    try {
      const r = await api.runGates(project.id);
      setGates(r.results);
      await refresh(project.id);
      setNotice(`质量门 ${r.passed}/${r.results.length} 通过（服务端校验，结果已写回各节点）。`);
    } catch (err) { showError(err, "跑质量门失败"); } finally { setBusy(null); }
  };

  const doQuote = async (onlyStale = false) => {
    if (!project || !guardOnline()) return;
    setBusy("报价");
    try {
      const q = await api.createQuote(project.id, { onlyStale });
      setQuote(q);
      setNotice(q.lines.length
        ? `报价单已出（服务端存单）：${q.lines.length} 项合计 ¥${q.total}（预算 ¥${q.budget}），批准后才生成。`
        : "没有待生成节点。");
    } catch (err) { showError(err, "出报价单失败"); } finally { setBusy(null); }
  };

  const mergeTasks = useCallback((incoming: Task[]) => {
    setTasks((prev) => {
      const byId = new Map(prev.map((t) => [t.id, t]));
      for (const t of incoming) byId.set(t.id, t);
      return [...byId.values()];
    });
  }, []);

  const doGenerate = async () => {
    if (!project || !quote || !guardOnline()) return;
    setBusy("生成");
    try {
      const result = await api.approveQuote(project.id, quote.id, { providerId: genProviderId, wait: false });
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
      setNotice(`已批准，${result.tasks.length} 个生成任务排队中（供应商 ${genProviderId}），轮询进度中…`);
      const done = await api.waitForProjectTasks(
        project.id,
        { batchId: `batch-${quote.id}` },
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
        setNotice(`生成完成：${succeeded.length} 个任务成功，累计已花见用量账。重复批准同一报价不会二次扣费。`);
      } else {
        setNotice(`生成结束：成功 ${succeeded.length}、失败 ${failed.length}（${failed.map((t) => `[${t.error?.code ?? "error"}] ${t.error?.message ?? ""}`).join("；")}）。可用「只续跑失败段」重试，成功段不重复扣费。`);
      }
    } catch (err) {
      showError(err, "批准生成失败");
      await refresh(project.id).catch(() => undefined);
    } finally { setBusy(null); }
  };

  const generateSelectedNode = async () => {
    if (!project || !selected || !guardOnline()) return;
    setBusy("单节点生成");
    try {
      const task = await api.generate(project.id, { nodeId: selected.id, providerId: genProviderId, wait: false });
      mergeTasks([task]);
      setNotice(`节点「${selected.title}」生成任务已创建（${TASK_STATUS_LABEL[task.status]}），轮询中…`);
      const done = await api.waitForTask(task.id, { intervalMs: 700, onUpdate: mergeTasks });
      await refresh(project.id);
      setNotice(done.status === "succeeded"
        ? `节点「${selected.title}」生成完成，实扣 ¥${(done.result?.cost ?? 0).toFixed(2)}，新 take 已启用。`
        : `节点生成${TASK_STATUS_LABEL[done.status]}：[${done.error?.code ?? "-"}] ${done.error?.message ?? ""}`);
    } catch (err) { showError(err, "单节点生成失败"); } finally { setBusy(null); }
  };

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

  const saveProvider = async (pr: SanitizedProvider) => {
    if (!guardOnline()) return;
    const draft = (keyDrafts[pr.id] ?? "").trim();
    setBusy(`保存供应商 ${pr.id}`);
    try {
      const r = await api.saveProvider({
        id: pr.id,
        apiKey: draft, // 空 = 保留服务端已有 Key
        enabled: enabledDrafts[pr.id] ?? pr.enabled,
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

  const switchProject = async (id: string) => {
    if (!id || id === project?.id) return;
    setBusy("切换项目");
    try {
      setSelectedId(null); setSelectedEdgeId(null); setQuote(null); setGates([]);
      await refresh(id);
      setNotice("已切换项目（服务端数据）。");
    } catch (err) { showError(err, "切换项目失败"); } finally { setBusy(null); }
  };

  const newDemoCopy = async () => {
    if (!guardOnline()) return;
    setBusy("新建演示集");
    try {
      const created = await api.createProject(demoProject());
      setProjects(await api.listProjects());
      setSelectedId(null); setQuote(null); setGates([]);
      await refresh(created.id);
      setNotice("已在服务端新建一份演示集副本并切换过去（旧项目保留，可在上方切换）。");
    } catch (err) { showError(err, "新建演示集失败"); } finally { setBusy(null); }
  };

  const exportFile = async (kind: "json" | "srt") => {
    if (!project) return;
    try {
      if (kind === "json") download(`${project.id}.project.json`, await api.exportProject(project.id));
      else download(`${project.id}.srt`, await api.exportSrt(project.id), "text/plain");
      setNotice(kind === "json" ? "项目包已从服务端导出（脱敏，不含任何 Key）。" : "字幕 SRT 已从服务端导出。");
    } catch (err) { showError(err, "导出失败"); }
  };

  const importFile = async (file: File) => {
    if (!guardOnline()) return;
    setBusy("导入项目包");
    try {
      const pkg = JSON.parse(await file.text()) as unknown;
      const created = await api.importProject(pkg);
      setProjects(await api.listProjects());
      setSelectedId(null); setQuote(null); setGates([]);
      await refresh(created.id);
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

  const compiled = selected?.type === "segment" && project
    ? [compileSegment(project, selected, "seedance"), compileSegment(project, selected, "minimax-h3")] : [];

  const panel: React.CSSProperties = { padding: 14, overflowY: "auto", fontSize: 13, lineHeight: 1.55 };
  const h: React.CSSProperties = { fontSize: 13, color: "#9aa4bb", margin: "16px 0 8px", letterSpacing: 1 };
  const failedTasks = tasks.filter((t) => t.status === "failed");

  if (!project) {
    return (
      <main style={{ height: "100vh", display: "grid", placeItems: "center", padding: 24 }}>
        <div style={{ maxWidth: 560, textAlign: "center" }}>
          <h1 style={{ fontSize: 20 }}>无限画布短剧台</h1>
          {loading
            ? <p style={{ color: "#9aa4bb" }}>正在连接服务接口（GET /api/projects）…</p>
            : (
              <>
                <p style={{ color: "#e05252" }}>{apiError ?? "API 不可用，且没有离线缓存可显示。"}</p>
                <p style={{ color: "#9aa4bb" }}>请确认服务已启动（npm run dev / npm start），然后重新连接。不会用本地假数据冒充服务端项目。</p>
                <button className="primary" onClick={() => void load()}>重新连接</button>
              </>
            )}
        </div>
      </main>
    );
  }

  return (
    <main style={{ display: "flex", flexDirection: "column", height: "100vh" }}>
      {(apiError || offline) && (
        <div style={{
          padding: "8px 14px", fontSize: 13, display: "flex", gap: 10, alignItems: "center",
          background: offline ? "#3a2a12" : "#3a1616", color: offline ? "#e8c07a" : "#f0a3a3",
          borderBottom: "1px solid #262c3a",
        }}>
          <span style={{ flex: 1 }}>
            {offline
              ? `⚠ API 不可用：当前为 ${new Date(offlineCacheAt!).toLocaleString()} 的 localStorage 离线缓存（只读）。${apiError ?? ""}`
              : `⚠ ${apiError}`}
          </span>
          <button onClick={() => void load()}>重新连接</button>
          {!offline && <button onClick={() => setApiError(null)}>关闭</button>}
        </div>
      )}
      <div style={{ display: "grid", gridTemplateColumns: "300px 1fr 340px", flex: 1, minHeight: 0 }}>
        {/* 左栏：流程与确认门 */}
        <aside style={{ ...panel, borderRight: "1px solid #262c3a" }}>
          <h1 style={{ fontSize: 18, margin: "0 0 4px" }}>无限画布短剧台</h1>
          <div style={{ color: "#9aa4bb" }}>{project.title} · {project.meta.genre} · {project.meta.aspect}</div>
          <div style={{ marginTop: 8 }}>
            预算 ¥{project.meta.budget} · 已花 <b>¥{spent.toFixed(2)}</b>
            {ledger ? ` · 剩余 ¥${ledger.remaining.toFixed(2)}` : "（离线缓存估算）"}
          </div>
          {projects.length > 1 && (
            <select style={{ marginTop: 8 }} value={project.id} disabled={offline}
              onChange={(e) => void switchProject(e.target.value)}>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.title}（{p.id}）</option>)}
            </select>
          )}

          <div style={h}>流程（十阶段）</div>
          <ol style={{ margin: 0, paddingLeft: 18, color: "#c6ccdb" }}>
            <li>改编大纲五件套</li><li>角色设定</li><li>美术设定</li><li>剧本节拍流</li>
            <li>开场站位</li><li>分镜段切·节拍认领</li><li>视频生成</li><li>配音</li>
            <li>剪辑字幕</li><li>QC 导出</li>
          </ol>

          <div style={h}>确认门（人工只在此出手，服务端保存）</div>
          {project.confirmGates.map((g) => (
            <label key={g.id} style={{ display: "flex", gap: 8, alignItems: "center", margin: "6px 0" }}>
              <input type="checkbox" style={{ width: "auto" }} checked={g.approved} disabled={offline}
                onChange={(e) => void approveGate(g.id, e.target.checked)} />
              {g.label}{g.approved ? " ✓" : ""}
            </label>
          ))}

          <div style={h}>导入小说</div>
          <textarea rows={4} placeholder="粘贴小说原文（识别章节数，保存到服务端）" value={novelText}
            onChange={(e) => setNovelText(e.target.value)} />
          <button style={{ marginTop: 6 }} disabled={!!busy || offline} onClick={() => void importNovel()}>
            导入并登记到小说源节点
          </button>

          <div style={h}>供应商（BYOK，Key 只存服务端、响应不回显）</div>
          {providers.map((pr) => (
            <div key={pr.id} style={{ marginBottom: 10 }}>
              <div>
                {pr.name} <span style={{ color: "#9aa4bb" }}>{pr.channel}/{pr.group}</span>{" "}
                <span style={{ color: pr.id === "mock" || pr.hasKey ? "#3fb970" : "#e08a3c", fontSize: 11 }}>
                  {pr.id === "mock" ? "无需 Key" : pr.hasKey ? "Key 已配置" : "未配置 Key"}
                </span>
              </div>
              {pr.model && <div style={{ color: "#9aa4bb", fontSize: 11 }}>模型 {pr.model}</div>}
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

          <div style={h}>项目</div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <button disabled={offline} onClick={() => void exportFile("json")}>导出项目 JSON</button>
            <button disabled={offline} onClick={() => void exportFile("srt")}>导出字幕 SRT</button>
            <button disabled={!!busy || offline} onClick={() => void newDemoCopy()}>新建演示集副本</button>
          </div>
          <div style={{ marginTop: 8 }}>
            <label style={{ color: "#9aa4bb", fontSize: 12 }}>导入项目包 JSON（服务端导入）</label>
            <input type="file" accept="application/json,.json" disabled={offline}
              onChange={(e) => { const f = e.target.files?.[0]; if (f) void importFile(f); e.target.value = ""; }} />
          </div>
          <p style={{ color: "#9aa4bb" }}>{busy ? `${busy}中… ` : ""}{notice}</p>
        </aside>

        {/* 中栏：画布 */}
        <section style={{ position: "relative" }}>
          <div style={{ position: "absolute", zIndex: 5, top: 10, left: 10, display: "flex", gap: 6, flexWrap: "wrap", maxWidth: "96%" }}>
            <button disabled={!!busy || offline} onClick={() => void runQualityGates()}>跑质量门</button>
            <button disabled={!!busy || offline} onClick={() => void doQuote(false)}>出报价单</button>
            <button disabled={!!busy || offline} onClick={() => void doQuote(true)}>只重跑过期</button>
            <select style={{ width: "auto" }} value={genProviderId} disabled={offline}
              onChange={(e) => setGenProviderId(e.target.value)} title="生成供应商（真实供应商无 Key 会明确报错，不降档 Mock）">
              {providers.map((pr) => (
                <option key={pr.id} value={pr.id}>
                  {pr.name}{pr.id !== "mock" && !pr.hasKey ? "（无 Key）" : ""}
                </option>
              ))}
            </select>
            <button className="primary" disabled={!quote || !!busy || offline} onClick={() => void doGenerate()}>
              {busy === "生成" ? "生成中…" : quote ? `批准并生成 ¥${quote.total}` : "批准并生成"}
            </button>
            <select style={{ width: "auto" }} value={newNodeType} disabled={offline}
              onChange={(e) => setNewNodeType(e.target.value as NodeType)} title="新节点类型">
              {(Object.keys(NODE_TYPE_LABEL) as NodeType[]).map((t) => (
                <option key={t} value={t}>{NODE_TYPE_LABEL[t]}</option>
              ))}
            </select>
            <button disabled={!!busy || offline} onClick={() => void addNode()}>＋ 新增节点</button>
            {failedTasks.length > 0 && (
              <button disabled={!!busy || offline} onClick={() => void retryFailed()}>
                只续跑失败段（{failedTasks.length}）
              </button>
            )}
          </div>
          <ReactFlow
            nodes={rfNodes} edges={rfEdges} nodeTypes={nodeTypes}
            onNodesChange={onNodesChange} onConnect={(c) => void onConnect(c)}
            onNodeDragStop={(e, n) => void onNodeDragStop(e, n)}
            onNodeClick={(_, n) => { if (!n.id.startsWith("lane-")) { setSelectedId(n.id); setSelectedEdgeId(null); } }}
            onEdgeClick={(_, e) => { setSelectedEdgeId(e.id); setSelectedId(null); }}
            onPaneClick={() => { setSelectedId(null); setSelectedEdgeId(null); }}
            onNodesDelete={(ns) => void deleteNodes(ns.filter((n) => !n.id.startsWith("lane-")).map((n) => n.id))}
            onEdgesDelete={(es) => void deleteEdges(es.map((e) => e.id))}
            nodesDraggable={!offline} nodesConnectable={!offline} edgesReconnectable={false}
            selectionOnDrag panOnDrag={[1, 2]} minZoom={0.05} maxZoom={5} fitView
          >
            <Background gap={24} color="#232936" />
            <Controls />
            <MiniMap pannable zoomable nodeColor={(n) => STATUS_COLOR[(n.data as { node?: CanvasNode })?.node?.status ?? "idle"] ?? "#555"} />
          </ReactFlow>
        </section>

        {/* 右栏：检查器 / 报价 / 质量门 / 任务 / 账 */}
        <aside style={{ ...panel, borderLeft: "1px solid #262c3a" }}>
          <div style={{ ...h, marginTop: 0 }}>节点检查器</div>
          {selectedEdge && (
            <div style={{ marginBottom: 10 }}>
              <b>连线</b>：{project.nodes.find((n) => n.id === selectedEdge.source)?.title ?? selectedEdge.source}
              {" → "}{project.nodes.find((n) => n.id === selectedEdge.target)?.title ?? selectedEdge.target}
              （{REF_ROLE_LABEL[selectedEdge.role]}）
              <div style={{ marginTop: 6 }}>
                <button disabled={!!busy || offline} onClick={() => void deleteEdges([selectedEdge.id])}>删除这条连线</button>
              </div>
            </div>
          )}
          {selected ? (
            <div>
              <b>{selected.title}</b>（{NODE_TYPE_LABEL[selected.type]} · {selected.status}）
              {selected.staleReason && <div style={{ color: "#e08a3c" }}>{selected.staleReason}</div>}
              <pre style={{ whiteSpace: "pre-wrap", background: "#14171f", padding: 10, borderRadius: 8, fontSize: 12 }}>
                {JSON.stringify(selected.data, null, 2)}
              </pre>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                <button disabled={!!busy || offline} onClick={() => void generateSelectedNode()}>
                  用 {genProviderId} 生成本节点
                </button>
                {selected.type === "character" && (
                  <button disabled={!!busy || offline} onClick={() => void bumpAnchor()}>更新锚点版本（触发下游过期）</button>
                )}
                <button disabled={!!busy || offline} onClick={() => void deleteNodes([selected.id])}>删除节点</button>
              </div>
              {compiled.map((c) => (
                <div key={c.protocol}>
                  <div style={h}>{c.protocol} 编译提示词</div>
                  <pre style={{ whiteSpace: "pre-wrap", background: "#14171f", padding: 10, borderRadius: 8, fontSize: 12 }}>{c.prompt}</pre>
                </div>
              ))}
              <div style={h}>take 版本（不可变快照）</div>
              {selected.takes.length === 0 ? <div style={{ color: "#9aa4bb" }}>尚无 take</div> :
                selected.takes.map((t, i) => (
                  <div key={t.id} style={{ marginBottom: 6 }}>
                    v{i + 1} · {t.model} · ¥{t.cost.toFixed(2)}
                    {i === selected.activeTakeIndex
                      ? <span style={{ color: "#3fb970" }}> · 当前启用</span>
                      : <button style={{ marginLeft: 6, padding: "2px 8px" }} disabled={!!busy || offline}
                          onClick={() => void activateTake(t.id)}>设为当前</button>}
                    <br />
                    <span style={{ color: "#9aa4bb" }}>{t.output}</span>
                  </div>
                ))}
            </div>
          ) : !selectedEdge && <div style={{ color: "#9aa4bb" }}>点画布上的节点查看字段、take 与编译提示词；点连线可删除。框选多选、滚轮缩放、中键平移、Delete 删选中。</div>}

          {quote && (
            <>
              <div style={h}>报价单（批准前不花钱，服务端存单）</div>
              {quote.lines.map((l) => (
                <div key={l.nodeId} style={{ display: "flex", justifyContent: "space-between" }}>
                  <span>{l.title} · {l.spec}</span><span>¥{l.subtotal.toFixed(2)}</span>
                </div>
              ))}
              <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 700, marginTop: 6 }}>
                <span>合计 / 预算 ¥{quote.budget}</span><span>¥{quote.total.toFixed(2)}</span>
              </div>
            </>
          )}

          {gates.length > 0 && (
            <>
              <div style={h}>质量门结果</div>
              {gates.map((g, i) => (
                <div key={i} style={{ color: g.passed ? "#3fb970" : "#e05252", marginBottom: 4 }}>
                  {g.passed ? "✓" : "✗"} [{g.stage}] {g.message}
                </div>
              ))}
            </>
          )}

          <div style={h}>生成任务（服务端持久化，可断线恢复）</div>
          {tasks.length === 0 ? <div style={{ color: "#9aa4bb" }}>{offline ? "离线缓存不含任务状态" : "暂无任务"}</div> :
            [...tasks].reverse().slice(0, 10).map((t) => (
              <div key={t.id} style={{ marginBottom: 6 }}>
                <span style={{ color: t.status === "succeeded" ? "#3fb970" : t.status === "failed" ? "#e05252" : "#e0b34c" }}>
                  {TASK_STATUS_LABEL[t.status]}
                </span>{" "}
                {project.nodes.find((n) => n.id === t.nodeId)?.title ?? t.nodeId ?? t.kind}
                <span style={{ color: "#9aa4bb" }}> · {t.providerId} · 第 {t.attempts} 次</span>
                {t.error && <div style={{ color: "#e05252", fontSize: 12 }}>[{t.error.code}] {t.error.message}</div>}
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

          <div style={h}>用量账（逐笔，服务端账本）</div>
          {(ledger?.entries ?? project.ledger).length === 0 ? <div style={{ color: "#9aa4bb" }}>暂无扣费</div> :
            (ledger?.entries ?? project.ledger).map((l) => (
              <div key={l.id} style={{ display: "flex", justifyContent: "space-between" }}>
                <span>{l.note}</span><span>¥{l.amount.toFixed(2)}</span>
              </div>
            ))}
        </aside>
      </div>
    </main>
  );
}
