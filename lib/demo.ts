import type { CanvasEdge, CanvasNode, LaneId, NodeType, Project } from "./types";

let seq = 0;
function node(
  type: NodeType, title: string, lane: LaneId, x: number, y: number,
  data: Record<string, unknown> = {}, status: CanvasNode["status"] = "completed",
): CanvasNode {
  return {
    id: `${type}-${++seq}`, type, title, lane, position: { x, y }, status,
    data, takes: [], activeTakeIndex: -1, lastCost: 0, gateResults: [], revision: 1,
  };
}
const edge = (source: string, target: string, role: CanvasEdge["role"], payload?: Record<string, unknown>): CanvasEdge =>
  ({ id: `e-${source}-${target}-${role}`, source, target, role, payload });

/** 内置一集演示：《渡口》第 1 集，90 秒，3 段分镜，全流程可走通（Mock 生成） */
export function demoProject(): Project {
  seq = 0;
  const source = node("source", "小说《渡口》原文", "adapt", 40, 30, { chapters: 120, chars: 512000 });
  const outline = node("outline", "大纲五件套 · 第1集", "adapt", 340, 30, {
    adaptation: "保留渡口相遇主线，压缩支线人物",
    characters: ["沈青禾", "陆则明", "船夫老周"],
    hooks: ["第1集冷开场：船沉前夜的信", "爽点间隔≤3集"],
    episodeSynopsis: "沈青禾夜渡回乡，船上与陆则明重逢，信件悬念收尾",
    assetList: ["角色3", "场景2", "道具2"],
    hook: "船沉前夜的信", suspense: "信里写了谁的名字？",
  });
  const heroine = node("character", "沈青禾（女主）", "assets", 40, 240, {
    profile: "26岁，青布旗袍，眉心小痣", anchorVersion: 2, anchor: "正面全身锚点图 v2",
    views: ["正脸大头照", "90°侧面", "背面"], voicePrompt: "young woman, calm, slight Jiangnan accent",
    consistencyLock: true,
  });
  const hero = node("character", "陆则明（男主）", "assets", 340, 240, {
    profile: "30岁，长衫，左手旧伤疤", anchorVersion: 1, anchor: "正面全身锚点图 v1",
    views: ["正脸大头照", "90°侧面"], voicePrompt: "young man, low voice, restrained",
    consistencyLock: true,
  });
  const ferry = node("scene", "夜渡口场景", "assets", 640, 240, {
    anchors: ["补丁船篷", "歪脖子柳树", "石阶青苔", "油灯木桩"],
    lightingVariants: ["月夜", "晨雾"], emptyShot: "空景图 v1（无人）",
  });
  const letter = node("prop", "未寄出的信", "assets", 940, 240, {
    variants: ["完好", "沾水"], scalePhrase: "palm-sized envelope", whiteBg: "白底图 v1（无手）",
  });
  const script = node("script", "第1集剧本 · 场1 夜渡口", "script", 340, 450, {
    beats: [
      { kind: "action", text: "油灯晃动，沈青禾提着行李走下石阶" },
      { kind: "dialogue", speaker: "沈青禾", text: "老周，今夜还渡吗？" },
      { kind: "dialogue", speaker: "船夫老周", text: "渡。就是这风，怕是要变天。" },
      { kind: "action", text: "陆则明从船篷后走出，两人对视" },
      { kind: "dialogue", speaker: "陆则明", text: "青禾，三年了。" },
      { kind: "vo", speaker: "沈青禾", text: "他手里，攥着我没寄出的那封信。" },
    ],
    hookBeat: 0, suspenseBeat: 5, targetSeconds: 90,
  });
  const staging = node("staging", "场1 开场站位", "staging", 640, 660, {
    recognized: ["石阶", "木船", "油灯木桩", "柳树"],
    placements: [
      { who: "沈青禾", where: "石阶下段偏东", pose: "站立面西" },
      { who: "船夫老周", where: "船尾", pose: "坐姿面东" },
      { who: "陆则明", where: "船篷后（后进场）", pose: "站立" },
    ],
    blockingSentence: "沈青禾立于石阶下段偏东面西，老周坐船尾面东，陆则明开场不在画面内、后从船篷后走出。",
  });
  const seg = (i: number, x: number, dur: number, beats: [number, number], frame: string) =>
    node("segment", `分镜段 ${i}（${dur}s）`, "storyboard", x, 870, {
      duration: dur, sceneIndex: 0, beatRange: beats,
      shots: (dur === 15 ? [5, 5, 5] : dur === 13 ? [4, 4, 5] : [4, 4, 4]).map((d, i) => ({
        duration: d, frame: i === 0 ? frame : `${frame}（切${i + 1}）`,
        composition: { shotSize: i === 0 ? "中景" : "近景", angle: "平视", movement: i === 0 ? "缓推" : "固定", lighting: "月夜油灯", subject: "沈青禾", background: "夜渡口" },
      })),
      soundscape: "江水、风声、远处犬吠", music: "低弦乐铺底",
    }, "idle");
  const seg1 = seg(1, 40, 12, [0, 1], "沈青禾提行李走下石阶，油灯在风里晃");
  const seg2 = seg(2, 340, 15, [2, 3], "老周撑篙，陆则明从船篷后走出");
  const seg3 = seg(3, 640, 13, [4, 5], "两人对视，陆则明攥着信的手特写");
  const voice = node("voice", "配音 · 第1集台词", "film", 40, 1080, {
    lines: [
      { speaker: "沈青禾", text: "老周，今夜还渡吗？" },
      { speaker: "船夫老周", text: "渡。就是这风，怕是要变天。" },
      { speaker: "陆则明", text: "青禾，三年了。" },
      { speaker: "沈青禾", text: "他手里，攥着我没寄出的那封信。" },
    ],
  }, "idle");
  const editor = node("editor", "剪辑 · 多轨时间线", "film", 340, 1080, {
    tracks: ["视频轨", "配音轨", "BGM轨", "音效轨", "字幕轨"], aspect: "9:16", resolution: "720p",
  }, "idle");
  const qc = node("qc", "成片 QC 与导出", "film", 640, 1080, {
    checks: ["一致性抽帧比对", "站位核对", "台词逐字/字幕对齐", "时长/分辨率/音量/黑帧"],
  }, "idle");

  const nodes = [source, outline, heroine, hero, ferry, letter, script, staging, seg1, seg2, seg3, voice, editor, qc];
  const edges: CanvasEdge[] = [
    edge(source.id, outline.id, "structure"),
    edge(outline.id, heroine.id, "structure"), edge(outline.id, hero.id, "structure"),
    edge(outline.id, ferry.id, "structure"), edge(outline.id, letter.id, "structure"),
    edge(outline.id, script.id, "structure"),
    edge(script.id, staging.id, "structure"), edge(ferry.id, staging.id, "scene-ref"),
    ...[seg1, seg2, seg3].flatMap((s) => [
      edge(script.id, s.id, "beat-claim", { sceneIndex: 0, beatStart: (s.data.beatRange as number[])[0], beatEnd: (s.data.beatRange as number[])[1] }),
      edge(heroine.id, s.id, "character-ref", { view: "全身", anchorVersion: 2 }),
      edge(ferry.id, s.id, "scene-ref", { lighting: "月夜" }),
    ]),
    edge(hero.id, seg2.id, "character-ref", { view: "全身", anchorVersion: 1 }),
    edge(hero.id, seg3.id, "character-ref", { view: "大头照", anchorVersion: 1 }),
    edge(letter.id, seg3.id, "prop-ref", { variant: "完好" }),
    edge(staging.id, seg1.id, "blocking"),
    edge(script.id, voice.id, "structure"),
    edge(heroine.id, voice.id, "voice"), edge(hero.id, voice.id, "voice"),
    ...[seg1, seg2, seg3].map((s) => edge(s.id, editor.id, "upstream")),
    edge(voice.id, editor.id, "upstream"),
    edge(editor.id, qc.id, "upstream"),
  ];

  return {
    id: "demo-dukou", title: "《渡口》· 第 1 集",
    meta: { genre: "年代情感", episodes: 60, episodeSeconds: 90, aspect: "9:16", style: "写实电影感", budget: 60 },
    novel: { text: "（演示原文占位：导入小说后此处保存全文与章节索引）", chapters: 120 },
    nodes, edges,
    confirmGates: [
      { id: "skeleton", label: "骨架拍板", approved: false },
      { id: "anchor", label: "锚点确认", approved: false },
      { id: "quote", label: "报价批准", approved: false },
      { id: "final-review", label: "成片复核", approved: false },
    ],
    quotes: [], ledger: [],
    providers: [
      { id: "mock", name: "Mock 生成器（无 Key 演示）", channel: "local", group: "demo", apiKey: "", purposes: ["text", "image", "video", "voice"], script: "builtin:mock", enabled: true },
      { id: "seedance", name: "Seedance（火山方舟 BYOK）", channel: "volcengine-ark", group: "video", apiKey: "", purposes: ["video"], script: "builtin:seedance", enabled: false },
      { id: "minimax-h3", name: "MiniMax H3（BYOK）", channel: "minimax", group: "video", apiKey: "", purposes: ["video"], script: "builtin:minimax-h3", enabled: false },
      { id: "tts", name: "TTS 配音（BYOK）", channel: "custom", group: "voice", apiKey: "", purposes: ["voice"], script: "builtin:tts", enabled: false },
    ],
    revision: 1,
  };
}
