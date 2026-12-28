-- D1 后端（ICD_STORAGE=d1）：整个 Db 以单个 JSON 文档存一行，与 KV/file 语义一致。
-- 应用：npx wrangler d1 migrations apply infinite-canvas-drama --remote
-- 后续按实体拆表（projects/nodes/tasks/ledger）时新增迁移文件，storage 接口不变。
CREATE TABLE IF NOT EXISTS icd_kv (
  k TEXT PRIMARY KEY,
  v TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
