// 書体（hd#A.2）: Zen Maru Gothic 900 と Klee One 600 をアプリのオリジンから配る。
// 読み込めるまでは端末の書体で出し、ランの進行を待たせない。
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import {
  loadChannelFonts,
  loadFonts,
  resetChannelFontsForTest,
  resetFontsForTest,
} from "../src/fonts.ts";
import viteConfig from "../vite.config.ts";

const require = createRequire(import.meta.url);
const here = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

const FONTS = [
  { family: "Zen Maru Gothic", weight: 900, css: "@fontsource/zen-maru-gothic/900.css" },
  { family: "Klee One", weight: 600, css: "@fontsource/klee-one/600.css" },
];

describe("R-hd.A2-2 書体をアプリのオリジンから配る（hd#A.2）", () => {
  it("fonts.css は 2 つの書体の、決めた太さだけを読み込む", () => {
    const imports = [...here("../src/fonts.css").matchAll(/@import\s+"([^"]+)"/g)].map((m) => m[1]);
    expect(imports).toEqual(FONTS.map((f) => f.css));
  });

  it("ラン画面と見本ページは、書体の CSS を最初の描画の CSS に入れず、後から読み込む", () => {
    for (const file of ["../src/run/RunPage.tsx", "../src/dev/HostSamples.tsx"]) {
      const src = here(file);
      // 画面を出すときに読み込む。モジュールの読み込み時には始めない（ほかのページで取りに行かない。#280 の Codex P2）
      expect(src).toContain("useEffect(loadFonts, [])");
      expect(src).not.toMatch(/^loadFonts\(\);/m);
      expect(src).not.toContain('import "../fonts.css"');
    }
    expect(here("../src/fonts.ts")).toContain('import("./fonts.css")');
  });

  it("loadFonts は 1 回だけ読み込み、失敗しても投げない（端末の書体のまま進む）", async () => {
    resetFontsForTest();
    let calls = 0;
    const failing = () => {
      calls++;
      return Promise.reject(new Error("offline"));
    };
    expect(() => loadFonts(failing)).not.toThrow();
    loadFonts(failing);
    await Promise.resolve();
    expect(calls).toBe(1);

    resetFontsForTest();
    expect(() =>
      loadFonts(() => {
        throw new Error("sync");
      }),
    ).not.toThrow();
  });

  it.each(FONTS)(
    "$family: どの @font-face も font-display: swap で、同じオリジンのファイルだけを指す",
    (font) => {
      const css = readFileSync(require.resolve(font.css), "utf8");
      const faces = css.match(/@font-face\s*{[^}]*}/g) ?? [];
      expect(faces.length).toBeGreaterThan(50);
      for (const face of faces) {
        expect(face).toContain(`font-family: '${font.family}'`);
        expect(face).toContain(`font-weight: ${font.weight}`);
        // 読み込めるまで端末の書体で出す。進行を待たせない
        expect(face).toContain("font-display: swap");
        // 字の範囲ごとに分かれていて、ページに出た字のぶんだけ取りに行く
        expect(face).toMatch(/unicode-range:/);
        for (const [, url] of face.matchAll(/url\(([^)]+)\)/g)) expect(url).toMatch(/^\.\/files\//);
      }
    },
  );

  it("drill.css の書体の名前が、配る書体の名前と同じ。後ろに端末の書体が続く", () => {
    const css = here("../src/run/drill.css");
    expect(css).toMatch(/--round:\s*"Zen Maru Gothic",\s*"[^;]+,\s*sans-serif;/);
    expect(css).toMatch(/--text:\s*"Klee One",\s*"[^;]+,\s*serif;/);
  });

  it("書体のファイルは data: の URL に埋め込まない（se#A.6 の CSP は data: の書体を通さない）", () => {
    const limit = (viteConfig as { build?: { assetsInlineLimit?: unknown } }).build
      ?.assetsInlineLimit;
    expect(typeof limit).toBe("function");
    const fn = limit as (file: string, content: Buffer) => boolean | undefined;
    expect(fn("/x/files/klee-one-119-600-normal.woff2", Buffer.alloc(10))).toBe(false);
    expect(fn("/x/files/klee-one-119-600-normal.woff", Buffer.alloc(10))).toBe(false);
    // 書体以外は Vite の既定のまま
    expect(fn("/x/icon.svg", Buffer.alloc(10))).toBeUndefined();
  });
});

// #321 でチャンネルの絵に替わる。切り替え（#328）までは、新しい書体は見本ページ（`/dev/channel`）だけが読み込む
const CHANNEL_FONTS = [
  { family: "Dela Gothic One", weight: 400, css: "@fontsource/dela-gothic-one/400.css" },
  { family: "DotGothic16", weight: 400, css: "@fontsource/dotgothic16/400.css" },
  { family: "Zen Kaku Gothic New", weight: 700, css: "@fontsource/zen-kaku-gothic-new/700.css" },
  { family: "Zen Kaku Gothic New", weight: 900, css: "@fontsource/zen-kaku-gothic-new/900.css" },
];

describe("R-hd.A2-2 チャンネルの書体をアプリのオリジンから配る（hd#A.2、#324）", () => {
  it("fonts-channel.css は 3 つの書体の、決めた太さだけを読み込む", () => {
    const imports = [...here("../src/fonts-channel.css").matchAll(/@import\s+"([^"]+)"/g)].map(
      (m) => m[1],
    );
    expect(imports).toEqual(CHANNEL_FONTS.map((f) => f.css));
  });

  it("見本ページは、書体の CSS を最初の描画の CSS に入れず、後から読み込む", () => {
    const src = here("../src/dev/ChannelSamples.tsx");
    expect(src).toContain("useEffect(loadChannelFonts, [])");
    expect(src).not.toMatch(/^loadChannelFonts\(\);/m);
    expect(src).not.toContain('import "../fonts-channel.css"');
    expect(here("../src/fonts.ts")).toContain('import("./fonts-channel.css")');
  });

  it("本番のラン画面は、切り替えまでチャンネルの書体を読み込まない", () => {
    expect(here("../src/run/RunPage.tsx")).not.toContain("loadChannelFonts");
  });

  it("loadChannelFonts は 1 回だけ読み込み、失敗しても投げない。ドリルの書体の読み込みとは別に数える", async () => {
    resetFontsForTest();
    resetChannelFontsForTest();
    let calls = 0;
    const failing = () => {
      calls++;
      return Promise.reject(new Error("offline"));
    };
    loadFonts(() => Promise.resolve());
    expect(() => loadChannelFonts(failing)).not.toThrow();
    loadChannelFonts(failing);
    await Promise.resolve();
    expect(calls).toBe(1);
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

  it("チャンネルの書体のファイルも data: の URL に埋め込まない", () => {
    const fn = (viteConfig as { build?: { assetsInlineLimit?: unknown } }).build
      ?.assetsInlineLimit as (file: string, content: Buffer) => boolean | undefined;
    expect(fn("/x/files/dela-gothic-one-japanese-400-normal.woff2", Buffer.alloc(10))).toBe(false);
  });
});
