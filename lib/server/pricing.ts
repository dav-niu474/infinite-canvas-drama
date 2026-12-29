/** 成本预估与对账口径：实例覆盖价 > 模板示意价 > 全局示意价；实际以适配器回执为准 */
import { PRICES } from "../providers";
import { templateUnitPrice, type Purpose } from "./catalog";
import type { ProviderInstance } from "./provider-types";

export function unitPriceFor(inst: ProviderInstance, model: string): number {
  if (inst.unitPriceOverride !== undefined) return inst.unitPriceOverride;
  const tplPrice = templateUnitPrice(inst.templateId, model);
  if (tplPrice !== undefined) return tplPrice;
  const purpose = inst.models.find((m) => m.id === model)?.purposes[0] ?? inst.purposes[0];
  return purpose === "video" ? PRICES.videoPerSecond
    : purpose === "voice" ? PRICES.voicePerChar * 1000
    : purpose === "image" ? PRICES.imagePerImage
    : PRICES.textPer1kTokens;
}

export interface CostInput {
  purpose: Purpose;
  /** video=秒，image=张，voice=字，text=token（预估） */
  quantity: number;
}

/** 预估成本 CNY：text 按千token、voice 按千字、video 按秒、image 按张 */
export function estimateCost(inst: ProviderInstance, model: string, input: CostInput): number {
  const unit = unitPriceFor(inst, model);
  const v = input.purpose === "text" ? (input.quantity / 1000) * unit
    : input.purpose === "voice" ? (input.quantity / 1000) * unit
    : input.quantity * unit;
  return +v.toFixed(4);
}

/** 实际成本：适配器回执价目优先；无回执用预估并标 estimated（对账时可区分） */
export function reconcileCost(
  estimate: number, providerCost?: number,
): { costActual: number; costSource: "provider" | "estimated" } {
  if (providerCost !== undefined && providerCost > 0) {
    return { costActual: +providerCost.toFixed(4), costSource: "provider" };
  }
  return { costActual: estimate, costSource: "estimated" };
}
