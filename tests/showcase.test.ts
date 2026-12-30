import { describe, expect, it } from "vitest";
import { demoProject } from "@/lib/demo";
import { runGates } from "@/lib/gates";
import { buildQuote, executeQuote } from "@/lib/project";
import { testQuoteExecutor } from "./fake-provider";
import {
  CHANGAN_EPISODES, DUKOU_EPISODES, GUIDE_STEPS, NODE_W, STAGES,
  buildSkeletonProject, changanDemoProject, coverForGenre, extractLeads,
  findFreeSlot, generateEpisodeContents, hasOverlap, layoutStageNodes,
  assetImage, characterImage, frameImage, heroForProject, isPortraitAspect, loglineFor, nodeHeight,
  posterForProject, previewForNode, projectProgress, resolveOverlaps, sceneImage,
  spentOf, stageIndexForType, videoUrlOfNode,
} from "@/lib/showcase";

describe("分集卡画幅自适应", () => {
  it("竖屏左右结构，横屏/方屏上下结构", () => {
    expect(isPortraitAspect("9:16")).toBe(true);
    expect(isPortraitAspect("3:4")).toBe(true);
    expect(isPortraitAspect("16:9")).toBe(false);
    expect(isPortraitAspect("1:1")).toBe(false);
    expect(isPortraitAspect("4:3")).toBe(false);
    expect(isPortraitAspect("")).toBe(false);
  });
});

