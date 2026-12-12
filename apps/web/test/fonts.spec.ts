// 書体（hd#A.2）: Dela Gothic One・DotGothic16・Zen Kaku Gothic New をアプリのオリジンから配る。
// 読み込めるまでは端末の書体で出し、ランの進行を待たせない。
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { loadChannelFonts, resetChannelFontsForTest } from "../src/fonts.ts";
import viteConfig from "../vite.config.ts";

const require = createRequire(import.meta.url);
const here = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

const CHANNEL_FONTS = [
  { family: "Dela Gothic One", weight: 400, css: "@fontsource/dela-gothic-one/400.css" },
  { family: "DotGothic16", weight: 400, css: "@fontsource/dotgothic16/400.css" },
  { family: "Zen Kaku Gothic New", weight: 700, css: "@fontsource/zen-kaku-gothic-new/700.css" },
  { family: "Zen Kaku Gothic New", weight: 900, css: "@fontsource/zen-kaku-gothic-new/900.css" },
];

describe("R-hd.A2-2 書体をアプリのオリジンから配る（hd#A.2）", () => {
  it("fonts-channel.css は 3 つの書体の、決めた太さだけを読み込む", () => {
    const imports = [...here("../src/fonts-channel.css").matchAll(/@import\s+"([^"]+)"/g)].map(
      (m) => m[1],
    );
    expect(imports).toEqual(CHANNEL_FONTS.map((f) => f.css));
  });

  it("ラン画面と見本ページは、書体の CSS を最初の描画の CSS に入れず、後から読み込む", () => {
    for (const file of ["../src/run/RunPage.tsx", "../src/dev/ChannelSamples.tsx"]) {
      const src = here(file);
      expect(src).toContain("useEffect(loadChannelFonts, [])");
      expect(src).not.toMatch(/^loadChannelFonts\(\);/m);
      expect(src).not.toContain('import "../fonts-channel.css"');
    }
    expect(here("../src/fonts.ts")).toContain('import("./fonts-channel.css")');
    // 入口（どのページでも読むもの）からは読み込まない
    expect(here("../src/main.tsx")).not.toMatch(/fonts/);
  });

  it("前の絵（ドリル）の書体は配らない", () => {
    const pkg = JSON.parse(here("../package.json")) as { dependencies: Record<string, string> };
    const fonts = Object.keys(pkg.dependencies).filter((d) => d.startsWith("@fontsource/"));
    expect(fonts.sort()).toEqual([
      "@fontsource/dela-gothic-one",
      "@fontsource/dotgothic16",
      "@fontsource/zen-kaku-gothic-new",
    ]);
    const licenses = here("../public/licenses/fonts.txt");
    for (const name of ["Dela Gothic One", "DotGothic16", "Zen Kaku Gothic New"]) {
      expect(licenses).toContain(name);
    }
    expect(licenses).not.toMatch(/Zen Maru Gothic|Klee One/);
  });

  it("loadChannelFonts は 1 回だけ読み込み、失敗しても投げない（端末の書体のまま進む）", async () => {
    resetChannelFontsForTest();
    let calls = 0;
    const failing = () => {
      calls++;
      return Promise.reject(new Error("offline"));
    };
    expect(() => loadChannelFonts(failing)).not.toThrow();
    loadChannelFonts(failing);
    await Promise.resolve();
    expect(calls).toBe(1);

    resetChannelFontsForTest();
    expect(() =>
      loadChannelFonts(() => {
        throw new Error("sync");
      }),
    ).not.toThrow();
  });

  it.each(CHANNEL_FONTS)(
    "$family $weight: どの @font-face も font-display: swap で、同じオリジンのファイルだけを指す",
    (font) => {
      const css = readFileSync(require.resolve(font.css), "utf8");
      const faces = css.match(/@font-face\s*{[^}]*}/g) ?? [];
      expect(faces.length).toBeGreaterThan(50);
      for (const face of faces) {
        expect(face).toContain(`font-family: '${font.family}'`);
        expect(face).toContain(`font-weight: ${font.weight}`);
        expect(face).toContain("font-display: swap");
        expect(face).toMatch(/unicode-range:/);
        for (const [, url] of face.matchAll(/url\(([^)]+)\)/g)) expect(url).toMatch(/^\.\/files\//);
      }
    },
  );

  it("channel.css の書体の名前が、配る書体の名前と同じ。後ろに端末の書体が続く", () => {
    const css = here("../src/run/channel.css");
    expect(css).toMatch(/--telop:\s*"Dela Gothic One",\s*"[^;]+,\s*sans-serif;/);
    expect(css).toMatch(/--osd-font:\s*"DotGothic16",\s*[^;]+,\s*monospace;/);
    expect(css).toMatch(/--body:\s*"Zen Kaku Gothic New",\s*"[^;]+,\s*sans-serif;/);
  });

  it("書体のファイルは data: の URL に埋め込まない（se#A.6 の CSP は data: の書体を通さない）", () => {
    const limit = (viteConfig as { build?: { assetsInlineLimit?: unknown } }).build
      ?.assetsInlineLimit;
    expect(typeof limit).toBe("function");
    const fn = limit as (file: string, content: Buffer) => boolean | undefined;
    expect(fn("/x/files/dela-gothic-one-japanese-400-normal.woff2", Buffer.alloc(10))).toBe(false);
    expect(fn("/x/files/dotgothic16-latin-400-normal.woff", Buffer.alloc(10))).toBe(false);
    // 書体以外は Vite の既定のまま
    expect(fn("/x/icon.svg", Buffer.alloc(10))).toBeUndefined();
  });
});
