import { defineCloudflareConfig } from "@opennextjs/cloudflare";

// 默认配置：无 R2 增量缓存（本应用页面全动态、数据走 KV/D1，不依赖 ISR 缓存）。
// 若以后启用 ISR/静态再生成，再按 OpenNext 文档接 R2 incremental cache。
export default defineCloudflareConfig();
