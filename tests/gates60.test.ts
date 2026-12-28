import { describe, expect, it, vi } from "vitest";
import { demoProject } from "@/lib/demo";
import { GATE_CATALOG, gateSummary, runGates } from "@/lib/gates";
import type { Project } from "@/lib/types";

/** 按编号取门结果（每门一条聚合判定） */
const gate = (p: Project, no: string) => {
  const r = runGates(p).find((x) => x.no === no);
  expect(r, `门 ${no} 应存在`).toBeTruthy();
  return r!;
};
const expectBlocked = (p: Project, no: string) => {
  const r = gate(p, no);
  expect(r.passed, `${no} ${r.name} 应被拦下：${r.message}`).toBe(false);
  expect(r.fix, `${no} 失败应带修复建议`).toBeTruthy();
  return r;
};
const node = (p: Project, type: string) => p.nodes.find((n) => n.type === type)!;

describe("60 道质量门目录", () => {
  it("目录恰好 60 条，编号与阶段配比正确", () => {
    expect(GATE_CATALOG).toHaveLength(60);
    const count = (prefix: string) => GATE_CATALOG.filter((g) => g.no.startsWith(prefix)).length;
    expect([count("O"), count("C"), count("A"), count("S"), count("T"), count("B")])
      .toEqual([14, 6, 8, 10, 8, 14]);
    expect(GATE_CATALOG.map((g) => g.no)).toEqual([
      ...Array.from({ length: 14 }, (_, i) => `O${String(i + 1).padStart(2, "0")}`),
      ...Array.from({ length: 6 }, (_, i) => `C${String(i + 1).padStart(2, "0")}`),
      ...Array.from({ length: 8 }, (_, i) => `A${String(i + 1).padStart(2, "0")}`),
      ...Array.from({ length: 10 }, (_, i) => `S${String(i + 1).padStart(2, "0")}`),
      ...Array.from({ length: 8 }, (_, i) => `T${String(i + 1).padStart(2, "0")}`),
      ...Array.from({ length: 14 }, (_, i) => `B${String(i + 1).padStart(2, "0")}`),
    ]);
    expect(new Set(GATE_CATALOG.map((g) => g.gateId)).size).toBe(60);
    for (const g of GATE_CATALOG) {
      expect(g.name && g.stage && g.fix, `${g.no} 目录字段齐全`).toBeTruthy();
    }
    // 旧 gateId 保留（outline-hook 并入 outline-first-hook）
    const ids = GATE_CATALOG.map((g) => g.gateId);
    for (const old of ["outline-five", "outline-first-hook", "id-refs", "asset-images",
      "script-line-len", "script-hook-suspense", "staging-recognized", "segment-max-15",
      "shot-2-5", "shot-composition", "beat-claim-coverage"]) {
      expect(ids, `保留旧 gateId ${old}`).toContain(old);
    }
  });

  it("演示集 60/60 全过，runGates 恰好 60 条", () => {
    const results = runGates(demoProject());
    expect(results).toHaveLength(60);
    expect(results.map((r) => r.no)).toEqual(GATE_CATALOG.map((g) => g.no));
    const failed = results.filter((r) => !r.passed);
    expect(failed, JSON.stringify(failed, null, 2)).toEqual([]);
    const summary = gateSummary(results);
    expect(summary).toMatchObject({ total: 60, passed: 60, failed: 0, allPassed: true });
    expect(summary.byStage["大纲"]).toEqual({ total: 14, passed: 14, failed: 0 });
    expect(summary.byStage["分镜"]).toEqual({ total: 14, passed: 14, failed: 0 });
  });
});

