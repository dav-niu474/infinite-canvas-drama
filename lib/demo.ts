import type { Project } from "./types";
import { buildSkeletonProject, DUKOU_EPISODES } from "./showcase";
import { withDefaultSourceTags } from "./source-tags";

/**
 * 内置演示集：《渡口》60 集企划（前 12 集手写梗概，其余按弧线生成具体梗概），
 * 第 1 集全流程节点齐全（五件套/三视图/站位/3 段分镜+3 视频/配音/剪辑/QC），骨架为模板初稿，生成走已配置真实供应商。
 * 骨架由 lib/showcase.buildSkeletonProject 生成，与新建项目/演示案例同一口径。
 */
export function demoProject(): Project {
  return withDefaultSourceTags(buildSkeletonProject({
    id: "demo-dukou",
    title: "渡口", genre: "年代情感", episodes: 60, episodeSeconds: 90,
    aspect: "9:16", budget: 60, style: "写实电影感",
    novelText:
      "第一章 夜渡\n油灯在风里晃了三晃，沈青禾提着行李走下石阶。老周把篙靠在船帮上，说：“渡。就是这风，怕是要变天。”船篷后有人站起来，长衫下摆扫过船板。陆则明看着她，声音压得很低：“青禾，三年了。”他手里攥着一封信，信封边角沾着水渍——那是她三年前写好、却始终没有寄出的信。",
    leads: [
      { name: "沈青禾", role: "女主", profile: "26岁，青布旗袍，眉心小痣", appearance: "26 岁江南女子，鹅蛋脸，眉心一颗小痣（一致性识别点），黑发低发髻簪素簪，妆容清淡", costume: "深青布碎花旗袍，七分袖，及踝开衩；黑色低跟鞋；随身旧皮箱", personality: "克制、要强，情绪压在眼神里；台词短，停顿多", voiceDesc: "青年女声，清冷平稳，带一点江南口音，话速偏慢", voicePrompt: "young woman, calm, slight Jiangnan accent" },
      { name: "陆则明", role: "男主", profile: "30岁，长衫，左手旧伤疤", appearance: "30 岁男子，清瘦挺拔，眉目沉静，左手背一道旧伤疤（一致性识别点）", costume: "深灰长衫，布鞋；随身旧怀表", personality: "话少而稳，情绪藏在停顿里", voiceDesc: "青年男声，低沉克制，话速偏慢", voicePrompt: "young man, low and restrained voice" },
      { name: "船夫老周", role: "配角", profile: "62岁，撑了四十年渡船", appearance: "62 岁老船夫，古铜色皮肤，笑起来皱纹舒展，花白短须", costume: "粗布短褂，卷裤脚，草鞋；手边一根长篙", personality: "嘴上打哈哈，心里有数；关键时刻一句话定乾坤", voiceDesc: "老年男声，沙哑带笑，江边口音", voicePrompt: "elderly boatman, husky warm voice" },
    ],
    sceneName: "夜渡口场景", propName: "未寄出的信",
    sceneAnchors: ["补丁船篷", "歪脖子柳树", "石阶青苔", "油灯木桩"],
    handwritten: DUKOU_EPISODES,
    restEpisodeStatus: "empty",
    adaptation: "保留渡口相遇主线，压缩支线人物到沈青禾、陆则明、船夫老周三人；每集 90 秒冷开场兑现钩子、结尾留悬念，信件与账本两条线索交替推进，爽点间隔不超过 3 集。",
    scriptBeats: [
      { kind: "action", text: "油灯晃动，沈青禾提着行李走下石阶" },
      { kind: "dialogue", speaker: "沈青禾", text: "老周，今夜还渡吗？" },
      { kind: "dialogue", speaker: "船夫老周", text: "渡。就是这风，怕是要变天。" },
      { kind: "action", text: "陆则明从船篷后走出，两人对视" },
      { kind: "dialogue", speaker: "陆则明", text: "青禾，三年了。" },
      { kind: "vo", speaker: "沈青禾", text: "他手里，攥着我没寄出的那封信。" },
    ],
    segFrames: [
      "沈青禾提行李走下石阶，油灯在风里晃",
      "老周撑篙，陆则明从船篷后走出",
      "两人对视，陆则明攥着信的手特写",
    ],
  }));
}
