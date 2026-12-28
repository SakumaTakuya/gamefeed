// どの画面にいるか（hd#A.4、A.13、#389）。ホームの「はじめる」だけは、ページを読み込み直さずに移る。
import { describe, expect, it } from "vitest";
import { isPlainClick, openedAt, placeStep } from "../src/place.ts";

describe("R-hd.A13-3 ホームから表紙へ、ページを読み込み直さずに移る", () => {
  it("「はじめる」で /endless に移り、自動で始める", () => {
    const home = openedAt("/");
    expect(home).toEqual({ path: "/", autoStart: false, n: 0 });
    expect(placeStep(home, { type: "start" })).toEqual({ path: "/endless", autoStart: true, n: 1 });
  });

  it("/endless を直接開いたら、自動で始めない", () => {
    expect(openedAt("/endless").autoStart).toBe(false);
  });

  it("「戻る」でホームに戻る。「進む」で表紙に来ても、自動で始めない", () => {
    const run = placeStep(openedAt("/"), { type: "start" });
    const back = placeStep(run, { type: "pop", path: "/" });
    expect(back).toEqual({ path: "/", autoStart: false, n: 2 });
    expect(placeStep(back, { type: "pop", path: "/endless" })).toEqual({
      path: "/endless",
      autoStart: false,
      n: 3,
    });
  });

  it("移るたびに番号が変わる（前のランの画面を使い回さない）", () => {
    const a = placeStep(openedAt("/"), { type: "start" });
    const b = placeStep(placeStep(a, { type: "pop", path: "/" }), { type: "start" });
    expect(b.path).toBe(a.path);
    expect(b.n).not.toBe(a.n);
  });
});

describe("R-hd.A13-3 リンクとしての動きは残す", () => {
  const plain = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false };
  it("ふつうに押したときだけ、読み込み直さずに移る", () => {
    expect(isPlainClick(plain)).toBe(true);
  });
  it("新しいタブで開く操作や中ボタンは、ブラウザに任せる", () => {
    for (const k of ["metaKey", "ctrlKey", "shiftKey", "altKey"] as const) {
      expect(isPlainClick({ ...plain, [k]: true }), k).toBe(false);
    }
    expect(isPlainClick({ ...plain, button: 1 })).toBe(false);
  });
});