describe("击穿：大纲阶段", () => {
  it("O08 爽点真空：连续 4 集强度<60 被拦", () => {
    const p = demoProject();
    const outline = node(p, "outline");
    (outline.data.hookCurve as { episode: number; intensity: number }[])
      .forEach((c) => { if (c.episode >= 2 && c.episode <= 5) c.intensity = 50; });
    (outline.data.episodeContents as { index: number; intensity: number }[])
      .forEach((c) => { if (c.index >= 2 && c.index <= 5) c.intensity = 50; });
    expectBlocked(p, "O08");
  });
  it("O02 主角组超员被拦", () => {
    const p = demoProject();
    const cards = node(p, "outline").data.characterCards as Record<string, unknown>[];
    for (let i = 0; i < 4; i++) cards.push({ name: `多余主角${i}`, role: "主角", profile: "x" });
    expectBlocked(p, "O02");
  });
  it("O05 主场景超上限被拦", () => {
    const p = demoProject();
    node(p, "outline").data.mainScenes = Array.from({ length: 20 }, (_, i) => `场景${i}`);
    expectBlocked(p, "O05");
  });
  it("O07 一次性场景无复用方案被拦", () => {
    const p = demoProject();
    node(p, "scene").data.oneOff = true;
    delete node(p, "scene").data.reusePlan;
    expectBlocked(p, "O07");
  });
  it("O12 三人同框无拆解方案被拦", () => {
    const p = demoProject();
    node(p, "outline").data.trioScenes = [{ scene: "渡口三人对峙", characters: ["沈青禾", "陆则明", "船夫老周"] }];
    expectBlocked(p, "O12");
  });
  it("O14 孤儿资产未被引用被拦", () => {
    const p = demoProject();
    const orphan = structuredClone(node(p, "prop"));
    orphan.id = "prop-orphan";
    orphan.title = "没人用的道具";
    p.nodes.push(orphan);
    expectBlocked(p, "O14");
  });
});

describe("击穿：角色阶段", () => {
  it("C03 引文造假被拦", () => {
    const p = demoProject();
    node(p, "character").data.quotes = ["原文里根本没有的这句话"];
    expectBlocked(p, "C03");
  });
  it("C04 出图提示词含人名被拦", () => {
    const p = demoProject();
    node(p, "character").data.imagePrompt = "portrait of Shen Qinghe 沈青禾, teal qipao";
    expectBlocked(p, "C04");
  });
  it("C05 voicePrompt 混中文被拦", () => {
    const p = demoProject();
    node(p, "character").data.voicePrompt = "温柔沉静的女声";
    expectBlocked(p, "C05");
  });
  it("C06 来源证据造假被拦（stated 证据不在原文）", () => {
    const p = demoProject();
    node(p, "character").data.sourceTags = [{
      field: "profile", label: "造假设定", kind: "stated",
      evidence: "她天生会飞檐走壁，原文查无此句",
    }];
    expectBlocked(p, "C06");
  });
  it("C06 缺来源标注被拦", () => {
    const p = demoProject();
    delete node(p, "prop").data.sourceTags;
    expectBlocked(p, "C06");
  });
});

describe("击穿：美术阶段", () => {
  it("A01 场景锚点不足 3 个被拦", () => {
    const p = demoProject();
    node(p, "scene").data.anchors = ["只有一个锚点"];
    expectBlocked(p, "A01");
  });
  it("A03 空景提示词含人名被拦", () => {
    const p = demoProject();
    node(p, "scene").data.emptyShotPrompt = "empty ferry dock, 沈青禾 standing alone";
    expectBlocked(p, "A03");
  });
  it("A06 变体引用断裂被拦", () => {
    const p = demoProject();
    node(p, "prop").data.variantOf = "不存在的资产xyz";
    expectBlocked(p, "A06");
  });
  it("A06 道具 variants 为空被拦", () => {
    const p = demoProject();
    node(p, "prop").data.variants = [];
    expectBlocked(p, "A06");
  });
  it("A07 negativePrompt 不含 hand 被拦", () => {
    const p = demoProject();
    node(p, "prop").data.negativePrompt = "blurry, low quality";
    expectBlocked(p, "A07");
  });
});

describe("击穿：剧本阶段", () => {
  it("S01 折算与申报偏差超 15% 被拦", () => {
    const p = demoProject();
    node(p, "script").data.declaredSeconds = 100;
    expectBlocked(p, "S01");
  });
  it("S02 单句台词超 35 字被拦", () => {
    const p = demoProject();
    const beats = node(p, "script").data.beats as { kind: string; text: string }[];
    beats[1].text = "这句话故意写得特别特别长就是为了超过三十五字的上限看看门能不能拦得住它啊";
    expect(beats[1].text.length).toBeGreaterThan(35);
    expectBlocked(p, "S02");
  });
  it("S03 说话人不在本场被拦", () => {
    const p = demoProject();
    node(p, "script").data.sceneCharacters = ["沈青禾"];
    expectBlocked(p, "S03");
  });
  it("S07 动作节拍混引号台词被拦", () => {
    const p = demoProject();
    const beats = node(p, "script").data.beats as { kind: string; text: string }[];
    beats[0].text = "油灯晃动，她说“今夜还渡吗”";
    expectBlocked(p, "S07");
  });
  it("S10 光照与美术变体对不上被拦", () => {
    const p = demoProject();
    const edge = p.edges.find((e) => e.role === "scene-ref" && e.payload?.lighting)!;
    edge.payload = { ...edge.payload, lighting: "霓虹夜" };
    expectBlocked(p, "S10");
  });
});

