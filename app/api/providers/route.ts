import { badRequest, handle, ok, parseBody } from "@/lib/server/http";
import {
  listProviderConfigs, readDb, updateDb,
  type ProviderSecret, type SanitizedProvider,
} from "@/lib/server/store";
import { ADAPTERS } from "@/lib/server/adapters/index";
import { requireAdmin, requireUser } from "@/lib/server/auth";

export const dynamic = "force-dynamic";

/** 内置目录 + 已配置供应商合并：适配器注册表里有、目录里没有的也列出来（hasKey=false） */
async function mergedProviders(): Promise<SanitizedProvider[]> {
  const db = await readDb();
  const list = listProviderConfigs(db);
  const seen = new Set(list.map((p) => p.id));
  for (const adapter of Object.values(ADAPTERS)) {
    if (seen.has(adapter.id)) continue;
    list.push({
      id: adapter.id, name: adapter.id, channel: "", group: "", apiKey: "",
      purposes: adapter.kinds, script: `builtin:${adapter.id}`,
      enabled: false, hasKey: false, model: adapter.defaultModel,
    });
  }
  // 给已有条目补适配器默认模型（未配置 model 时展示用）
  for (const p of list) {
    if (!p.model && ADAPTERS[p.id]) p.model = ADAPTERS[p.id].defaultModel;
  }
  return list;
}

/**
 * 供应商列表：管理员拿全量脱敏配置；普通用户拿只读摘要（名称/用途/是否已配 Key），
 * 不含 baseUrl/script 等配置细节。打开项目要读供应商状态，普通用户不应被 403 阻塞整页。
 */
export async function GET(req: Request) {
  return handle(async () => {
    const user = await requireUser(req);
    const providers = await mergedProviders();
    if (user.role === "admin") return ok(providers);
    return ok(providers.map((p) => ({
      ...p, channel: "", group: "", script: "", baseUrl: undefined,
    })));
  });
}

/**
 * 保存供应商配置：{ id, apiKey?, baseUrl?, model?, purposes?, enabled?, name?, channel?, group? }
 * 或 { providers: [...] } 批量。Key 只存服务端 data/db.json 的 providerSecrets，响应永不回显；
 * apiKey 传空字符串表示保留已有 Key（改模型/开关不必重填），clearKey=true 才清除。
 */
export async function PUT(req: Request) {
  return handle(async () => {
    await requireAdmin(req);
    const body = await parseBody(req);
    const items: any[] = Array.isArray(body.providers) ? body.providers
      : Array.isArray(body.items) ? body.items : [body];
    if (!items.length || items.some((i) => !i?.id)) throw badRequest("缺少供应商 id");
    await updateDb((db) => {
      for (const item of items) {
        const id = String(item.id);
        const prev: ProviderSecret = db.providerSecrets[id] ?? { apiKey: "" };
        const next: ProviderSecret = {
          ...prev,
          apiKey: item.clearKey ? "" : (typeof item.apiKey === "string" && item.apiKey ? item.apiKey : prev.apiKey),
          baseUrl: item.baseUrl !== undefined ? (item.baseUrl || undefined) : prev.baseUrl,
          model: item.model !== undefined ? (item.model || undefined) : prev.model,
          name: item.name ?? prev.name,
          channel: item.channel ?? prev.channel,
          group: item.group ?? prev.group,
          purposes: Array.isArray(item.purposes) ? item.purposes : prev.purposes,
          script: item.script ?? prev.script,
          enabled: item.enabled !== undefined ? !!item.enabled : (prev.enabled ?? true),
        };
        db.providerSecrets[id] = next;
      }
    });
    const providers = await mergedProviders();
    const saved = providers.filter((p) => items.some((i) => String(i.id) === p.id));
    return ok({ provider: saved[0] ?? null, providers });
  });
}

export async function POST(req: Request) {
  return PUT(req);
}
