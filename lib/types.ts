// 数据合同：Project → Episode CanvasDocument → Node/Take（设计方案 §8.1）
export type NodeType =
  | "source" | "outline" | "character" | "scene" | "prop" | "script"
  | "staging" | "segment" | "image" | "video" | "voice" | "editor" | "qc" | "text" | "group";

export type NodeStatus = "idle" | "waiting" | "queued" | "running" | "completed" | "error" | "stale";

export type LaneId = "adapt" | "assets" | "script" | "staging" | "storyboard" | "film";

export const LANES: { id: LaneId; label: string; y: number }[] = [
  { id: "adapt", label: "① 改编泳道", y: 0 },
  { id: "assets", label: "② 资产泳道", y: 210 },
  { id: "script", label: "③ 剧本泳道", y: 420 },
  { id: "staging", label: "④ 站位泳道", y: 630 },
  { id: "storyboard", label: "⑤ 分镜泳道", y: 840 },
  { id: "film", label: "⑥ 成片泳道", y: 1050 },
];

export const NODE_TYPE_LABEL: Record<NodeType, string> = {
  source: "小说源", outline: "大纲", character: "角色", scene: "场景", prop: "道具",
  script: "剧本", staging: "站位", segment: "分镜段", image: "图片", video: "视频",
  voice: "配音", editor: "剪辑", qc: "QC", text: "文本", group: "组",
};

/** 连线引用角色（§3.3 类型化引用） */
export type RefRole =
  | "beat-claim" | "character-ref" | "scene-ref" | "prop-ref"
  | "first-frame" | "last-frame" | "voice" | "blocking" | "upstream" | "structure";

export const REF_ROLE_LABEL: Record<RefRole, string> = {
  "beat-claim": "节拍认领", "character-ref": "角色参考", "scene-ref": "场景参考",
  "prop-ref": "道具参考", "first-frame": "首帧", "last-frame": "尾帧",
  voice: "音色", blocking: "走位", upstream: "上游素材", structure: "结构引用",
};

export interface Take {
  id: string;
  createdAt: string;
  model: string;
  providerId: string;
  prompt: string;
  params: Record<string, unknown>;
  inputFingerprint: string;
  output: string; // 资产 storageKey 或 Mock 占位描述，不存 base64
  cost: number; // 元
}

export interface GateResult {
  gateId: string;
  /** 门禁编号 O01/C01/A01/S01/T01/B01（60 道门） */
  no?: string;
  /** 门禁名称 */
  name?: string;
  stage: string;
  passed: boolean;
  message: string;
  nodeId?: string;
  /** 失败定位字段路径，如 beats.text / placements.plan */
  field?: string;
  /** 修复建议（失败时） */
  fix?: string;
  severity?: "error" | "warn";
}

export interface NodeVersion {
  id: string;
  at: string;
  scope: string;
  before: unknown;
  after: unknown;
  instruction?: string;
  mode?: "direct" | "instructed";
  providerId?: string;
  model?: string;
  cost: number;
  source: "regenerate" | "rollback";
  candidateId?: string;
  rolledBackFrom?: string;
}

export interface CanvasNode {
  id: string;
  type: NodeType;
  title: string;
  lane: LaneId;
  position: { x: number; y: number };
  status: NodeStatus;
  staleReason?: string;
  model?: string;
  providerId?: string;
  /** 领域字段：按 type 不同（五件套/节拍流/切/锚点版本等） */
  data: Record<string, unknown>;
  takes: Take[];
  activeTakeIndex: number;
  lastCost: number;
  gateResults: GateResult[];
  versions?: NodeVersion[];
  revision: number;
}

export interface CanvasEdge {
  id: string;
  source: string;
  target: string;
  role: RefRole;
  /** beat-claim 携带 [sceneIndex, beatStart, beatEnd]；参考类携带变体选择 */
  payload?: Record<string, unknown>;
}

export type ConfirmGateId = "skeleton" | "anchor" | "quote" | "final-review";

export interface ConfirmGate {
  id: ConfirmGateId;
  label: string;
  approved: boolean;
  approvedAt?: string;
}

export interface QuoteLine {
  nodeId: string;
  title: string;
  kind: "video" | "voice" | "image";
  model: string;
  spec: string;
  unitPrice: number;
  quantity: number;
  subtotal: number;
}

export interface Quote {
  id: string;
  idempotencyKey: string;
  createdAt: string;
  lines: QuoteLine[];
  total: number;
  budget: number;
  status: "pending" | "approved" | "executed" | "rejected";
}

export interface LedgerEntry {
  id: string;
  at: string;
  nodeId: string;
  kind: "estimate" | "charge" | "refund";
  amount: number;
  note: string;
  idempotencyKey: string;
}

export interface ProviderConfig {
  id: string;
  name: string;
  /** 渠道/分组/Key/用途/调用脚本五层（§7.1），Key 只存本地浏览器 */
  channel: string;
  group: string;
  apiKey: string;
  purposes: ("text" | "image" | "video" | "voice")[];
  script: string;
  enabled: boolean;
}

export type EpisodeStatus = "empty" | "skeleton" | "in-progress" | "completed";

export interface Episode {
  id: string;
  /** 1-based 集号 */
  index: number;
  title: string;
  status: EpisodeStatus;
  synopsis?: string;
  /** 本集钩子（冷开场兑现点）与结尾悬念，展示层追加字段 */
  hook?: string;
  suspense?: string;
  /** 本集关联的画布节点（第 1 集默认关联项目现有全部节点） */
  nodeIds: string[];
}

export interface Project {
  id: string;
  /** 归属用户 id（多用户隔离）；无主项目由首个注册用户（管理员）接管 */
  ownerId?: string;
  title: string;
  meta: { genre: string; episodes: number; episodeSeconds: number; aspect: string; style: string; budget: number };
  novel: { text: string; chapters: number };
  episodes?: Episode[];
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  confirmGates: ConfirmGate[];
  quotes: Quote[];
  ledger: LedgerEntry[];
  providers: ProviderConfig[];
  revision: number;
}

export const uid = (p = "id") => `${p}-${Math.random().toString(36).slice(2, 9)}`;
export const fingerprint = (s: string) => {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(16).padStart(8, "0");
};
