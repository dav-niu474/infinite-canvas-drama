"use client";
/**
 * 供应商配置中心：一个供应商配置一次（选供应商 → 填 baseURL+Key → 测试连通 →
 * 拉模型归类勾选 → 每用途设默认模型），用途路由选「供应商 + 模型」。
 * Key 只存服务端不回显；测试连通真实请求 /models，显示成败/耗时/模型数/失败原因。
 */
import { useCallback, useEffect, useState } from "react";
import {
  api, type ProviderInstance, type ProviderModel, type ProviderTemplate, type Purpose,
  type AuthUser, type RoutingConfig, type TestResult, type UsageReport, type PromptTemplateInfo, type EngineInfo,
} from "@/lib/api-client";
import { Brand } from "@/components/brand";

const PURPOSE_LABEL: Record<Purpose, string> = {
  text: "文本 · 大纲/剧本", image: "生图 · 锚点三视图", video: "视频生成", voice: "配音 TTS",
};
const PURPOSE_SHORT: Record<Purpose, string> = { text: "文本", image: "生图", video: "视频", voice: "配音" };
const PURPOSES: Purpose[] = ["text", "image", "video", "voice"];

function monogram(name: string): string {
  const clean = name.replace(/[（(].*$/, "").trim();
  const latin = clean.match(/[A-Za-z]+/g);
  if (latin && latin.join("").length >= 2 && !/[\u4e00-\u9fff]/.test(clean.slice(0, 2))) {
    return latin.map((w) => w[0]).join("").slice(0, 2).toUpperCase();
  }
  return clean.slice(0, 2) || "供";
}

const testLine = (r: TestResult) =>
  `${r.ok ? "✓ 成功" : "✗ 失败"} · ${r.latencyMs}ms${r.modelCount !== undefined ? ` · 可用模型 ${r.modelCount} 个` : ""} · ${r.message}`;

/** 模型下拉多选：只展示填 Key 后真实 /models 拉回的列表，未拉取为空 */
function ModelChecklist({ models, defaultModels, onChange }: {
  models: ProviderModel[];
  defaultModels: Partial<Record<Purpose, string>>;
  onChange: (models: ProviderModel[], defaults: Partial<Record<Purpose, string>>) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const enabled = models.filter((m) => m.enabled);
  const shown = models.filter((m) => m.id.toLowerCase().includes(query.trim().toLowerCase()));
  const apply = (next: ProviderModel[]) => {
    const defaults = { ...defaultModels };
    for (const p of PURPOSES) {
      if (!next.some((m) => m.enabled && m.purposes.includes(p) && m.id === defaults[p])) {
        const first = next.find((m) => m.enabled && m.purposes.includes(p));
        if (first) defaults[p] = first.id; else delete defaults[p];
      }
    }
    onChange(next, defaults);
  };
  const toggle = (id: string, on: boolean) =>
    apply(models.map((m) => (m.id === id ? { ...m, enabled: on } : m)));
  return (
    <div className="prov-model-picker">
      <div className="prov-model-picker-head">
        <span>模型</span>
        <span className="muted">{models.length ? `已拉取 ${models.length} 个 · 已选 ${enabled.length} 个` : "尚未拉取"}</span>
      </div>
      <div className="prov-model-dropdown">
        <button type="button" className="prov-model-trigger" disabled={!models.length}
          aria-expanded={open} onClick={() => setOpen(!open)}>
          <span>{!models.length
            ? "暂无模型 · 先填 Key 点「测试连通 / 拉取模型」"
            : enabled.length ? enabled.map((m) => m.id).join("、") : "请选择要启用的模型"}</span>
          <span aria-hidden>▾</span>
        </button>
        {open && models.length > 0 && (
          <div className="prov-model-menu">
            <div className="prov-model-menu-tools">
              <input placeholder="搜索模型" value={query} onChange={(e) => setQuery(e.target.value)} />
              <button type="button" className="ghost" onClick={() => apply(models.map((m) => ({ ...m, enabled: true })))}>全选</button>
              <button type="button" className="ghost" onClick={() => apply(models.map((m) => ({ ...m, enabled: false })))}>清空</button>
              <button type="button" className="ghost" onClick={() => setOpen(false)}>完成</button>
            </div>
            <div className="prov-model-options">
              {shown.map((m) => (
                <label key={m.id} className={`prov-model-option${m.enabled ? " on" : ""}`}>
                  <input type="checkbox" checked={m.enabled} onChange={(e) => toggle(m.id, e.target.checked)} />
                  <span className="prov-model-id">{m.id}</span>
                  <span className="prov-model-purposes">
                    {m.purposes.map((p) => PURPOSE_SHORT[p]).join(" / ")}
                    {m.unitPrice !== undefined ? ` · ${m.unitPrice}${m.unit ?? ""}` : ""}
                  </span>
                </label>
              ))}
              {!shown.length && <p className="muted prov-model-none">没有匹配的模型</p>}
            </div>
          </div>
        )}
      </div>
      {PURPOSES.some((p) => enabled.some((m) => m.purposes.includes(p))) && (
        <div className="prov-model-defaults">
          {PURPOSES.map((purpose) => {
            const options = enabled.filter((m) => m.purposes.includes(purpose));
            if (!options.length) return null;
            return (
              <label key={purpose} className="prov-field">
                <span>{PURPOSE_SHORT[purpose]}默认模型</span>
                <select value={defaultModels[purpose] ?? options[0].id}
                  onChange={(e) => onChange(models, { ...defaultModels, [purpose]: e.target.value })}>
                  {options.map((m) => <option key={m.id} value={m.id}>{m.id}</option>)}
                </select>
              </label>
            );
          })}
        </div>
      )}
    </div>
  );
}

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
  const [form, setForm] = useState({ templateId: "sensenova", name: "", group: "default", apiKey: "", baseUrl: "" });
  const [draftModels, setDraftModels] = useState<ProviderModel[]>([]);
  const [draftDefaults, setDraftDefaults] = useState<Partial<Record<Purpose, string>>>({});
  const [draftTest, setDraftTest] = useState<TestResult | null>(null);
  const [keyDrafts, setKeyDrafts] = useState<Record<string, string>>({});
  const [testResults, setTestResults] = useState<Record<string, TestResult>>({});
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
  const readyCount = instances.filter((i) => i.enabled && i.hasKey).length;
  const enabledModelCount = instances.reduce((s, i) => s + i.models.filter((m) => m.enabled).length, 0);

  const pickTemplate = (templateId: string) => {
    const t = templates.find((x) => x.id === templateId);
    setForm({ ...form, templateId, baseUrl: t?.defaultBaseUrl ?? "", name: t?.name ?? "" });
    setDraftModels([]);
    setDraftDefaults({});
    setDraftTest(null);
  };
  useEffect(() => { if (templates.length && !form.baseUrl) pickTemplate(form.templateId); }, [templates]); // eslint-disable-line

  const sectionHead = (no: string, title: string, sub: string) => (
    <div className="prov-section-head">
      <span className="prov-no">{no}</span>
      <div><h2>{title}</h2><p>{sub}</p></div>
    </div>
  );

  return (
    <div className="shell">
      <div className="topbar">
        <a className="brand-home" href="/" title="回片单" aria-label="回片单">
          <Brand />
          <span className="sub">供应商配置中心 · 一个供应商配置一次</span>
        </a>
        <div className="spacer" />
        {me && (
          <div className="user-menu">
            <span className="who"><a href="/account" style={{ color: "inherit" }}><b>{me.username}</b></a>{me.role === "admin" ? " · 管理员" : ""}</span>
            <button className="ghost" onClick={() => void api.logout().then(() => { window.location.href = "/login"; })}>退出</button>
          </div>
        )}
      </div>

      <div className="crumbs">
        <a className="crumb-back" href="/" title="返回片单" aria-label="返回片单">‹</a>
        <a className="crumb-link" href="/">片单</a>
        <span className="crumb-sep">/</span>
        <span className="crumb-cur">供应商配置中心</span>
      </div>
      <div className="prov-page">
        <header className="prov-hero">
          <div>
            <div className="prov-eyebrow">PROVIDER CENTER</div>
            <h1>模型供应商</h1>
            <p>一家供应商只填一次 baseURL 与 Key，模型自动拉取归类；勾选要用的、为每种用途设默认，路由再选供应商+模型。</p>
          </div>
          <div className="prov-hero-stats">
            <div><b>{instances.length}</b><span>已配置供应商</span></div>
            <div><b>{readyCount}</b><span>可用（启用+有 Key）</span></div>
            <div><b>{enabledModelCount}</b><span>已启用模型</span></div>
            <div><b>{usage ? `¥${usage.total.costActual.toFixed(2)}` : "—"}</b><span>累计实际用量</span></div>
          </div>
        </header>

        {notice && <p className="prov-notice">{notice}</p>}

        {sectionHead("01", "新建供应商", "选供应商 → 填 Key → 测试连通拉取模型 → 下拉勾选启用 → 保存")}
        <section className="prov-panel">
          <div className="prov-form-grid">
            <label className="prov-field">
              <span>供应商</span>
              <select value={form.templateId} onChange={(e) => pickTemplate(e.target.value)}>
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}（{t.purposes.map((p) => PURPOSE_SHORT[p]).join("/")}）
                  </option>
                ))}
              </select>
            </label>
            <label className="prov-field">
              <span>名称</span>
              <input placeholder="如 SenseNova 主账号" value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </label>
            <label className="prov-field">
              <span>接口地址 baseURL</span>
              <input placeholder="https://…" value={form.baseUrl}
                onChange={(e) => { setForm({ ...form, baseUrl: e.target.value }); setDraftTest(null); setDraftModels([]); setDraftDefaults({}); }} />
            </label>
            <label className="prov-field">
              <span>API Key · 服务端保存不回显</span>
              <input placeholder="粘贴 Key（一个 Key 供全部用途）" type="password" value={form.apiKey}
                onChange={(e) => { setForm({ ...form, apiKey: e.target.value }); setDraftTest(null); setDraftModels([]); setDraftDefaults({}); }} />
            </label>
          </div>
          {tpl && (
            <div className="prov-tpl-note">
              <span className="prov-monogram sm">{monogram(tpl.name)}</span>
              <div>
                {tpl.keyHint}
                {tpl.keyUrl && <> · <a href={tpl.keyUrl} target="_blank" rel="noreferrer" className="gold">去拿 Key ↗</a></>}
                {tpl.note && <> · {tpl.note}</>}
              </div>
            </div>
          )}
          <div className="prov-actions">
            <button disabled={!!busy || !form.apiKey} onClick={() => void run("测试连通", async () => {
              const r = await api.testDraftConnection({
                templateId: form.templateId, baseUrl: form.baseUrl || undefined, apiKey: form.apiKey,
              });
              setDraftTest(r);
              if (r.ok && r.models?.length) {
                setDraftModels(r.models);
                setDraftDefaults(Object.fromEntries(PURPOSES
                  .map((p) => [p, r.models!.find((m) => m.enabled && m.purposes.includes(p))?.id])
                  .filter(([, v]) => v)));
              }
              return testLine(r);
            })}>{busy === "测试连通" ? "测试中…" : "测试连通"}</button>
            <button className="primary" disabled={!!busy} onClick={() => void run("保存供应商", async () => {
              const inst = await api.createProviderInstance({
                templateId: form.templateId, name: form.name || undefined, group: form.group,
                apiKey: form.apiKey || undefined, baseUrl: form.baseUrl || undefined,
                models: draftModels, defaultModels: draftDefaults,
              });
              setForm({ ...form, apiKey: "" }); setDraftTest(null);
              const n = inst.models.filter((m) => m.enabled).length;
              return `供应商 ${inst.name} 已保存（Key ${inst.hasKey ? "已保存" : "未填"}，启用模型 ${n} 个，覆盖 ${inst.purposes.map((p) => PURPOSE_SHORT[p]).join("/")}）。下一步到用途路由选供应商+模型。`;
            })}>保存供应商</button>
          </div>
          {draftTest && (
            <div className={`prov-test-result ${draftTest.ok ? "ok" : "err"}`}>{testLine(draftTest)}</div>
          )}
          <ModelChecklist models={draftModels} defaultModels={draftDefaults}
            onChange={(m, d) => { setDraftModels(m); setDraftDefaults(d); }} />
        </section>

        {sectionHead("02", "已配置供应商", "状态灯：绿=可用 · 黄=缺 Key · 灰=已禁用；卡片内下拉勾选模型、设默认、测试连通")}
        <div className="prov-grid">
          {instances.map((inst) => {
            const ready = inst.enabled && inst.hasKey;
            const lamp = !inst.enabled ? "off" : ready ? "ok" : "warn";
            const result = testResults[inst.id];
            return (
              <article key={inst.id} className={`prov-card${inst.enabled ? "" : " disabled"}`}>
                <div className="prov-card-head">
                  <span className="prov-monogram">{monogram(inst.name)}</span>
                  <div className="prov-card-title">
                    <strong>{inst.name}</strong>
                    <span>{inst.baseUrl || inst.templateId}</span>
                  </div>
                  <span className={`prov-lamp ${lamp}`} title={lamp === "ok" ? "可用" : lamp === "warn" ? "缺 Key" : "已禁用"} />
                </div>
                <div className="prov-tags">
                  {inst.purposes.map((p) => <span key={p} className="tag">{PURPOSE_SHORT[p]}</span>)}
                  <span className="tag plain">启用模型 {inst.models.filter((m) => m.enabled).length}/{inst.models.length}</span>
                  <span className="tag plain">并发 {inst.concurrency}{inst.ratePerMinute ? ` · ${inst.ratePerMinute}/分` : ""}</span>
                </div>
                <dl className="prov-meta">
                  {PURPOSES.filter((p) => inst.defaultModels[p]).map((p) => (
                    <div key={p}><dt>{PURPOSE_SHORT[p]}默认</dt><dd>{inst.defaultModels[p]}</dd></div>
                  ))}
                  <div><dt>Key</dt><dd className={inst.hasKey ? "ok" : "warn"}>{inst.hasKey ? "已配置（服务端）" : "未配置"}</dd></div>
                  {inst.lastModelsSyncAt && (
                    <div><dt>模型同步</dt><dd>{new Date(inst.lastModelsSyncAt).toLocaleString()}</dd></div>
                  )}
                  {inst.lastTest && (
                    <div><dt>上次测试</dt><dd>{inst.lastTest.ok ? "✓" : "✗"} {inst.lastTest.latencyMs ?? "—"}ms
                      {inst.lastTest.modelCount !== undefined ? ` · 模型 ${inst.lastTest.modelCount}` : ""}</dd></div>
                  )}
                </dl>
                {result && <div className={`prov-test-result ${result.ok ? "ok" : "err"}`}>{testLine(result)}</div>}
                <details className="prov-models-details">
                  <summary>模型 · 下拉勾选 / 设默认</summary>
                  <ModelChecklist models={inst.models} defaultModels={inst.defaultModels}
                    onChange={(models, defaultModels) => void run("保存模型选择", async () => {
                      await api.updateProviderInstance(inst.id, { templateId: inst.templateId, models, defaultModels });
                      return `${inst.name} 模型选择已保存（启用 ${models.filter((m) => m.enabled).length} 个）`;
                    })} />
                </details>
                <div className="prov-key-row">
                  <input placeholder="更新 Key（留空保留现有）" type="password"
                    value={keyDrafts[inst.id] ?? ""} onChange={(e) => setKeyDrafts({ ...keyDrafts, [inst.id]: e.target.value })} />
                  <button disabled={!!busy || !keyDrafts[inst.id]} onClick={() => void run("保存 Key", async () => {
                    await api.updateProviderInstance(inst.id, { templateId: inst.templateId, apiKey: keyDrafts[inst.id] });
                    setKeyDrafts({ ...keyDrafts, [inst.id]: "" });
                    return `${inst.name} Key 已更新到服务端`;
                  })}>保存</button>
                  <button className="ghost" disabled={!!busy} onClick={() => void run("清除 Key", async () => {
                    await api.updateProviderInstance(inst.id, { templateId: inst.templateId, clearKey: true });
                    return `${inst.name} Key 已清除`;
                  })}>清除</button>
                </div>
                <div className="prov-card-actions">
                  <button disabled={!!busy} onClick={() => void run("测试连通", async () => {
                    const r = await api.testProviderInstance(inst.id);
                    setTestResults((prev) => ({ ...prev, [inst.id]: r }));
                    return `${inst.name}：${testLine(r)}`;
                  })}>{busy === "测试连通" ? "测试中…" : "测试连通"}</button>
                  <button disabled={!!busy} onClick={() => void run("拉取模型", async () => {
                    const r = await api.syncInstanceModels(inst.id);
                    return `${inst.name} 模型已拉取归类：共 ${r.models.length} 个，启用 ${r.models.filter((m) => m.enabled).length} 个`;
                  })}>拉取模型</button>
                  <button disabled={!!busy} onClick={() => void run(inst.enabled ? "禁用" : "启用", async () => {
                    await api.updateProviderInstance(inst.id, { templateId: inst.templateId, enabled: !inst.enabled });
                    return `${inst.name} 已${inst.enabled ? "禁用" : "启用"}`;
                  })}>{inst.enabled ? "禁用" : "启用"}</button>
                  <button className="danger ghost" disabled={!!busy} onClick={() => void run("删除供应商", async () => {
                    await api.deleteProviderInstance(inst.id);
                    return `供应商 ${inst.name} 已删除（含服务端 Key，路由引用已清理）`;
                  })}>删除</button>
                </div>
              </article>
            );
          })}
          {instances.length === 0 && <p className="muted">暂无供应商，先在上方配置一家。</p>}
        </div>

        {sectionHead("03", "用途路由", "每种用途选「供应商 + 模型」：主 → 备。审核/鉴权/缺 Key 永不切换，切换入账不静默降档")}
        <section className="prov-panel">
          {routing && PURPOSES.map((purpose) => {
            const candidates = instances.filter((i) => i.models.some((m) => m.enabled && m.purposes.includes(purpose)));
            const route = routing[purpose];
            const primary = instances.find((i) => i.id === route.primaryInstanceId);
            const fallback = route.fallbacks[0];
            const fallbackInst = instances.find((i) => i.id === fallback?.instanceId);
            const modelOptions = (inst?: ProviderInstance) =>
              (inst?.models ?? []).filter((m) => m.enabled && m.purposes.includes(purpose));
            const targetValue = (instanceId?: string | null, model?: string) =>
              instanceId ? `${instanceId}::${model ?? ""}` : "";
            const parseTarget = (v: string) => {
              const [instanceId, model] = v.split("::");
              return { instanceId, model: model || undefined };
            };
            return (
              <div key={purpose} className="prov-route">
                <div className="prov-route-purpose">
                  <span className="prov-route-glyph">{PURPOSE_SHORT[purpose]}</span>
                  <div>
                    <strong>{PURPOSE_LABEL[purpose]}</strong>
                    <span>{primary ? `主：${primary.name} · ${route.model ?? primary.defaultModels[purpose] ?? ""}` : "未配置"}
                      {fallbackInst ? ` · 备：${fallbackInst.name} · ${fallback?.model ?? fallbackInst.defaultModels[purpose] ?? ""}` : ""}</span>
                  </div>
                </div>
                <div className="prov-route-chain" aria-hidden>
                  <span className={`prov-chain-node${primary ? " on" : ""}`}>{primary ? monogram(primary.name) : "—"}</span>
                  <span className="prov-chain-arrow">→</span>
                  <span className={`prov-chain-node${fallbackInst ? " on" : ""}`}>{fallbackInst ? monogram(fallbackInst.name) : "无备"}</span>
                </div>
                <label className="prov-field">
                  <span>主供应商 + 模型</span>
                  <select value={targetValue(route.primaryInstanceId, route.model ?? primary?.defaultModels[purpose])}
                    onChange={(e) => void run("保存路由", async () => {
                      if (!e.target.value) {
                        await api.setRouting({ [purpose]: { primaryInstanceId: null } });
                      } else {
                        const t = parseTarget(e.target.value);
                        await api.setRouting({ [purpose]: { primaryInstanceId: t.instanceId, model: t.model } });
                      }
                      return `${PURPOSE_LABEL[purpose]} 主供应商+模型已更新`;
                    })}>
                    <option value="">（未配置，执行报错）</option>
                    {candidates.map((i) => (
                      <optgroup key={i.id} label={`${i.name}${!i.hasKey ? "（无 Key）" : ""}`}>
                        {modelOptions(i).map((m) => (
                          <option key={m.id} value={`${i.id}::${m.id}`}>{i.name} · {m.id}</option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                </label>
                <label className="prov-field">
                  <span>备用供应商 + 模型</span>
                  <select value={targetValue(fallback?.instanceId, fallback?.model ?? fallbackInst?.defaultModels[purpose])}
                    onChange={(e) => void run("保存路由", async () => {
                      await api.setRouting({
                        [purpose]: { fallbacks: e.target.value ? [parseTarget(e.target.value)] : [] },
                      });
                      return `${PURPOSE_LABEL[purpose]} 备用供应商+模型已更新`;
                    })}>
                    <option value="">无备用</option>
                    {candidates.filter((i) => i.id !== route.primaryInstanceId).map((i) => (
                      <optgroup key={i.id} label={i.name}>
                        {modelOptions(i).map((m) => (
                          <option key={m.id} value={`${i.id}::${m.id}`}>备：{i.name} · {m.id}</option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                </label>
                <label className="prov-field">
                  <span>切换策略</span>
                  <select value={route.fallbackPolicy} onChange={(e) => void run("保存路由", async () => {
                    await api.setRouting({ [purpose]: { fallbackPolicy: e.target.value as never } });
                    return `${PURPOSE_LABEL[purpose]} 切换策略已更新`;
                  })}>
                    <option value="never">不自动切换</option>
                    <option value="on_retryable">限流/5xx/超时才切</option>
                    <option value="on_any_except_moderation_auth">除审核/鉴权外都切</option>
                  </select>
                </label>
              </div>
            );
          })}
        </section>

        {sectionHead("04", "用量看板", "预估与实际对账，按供应商 / 模型 / 项目 / 用途拆分")}
        {usage && (
          <section className="prov-panel">
            <div className="prov-usage-total">
              <div><b>{usage.total.calls}</b><span>总调用</span></div>
              <div><b className="ok">{usage.total.succeeded}</b><span>成功</span></div>
              <div><b className={usage.total.failed ? "err" : ""}>{usage.total.failed}</b><span>失败</span></div>
              <div><b>¥{usage.total.costEstimate.toFixed(2)}</b><span>预估</span></div>
              <div><b className="gold">¥{usage.total.costActual.toFixed(2)}</b><span>实际</span></div>
              <div><b>{usage.total.inputTokens}/{usage.total.outputTokens}</b><span>token 入/出</span></div>
            </div>
            <div className="prov-usage-grid">
              {([["按供应商", usage.byInstance], ["按模型", usage.byModel], ["按项目", usage.byProject], ["按用途", usage.byPurpose]] as const).map(([title, rows]) => (
                <div key={title} className="prov-usage-col">
                  <h3>{title}</h3>
                  {rows.length === 0 && <div className="muted">暂无用量</div>}
                  {rows.map((r) => (
                    <div key={r.key} className="prov-usage-row">
                      <span>{r.key}</span>
                      <span>{r.calls} 次 · ¥{r.costEstimate.toFixed(2)}/¥{r.costActual.toFixed(2)}</span>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </section>
        )}

        {sectionHead("05", "执行引擎与阶段提示词", "队列并发、超时重试与六阶段提示词模板")}
        <section className="prov-panel">
          {engine && (
            <div className="prov-engine">
              <div><b>{engine.config.globalConcurrency}</b><span>全局并发</span></div>
              <div><b>{engine.queue.running}</b><span>运行中</span></div>
              <div><b>{engine.queue.waiting}</b><span>等待</span></div>
              <div><b>{Math.round(engine.config.defaultTimeoutMs / 1000)}s</b><span>默认超时</span></div>
              <div><b>{engine.config.defaultMaxRetries}</b><span>重试次数</span></div>
              <button disabled={!!busy} onClick={() => void run("调整并发", async () => {
                await api.setEngine({ globalConcurrency: engine.config.globalConcurrency >= 8 ? 2 : engine.config.globalConcurrency * 2 });
                return "全局并发已调整";
              })}>调整并发</button>
            </div>
          )}
          {prompts.map((p) => (
            <details key={p.stage} className="prov-prompt">
              <summary>
                <span className="prov-prompt-label">{p.label}</span>
                <span className="muted">{p.stage}</span>
                {p.customized && <span className="tag">已自定义</span>}
              </summary>
              <textarea rows={6}
                value={promptDraft[p.stage] ?? p.template}
                onChange={(e) => setPromptDraft({ ...promptDraft, [p.stage]: e.target.value })} />
              <div className="prov-actions">
                <button disabled={!!busy} onClick={() => void run("保存模板", async () => {
                  await api.setPromptTemplate(p.stage, promptDraft[p.stage] ?? p.template);
                  return `${p.label} 提示词模板已保存`;
                })}>保存模板</button>
                <button className="ghost" disabled={!!busy} onClick={() => void run("恢复默认", async () => {
                  await api.setPromptTemplate(p.stage, null);
                  setPromptDraft({ ...promptDraft, [p.stage]: "" });
                  return `${p.label} 已恢复默认模板`;
                })}>恢复默认</button>
              </div>
            </details>
          ))}
        </section>

        <p className="prov-foot">
          接入步骤与首跑核对清单见仓库 docs/接入真实模型.md。真实供应商未经 Key 实测前，模型名与单价以各家控制台为准。
        </p>
      </div>
    </div>
  );
}
