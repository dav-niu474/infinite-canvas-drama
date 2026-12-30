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
  const onlyInferred = filter === "inferred";
  return (
    <div style={{ marginTop: 18 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <span style={{ fontSize: 11, letterSpacing: 3, color: "var(--gold-bright)", fontWeight: 700 }}>SOURCE</span>
        <span style={{ fontSize: 12.5, letterSpacing: 2, color: "var(--muted)" }}>
          {title} · 原文 / 推断 / 默认
        </span>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 10 }}>
        <span style={{ fontSize: 12.5, color: "var(--muted)" }}>
          原文 {stats.stated} · 推断 {stats.inferred} · 默认 {stats.default}　点条目看证据
        </span>
        <span className="spacer" />
        <button className={onlyInferred ? "primary" : "ghost"}
          style={{ padding: "3px 13px", fontSize: 12, borderRadius: 20 }}
          onClick={() => setFilter(onlyInferred ? "all" : "inferred")}>
          只看推断项
        </button>
      </div>
      <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 6 }}>
        {shown.map((t, i) => {
          const key = `${"nodeId" in t ? t.nodeId : ""}-${t.field}-${i}`;
          const expanded = open === key;
          return (
            <div key={key} style={{
              border: "1px solid var(--line-soft)", borderRadius: 10, padding: "9px 12px",
              background: "var(--panel2)",
            }}>
              <button className="ghost" style={{
                width: "100%", textAlign: "left", padding: 0, display: "flex",
                alignItems: "center", gap: 9,
              }} onClick={() => setOpen(expanded ? null : key)}>
                <SourceBadge kind={t.kind} />
                <span style={{ fontSize: 13, fontWeight: 600, flex: "none" }}>{t.label}</span>
                {t.value ? (
                  <span style={{ fontSize: 12.5, color: "var(--muted)", overflow: "hidden",
                    textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{t.value}</span>
                ) : null}
                {"nodeTitle" in t && t.nodeTitle !== t.label.split(" · ")[0]
                  ? <span className="faint" style={{ fontSize: 11, flex: "none" }}>{t.nodeTitle}</span> : null}
                <span className="spacer" />
                <span className="faint" style={{ fontSize: 11, flex: "none" }}>{expanded ? "⌃" : "⌄"}</span>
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
