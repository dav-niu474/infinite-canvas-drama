import { describe, expect, it } from "vitest";
import { demoProject } from "@/lib/demo";
import {
  applyPlacementMove, generateBlockingSentence, mockRecognizeScene, normalizeStagingData,
} from "@/lib/staging";
import {
  collectSourceTags, filterSourceTags, sourceTagStats, unverifiedStatedTags,
  withDefaultSourceTags,
} from "@/lib/source-tags";
import { parseRecognizeOutput, recognizeSceneImage } from "@/lib/server/adapters/vision";
import { mockAdapter } from "@/lib/server/adapters/mock";
import { openAITextAdapter } from "@/lib/server/adapters/text";

describe("开场站位：走位句程序生成与拖拽落位", () => {
  it("走位句按场景方位生成，含不在场与群演声明", () => {
    const sentence = generateBlockingSentence([
      { who: "沈青禾", present: true, item: "石阶", side: "south", plan: { x: .5, y: .8 }, pose: "standing", facing: "north" },
      { who: "陆则明", present: false, plan: { x: .8, y: .5 }, pose: "standing", facing: "west", enterFrom: "east" },
    ], { count: 0, where: "" }, "夜渡口");
    expect(sentence).toContain("夜渡口开场");
    expect(sentence).toContain("沈青禾在石阶南侧站立，朝北");
    expect(sentence).toContain("陆则明开场不在场，后从东侧进场");
    expect(sentence).toContain("无群演");
  });

  it("拖拽落位吸附最近认图物件并重算走位句", () => {
    const p = demoProject();
    const node = p.nodes.find((n) => n.type === "staging")!;
    const data = normalizeStagingData(node.data, "夜渡口场景");
    expect(data.recognized.length).toBeGreaterThanOrEqual(4);
    const item = data.recognized[0];
    const moved = applyPlacementMove(data, data.placements[0].who, {
      x: item.plan.x + 0.05, y: item.plan.y + 0.05,
    });
    const pl = moved.placements[0];
    expect(pl.present).toBe(true);
    expect(pl.item).toBe(item.name);
    expect(moved.blockingSentence).toContain(item.name);
  });

  it("Mock 认图返回 4–20 件并标草稿", () => {
    const r = mockRecognizeScene({ sceneName: "夜渡口", anchors: ["补丁船篷", "油灯木桩"] });
    expect(r.recognized.length).toBeGreaterThanOrEqual(4);
    expect(r.recognized.length).toBeLessThanOrEqual(20);
    expect(r.readFrom).toBe("prompt");
    expect(r.note).toContain("Mock");
  });
});

describe("识图适配器", () => {
  it("Mock 显式选择返回示例识别", async () => {
    const out = await recognizeSceneImage(mockAdapter, { apiKey: "" }, {
      sceneName: "夜渡口", anchors: ["船篷"], idempotencyKey: "t1",
    });
    expect(out.readFrom).toBe("prompt");
    expect(out.recognized.length).toBeGreaterThanOrEqual(4);
  });

  it("真实模型无图明确报错，不静默 Mock", async () => {
    await expect(recognizeSceneImage(openAITextAdapter, { apiKey: "k" }, {
      sceneName: "夜渡口", idempotencyKey: "t2",
    })).rejects.toThrow(/imageUrl/);
  });

  it("解析模型 JSON 并校验件数/重名", () => {
    const items = Array.from({ length: 5 }, (_, i) => ({
      name: `物件${i}`, box: { x: .1, y: .1, w: .2, h: .2 },
      plan: { x: .2 + i * .1, y: .5 }, sittable: i === 0,
    }));
    expect(parseRecognizeOutput(JSON.stringify({ recognized: items }), "x")).toHaveLength(5);
    expect(() => parseRecognizeOutput(JSON.stringify({ recognized: items.slice(0, 2) }), "x"))
      .toThrow(/4–20/);
    const dup = items.map((i) => ({ ...i, name: "同名" }));
    expect(() => parseRecognizeOutput(JSON.stringify({ recognized: dup }), "x")).toThrow(/重名/);
  });
});

describe("来源标注", () => {
  it("演示集带标注，stated 证据能在原文逐字找到", () => {
    const p = demoProject();
    const tags = collectSourceTags(p);
    expect(tags.length).toBeGreaterThanOrEqual(8);
    const stats = sourceTagStats(tags);
    expect(stats.stated).toBeGreaterThan(0);
    expect(stats.inferred).toBeGreaterThan(0);
    expect(unverifiedStatedTags(tags, p.novel.text)).toEqual([]);
  });

  it("筛选只看推断项", () => {
    const tags = collectSourceTags(demoProject());
    const inferred = filterSourceTags(tags, "inferred");
    expect(inferred.length).toBeGreaterThan(0);
    expect(inferred.every((t) => t.kind === "inferred")).toBe(true);
  });

  it("造假 stated 证据被对账拦下", () => {
    const p = demoProject();
    const bad = [{ field: "profile", label: "假", kind: "stated" as const, evidence: "原文里根本没有这句话" }];
    expect(unverifiedStatedTags(bad, p.novel.text)).toHaveLength(1);
  });

  it("withDefaultSourceTags 不覆盖已有标注、不改入参", () => {
    const p = demoProject();
    const before = JSON.stringify(p.nodes[2].data.sourceTags);
    const again = withDefaultSourceTags(p);
    expect(JSON.stringify(again.nodes[2].data.sourceTags)).toBe(before);
  });
});
