/**
 * 阶段提示词模板（按 shuohao-skills 逻辑内置）：模型只做创作判断，
 * 时长折算/认领校验/缺图清单等确定性工作由代码质量门完成。
 * 模板可用 {{变量}} 占位，用户在配置页编辑后存 db.promptTemplates 覆盖默认。
 */

export type StageId =
  | "outline" | "character" | "art" | "script" | "staging" | "storyboard"
  | "anchor" | "video" | "voice" | "editor" | "qc";

export const STAGE_LABEL: Record<StageId, string> = {
  outline: "① 改编大纲五件套", character: "② 角色设定", art: "③ 美术设定",
  script: "④ 剧本", staging: "⑤ 开场站位", storyboard: "⑥ 分镜",
  anchor: "锚点图+三视图派生", video: "视频逐段生成", voice: "配音",
  editor: "剪辑合成", qc: "QC 与导出",
};

export const TEXT_STAGES: StageId[] = ["outline", "character", "art", "script", "staging", "storyboard"];

const JSON_RULE = "只输出一个 JSON 对象，不要 Markdown 代码围栏，不要解释文字。字段缺失时用空字符串/空数组，不要编造不存在的原文情节；推断内容在对应字段加「（推断）」标注。";

export const DEFAULT_PROMPT_TEMPLATES: Record<string, string> = {
  outline: `你是短剧改编策划。把小说改编成 {{episodes}} 集、每集约 {{episodeSeconds}} 秒的竖屏短剧（{{aspect}}，题材：{{genre}}，风格：{{style}}）。
划分集数按叙事单元而非平均分章节：每集必须有开场钩子（前3拍冷开场兑现）、中段推进、结尾悬念；小爽点每集至少一个，大爽点间隔不超过3集。
输出大纲五件套 JSON：
{"adaptation":"改编说明：保留什么/压缩什么/支线如何合并","characters":["人物名"],"characterCards":[{"name":"","role":"女主/男主/配角","profile":"年龄外貌服装标志物","arc":"人物弧线"}],"hooks":["第1集：钩子"],"hookCurve":[{"episode":1,"intensity":8,"label":"钩子"}],"episodeSynopsis":"第1集梗概","episodeContents":[{"index":1,"title":"","synopsis":"","hook":"","suspense":"","intensity":8}],"assetList":["角色 N：…","场景 1：…","道具 1：…"],"assetCards":[{"kind":"角色/场景/道具","name":"","detail":""}],"hook":"第1集钩子","suspense":"第1集结尾悬念","logline":"一句话宣传语"}
episodeContents 必须覆盖全部 {{episodes}} 集。${JSON_RULE}
小说原文（节选）：
{{novel}}`,
  character: `你是短剧角色设定师。基于大纲人物表，为每个角色补全可生成设定：外貌锚点（年龄/发型/服装/标志物，须可视化）、性格与说话方式、英文音色提示词、一致性锁定项。单根锚点派生三视图，设定必须前后一致。
大纲：{{outline}}
输出 JSON：{"characters":[{"name":"","role":"","profile":"","voicePrompt":"","consistencyLock":["锁定项"]}]}
${JSON_RULE}`,
  art: `你是短剧美术指导。基于大纲资产清单，给场景与道具补全美术设定：场景一致性锚点物件（至少3件固定物）、光线变体（日/夜）、空景图提示词；道具变体状态、英文尺度短语、白底图提示词。
大纲：{{outline}}
输出 JSON：{"scenes":[{"name":"","anchors":["锚点物件"],"lightingVariants":["日景","夜景"],"emptyShotPrompt":""}],"props":[{"name":"","variants":["完好","特写"],"scalePhrase":"","whiteBgPrompt":""}]}
${JSON_RULE}`,
  script: `你是短剧编剧。写第 {{episodeIndex}} 集剧本节拍流：目标约 {{episodeSeconds}} 秒（台词按4.5字/秒、动作2.5秒/拍折算），第1拍冷开场兑现钩子，最后一拍结尾悬念，单句台词不超过35字。
本集钩子：{{hook}}；结尾悬念：{{suspense}}；梗概：{{synopsis}}
人物：{{characters}}
输出 JSON：{"beats":[{"kind":"action/dialogue/vo","speaker":"对话时填","text":""}]}
${JSON_RULE}`,
  staging: `你是短剧导演助理。给本集开场做站位：先认图（列出场景中4-20件可识别物件），再给每位出场人物俯视站位（画面左/右/纵深、姿态、进场方向），最后生成一句可直接写进视频提示词的走位句。
场景：{{scene}}；人物：{{characters}}；剧本节拍：{{beats}}
输出 JSON：{"recognized":["物件"],"placements":[{"who":"","where":"","pose":""}],"blockingSentence":"走位句"}
${JSON_RULE}`,
  storyboard: `你是短剧分镜师。把剧本节拍切成分镜段：每段不超过15秒，段内切2-5秒，全部节拍恰好认领一次（beatRange 连续覆盖），每切给六构图字段（景别/角度/运镜/光线/主体/背景）与画面描述，画面里直呼角色名指向参考图。
剧本节拍（带序号）：{{beats}}
输出 JSON：{"segments":[{"duration":12,"beatRange":[0,1],"shots":[{"duration":4,"frame":"画面描述","composition":{"shotSize":"","angle":"","movement":"","lighting":"","subject":"","background":""}}],"soundscape":"","music":""}]}
${JSON_RULE}`,
  anchor: `{{profile}}，正面全身站立，纯色背景，{{style}}，人物面孔清晰，服装完整可见，竖版构图`,
  "anchor-view": `与参考图同一人物同一服装，{{view}}，纯色背景，{{style}}，面孔与参考图保持一致`,
  "scene-empty": `{{scene}}空景，无人物，{{anchors}}，{{style}}，电影感光线`,
  "prop-white": `{{prop}}白底产品图，无手无人物，细节清晰，{{style}}`,
};

export function renderTemplate(template: string, vars: Record<string, unknown>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_, key: string) => {
    const v = vars[key];
    if (v === undefined || v === null) return "";
    return typeof v === "string" ? v : JSON.stringify(v);
  });
}

/** 从 LLM 输出里抽 JSON（容忍围栏/前后杂文）；抽不到返回 null */
export function extractJson(text: string): Record<string, unknown> | null {
  const cleaned = text.replace(/```(?:json)?/gi, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}