describe("封面配色与宣传语（按题材自动生成，稳定无随机）", () => {
  it("不同题材配色不同，同输入结果稳定", () => {
    const a = coverForGenre("古装悬疑", "长安夜行人");
    const b = coverForGenre("古装悬疑", "长安夜行人");
    const c = coverForGenre("甜宠喜剧", "长安夜行人");
    expect(a).toEqual(b);
    expect(a.from).not.toBe(c.from);
    expect(a.accent).toMatch(/^#/);
    expect(coverForGenre("", "x").label).toBe("深空灰暖金");
  });
  it("宣传语按题材生成且不含占位词", () => {
    for (const g of ["年代情感", "古装悬疑", "都市逆袭", "科幻末世", ""]) {
      const s = loglineFor("渡口", g);
      expect(s.length).toBeGreaterThan(8);
      expect(s).not.toContain("待定");
      expect(loglineFor("渡口", g)).toBe(s);
    }
  });
});

describe("主演提取", () => {
  it("从角色节点提取姓名与定位", () => {
    const leads = extractLeads(demoProject().nodes);
    expect(leads.map((l) => l.name)).toEqual(["沈青禾", "陆则明", "船夫老周"]);
    expect(leads[0].role).toBe("女主");
  });
  it("无角色节点时回退大纲人物卡", () => {
    const p = changanDemoProject();
    const leads = extractLeads(p.nodes.filter((n) => n.type !== "character"));
    expect(leads.map((l) => l.name)).toContain("裴行之");
  });
});

describe("十阶段布局与防重叠", () => {
  it("阶段顺序为大纲→QC 十列，类型映射正确", () => {
    expect(STAGES.map((s) => s.label)).toEqual(
      ["大纲", "角色", "美术", "剧本", "站位", "分镜", "生成", "配音", "剪辑", "QC"]);
    expect(stageIndexForType("outline")).toBe(0);
    expect(stageIndexForType("video")).toBe(6);
    expect(stageIndexForType("qc")).toBe(9);
  });
  it("layoutStageNodes 同列不重叠、列 x 递增", () => {
    const p = demoProject();
    const layout = layoutStageNodes(p.nodes);
    const placed = p.nodes.map((n) => ({ ...n, position: layout[n.id] }));
    expect(hasOverlap(placed)).toBe(false);
    const outlineX = layout[p.nodes.find((n) => n.type === "outline")!.id].x;
    const videoX = layout[p.nodes.find((n) => n.type === "video")!.id].x;
    expect(videoX).toBeGreaterThan(outlineX);
  });
  it("演示案例《长安夜行人》第1集节点完整且布局在十列视口范围内", () => {
    const p = changanDemoProject();
    const ep1 = p.episodes![0];
    const visible = p.nodes.filter((n) => ep1.nodeIds.includes(n.id));
    expect(visible.length).toBe(p.nodes.length);
    expect(visible.length).toBeGreaterThanOrEqual(18);
    for (const n of visible) {
      expect(Number.isFinite(n.position.x)).toBe(true);
      expect(Number.isFinite(n.position.y)).toBe(true);
      expect(n.position.x).toBeGreaterThanOrEqual(0);
      expect(n.position.y).toBeGreaterThanOrEqual(0);
      expect(n.position.x).toBeLessThan(48 + 10 * 308);
    }
    expect(hasOverlap(visible)).toBe(false);
    // 十个阶段列都有节点，fitView 后全流程可见
    const cols = new Set(visible.map((n) => stageIndexForType(n.type)));
    expect(cols.size).toBe(10);
  });
  it("resolveOverlaps 把重叠节点推开且不改 x", () => {
    const nodes = [
      { id: "a", type: "segment" as const, position: { x: 100, y: 100 } },
      { id: "b", type: "segment" as const, position: { x: 100, y: 120 } },
      { id: "c", type: "voice" as const, position: { x: 900, y: 100 } },
    ];
    expect(hasOverlap(nodes)).toBe(true);
    const out = resolveOverlaps(nodes);
    expect(out.b.x).toBe(100);
    expect(out.b.y).toBeGreaterThanOrEqual(100 + nodeHeight(nodes[0]));
    expect(out.c).toEqual({ x: 900, y: 100 });
    expect(hasOverlap(nodes.map((n) => ({ ...n, position: out[n.id] })))).toBe(false);
    expect(NODE_W).toBeGreaterThan(0);
  });
  it("findFreeSlot 落在其阶段列底部空位", () => {
    const p = demoProject();
    const slot = findFreeSlot(p.nodes, "video");
    const videos = p.nodes.filter((n) => n.type === "video");
    expect(slot.x).toBe(videos[0].position.x);
    expect(slot.y).toBeGreaterThan(Math.max(...videos.map((v) => v.position.y)));
  });
  it("节点预览为真实图片：分镜帧 cover、角色三视图 contain 完整", () => {
    const proj = demoProject();
    const seg = proj.nodes.find((n) => n.type === "segment")!;
    const pv = previewForNode(seg, "年代情感", "9:16", proj.title);
    expect(pv.image).toMatch(/^\/assets\/frame-[123]\.jpg$/);
    expect(pv.fit).toBe("cover");
    expect(pv.ratio).toBe("9:16");
    expect(pv.caption).toContain("石阶");
    const hero = proj.nodes.find((n) => n.type === "character")!;
    const cv = previewForNode(hero, "年代情感", "9:16", proj.title);
    expect(cv.image).toBe("/assets/char-shenqinghe.jpg");
    expect(cv.fit).toBe("contain");
    for (const n of proj.nodes) {
      expect(previewForNode(n, proj.meta.genre, proj.meta.aspect, proj.title).image)
        .toMatch(/^\/assets\/.+\.jpg$/);
    }
  });
  it("海报按标题匹配渡口/长安，新建按题材用场景图或 generic", () => {
    expect(posterForProject("《渡口》", "年代情感")).toBe("/assets/poster-dukou.jpg");
    expect(posterForProject("长安夜行人", "古装悬疑")).toBe("/assets/poster-changan.jpg");
    expect(posterForProject("新剧", "古装武侠")).toBe("/assets/scene-changan.jpg");
    expect(posterForProject("新剧", "年代情感")).toBe("/assets/scene-ferry.jpg");
    expect(posterForProject("新剧", "都市逆袭")).toBe("/assets/poster-generic.jpg");
    expect(heroForProject("渡口", "年代情感")).toBe("/assets/scene-ferry.jpg");
    expect(heroForProject("长安夜行人", "古装悬疑")).toBe("/assets/scene-changan.jpg");
  });
  it("主演三视图精确匹配，资产墙与分镜帧有真实图", () => {
    expect(characterImage("沈青禾（女主）")).toBe("/assets/char-shenqinghe.jpg");
    expect(characterImage("陆则明")).toBe("/assets/char-luzeming.jpg");
    expect(characterImage("裴行之")).toBe("/assets/char-peixingzhi.jpg");
    expect(characterImage("新人甲")).toMatch(/^\/assets\/char-.+\.jpg$/);
    expect(sceneImage("长安夜街", "")).toBe("/assets/scene-changan.jpg");
    expect(sceneImage("夜渡口场景", "")).toBe("/assets/scene-ferry.jpg");
    expect(assetImage("道具", "未寄出的信")).toBe("/assets/prop-letter-plaque.jpg");
    expect(frameImage("分镜段 2")).toBe("/assets/frame-2.jpg");
  });
  it("视频可播放 URL 只认当前 Take/数据字段的真实 URL，无视频返回 null 不假播", () => {
    const video = demoProject().nodes.find((n) => n.type === "video")!;
    expect(videoUrlOfNode(video)).toBeNull();
    const withTake = {
      ...video,
      takes: [{ id: "t1", createdAt: "", model: "m", providerId: "p", prompt: "",
        params: {}, inputFingerprint: "", output: "https://cdn.example.com/v.mp4?sig=1", cost: 1 }],
      activeTakeIndex: 0,
    };
    expect(videoUrlOfNode(withTake)).toBe("https://cdn.example.com/v.mp4?sig=1");
    // 描述文本不是 URL；非视频节点不取
    expect(videoUrlOfNode({ ...withTake, takes: [{ ...withTake.takes[0], output: "已生成视频段" }] }))
      .toBeNull();
    expect(videoUrlOfNode({ ...withTake, type: "segment" as const })).toBeNull();
    expect(videoUrlOfNode({ ...video, data: { ...video.data, videoUrl: "/media/a.webm" } }))
      .toBe("/media/a.webm");
  });
});

describe("分集真实内容生成", () => {
  it("《渡口》前 6 集手写梗概具体、无占位词", () => {
    expect(DUKOU_EPISODES.length).toBeGreaterThanOrEqual(6);
    for (const c of DUKOU_EPISODES.slice(0, 6)) {
      expect(c.synopsis.length).toBeGreaterThan(30);
      expect(c.hook.length).toBeGreaterThan(3);
      expect(c.suspense).toContain("？");
      expect(JSON.stringify(c)).not.toMatch(/待定|待设定/);
    }
  });
  it("生成器为任意集数产出具体梗概且引用主角名", () => {
    const contents = generateEpisodeContents({ title: "测试剧", genre: "都市逆袭", episodes: 24 });
    expect(contents).toHaveLength(24);
    for (const c of contents) {
      expect(c.synopsis.length).toBeGreaterThan(30);
      expect(JSON.stringify(c)).not.toMatch(/待定|待设定/);
      expect(c.intensity).toBeGreaterThanOrEqual(50);
      expect(c.intensity).toBeLessThanOrEqual(99);
    }
    expect(contents[0].synopsis).toContain("江晚棠");
    // 结果稳定
    expect(generateEpisodeContents({ title: "测试剧", genre: "都市逆袭", episodes: 24 })).toEqual(contents);
  });
  it("手写内容优先，超出部分续写", () => {
    const contents = generateEpisodeContents({
      title: "渡口", genre: "年代情感", episodes: 60, handwritten: DUKOU_EPISODES,
    });
    expect(contents).toHaveLength(60);
    expect(contents[0].title).toBe("夜渡重逢");
    expect(contents[59].synopsis.length).toBeGreaterThan(30);
  });
});

describe("新建项目骨架（五件套初稿 + 视频节点）", () => {
  const p = buildSkeletonProject({
    title: "雾桥", genre: "悬疑推理", episodes: 18, episodeSeconds: 90,
    aspect: "9:16", budget: 100, novelText: "第一章 雾起\n桥洞下传来敲击声。",
  });
  it("五件套齐全且过质量门", () => {
    const failed = runGates(p).filter((r) => !r.passed);
    expect(failed, JSON.stringify(failed)).toEqual([]);
    const outline = p.nodes.find((n) => n.type === "outline")!;
    expect(outline.data.logline).toBeTruthy();
    expect((outline.data.characterCards as unknown[]).length).toBe(3);
    expect((outline.data.hookCurve as unknown[]).length).toBe(18);
    expect(JSON.stringify(outline.data)).not.toMatch(/待定|待设定/);
  });
  it("每分镜段对应一个视频节点，集梗概写入 episodes", () => {
    const segs = p.nodes.filter((n) => n.type === "segment");
    const videos = p.nodes.filter((n) => n.type === "video");
    expect(videos).toHaveLength(segs.length);
    for (const v of videos) {
      expect(segs.some((s) => s.id === v.data.segmentId)).toBe(true);
      expect(p.edges.some((e) => e.source === v.data.segmentId && e.target === v.id)).toBe(true);
    }
    expect(p.episodes).toHaveLength(18);
    expect(p.episodes![0].synopsis!.length).toBeGreaterThan(30);
    expect(p.episodes![0].hook).toBeTruthy();
    expect(p.episodes![17].suspense).toBeTruthy();
  });
  it("报价仍按分镜段+配音计，生成后视频节点同步完成", async () => {
    const q = buildQuote(p);
    expect(q.lines).toHaveLength(4);
    const done = await executeQuote(p, q, testQuoteExecutor);
    expect(done.nodes.filter((n) => n.type === "video").every((n) => n.status === "completed")).toBe(true);
    expect(done.nodes.filter((n) => n.type === "video").every((n) => n.takes.length === 1)).toBe(true);
    expect(spentOf(done)).toBeCloseTo(q.total);
  });
  it("角色四格三视图完整", () => {
    for (const c of p.nodes.filter((n) => n.type === "character")) {
      expect(c.data.views).toHaveLength(4);
    }
  });
});

describe("演示案例《长安夜行人》", () => {
  const p = changanDemoProject();
  it("12 集、主角与关键资产齐全、过质量门", () => {
    expect(p.meta.episodes).toBe(12);
    expect(p.episodes).toHaveLength(12);
    expect(extractLeads(p.nodes).map((l) => l.name)).toEqual(["裴行之", "沈砚", "老刘"]);
    expect(p.nodes.some((n) => n.title.includes("长安夜街"))).toBe(true);
    expect(p.nodes.some((n) => n.title.includes("铜更牌"))).toBe(true);
    expect(p.novel.text).toContain("铜更牌");
    const failed = runGates(p).filter((r) => !r.passed);
    expect(failed, JSON.stringify(failed)).toEqual([]);
    expect(CHANGAN_EPISODES).toHaveLength(12);
    expect(p.episodes![0].synopsis).toContain("铜更牌");
  });
  it("引导 8 步顺序完整", () => {
    expect(GUIDE_STEPS.map((s) => s.title)).toEqual(
      ["立项", "拍板骨架", "定锚点", "剧本分镜质量门", "报价批准", "生成", "剪辑 QC", "成片导出"]);
    for (const s of GUIDE_STEPS) {
      expect(s.desc.length).toBeGreaterThan(20);
      expect(s.action.length).toBeGreaterThan(2);
    }
  });
});

describe("演示集《渡口》同步后结构", () => {
  it("60 集带梗概、视频节点补齐、进度可算", () => {
    const p = demoProject();
    expect(p.episodes).toHaveLength(60);
    expect(p.episodes!.slice(0, 6).every((e) => (e.synopsis ?? "").length > 30)).toBe(true);
    expect(p.episodes![1].status).toBe("empty");
    expect(p.nodes.filter((n) => n.type === "video")).toHaveLength(3);
    const prog = projectProgress(p);
    expect(prog.totalEpisodes).toBe(60);
    expect(prog.percent).toBeGreaterThan(0);
    expect(prog.budget).toBe(60);
  });
});

import {
  PITCH_SECTIONS, assetCostShares, benchmarkRows, pitchImpact, pitchRisks,
  relationshipEdges, sellingPoints,
} from "@/lib/showcase";

describe("企划案纯函数（卖点/关系/成本占比/风险/对标/影响）", () => {
  it("五章顺序与 scope 对齐局部重生成接口", () => {
    expect(PITCH_SECTIONS.map((s) => s.label)).toEqual(
      ["改编说明", "人物表", "爽点表", "分集梗概", "资产清单"]);
    expect(PITCH_SECTIONS.map((s) => s.scope)).toEqual([
      "outline.adaptation", "outline.characters", "outline.shuangdian",
      "outline.episodeSynopsis", "outline.assetList"]);
  });
  it("卖点三卡与人物关系图数据", () => {
    const p = changanDemoProject();
    const outline = p.nodes.find((n) => n.type === "outline")!;
    const contents = outline.data.episodeContents as never[];
    const sells = sellingPoints({
      title: p.title, genre: p.meta.genre, episodes: 12, episodeSeconds: 90,
      style: p.meta.style, contents: contents as never,
    });
    expect(sells.map((s) => s.title)).toEqual(["题材红利", "爽点机制", "视觉风格"]);
    expect(sells[1].body).toContain("爆点集");
    const rels = relationshipEdges(extractLeads(p.nodes));
    expect(rels[0].from).toBe("裴行之");
    expect(rels.map((r) => r.to)).toEqual(["沈砚", "老刘"]);
  });
  it("资产成本占比合计约 100 且角色最高", () => {
    const shares = assetCostShares([
      { kind: "角色", name: "甲", detail: "" }, { kind: "角色", name: "乙", detail: "" },
      { kind: "场景", name: "夜街", detail: "" }, { kind: "道具", name: "铜牌", detail: "" },
    ], 100);
    expect(shares.reduce((s, a) => s + a.share, 0)).toBeGreaterThanOrEqual(98);
    expect(shares[0].kind).toBe("角色");
    expect(shares[0].estCost).toBeGreaterThan(0);
  });
  it("风险与对标：弱钩子被标黄，对标行完整", () => {
    const contents = generateEpisodeContents({ title: "测试", genre: "悬疑推理", episodes: 12 });
    const risks = pitchRisks({ contents, assetShares: [], episodes: 12, budget: 120 });
    expect(risks.length).toBeGreaterThan(0);
    const weak = [{ index: 1, title: "弱", synopsis: "平淡", hook: "弱钩子", suspense: "?", intensity: 50 }];
    expect(pitchRisks({ contents: weak, assetShares: [], episodes: 60, budget: 30 })
      .some((r) => r.title.includes("弱钩子"))).toBe(true);
    const bench = benchmarkRows({ contents, episodes: 12, episodeSeconds: 90 });
    expect(bench.map((b) => b.label)).toEqual(["总集数", "单集时长", "平均爽点强度", "爆点集间隔"]);
  });
  it("改动影响：过期节点、受影响集与重跑预估", () => {
    const p = changanDemoProject();
    expect(pitchImpact(p).staleNodes).toEqual([]);
    const seg = p.nodes.find((n) => n.type === "segment")!;
    seg.status = "stale";
    const impact = pitchImpact(p);
    expect(impact.staleNodes.map((n) => n.id)).toEqual([seg.id]);
    expect(impact.affectedEpisodes).toContain(1);
    expect(impact.rerunEstimate).toBeCloseTo(Number(seg.data.duration) * 0.25, 2);
  });
});

describe("检查器逐节点细节（Muse 版骨架）", () => {
  it("12 类节点齐全，角色 PROFILE 六字段与四格三视图", () => {
    const p = demoProject();
    const types = new Set(p.nodes.map((n) => n.type));
    for (const t of ["source","outline","character","scene","prop","script","staging","segment","video","voice","editor","qc"])
      expect(types.has(t as never)).toBe(true);
    const heroine = p.nodes.find((n) => n.type === "character")!;
    for (const k of ["appearance","costume","personality","voiceDesc","profile","voicePrompt"])
      expect(String(heroine.data[k] ?? "").length).toBeGreaterThan(3);
    expect(heroine.data.views).toEqual(["正面全身","正脸大头照","90°侧面","背面"]);
    expect(heroine.data.anchorVersion).toBe(2);
  });
});
