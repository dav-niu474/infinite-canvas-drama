"use client";
import { useState } from "react";
import {
  SOURCE_KIND_LABEL, filterSourceTags, sourceTagStats,
  type LocatedSourceTag, type SourceKind, type SourceTag,
} from "@/lib/source-tags";

const KIND_COLOR: Record<SourceKind, string> = {
  stated: "var(--ok)", inferred: "var(--warn)", default: "var(--muted)",
};

/** 来源徽标：原文写明 / 合理推断 / 系统默认 */
export function SourceBadge({ kind }: { kind: SourceKind }) {
  return (
    <span style={{
      display: "inline-block", padding: "0 7px", borderRadius: 20, fontSize: 11,
      border: `1px solid ${KIND_COLOR[kind]}`, color: KIND_COLOR[kind], letterSpacing: 1,
      whiteSpace: "nowrap",
    }}>
      {SOURCE_KIND_LABEL[kind]}
    </span>
  );
}

/**
 * 来源标注列表（企划案/检查器共用）：筛选只看推断项，点击展开原文证据。
 * tags 可为单节点标注或全项目 LocatedSourceTag。
 */
export function SourceTagList({ tags, title = "来源标注" }: {
  tags: (SourceTag | LocatedSourceTag)[];
  title?: string;
}) {
  const [filter, setFilter] = useState<SourceKind | "all">("all");
  const [open, setOpen] = useState<string | null>(null);
  if (!tags.length) return null;
  const stats = sourceTagStats(tags);
  const shown = filterSourceTags(tags, filter);
  const filters: { id: SourceKind | "all"; label: string }[] = [
    { id: "all", label: `全部 ${tags.length}` },
    { id: "stated", label: `原文写明 ${stats.stated}` },
    { id: "inferred", label: `只看推断 ${stats.inferred}` },
    { id: "default", label: `系统默认 ${stats.default}` },
  ];
  return (
    <div style={{ marginTop: 14 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <span style={{ fontSize: 12, letterSpacing: 2, color: "var(--muted)" }}>{title}</span>
        <span className="spacer" />
        {filters.map((f) => (
          <button key={f.id} className={filter === f.id ? "primary" : "ghost"}
            style={{ padding: "2px 10px", fontSize: 12 }}
            onClick={() => setFilter(f.id)}>
            {f.label}
          </button>
        ))}
      </div>
      <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 6 }}>
        {shown.map((t, i) => {
          const key = `${"nodeId" in t ? t.nodeId : ""}-${t.field}-${i}`;
          const expanded = open === key;
          return (
            <div key={key} style={{
              border: "1px solid var(--line-soft)", borderRadius: 10, padding: "8px 10px",
              background: "var(--panel2)",
            }}>
              <button className="ghost" style={{
                width: "100%", textAlign: "left", padding: 0, display: "flex",
                alignItems: "center", gap: 8,
              }} onClick={() => setOpen(expanded ? null : key)}>
                <SourceBadge kind={t.kind} />
                <span style={{ fontSize: 13 }}>{t.label}</span>
                {"nodeTitle" in t && t.nodeTitle !== t.label.split(" · ")[0]
                  ? <span className="faint" style={{ fontSize: 11 }}>{t.nodeTitle}</span> : null}
                <span className="spacer" />
                <span className="faint" style={{ fontSize: 11 }}>{expanded ? "收起" : "看证据"}</span>
              </button>
              {expanded && (
                <div style={{ marginTop: 8, fontSize: 12.5, lineHeight: 1.7, color: "var(--muted)" }}>
                  {t.value ? <div>当前值：{t.value}</div> : null}
                  <div style={{
                    marginTop: 4, padding: "6px 10px", borderLeft: "2px solid var(--gold-dim)",
                    background: "rgba(216,178,94,.06)",
                  }}>
                    {t.kind === "stated" ? "原文证据：" : t.kind === "inferred" ? "推断依据：" : "默认来源："}
                    {t.evidence || "（未附证据，质量门 C06 会拦）"}
                  </div>
                </div>
              )}
            </div>
          );
        })}
        {!shown.length && <div className="notice">该筛选下无标注。</div>}
      </div>
    </div>
  );
}
