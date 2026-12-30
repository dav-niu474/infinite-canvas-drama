import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

describe("回片单首页入口（所有页）", () => {
  it("主站：顶栏 logo 与分集/企划案/画布面包屑「片单」均为 #/ 真链接", () => {
    const page = read("app/page.tsx");
    expect(page).toContain('className="brand-home" href="#/"');
    expect(page).toContain('className="canvas-brand" href="#/"');
    expect(page.match(/className="crumb-link" href="#\/"/g)?.length).toBe(3);
    expect(page).toContain('addEventListener("hashchange"');
  });
  it("供应商/账号页：logo 与面包屑「片单」均为 / 真链接", () => {
    for (const f of ["app/providers/page.tsx", "app/account/page.tsx"]) {
      const s = read(f);
      expect(s).toContain('className="brand-home" href="/"');
      expect(s).toContain('className="crumb-link" href="/"');
      expect(s).toContain('className="crumb-back" href="/"');
    }
  });
});
