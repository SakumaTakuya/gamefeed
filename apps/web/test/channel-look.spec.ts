// ラン以外の画面（ゲームページ、試遊ページ）の色と書体（hd#A.1、A.2）。
// これらの画面は channel.css を読まずにスタイルを直接書いているので、同じ値を `channel-look.ts` に持つ。ずれないことを確かめる。
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LOOK, primaryButton, quietButton, telop } from "../src/channel-look.ts";

const here = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("R-hd.A2-2 ラン以外の画面の色と書体（hd#A.1、A.2、#337）", () => {
  const css = here("../src/run/channel.css");
  /** `.ch-col { … }` の最初のかたまり（ゴールデンの組）から変数を読む */
  const base = css.slice(css.indexOf(".ch-col {"), css.indexOf("}", css.indexOf(".ch-col {")));
  const cssVar = (name: string) =>
    new RegExp(`--${name}:\\s*([^;]+);`).exec(base)?.[1]?.replace(/\s+/g, " ").trim();

  it("色は channel.css のゴールデンの組と同じ", () => {
    expect(LOOK.osd).toBe(cssVar("osd"));
    expect(LOOK.tel).toBe(cssVar("tel"));
    expect(LOOK.hot).toBe(cssVar("hot"));
    expect(LOOK.ink).toBe(cssVar("ink"));
    expect(LOOK.dark).toBe(cssVar("dark"));
    expect(LOOK.down).toBe(cssVar("down"));
  });

  it("書体の並びは channel.css と同じ（配る書体の後ろに端末の書体）", () => {
    expect(LOOK.telopFont).toBe(cssVar("telop"));
    expect(LOOK.osdFont).toBe(cssVar("osd-font"));
    expect(LOOK.bodyFont).toBe(cssVar("body"));
  });

  it("テロップは黒い縁取りと赤い帯の色の影。ボタンは主（テロップの色の地に黒い文字）と従（白い縁）", () => {
    const t = telop("2.5rem");
    expect(t).toMatchObject({ fontFamily: LOOK.telopFont, color: LOOK.tel, fontSize: "2.5rem" });
    expect(String(t.WebkitTextStroke)).toContain(LOOK.ink);
    expect(String(t.textShadow)).toContain(LOOK.hot);
    expect(primaryButton).toMatchObject({ background: LOOK.tel, color: LOOK.ink });
    expect(quietButton).toMatchObject({ background: "transparent", color: "#ffffff" });
  });

  it("ゲームページと試遊ページは、書体を後から読み込み、この値で描く", () => {
    for (const file of ["../src/game/GamePage.tsx", "../src/draft/DraftPage.tsx"]) {
      const src = here(file);
      expect(src).toContain("useEffect(loadChannelFonts, [])");
      expect(src).toContain('from "../channel-look.ts"');
      expect(src).not.toContain("system-ui");
    }
  });
});
