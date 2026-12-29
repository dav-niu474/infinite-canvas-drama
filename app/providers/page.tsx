"use client";
/**
 * 供应商配置中心页：模板建实例（渠道/分组/Key/用途/调用脚本五层）、
 * Key 服务端存不回显、连通性测试、模型清单、用途路由+备用切换、用量看板、提示词模板。
 */
import { useCallback, useEffect, useState } from "react";
import {
  api, type ProviderInstance, type ProviderTemplate, type Purpose,
  type AuthUser, type RoutingConfig, type UsageReport, type PromptTemplateInfo, type EngineInfo,
} from "@/lib/api-client";

const PURPOSE_LABEL: Record<Purpose, string> = {
  text: "文本 · 大纲/剧本", image: "生图 · 锚点三视图", video: "视频生成", voice: "配音 TTS",
};
const PURPOSES: Purpose[] = ["text", "image", "video", "voice"];

export default function ProvidersPage() {
  const [me, setMe] = useState<AuthUser | null>(null);
  const [templates, setTemplates] = useState<ProviderTemplate[]>([]);
  const [instances, setInstances] = useState<ProviderInstance[]>([]);
  const [routing, setRouting] = useState<RoutingConfig | null>(null);
  const [usage, setUsage] = useState<UsageReport | null>(null);
  const [prompts, setPrompts] = useState<PromptTemplateInfo[]>([]);
  const [engine, setEngine] = useState<EngineInfo | null>(null);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [form, setForm] = useState({ templateId: "openai-compat", name: "", group: "default", apiKey: "", baseUrl: "", model: "" });
  const [keyDrafts, setKeyDrafts] = useState<Record<string, string>>({});
  const [testResults, setTestResults] = useState<Record<string, string>>({});
  const [promptDraft, setPromptDraft] = useState<Record<string, string>>({});

  const refresh = useCallback(async () => {
    const [t, i, r, u, p, e] = await Promise.all([
      api.listProviderTemplates(), api.listProviderInstances(), api.getRouting(),
      api.getUsage(), api.listPromptTemplates(), api.getEngine(),
    ]);
    setTemplates(t); setInstances(i); setRouting(r); setUsage(u); setPrompts(p); setEngine(e);
  }, []);

  useEffect(() => {
    api.me().then((r) => {
      setMe(r.user);
      if (r.user && r.user.role !== "admin") setNotice("供应商配置仅管理员可操作，你的账号为普通用户。");
    }).catch(() => {});
    refresh().catch((err) => setNotice(`加载失败：${err instanceof Error ? err.message : err}`));
  }, [refresh]);

  const run = async (label: string, fn: () => Promise<string>) => {
    setBusy(label);
    try { setNotice(await fn()); await refresh(); }
    catch (err) { setNotice(`${label}失败：${err instanceof Error ? err.message : err}`); }
    finally { setBusy(null); }
  };

  const tpl = templates.find((t) => t.id === form.templateId);

  return (
    <div className="shell">
      <div className="topbar">
        <div className="brand">供应商<em>配置中心</em></div>
        <div className="sub">渠道 / 分组 / Key / 用途 / 调用脚本 · Key 只存服务端不回显</div>
        <div className="spacer" />
        <a href="/"><button>← 回画布</button></a>
        {me && (
          <div className="user-menu">
            <span className="who"><a href="/account" style={{ color: "inherit" }}><b>{me.username}</b></a>{me.role === "admin" ? " · 管理员" : ""}</span>
            <button className="ghost" onClick={() => void api.logout().then(() => { window.location.href = "/login"; })}>退出</button>
          </div>
        )}
      </div>
      <div className="home" style={{ maxWidth: 1200 }}>
        {notice && <p className="notice" style={{ marginBottom: 16 }}>{notice}</p>}

        <h2>① 从模板新建供应商实例</h2>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(200px,1fr))", gap: 10 }}>
          <select value={form.templateId} onChange={(e) => {
            const t = templates.find((x) => x.id === e.target.value);
            setForm({ ...form, templateId: e.target.value, baseUrl: t?.defaultBaseUrl ?? "", model: t?.models[0]?.id ?? "", name: t?.name ?? "" });
          }}>
            {templates.map((t) => <option key={t.id} value={t.id}>{t.name}（{t.purposes.join("/")}）</option>)}
          </select>
          <input placeholder="实例名（如 聚合A-主）" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <input placeholder="分组 group" value={form.group} onChange={(e) => setForm({ ...form, group: e.target.value })} />
          <input placeholder="API Key（服务端保存，不回显）" type="password" value={form.apiKey} onChange={(e) => setForm({ ...form, apiKey: e.target.value })} />
          <input placeholder="baseUrl" value={form.baseUrl} onChange={(e) => setForm({ ...form, baseUrl: e.target.value })} />
          <input placeholder="默认模型" value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} />
        </div>
        {tpl && (
          <p className="muted" style={{ fontSize: 12 }}>
            {tpl.keyHint}{tpl.keyUrl && <> · <a href={tpl.keyUrl} target="_blank" rel="noreferrer" className="gold">去拿 Key ↗</a></>}
            {tpl.note && <> · {tpl.note}</>} · 模型：{tpl.models.map((m) => `${m.id}${m.unitPrice !== undefined ? `（${m.unitPrice}${m.unit}）` : ""}`).join("、")}
          </p>
        )}
        <button className="primary" disabled={!!busy} onClick={() => void run("新建实例", async () => {
          const inst = await api.createProviderInstance({
            templateId: form.templateId, name: form.name || undefined, group: form.group,
            apiKey: form.apiKey || undefined, baseUrl: form.baseUrl || undefined, model: form.model || undefined,
          });
          setForm({ ...form, apiKey: "" });
          return `实例 ${inst.name} 已创建（Key ${inst.hasKey ? "已保存" : "未填"}）。下一步：测试连接，再到用途路由选中它。`;
        })}>新建实例</button>

        <h2 style={{ marginTop: 36 }}>② 已配置实例</h2>
        <div style={{ display: "grid", gap: 10 }}>
          {instances.map((inst) => (
            <div key={inst.id} style={{ border: "1px solid var(--line)", borderRadius: 12, padding: 14, background: "var(--panel)" }}>
              <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                <strong>{inst.name}</strong>
                <span className="tag plain">{inst.channel || inst.templateId}</span>
                <span className="tag plain">分组 {inst.group}</span>
                <span className="tag plain">{inst.purposes.join("/")}</span>
                <span className={inst.hasKey || inst.id === "mock" ? "ok" : "warn"} style={{ fontSize: 12 }}>
                  {inst.id === "mock" ? "Mock 无需 Key" : inst.hasKey ? "Key 已配置" : "未配置 Key"}
                </span>
                <span className="muted" style={{ fontSize: 12 }}>{inst.model} · 并发 {inst.concurrency}{inst.ratePerMinute ? ` · 限流 ${inst.ratePerMinute}/分` : ""} · 脚本 {inst.script}</span>
                <div className="spacer" />
                {inst.id !== "mock" && (
                  <>
                    <button disabled={!!busy} onClick={() => void run("测试连接", async () => {
                      const r = await api.testProviderInstance(inst.id);
                      setTestResults({ ...testResults, [inst.id]: `${r.ok ? "✓" : "✗"} ${r.message}（${r.latencyMs}ms）` });
                      return `测试 ${inst.name}：${r.message}`;
                    })}>测试连接</button>
                    <button disabled={!!busy} onClick={() => void run("拉取模型", async () => {
                      const r = await api.listInstanceModels(inst.id);
                      return `${inst.name} 模型清单 ${r.models.length} 个：${r.models.slice(0, 12).join("、")}`;
                    })}>模型清单</button>
                    <button disabled={!!busy} onClick={() => void run(inst.enabled ? "禁用" : "启用", async () => {
                      await api.updateProviderInstance(inst.id, { templateId: inst.templateId, enabled: !inst.enabled });
                      return `${inst.name} 已${inst.enabled ? "禁用" : "启用"}`;
                    })}>{inst.enabled ? "禁用" : "启用"}</button>
                    <button className="danger" disabled={!!busy} onClick={() => void run("删除实例", async () => {
                      await api.deleteProviderInstance(inst.id);
                      return `实例 ${inst.name} 已删除（含服务端 Key，路由引用已清理）`;
                    })}>删除</button>
                  </>
                )}
              </div>
              {inst.lastTest && <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>上次测试：{inst.lastTest.ok ? "✓" : "✗"} {inst.lastTest.message}</div>}
              {testResults[inst.id] && <div style={{ fontSize: 12, marginTop: 6 }}>{testResults[inst.id]}</div>}
              {inst.id !== "mock" && (
                <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
                  <input placeholder="更新 Key（留空保留现有）" type="password"
                    value={keyDrafts[inst.id] ?? ""} onChange={(e) => setKeyDrafts({ ...keyDrafts, [inst.id]: e.target.value })} />
                  <button disabled={!!busy || !keyDrafts[inst.id]} onClick={() => void run("保存 Key", async () => {
                    await api.updateProviderInstance(inst.id, { templateId: inst.templateId, apiKey: keyDrafts[inst.id] });
                    setKeyDrafts({ ...keyDrafts, [inst.id]: "" });
                    return `${inst.name} Key 已更新到服务端`;
                  })}>保存 Key</button>
                  <button disabled={!!busy} onClick={() => void run("清除 Key", async () => {
                    await api.updateProviderInstance(inst.id, { templateId: inst.templateId, clearKey: true });
                    return `${inst.name} Key 已清除`;
                  })}>清除 Key</button>
                </div>
              )}
            </div>
          ))}
        </div>

        <h2 style={{ marginTop: 36 }}>③ 用途路由（主 + 备用切换）</h2>
        <p className="muted" style={{ fontSize: 12 }}>默认全部 Mock。选中真实实例后生成即真实调用；备用切换只在策略允许时发生（审核/鉴权/缺 Key 永不切），切换会记录在用量与账本里，不静默降档。</p>
        {routing && PURPOSES.map((purpose) => {
          const route = routing[purpose];
          const candidates = instances.filter((i) => i.purposes.includes(purpose));
          return (
            <div key={purpose} style={{ display: "grid", gridTemplateColumns: "170px 1fr 1fr 190px", gap: 10, alignItems: "center", marginBottom: 10 }}>
              <strong>{PURPOSE_LABEL[purpose]}</strong>
              <select value={route.primaryInstanceId ?? ""} onChange={(e) => void run("保存路由", async () => {
                await api.setRouting({ [purpose]: { primaryInstanceId: e.target.value || null } });
                return `${PURPOSE_LABEL[purpose]} 主供应商已更新`;
              })}>
                <option value="">（未配置，执行报错）</option>
                {candidates.map((i) => <option key={i.id} value={i.id}>{i.name}{i.id !== "mock" && !i.hasKey ? "（无 Key）" : ""}</option>)}
              </select>
              <select value={route.fallbackInstanceIds[0] ?? ""} onChange={(e) => void run("保存路由", async () => {
                await api.setRouting({ [purpose]: { fallbackInstanceIds: e.target.value ? [e.target.value] : [] } });
                return `${PURPOSE_LABEL[purpose]} 备用供应商已更新`;
              })}>
                <option value="">无备用</option>
                {candidates.filter((i) => i.id !== route.primaryInstanceId).map((i) => <option key={i.id} value={i.id}>备用：{i.name}</option>)}
              </select>
              <select value={route.fallbackPolicy} onChange={(e) => void run("保存路由", async () => {
                await api.setRouting({ [purpose]: { fallbackPolicy: e.target.value as never } });
                return `${PURPOSE_LABEL[purpose]} 切换策略已更新`;
              })}>
                <option value="never">不自动切换</option>
                <option value="on_retryable">限流/5xx/超时才切</option>
                <option value="on_any_except_moderation_auth">除审核/鉴权外都切</option>
              </select>
            </div>
          );
        })}

        <h2 style={{ marginTop: 36 }}>④ 用量看板（预估 vs 实际）</h2>
        {usage && (
          <>
            <p className="notice">总调用 {usage.total.calls} 次（成功 {usage.total.succeeded} / 失败 {usage.total.failed}）· 预估 ¥{usage.total.costEstimate.toFixed(2)} · 实际 ¥{usage.total.costActual.toFixed(2)} · token 入 {usage.total.inputTokens} / 出 {usage.total.outputTokens}</p>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(280px,1fr))", gap: 14 }}>
              {([["按供应商", usage.byInstance], ["按模型", usage.byModel], ["按项目", usage.byProject], ["按用途", usage.byPurpose]] as const).map(([title, rows]) => (
                <div key={title}>
                  <strong>{title}</strong>
                  {rows.length === 0 && <div className="muted" style={{ fontSize: 12 }}>暂无用量</div>}
                  {rows.map((r) => (
                    <div key={r.key} className="muted" style={{ fontSize: 12, marginTop: 4 }}>
                      {r.key}：{r.calls} 次 · 预估 ¥{r.costEstimate.toFixed(2)} / 实际 ¥{r.costActual.toFixed(2)}
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </>
        )}

        <h2 style={{ marginTop: 36 }}>⑤ 执行引擎与阶段提示词</h2>
        {engine && (
          <p className="notice">
            全局并发 {engine.config.globalConcurrency} · 运行中 {engine.queue.running} · 等待 {engine.queue.waiting} ·
            默认超时 {Math.round(engine.config.defaultTimeoutMs / 1000)}s · 重试 {engine.config.defaultMaxRetries} 次
            <button style={{ marginLeft: 10 }} disabled={!!busy} onClick={() => void run("调整并发", async () => {
              await api.setEngine({ globalConcurrency: engine.config.globalConcurrency >= 8 ? 2 : engine.config.globalConcurrency * 2 });
              return "全局并发已调整";
            })}>切换并发</button>
          </p>
        )}
        {prompts.map((p) => (
          <details key={p.stage} style={{ marginBottom: 8 }}>
            <summary style={{ cursor: "pointer" }}>{p.label}（{p.stage}）{p.customized ? " · 已自定义" : ""}</summary>
            <textarea rows={6} style={{ marginTop: 8 }}
              value={promptDraft[p.stage] ?? p.template}
              onChange={(e) => setPromptDraft({ ...promptDraft, [p.stage]: e.target.value })} />
            <div style={{ display: "flex", gap: 8, marginTop: 6 }}>
              <button disabled={!!busy} onClick={() => void run("保存模板", async () => {
                await api.setPromptTemplate(p.stage, promptDraft[p.stage] ?? p.template);
                return `${p.label} 提示词模板已保存`;
              })}>保存模板</button>
              <button disabled={!!busy} onClick={() => void run("恢复默认", async () => {
                await api.setPromptTemplate(p.stage, null);
                setPromptDraft({ ...promptDraft, [p.stage]: "" });
                return `${p.label} 已恢复默认模板`;
              })}>恢复默认</button>
            </div>
          </details>
        ))}
        <p className="muted" style={{ fontSize: 12, marginTop: 20 }}>
          接入步骤与首跑核对清单见仓库 docs/接入真实模型.md。真实供应商未经 Key 实测前，模型名与单价以各家控制台为准。
        </p>
      </div>
    </div>
  );
}
