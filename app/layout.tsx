import type { Metadata } from "next";
import "./globals.css";
export const metadata: Metadata = {
  title: "duanjuai · 无限画布短剧台",
  description: "AI 小说到短剧一站式无限画布生产台（MVP）",
  icons: { icon: "/icon.png", apple: "/logo.png" },
};
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="zh-CN"><body>{children}</body></html>;
}
