"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ReactFlow, Background, Controls, MiniMap, Handle, Position,
  applyNodeChanges, type Node, type Edge, type NodeChange, type Connection,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { demoProject } from "@/lib/demo";
import { runGates } from "@/lib/gates";
import { compileSegment, buildSrt } from "@/lib/compiler";
import { buildQuote, executeQuote, markDownstreamStale, totalSpent } from "@/lib/project";
import {
  LANES, NODE_TYPE_LABEL, REF_ROLE_LABEL, uid,
  type CanvasNode, type GateResult, type Project, type Quote, type RefRole,
} from "@/lib/types";

const LS_KEY = "infinite-canvas-drama-project-v1";
const STATUS_COLOR: Record<string, string> = {
  idle: "#8a93a6", waiting: "#8a93a6", queued: "#e0b34c", running: "#4f6df5",
  completed: "#3fb970", error: "#e05252", stale: "#e08a3c",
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

export default function Page() {
  const [project, setProject] = useState<Project>(() => demoProject());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [gates, setGates] = useState<GateResult[]>([]);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [busy, setBusy] = useState(false);
  const [novelText, setNovelText] = useState("");
  const [notice, setNotice] = useState("演示集已载入：先过质量门 → 出报价单 → 批准生成（Mock）→ 成片复核。");

  useEffect(() => {
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (raw) setProject(JSON.parse(raw) as Project);
    } catch { /* 忽略损坏的本地存档 */ }
  }, []);
  useEffect(() => { try { localStorage.setItem(LS_KEY, JSON.stringify(project)); } catch { /* 配额不足时静默 */ } }, [project]);

  const selected = project.nodes.find((n) => n.id === selectedId) ?? null;
  const spent = totalSpent(project);

  const rfNodes: Node[] = useMemo(() => [
    ...LANES.map((l) => ({
      id: `lane-${l.id}`, type: "default", position: { x: -190, y: l.y + 30 },
      data: { label: l.label }, draggable: false, selectable: false,
      style: { background: "transparent", border: "none", color: "#5f6b84", fontWeight: 700, width: 160 },
    })),
    ...project.nodes.map((n) => ({
      id: n.id, type: "drama", position: n.position, data: { node: n },
      selected: n.id === selectedId,
    })),
  ], [project, selectedId]);

  const rfEdges: Edge[] = useMemo(() => project.edges.map((e) => ({
    id: e.id, source: e.source, target: e.target,
    label: REF_ROLE_LABEL[e.role], animated: e.role === "beat-claim",
    style: { stroke: e.role === "beat-claim" ? "#4f6df5" : "#4a5266" },
    labelStyle: { fill: "#9aa4bb", fontSize: 10 },
  })), [project]);

  const onNodesChange = useCallback((changes: NodeChange[]) => {
    setProject((p) => {
      const moved = applyNodeChanges(changes, p.nodes.map((n) => ({ id: n.id, position: n.position, data: {} })));
      const pos = new Map(moved.map((m) => [m.id, m.position]));
      return { ...p, nodes: p.nodes.map((n) => pos.has(n.id) ? { ...n, position: pos.get(n.id)! } : n) };
    });
  }, []);

  const onConnect = useCallback((c: Connection) => {
    if (!c.source || !c.target) return;
    const role: RefRole = "upstream";
    setProject((p) => p.edges.some((e) => e.source === c.source && e.target === c.target)
      ? p
      : { ...p, edges: [...p.edges, { id: uid("e"), source: c.source!, target: c.target!, role }] });
    setNotice("已连线（上游素材）。类型化引用角色可在检查器中核对。");
  }, []);

  const approveGate = (id: string) =>
    setProject((p) => ({ ...p, confirmGates: p.confirmGates.map((g) =>
      g.id === id ? { ...g, approved: !g.approved, approvedAt: new Date().toISOString() } : g) }));

  const doQuote = (onlyStale = false) => {
    const q = buildQuote(project, onlyStale);
    setQuote(q);
    setNotice(q.lines.length ? `报价单已出：${q.lines.length} 项合计 ¥${q.total}（预算 ¥${q.budget}），批准后才生成。` : "没有待生成节点。");
  };

  const doGenerate = async () => {
    if (!quote) return;
    setBusy(true);
    try {
      const next = await executeQuote(project, quote, "mock");
      setProject(next); setQuote(null);
      setNotice(`生成完成（Mock），本批实扣 ¥${quote.total}，累计 ¥${totalSpent(next)}。重复批准同一报价不会二次扣费。`);
    } catch (err) { setNotice(String(err)); } finally { setBusy(false); }
  };

  const bumpAnchor = () => {
    if (!selected) return;
    const v = Number(selected.data.anchorVersion ?? 1) + 1;
    const updated: Project = { ...project, nodes: project.nodes.map((n) =>
      n.id === selected.id ? { ...n, data: { ...n.data, anchorVersion: v, anchor: `正面全身锚点图 v${v}` } } : n) };
    setProject(markDownstreamStale(updated, selected.id, `${selected.title} 锚点 v${v - 1}→v${v}，本节点引用旧版`));
    setNotice(`锚点已更新到 v${v}，下游已标过期。用「只重跑过期」报价，报价只算受影响批。`);
  };

  const importNovel = () => {
    if (!novelText.trim()) return;
    const chapters = (novelText.match(/第[0-9一二三四五六七八九十百千]+章/g) ?? []).length;
    setProject((p) => ({
      ...p, novel: { text: novelText, chapters },
      nodes: p.nodes.map((n) => n.type === "source"
        ? { ...n, title: `导入小说（${novelText.length} 字 / 约 ${chapters} 章）`, data: { chapters, chars: novelText.length } } : n),
    }));
    setNotice(`小说已导入：${novelText.length} 字、识别约 ${chapters} 章。下一步走大纲五件套与骨架拍板门（MVP 演示集结构复用）。`);
  };

  const compiled = selected?.type === "segment"
    ? [compileSegment(project, selected, "seedance"), compileSegment(project, selected, "minimax-h3")] : [];

  const panel: React.CSSProperties = { padding: 14, overflowY: "auto", fontSize: 13, lineHeight: 1.55 };
  const h: React.CSSProperties = { fontSize: 13, color: "#9aa4bb", margin: "16px 0 8px", letterSpacing: 1 };

  return (
    <main style={{ display: "grid", gridTemplateColumns: "300px 1fr 340px", height: "100vh" }}>
      {/* 左栏：流程与确认门 */}
      <aside style={{ ...panel, borderRight: "1px solid #262c3a" }}>
        <h1 style={{ fontSize: 18, margin: "0 0 4px" }}>无限画布短剧台</h1>
        <div style={{ color: "#9aa4bb" }}>{project.title} · {project.meta.genre} · {project.meta.aspect}</div>
        <div style={{ marginTop: 8 }}>预算 ¥{project.meta.budget} · 已花 <b>¥{spent.toFixed(2)}</b></div>

        <div style={h}>流程（十阶段）</div>
        <ol style={{ margin: 0, paddingLeft: 18, color: "#c6ccdb" }}>
          <li>改编大纲五件套</li><li>角色设定</li><li>美术设定</li><li>剧本节拍流</li>
          <li>开场站位</li><li>分镜段切·节拍认领</li><li>视频生成</li><li>配音</li>
          <li>剪辑字幕</li><li>QC 导出</li>
        </ol>

        <div style={h}>确认门（人工只在此出手）</div>
        {project.confirmGates.map((g) => (
          <label key={g.id} style={{ display: "flex", gap: 8, alignItems: "center", margin: "6px 0" }}>
            <input type="checkbox" style={{ width: "auto" }} checked={g.approved} onChange={() => approveGate(g.id)} />
            {g.label}{g.approved ? " ✓" : ""}
          </label>
        ))}

        <div style={h}>导入小说</div>
        <textarea rows={4} placeholder="粘贴小说原文（识别章节数，本地保存）" value={novelText} onChange={(e) => setNovelText(e.target.value)} />
        <button style={{ marginTop: 6 }} onClick={importNovel}>导入并登记到小说源节点</button>

        <div style={h}>供应商（BYOK，Key 只存本地）</div>
        {project.providers.map((pr) => (
          <div key={pr.id} style={{ marginBottom: 8 }}>
            <div>{pr.name} <span style={{ color: "#9aa4bb" }}>{pr.channel}/{pr.group}</span></div>
            {pr.id !== "mock" && (
              <input type="password" placeholder="API Key（留空则不可用，不静默降档）" value={pr.apiKey}
                onChange={(e) => setProject((p) => ({ ...p, providers: p.providers.map((x) =>
                  x.id === pr.id ? { ...x, apiKey: e.target.value, enabled: !!e.target.value } : x) }))} />
            )}
          </div>
        ))}

        <div style={h}>项目</div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <button onClick={() => download("project.json", JSON.stringify(project, null, 2))}>导出项目 JSON</button>
          <button onClick={() => download("subtitles.srt", buildSrt(project), "text/plain")}>导出字幕 SRT</button>
          <button onClick={() => { localStorage.removeItem(LS_KEY); setProject(demoProject()); setQuote(null); setGates([]); }}>重置演示集</button>
        </div>
        <p style={{ color: "#9aa4bb" }}>{notice}</p>
      </aside>

      {/* 中栏：画布 */}
      <section style={{ position: "relative" }}>
        <div style={{ position: "absolute", zIndex: 5, top: 10, left: 10, display: "flex", gap: 6, flexWrap: "wrap" }}>
          <button onClick={() => { const r = runGates(project); setGates(r); setNotice(`质量门 ${r.filter((x) => x.passed).length}/${r.length} 通过。`); }}>跑质量门</button>
          <button onClick={() => doQuote(false)}>出报价单</button>
          <button onClick={() => doQuote(true)}>只重跑过期</button>
          <button className="primary" disabled={!quote || busy} onClick={doGenerate}>
            {busy ? "生成中…" : quote ? `批准并生成 ¥${quote.total}` : "批准并生成"}
          </button>
        </div>
        <ReactFlow
          nodes={rfNodes} edges={rfEdges} nodeTypes={nodeTypes}
          onNodesChange={onNodesChange} onConnect={onConnect}
          onNodeClick={(_, n) => setSelectedId(n.id)}
          selectionOnDrag panOnDrag={[1, 2]} minZoom={0.05} maxZoom={5} fitView
        >
          <Background gap={24} color="#232936" />
          <Controls />
          <MiniMap pannable zoomable nodeColor={(n) => STATUS_COLOR[(n.data as { node?: CanvasNode })?.node?.status ?? "idle"] ?? "#555"} />
        </ReactFlow>
      </section>

      {/* 右栏：检查器 / 报价 / 质量门 / 账 */}
      <aside style={{ ...panel, borderLeft: "1px solid #262c3a" }}>
        <div style={{ ...h, marginTop: 0 }}>节点检查器</div>
        {selected ? (
          <div>
            <b>{selected.title}</b>（{NODE_TYPE_LABEL[selected.type]} · {selected.status}）
            {selected.staleReason && <div style={{ color: "#e08a3c" }}>{selected.staleReason}</div>}
            <pre style={{ whiteSpace: "pre-wrap", background: "#14171f", padding: 10, borderRadius: 8, fontSize: 12 }}>
              {JSON.stringify(selected.data, null, 2)}
            </pre>
            {selected.type === "character" && <button onClick={bumpAnchor}>更新锚点版本（触发下游过期）</button>}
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
                  v{i + 1} · {t.model} · ¥{t.cost.toFixed(2)}<br />
                  <span style={{ color: "#9aa4bb" }}>{t.output}</span>
                </div>
              ))}
          </div>
        ) : <div style={{ color: "#9aa4bb" }}>点画布上的节点查看字段、take 与编译提示词。框选多选、滚轮缩放、中键平移。</div>}

        {quote && (
          <>
            <div style={h}>报价单（批准前不花钱）</div>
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

        <div style={h}>用量账（逐笔）</div>
        {project.ledger.length === 0 ? <div style={{ color: "#9aa4bb" }}>暂无扣费</div> :
          project.ledger.map((l) => (
            <div key={l.id} style={{ display: "flex", justifyContent: "space-between" }}>
              <span>{l.note}</span><span>¥{l.amount.toFixed(2)}</span>
            </div>
          ))}
      </aside>
    </main>
  );
}
