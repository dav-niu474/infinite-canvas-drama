#!/usr/bin/env bash
# Cloudflare Workers 部署：构建 OpenNext 产物并 wrangler deploy。
# 前置：已 `npx wrangler login`，且 wrangler.jsonc 里的 KV/D1 id 已替换为真实值。
# 详见 docs/Cloudflare部署.md
set -euo pipefail
cd "$(dirname "$0")/.."

if grep -q "REPLACE_WITH_" wrangler.jsonc; then
  echo "✗ wrangler.jsonc 里还有 REPLACE_WITH_ 占位 id，先按 docs/Cloudflare部署.md 创建 KV namespace 并填入真实 id。" >&2
  exit 1
fi
if ! npx wrangler whoami >/dev/null 2>&1; then
  echo "✗ 未登录 Cloudflare：先运行 npx wrangler login（或设置 CLOUDFLARE_API_TOKEN）。" >&2
  exit 1
fi

npx opennextjs-cloudflare build
npx opennextjs-cloudflare deploy
echo "✓ 部署完成。冒烟：curl https://<你的 workers 域名>/api/health"