describe("击穿：站位阶段", () => {
  it("T02 认图物件名重复被拦", () => {
    const p = demoProject();
    node(p, "staging").data.recognized = ["船篷", "船篷", "油灯", "石阶"];
    expectBlocked(p, "T02");
  });
  it("T06 坐姿落在不可坐物件被拦", () => {
    const p = demoProject();
    node(p, "staging").data.placements = [
      { who: "沈青禾", present: true, item: "固定光源", plan: { x: 0.3, y: 0.5 }, pose: "sitting", facing: "south" },
      { who: "船夫老周", present: true, plan: { x: 0.75, y: 0.3 }, pose: "standing", facing: "west" },
      { who: "陆则明", present: false, plan: { x: 0.6, y: 0.7 }, pose: "standing", facing: "north" },
    ];
    expectBlocked(p, "T06");
  });
  it("T07 站位叠人被拦", () => {
    const p = demoProject();
    node(p, "staging").data.placements = [
      { who: "沈青禾", present: true, plan: { x: 0.5, y: 0.5 }, pose: "standing", facing: "east" },
      { who: "陆则明", present: true, plan: { x: 0.51, y: 0.5 }, pose: "standing", facing: "west" },
      { who: "船夫老周", present: false, plan: { x: 0.8, y: 0.2 }, pose: "standing", facing: "south" },
    ];
    expectBlocked(p, "T07");
  });
  it("T08 群演未写明 where 被拦", () => {
    const p = demoProject();
    node(p, "staging").data.extras = { count: 3, where: "" };
    expectBlocked(p, "T08");
  });
  it("T08 群演非整数被拦", () => {
    const p = demoProject();
    node(p, "staging").data.extras = { count: 2.5, where: "码头边" };
    expectBlocked(p, "T08");
  });
});

describe("击穿：分镜阶段", () => {
  it("B02 段时长超 15s 被拦", () => {
    const p = demoProject();
    node(p, "segment").data.duration = 20;
    expectBlocked(p, "B02");
  });
  it("B04 台词装不进段被拦", () => {
    const p = demoProject();
    node(p, "segment").data.duration = 3;
    expectBlocked(p, "B04");
  });
  it("B06 同框 4 人无拆解方案被拦", () => {
    const p = demoProject();
    const shots = node(p, "segment").data.shots as Record<string, unknown>[];
    shots[0].subjects = ["沈青禾", "陆则明", "船夫老周", "路人甲"];
    expectBlocked(p, "B06");
  });
  it("B09 运镜不在词表被拦", () => {
    const p = demoProject();
    const shots = node(p, "segment").data.shots as { composition: Record<string, string> }[];
    shots[0].composition.movement = "旋转跳跃";
    expectBlocked(p, "B09");
  });
  it("B14 引用类型对账：character-ref 源不是角色被拦", () => {
    const p = demoProject();
    const edge = p.edges.find((e) => e.role === "character-ref")!;
    edge.source = node(p, "scene").id;
    expectBlocked(p, "B14");
  });
  it("B11 台词逐字：编译器丢台词时被拦（模拟 compiler 回归）", async () => {
    vi.resetModules();
    vi.doMock("../lib/compiler", () => ({
      compileSegment: () => ({ protocol: "seedance", prompt: "[Seedance] 没有台词的提示词", references: [] }),
      buildSrt: () => "",
    }));
    try {
      const fresh = await import("../lib/gates");
      const r = fresh.runGates(demoProject()).find((x) => x.no === "B11");
      expect(r?.passed).toBe(false);
      expect(r?.message).toContain("提示词缺台词");
    } finally {
      vi.doUnmock("../lib/compiler");
      vi.resetModules();
    }
  });
});
