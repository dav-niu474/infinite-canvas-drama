/**
 * 开场站位（shuohao novel-staging 的系统化）：
 * 认图（场景图里 4–20 件能站能坐的东西）→ 俯视平面排站位 → 走位句程序生成。
 * 方位一律按场景坐标（东南西北）说，不按画面左右——机位一换左右就翻。
 * 坐标系：plan 平面 x∈[0,1] 西→东，y∈[0,1] 北→南（俯视图上北下南）。
 */

export interface RecognizedItem {
  name: string;
  nameEn?: string;
  /** 场景图上的框（归一化），认图来源为 prompt 推算时可缺省 */
  box?: { x: number; y: number; w: number; h: number };
  /** 俯视平面位置（归一化） */
  plan: { x: number; y: number };
  sittable: boolean;
  round?: boolean;
}

export type Facing = "north" | "south" | "east" | "west"
  | "northeast" | "northwest" | "southeast" | "southwest";

export const FACING_LABEL: Record<Facing, string> = {
  north: "朝北", south: "朝南", east: "朝东", west: "朝西",
  northeast: "朝东北", northwest: "朝西北", southeast: "朝东南", southwest: "朝西南",
};

export interface Placement {
  who: string;
  /** 开场在不在场；后来才进来的人开场不在 */
  present: boolean;
  /** 落在哪件认出的东西旁（present 时必填） */
  item?: string;
  /** 沿该物件哪一侧（场景方位） */
  side?: Facing;
  /** 俯视平面坐标（拖拽编辑的事实源） */
  plan: { x: number; y: number };
  pose: "standing" | "sitting";
  facing: Facing;
  /** 一句为什么这么站 */
  why?: string;
  /** 后进场者的进场方向（present=false 时） */
  enterFrom?: Facing;
}

export interface StagingData {
  recognized: RecognizedItem[];
  placements: Placement[];
  extras?: { count: number; where: string };
  blockingSentence: string;
  /** 认图来源：image=真看场景图，prompt=按提示词推算（草稿） */
  readFrom: "image" | "prompt";
  sceneName?: string;
}

/** 坐标 → 场景方位描述（九宫格：北/南 × 西/东 + 中央） */
export function compassOf(plan: { x: number; y: number }): string {
  const ns = plan.y < 0.36 ? "北" : plan.y > 0.64 ? "南" : "";
  const ew = plan.x < 0.36 ? "西" : plan.x > 0.64 ? "东" : "";
  if (!ns && !ew) return "中央";
  return `${ns}${ew}侧`;
}

/** 两点相对方位：a 在 b 的哪一侧 */
export function sideOf(a: { x: number; y: number }, b: { x: number; y: number }): Facing {
  const dx = a.x - b.x, dy = a.y - b.y;
  const ns = dy < -0.08 ? "north" : dy > 0.08 ? "south" : "";
  const ew = dx < -0.08 ? "west" : dx > 0.08 ? "east" : "";
  if (ns && ew) return `${ns}${ew}` as Facing;
  return (ns || ew || "south") as Facing;
}

/**
 * 走位句程序生成（确定性，模型不许手写）：
 * 在场者逐人一句「谁在场景哪侧、靠哪件东西、坐/站、朝向」，
 * 不在场者写明开场不在与进场方向，群演显式声明防生成乱加人。
 */
export function generateBlockingSentence(
  placements: Placement[],
  extras?: { count: number; where: string },
  sceneName?: string,
): string {
  const parts: string[] = [];
  for (const pl of placements) {
    if (!pl.present) {
      parts.push(`${pl.who}开场不在场${pl.enterFrom ? `，后从${FACING_LABEL[pl.enterFrom].replace("朝", "")}侧进场` : "，后进场"}`);
      continue;
    }
    const where = pl.item
      ? `在${pl.item}${pl.side ? `${FACING_LABEL[pl.side].replace("朝", "")}侧` : "旁"}`
      : `在场景${compassOf(pl.plan)}`;
    parts.push(`${pl.who}${where}${pl.pose === "sitting" ? "坐着" : "站立"}，${FACING_LABEL[pl.facing]}`);
  }
  if (extras && extras.count > 0) {
    parts.push(`另有群演 ${extras.count} 人在${extras.where}`);
  } else if (extras) {
    parts.push("无群演，不添加其他人物");
  }
  const head = sceneName ? `${sceneName}开场：` : "开场站位：";
  return parts.length ? `${head}${parts.join("；")}。` : `${head}尚未排站位。`;
}

/** 拖拽落位后重算：坐标→最近物件+侧别+走位句（纯函数，返回新 StagingData） */
export function applyPlacementMove(
  data: StagingData, who: string, plan: { x: number; y: number },
): StagingData {
  const clamped = {
    x: Math.min(0.97, Math.max(0.03, plan.x)),
    y: Math.min(0.97, Math.max(0.03, plan.y)),
  };
  const placements = data.placements.map((pl) => {
    if (pl.who !== who) return pl;
    let nearest: RecognizedItem | undefined;
    let best = Infinity;
    for (const item of data.recognized) {
      const d = (item.plan.x - clamped.x) ** 2 + (item.plan.y - clamped.y) ** 2;
      if (d < best) { best = d; nearest = item; }
    }
    const near = nearest && best <= 0.09; // 约 0.3 平面半径内算落在该物件旁
    return {
      ...pl, present: true, plan: clamped,
      item: near ? nearest!.name : undefined,
      side: near ? sideOf(clamped, nearest!.plan) : undefined,
      pose: near && nearest!.sittable && pl.pose === "sitting" ? "sitting" as const : pl.pose,
    };
  });
  const next = { ...data, placements };
  return { ...next, blockingSentence: generateBlockingSentence(placements, data.extras, data.sceneName) };
}

