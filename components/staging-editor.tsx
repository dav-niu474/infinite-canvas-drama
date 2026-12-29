"use client";
import { useRef, useState } from "react";
import {
  FACING_LABEL, applyPlacementMove,
  type Facing, type Placement, type StagingData,
} from "@/lib/staging";
import { characterImage, sceneImage } from "@/lib/showcase";

const FACINGS = Object.keys(FACING_LABEL) as Facing[];

/**
 * 俯视平面站位编辑器：拖人物标记改坐标（上北下南、左西右东），
 * 落点自动吸附最近认图物件、走位句实时程序生成；坐/站、朝向、在不在场、
 * 群演可调。保存走 onSave（服务端重算走位句并标下游过期）。
 */
export function StagingEditor({ staging, onSave, onRecognize, busy }: {
  staging: StagingData;
  onSave: (data: StagingData) => Promise<void> | void;
  onRecognize?: () => Promise<void> | void;
  busy?: boolean;
}) {
  const [draft, setDraft] = useState<StagingData>(staging);
  const [dragging, setDragging] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const planeRef = useRef<HTMLDivElement>(null);

  // 外部 staging 变化（认图/刷新）且未在编辑时同步
  const [seenKey, setSeenKey] = useState("");
  const key = JSON.stringify([staging.recognized, staging.placements, staging.readFrom]);
  if (key !== seenKey && !dirty) {
    setSeenKey(key);
    setDraft(staging);
  }

  const update = (next: StagingData) => { setDraft(next); setDirty(true); };

  const moveTo = (who: string, clientX: number, clientY: number) => {
    const rect = planeRef.current?.getBoundingClientRect();
    if (!rect) return;
    const plan = {
      x: (clientX - rect.left) / rect.width,
      y: (clientY - rect.top) / rect.height,
    };
    update(applyPlacementMove(draft, who, plan));
  };

  const patchPlacement = (who: string, patch: Partial<Placement>) => {
    const placements = draft.placements.map((pl) => pl.who === who ? { ...pl, ...patch } : pl);
    const next = { ...draft, placements };
    update({
      ...next,
      blockingSentence: applyPlacementMove(next, who, placements.find((p) => p.who === who)!.plan).blockingSentence,
    });
  };

  return (
    <div style={{ marginTop: 14 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <span style={{ fontSize: 12, letterSpacing: 2, color: "var(--muted)" }}>
          开场站位 · 俯视平面（上北下南）
        </span>
        <span className="tag plain">
          {draft.readFrom === "image" ? "认图：场景图实认" : "认图：尚未实认（配置多模态模型并生成场景图后重新认图）"}
        </span>
        <span className="spacer" />
        {onRecognize && (
          <button disabled={busy} onClick={() => void onRecognize()}>重新认图</button>
        )}
        <button className="primary" disabled={busy || !dirty}
          onClick={async () => { await onSave(draft); setDirty(false); }}>
          保存站位
        </button>
      </div>

      <div
        ref={planeRef}
        style={{
          position: "relative", marginTop: 10, aspectRatio: "16 / 10", borderRadius: 12,
          border: "1px solid var(--line)", overflow: "hidden", touchAction: "none",
          background:
            "linear-gradient(rgba(216,178,94,.07) 1px, transparent 1px)," +
            "linear-gradient(90deg, rgba(216,178,94,.07) 1px, transparent 1px)," +
            "linear-gradient(rgba(10,11,16,.52), rgba(10,11,16,.52))," +
            `url(${sceneImage(draft.recognized.map((r) => r.name).join(" "))}) center 42% / cover`,
          backgroundSize: "10% 10%, 10% 10%, cover, cover",
        }}
        onPointerMove={(e) => { if (dragging) moveTo(dragging, e.clientX, e.clientY); }}
        onPointerUp={() => setDragging(null)}
        onPointerLeave={() => setDragging(null)}
      >
        <span className="faint" style={{ position: "absolute", top: 6, left: "50%", fontSize: 11 }}>北</span>
        <span className="faint" style={{ position: "absolute", bottom: 6, left: "50%", fontSize: 11 }}>南</span>
        <span className="faint" style={{ position: "absolute", left: 8, top: "50%", fontSize: 11 }}>西</span>
        <span className="faint" style={{ position: "absolute", right: 8, top: "50%", fontSize: 11 }}>东</span>
        {draft.recognized.map((item) => (
          <div key={item.name} title={`${item.name}${item.sittable ? "（可坐）" : ""}`}
            style={{
              position: "absolute", left: `${item.plan.x * 100}%`, top: `${item.plan.y * 100}%`,
              transform: "translate(-50%,-50%)", padding: "3px 8px", borderRadius: 8,
              border: "1px dashed var(--gold-dim)", color: "var(--muted)", fontSize: 11,
              background: "rgba(20,22,28,.75)", whiteSpace: "nowrap", pointerEvents: "none",
            }}>
            {item.name}
          </div>
        ))}
        {draft.placements.filter((pl) => pl.present).map((pl) => (
          <div key={pl.who}
            onPointerDown={(e) => { setDragging(pl.who); moveTo(pl.who, e.clientX, e.clientY); }}
            style={{
              position: "absolute", left: `${pl.plan.x * 100}%`, top: `${pl.plan.y * 100}%`,
              transform: "translate(-50%,-50%)", cursor: "grab", userSelect: "none",
              display: "flex", flexDirection: "column", alignItems: "center", gap: 2, zIndex: 2,
            }}>
            <span className="avatar" style={{
              width: 38, height: 38,
              boxShadow: dragging === pl.who ? "0 0 0 4px rgba(216,178,94,.45)" : "0 4px 12px rgba(0,0,0,.55)",
            }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={characterImage(pl.who)} alt={`${pl.who}头像`} draggable={false} />
            </span>
            <span style={{
              fontSize: 11, padding: "0 6px", borderRadius: 10,
              background: "rgba(20,22,28,.85)", whiteSpace: "nowrap",
            }}>
              {pl.who}{pl.pose === "sitting" ? " · 坐" : ""}
            </span>
          </div>
        ))}
      </div>

      <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 6 }}>
        {draft.placements.map((pl) => (
          <div key={pl.who} style={{
            display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap",
            fontSize: 12.5, border: "1px solid var(--line-soft)", borderRadius: 10, padding: "6px 10px",
          }}>
            <strong>{pl.who}</strong>
            <label style={{ display: "flex", gap: 4, alignItems: "center", color: "var(--muted)" }}>
              <input type="checkbox" style={{ width: "auto" }} checked={pl.present}
                onChange={(e) => patchPlacement(pl.who, { present: e.target.checked })} />
              开场在场
            </label>
            {pl.present ? (
              <>
                <span className="muted">{pl.item ? `靠${pl.item}` : "场景空地"}</span>
                <select style={{ width: "auto" }} value={pl.pose}
                  onChange={(e) => patchPlacement(pl.who, { pose: e.target.value as Placement["pose"] })}>
                  <option value="standing">站立</option>
                  <option value="sitting">坐着</option>
                </select>
                <select style={{ width: "auto" }} value={pl.facing}
                  onChange={(e) => patchPlacement(pl.who, { facing: e.target.value as Facing })}>
                  {FACINGS.map((f) => <option key={f} value={f}>{FACING_LABEL[f]}</option>)}
                </select>
              </>
            ) : (
              <select style={{ width: "auto" }} value={pl.enterFrom ?? "east"}
                onChange={(e) => patchPlacement(pl.who, { enterFrom: e.target.value as Facing })}>
                {FACINGS.map((f) => (
                  <option key={f} value={f}>后从{FACING_LABEL[f].replace("朝", "")}侧进场</option>
                ))}
              </select>
            )}
          </div>
        ))}
        <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5 }}>
          <span className="muted">群演</span>
          <input type="number" min={0} step={1} style={{ width: 72 }}
            value={draft.extras?.count ?? 0}
            onChange={(e) => {
              const count = Math.max(0, Math.floor(Number(e.target.value) || 0));
              const next = { ...draft, extras: { count, where: draft.extras?.where ?? "" } };
              update({ ...next, blockingSentence: applyPlacementMove(next, draft.placements[0]?.who ?? "", draft.placements[0]?.plan ?? { x: .5, y: .5 }).blockingSentence });
            }} />
          <input placeholder="群演位置（人数>0 必填）" style={{ flex: 1 }}
            value={draft.extras?.where ?? ""}
            onChange={(e) => {
              const next = { ...draft, extras: { count: draft.extras?.count ?? 0, where: e.target.value } };
              update({ ...next, blockingSentence: applyPlacementMove(next, draft.placements[0]?.who ?? "", draft.placements[0]?.plan ?? { x: .5, y: .5 }).blockingSentence });
            }} />
        </div>
      </div>

      <div style={{
        marginTop: 10, padding: "8px 12px", borderLeft: "2px solid var(--gold-dim)",
        background: "rgba(216,178,94,.06)", fontSize: 13, lineHeight: 1.7,
      }}>
        <span className="faint" style={{ fontSize: 11, letterSpacing: 1 }}>走位句（程序生成）</span>
        <div>{draft.blockingSentence}</div>
        {dirty && <div className="warn" style={{ fontSize: 12 }}>未保存：保存后下游分镜标过期需复核</div>}
      </div>
    </div>
  );
}
