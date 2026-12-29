"use client";
/**
 * 供应商配置中心页：模板建实例（渠道/分组/Key/用途/调用脚本五层）、
 * Key 服务端存不回显、连通性测试、模型清单、用途路由+备用切换、用量看板、提示词模板。
 * 视觉与画布同款深空灰暖金：衬线标题、字标卡片、状态灯、路由链可视化。
 */
import { useCallback, useEffect, useState } from "react";
import {
  api, type ProviderInstance, type ProviderTemplate, type Purpose,
  type AuthUser, type RoutingConfig, type UsageReport, type PromptTemplateInfo, type EngineInfo,
} from "@/lib/api-client";

const PURPOSE_LABEL: Record<Purpose, string> = {
  text: "文本 · 大纲/剧本", image: "生图 · 锚点三视图", video: "视频生成", voice: "配音 TTS",
};
const PURPOSE_SHORT: Record<Purpose, string> = { text: "文本", image: "生图", video: "视频", voice: "配音" };
const PURPOSES: Purpose[] = ["text", "image", "video", "voice"];

/** 字标：取名称首字（中文）或首字母组合 */
function monogram(name: string): string {
  const clean = name.replace(/[（(].*$/, "").trim();
  const latin = clean.match(/[A-Za-z]+/g);
  if (latin && latin.join("").length >= 2 && !/[\u4e00-\u9fff]/.test(clean.slice(0, 2))) {
    return latin.map((w) => w[0]).join("").slice(0, 2).toUpperCase();
  }
  return clean.slice(0, 2) || "供";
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
  const modelCountOf = (inst: ProviderInstance) =>
    templates.find((t) => t.id === inst.templateId)?.models.length ?? 0;
  const readyCount = instances.filter((i) => i.enabled && (i.id === "mock" || i.hasKey)).length;

  const sectionHead = (no: string, title: string, sub: string) => (
    <div className="prov-section-head">
      <span className="prov-no">{no}</span>
      <div>
        <h2>{title}</h2>
        <p>{sub}</p>
      </div>
    </div>
  );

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

      <div className="prov-page">
        <header className="prov-hero">
          <div>
            <div className="prov-eyebrow">PROVIDER CENTER</div>
            <h1>模型供应商</h1>
            <p>四条用途链各选主备供应商，生成时按路由真实调用；未配 Key 明确报错，不静默降档。</p>
          </div>
          <div className="prov-hero-stats">
            <div><b>{instances.length}</b><span>已配置实例</span></div>
            <div><b>{readyCount}</b><span>可用（启用+有 Key）</span></div>
            <div><b>{templates.length}</b><span>供应商模板</span></div>
            <div><b>{usage ? `¥${usage.total.costActual.toFixed(2)}` : "—"}</b><span>累计实际用量</span></div>
          </div>
        </header>

        {notice && <p className="prov-notice">{notice}</p>}

        {sectionHead("01", "新建供应商实例", "从模板接入一家供应商，填 Key 即完成五层配置")}
        <section className="prov-panel">
          <div className="prov-form-grid">
            <label className="prov-field">
              <span>供应商模板</span>
              <select value={form.templateId} onChange={(e) => {
                const t = templates.find((x) => x.id === e.target.value);
                setForm({ ...form, templateId: e.target.value, baseUrl: t?.defaultBaseUrl ?? "", model: t?.models[0]?.id ?? "", name: t?.name ?? "" });
              }}>
                {templates.map((t) => <option key={t.id} value={t.id}>{t.name}（{t.purposes.join("/")}）</option>)}
              </select>
            </label>
            <label className="prov-field">
              <span>实例名</span>
              <input placeholder="如 聚合A-主" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </label>
            <label className="prov-field">
              <span>分组</span>
              <input placeholder="default" value={form.group} onChange={(e) => setForm({ ...form, group: e.target.value })} />
            </label>
            <label className="prov-field">
              <span>API Key · 服务端保存不回显</span>
              <input placeholder="粘贴 Key" type="password" value={form.apiKey} onChange={(e) => setForm({ ...form, apiKey: e.target.value })} />
            </label>
            <label className="prov-field">
              <span>接口地址 baseUrl</span>
              <input placeholder="https://…" value={form.baseUrl} onChange={(e) => setForm({ ...form, baseUrl: e.target.value })} />
            </label>
            <label className="prov-field">
              <span>默认模型</span>
              <input placeholder="模型 id" value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} />
            </label>
          </div>
          {tpl && (
            <div className="prov-tpl-note">
              <span className="prov-monogram sm">{monogram(tpl.name)}</span>
              <div>
                <div>
                  {tpl.keyHint}
                  {tpl.keyUrl && <> · <a href={tpl.keyUrl} target="_blank" rel="noreferrer" className="gold">去拿 Key ↗</a></>}
                  {tpl.note && <> · {tpl.note}</>}
                </div>
                <div className="prov-models">
                  {tpl.models.map((m) => (
                    <span key={m.id} className="tag plain">{m.id}{m.unitPrice !== undefined ? ` · ${m.unitPrice}${m.unit}` : ""}</span>
                  ))}
                </div>
              </div>
            </div>
          )}
          <div className="prov-actions">
            <button className="primary" disabled={!!busy} onClick={() => void run("新建实例", async () => {
              const inst = await api.createProviderInstance({
                templateId: form.templateId, name: form.name || undefined, group: form.group,
                apiKey: form.apiKey || undefined, baseUrl: form.baseUrl || undefined, model: form.model || undefined,
              });
              setForm({ ...form, apiKey: "" });
              return `实例 ${inst.name} 已创建（Key ${inst.hasKey ? "已保存" : "未填"}）。下一步：测试连接，再到用途路由选中它。`;
            })}>新建实例</button>
          </div>
        </section>

        {sectionHead("02", "已配置实例", "状态灯：绿=可用 · 黄=缺 Key · 灰=已禁用")}
        <div className="prov-grid">
          {instances.map((inst) => {
            const ready = inst.enabled && (inst.id === "mock" || inst.hasKey);
            const lamp = !inst.enabled ? "off" : ready ? "ok" : "warn";
            return (
              <article key={inst.id} className={`prov-card${inst.enabled ? "" : " disabled"}`}>
                <div className="prov-card-head">
                  <span className="prov-monogram">{monogram(inst.name)}</span>
                  <div className="prov-card-title">
                    <strong>{inst.name}</strong>
                    <span>{inst.channel || inst.templateId} · 分组 {inst.group}</span>
                  </div>
                  <span className={`prov-lamp ${lamp}`} title={lamp === "ok" ? "可用" : lamp === "warn" ? "缺 Key" : "已禁用"} />
                </div>
                <div className="prov-tags">
                  {inst.purposes.map((p) => <span key={p} className="tag">{PURPOSE_SHORT[p]}</span>)}
                  <span className="tag plain">{modelCountOf(inst)} 个模型</span>
                  <span className="tag plain">并发 {inst.concurrency}{inst.ratePerMinute ? ` · ${inst.ratePerMinute}/分` : ""}</span>
                </div>
                <dl className="prov-meta">
                  <div><dt>默认模型</dt><dd>{inst.model || "—"}</dd></div>
                  <div><dt>Key</dt><dd className={inst.hasKey || inst.id === "mock" ? "ok" : "warn"}>
                    {inst.id === "mock" ? "Mock 无需 Key" : inst.hasKey ? "已配置（服务端）" : "未配置"}</dd></div>
                  <div><dt>调用脚本</dt><dd>{inst.script}</dd></div>
                  {inst.lastTest && (
                    <div><dt>上次测试</dt><dd>{inst.lastTest.ok ? "✓" : "✗"} {inst.lastTest.message}</dd></div>
                  )}
                </dl>
                {testResults[inst.id] && <div className="prov-test-result">{testResults[inst.id]}</div>}
                {inst.id !== "mock" && (
                  <>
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
                      <button className="danger ghost" disabled={!!busy} onClick={() => void run("删除实例", async () => {
                        await api.deleteProviderInstance(inst.id);
                        return `实例 ${inst.name} 已删除（含服务端 Key，路由引用已清理）`;
                      })}>删除</button>
                    </div>
                  </>
                )}
              </article>
            );
          })}
          {instances.length === 0 && <p className="muted">暂无实例，先在上方从模板新建。</p>}
        </div>

        {sectionHead("03", "用途路由", "每条用途链：主供应商 → 备用切换。审核/鉴权/缺 Key 永不切换，切换入账不静默降档")}
        <section className="prov-panel">
          {routing && PURPOSES.map((purpose) => {
            const route = routing[purpose];
            const candidates = instances.filter((i) => i.purposes.includes(purpose));
            const primary = instances.find((i) => i.id === route.primaryInstanceId);
            const fallback = instances.find((i) => i.id === route.fallbackInstanceIds[0]);
            return (
              <div key={purpose} className="prov-route">
                <div className="prov-route-purpose">
                  <span className="prov-route-glyph">{PURPOSE_SHORT[purpose]}</span>
                  <div>
                    <strong>{PURPOSE_LABEL[purpose]}</strong>
                    <span>{primary ? `主：${primary.name}` : "未配置主供应商"}{fallback ? ` · 备：${fallback.name}` : ""}</span>
                  </div>
                </div>
                <div className="prov-route-chain" aria-hidden>
                  <span className={`prov-chain-node${primary ? " on" : ""}`}>{primary ? monogram(primary.name) : "—"}</span>
                  <span className="prov-chain-arrow">→</span>
                  <span className={`prov-chain-node${fallback ? " on" : ""}`}>{fallback ? monogram(fallback.name) : "无备"}</span>
                </div>
                <label className="prov-field">
                  <span>主供应商</span>
                  <select value={route.primaryInstanceId ?? ""} onChange={(e) => void run("保存路由", async () => {
                    await api.setRouting({ [purpose]: { primaryInstanceId: e.target.value || null } });
                    return `${PURPOSE_LABEL[purpose]} 主供应商已更新`;
                  })}>
                    <option value="">（未配置，执行报错）</option>
                    {candidates.map((i) => <option key={i.id} value={i.id}>{i.name}{i.id !== "mock" && !i.hasKey ? "（无 Key）" : ""}</option>)}
                  </select>
                </label>
                <label className="prov-field">
                  <span>备用供应商</span>
                  <select value={route.fallbackInstanceIds[0] ?? ""} onChange={(e) => void run("保存路由", async () => {
                    await api.setRouting({ [purpose]: { fallbackInstanceIds: e.target.value ? [e.target.value] : [] } });
                    return `${PURPOSE_LABEL[purpose]} 备用供应商已更新`;
                  })}>
                    <option value="">无备用</option>
                    {candidates.filter((i) => i.id !== route.primaryInstanceId).map((i) => <option key={i.id} value={i.id}>备用：{i.name}</option>)}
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
              })}>切换并发</button>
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