/** 从旧版 staging 节点 data（recognized: string[] / placements: {who,where,pose}）升级为结构化 */
export function normalizeStagingData(
  raw: Record<string, unknown>, sceneName?: string,
): StagingData {
  const rawRec = Array.isArray(raw.recognized) ? raw.recognized : [];
  const recognized: RecognizedItem[] = rawRec.map((r, i) => {
    if (typeof r === "string") {
      // 旧版只有名字：沿平面均匀铺开，标 prompt 草稿
      const cols = Math.ceil(Math.sqrt(Math.max(rawRec.length, 1)));
      return {
        name: r, sittable: /桌|椅|凳|床|船|台|柜|箱/.test(r),
        plan: { x: 0.18 + (i % cols) * (0.64 / Math.max(cols - 1, 1) || 0), y: 0.22 + Math.floor(i / cols) * 0.3 },
      };
    }
    const o = r as Partial<RecognizedItem>;
    return {
      name: String(o.name ?? `物件${i + 1}`), nameEn: o.nameEn,
      box: o.box, sittable: !!o.sittable, round: o.round,
      plan: o.plan && typeof o.plan.x === "number" ? o.plan : { x: 0.2 + i * 0.12, y: 0.3 },
    };
  });
  const rawPl = Array.isArray(raw.placements) ? raw.placements : [];
  const placements: Placement[] = rawPl.map((r, i) => {
    const o = (r ?? {}) as Record<string, unknown>;
    const where = String(o.where ?? "");
    const present = typeof o.present === "boolean" ? o.present : !/不在|后进|后从/.test(where);
    const plan = (o.plan as { x: number; y: number } | undefined)
      ?? { x: 0.24 + i * 0.24, y: i === 2 ? 0.24 : 0.62 };
    return {
      who: String(o.who ?? `人物${i + 1}`),
      present,
      item: typeof o.item === "string" ? o.item : undefined,
      side: o.side as Facing | undefined,
      plan,
      pose: o.pose === "sitting" || /坐/.test(String(o.pose ?? "")) ? "sitting" : "standing",
      facing: (o.facing as Facing) ?? "south",
      why: typeof o.why === "string" ? o.why : undefined,
      enterFrom: (o.enterFrom as Facing) ?? (present ? undefined : "east"),
    };
  });
  const extras = raw.extras && typeof raw.extras === "object"
    ? raw.extras as { count: number; where: string }
    : { count: 0, where: "" };
  const data: StagingData = {
    recognized, placements, extras,
    readFrom: raw.readFrom === "image" ? "image" : "prompt",
    sceneName: sceneName ?? (typeof raw.sceneName === "string" ? raw.sceneName : undefined),
    blockingSentence: "",
  };
  data.blockingSentence = generateBlockingSentence(placements, extras, data.sceneName);
  return data;
}

/**
 * Mock 认图（无多模态 Key 时）：按场景名/锚点确定性生成示例识别，
 * 明说 readFrom=prompt 草稿，不冒充真看图。真实识图走服务端 vision 适配器。
 */
export function mockRecognizeScene(input: {
  sceneName: string; anchors?: string[];
}): { recognized: RecognizedItem[]; readFrom: "prompt"; note: string } {
  const base = (input.anchors?.length ? input.anchors : []).slice(0, 8);
  const fillers = ["出入口", "固定光源", "地面纹理区", "背景轮廓", "可坐的台阶", "遮挡物"];
  const names = [...base];
  for (const f of fillers) {
    if (names.length >= 6) break;
    if (!names.includes(f)) names.push(f);
  }
  const spots = [
    { x: 0.5, y: 0.18 }, { x: 0.16, y: 0.42 }, { x: 0.84, y: 0.4 },
    { x: 0.3, y: 0.78 }, { x: 0.72, y: 0.8 }, { x: 0.5, y: 0.52 },
    { x: 0.14, y: 0.14 }, { x: 0.88, y: 0.14 },
  ];
  return {
    recognized: names.slice(0, 8).map((name, i) => ({
      name,
      sittable: /桌|椅|凳|床|船|台|阶|箱/.test(name),
      plan: spots[i % spots.length],
      box: { x: Math.max(0, spots[i % spots.length].x - 0.09), y: Math.max(0, spots[i % spots.length].y - 0.09), w: 0.18, h: 0.18 },
    })),
    readFrom: "prompt",
    note: `Mock 认图：未接多模态模型，按《${input.sceneName}》锚点推算草稿，图里看不到的不写；接真实模型后以场景图实认为准`,
  };
}
