import type { NextConfig } from "next";
import { initOpenNextCloudflareForDev } from "@opennextjs/cloudflare";

const nextConfig: NextConfig = {};
export default nextConfig;

// 仅本地 next dev 时注入 Cloudflare 绑定（KV/D1 本地模拟）；生产构建无副作用。
initOpenNextCloudflareForDev();
