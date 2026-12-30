// ブラウザへの組み込み（gc#A.3〜A.5、protocol#A.1）。DOM は test/fake-window.ts の最小の偽物。
import { BGM_NAMES } from "@gamefeed/domain";
import { describe, expect, it } from "vitest";
import { installGuest, VIEWPORT } from "../src/browser.ts";
import type { GF } from "../src/guest.ts";
import { parseGuestMessage } from "../src/messages.ts";
import { fakeWindow } from "./fake-window.ts";

const INIT = { type: "init", session_id: "s-1", seed: 1, mode: "play", time_limit: 300, speed: 1 };

function install(opts: Parameters<typeof fakeWindow>[0] = {}) {
  const f = fakeWindow(opts);
  installGuest(f.win as unknown as Window);
  return { ...f, GF: f.win.GF as GF };
}

describe("installGuest", () => {
  it("window.GF を置き、文書を読み終えたらメタ宣言で ready を送る", () => {
    const f = install();
    expect(typeof f.GF.onTick).toBe("function");
    expect(f.sent).toEqual([]);
    f.loaded();
    expect(f.sent).toEqual([
      {
        type: "ready",
        sdk: "2.2",
        title: "まるタップ",
        verb: "タップ！",
        input: "tap",
        duration: 300,
      },
    ]);
  });

  it("gf:target は読まない。書いてあっても ready に載せない（#254 で廃止。pr#A.3）", () => {
    const f = install({
      metas: {
        "gf:verb": "タップ！",
        "gf:input": "tap",
        "gf:duration": "300",
        "gf:target": "12",
      },
    });
    f.loaded();
    expect(f.sent).toHaveLength(1);
    expect(f.sent[0]).not.toHaveProperty("target");
  });

  it("R-gc.B17-1 gf:bgm が 8 つの名前のどれかなら ready.bgm に載せる。無い・無い値ならキーごと省く（#409）", () => {
    const ready = (bgm?: string) => {
      const f = install({
        metas: {
          "gf:verb": "タップ！",
          "gf:input": "tap",
          "gf:duration": "300",
          ...(bgm === undefined ? {} : { "gf:bgm": bgm }),
        },
      });
      f.loaded();
      expect(f.sent).toHaveLength(1);
      expect(parseGuestMessage(f.sent[0]).ok).toBe(true);
      return f.sent[0];
    };
    for (const name of BGM_NAMES) expect(ready(name)).toHaveProperty("bgm", name);
    expect(ready("  rush ")).toHaveProperty("bgm", "rush");
    for (const bad of [undefined, "", "loud", "RUSH", "rush calm", "toString"]) {
      expect(ready(bad), `${bad}`).not.toHaveProperty("bgm");
    }
  });

  it("読み終えた後に入っても ready を送る", () => {
    const f = install({ readyState: "complete" });
    expect(f.sent.map((m) => m.type)).toEqual(["ready"]);
  });

  it("touchstart / touchend の既定の動作を止める（iOS Safari のダブルタップ拡大。#313）", () => {
    // 読み終える前から止める（読み込み中のタップでも拡大させない）
    const f = install();
    for (const type of ["touchstart", "touchend"]) {
      // passive のままだと preventDefault が効かない
      expect(f.win.options.get(type), type).toEqual({ passive: false });
      let prevented = 0;
      f.win.dispatch(type, { cancelable: true, preventDefault: () => prevented++ });
      expect(prevented, type).toBe(1);
      // 止められないイベント（スクロールが始まった後など）には呼ばない
      f.win.dispatch(type, { cancelable: false, preventDefault: () => prevented++ });
      expect(prevented, type).toBe(1);
    }
  });

  it("window.GF は書き換えられない", () => {
    const f = install();
    const before = f.win.GF;
    expect(() => {
      "use strict";
      (f.win as { GF: unknown }).GF = {};
    }).toThrow();
    expect(f.win.GF).toBe(before);
  });

  it("viewport は SDK のものに置き換える（ゲームが書いたものは消す）", () => {
    const f = install({
      metas: {
        viewport: "width=1000",
        "gf:verb": "よけろ",
        "gf:input": "drag",
        "gf:duration": "180",
        "gf:target": "3",
      },
    });
    f.loaded();
    expect(f.metas.filter((m) => m.name === "viewport").map((m) => m.content)).toEqual([VIEWPORT]);
    expect(f.doc.documentElement.style.touchAction).toBe("none");
  });

  it("親から届いたメッセージだけを受ける（protocol#A.1）", () => {
    const f = install();
    let inits = 0;
    f.GF.onInit(() => inits++);
    f.loaded();
    f.win.dispatch("message", { source: {}, data: INIT });
    f.win.dispatch("message", { source: f.win, data: INIT });
    expect(inits).toBe(0);
    f.fromHost(INIT);
    expect(inits).toBe(1);
  });

  it("rAF ごとに進み、pointer を 0〜1 の座標の入力にして、end まで届く", () => {
    const f = install();
    const inputs: unknown[] = [];
    f.GF.onInput((ev) => {
      inputs.push([ev.frame, ev.kind, ev.data]);
      f.GF.score += 1;
    });
    f.loaded();
    f.fromHost({ ...INIT, time_limit: 30 });
    f.fromHost({ type: "start" });
    f.step(17);
    f.pointer("pointerdown", 100, 200);
    f.pointer("pointerup", 100, 200);
    for (let i = 0; i < 40; i++) f.step(17);
    expect(inputs).toEqual([[1, "tap", [0.25, 0.25]]]);
    expect(f.sent.map((m) => m.type)).toEqual(["ready", "log", "end"]);
    expect(f.sent.at(-1)).toEqual({ type: "end", session_id: "s-1", score: 1, frames: 30 });
  });

  it("pointerdown で指を捕まえる（iframe の外で離しても pointerup が届く）。失敗しても入力は続く", () => {
    const f = install({
      metas: { "gf:verb": "おせ", "gf:input": "hold", "gf:duration": "300", "gf:target": "1" },
    });
    const inputs: number[][] = [];
    f.GF.onInput((ev) => inputs.push(ev.data));
    f.loaded();
    f.fromHost(INIT);
    f.fromHost({ type: "start" });
    f.pointer("pointerdown", 200, 400, 7);
    f.pointer("pointerup", 200, 400, 7);
    f.pointer("pointerdown", 200, 400, -1); // 捕まえるのに失敗する指
    f.step(17);
    expect(f.doc.documentElement.captured).toEqual([7]);
    expect(inputs).toEqual([
      [0.5, 0.5, 1],
      [0.5, 0.5, 0],
      [0.5, 0.5, 1],
    ]);
  });

  it("ゲームが performance.now や requestAnimationFrame を差し替えても、SDK はつかんだ実体で進む", () => {
    const f = install();
    let ticks = 0;
    f.GF.onTick(() => ticks++);
    f.loaded();
    f.win.performance.now = () => 0;
    f.win.requestAnimationFrame = () => 0;
    f.fromHost(INIT);
    f.fromHost({ type: "start" });
    f.step(50);
    f.step(50);
    expect(ticks).toBe(6);
  });

  it("直接開かれたとき（親がいない）は何も送らず、メッセージも受けない", () => {
    const f = install({ topLevel: true });
    let inits = 0;
    f.GF.onInit(() => inits++);
    f.loaded();
    f.win.dispatch("message", { source: f.win, data: INIT });
    expect(f.sent).toEqual([]);
    expect(inits).toBe(0);
  });
});

describe("自前の音を無音にする（gc#B.16、#411）", () => {
  /** 本物は、操作した後なら作っただけで動き出す */
  class RealContext {
    state = "running";
    readonly given: unknown[];
    constructor(...given: unknown[]) {
      this.given = given;
    }
    async suspend(): Promise<void> {
      this.state = "suspended";
    }
    async resume(): Promise<void> {
      this.state = "running";
    }
  }
  type Ctor = new (...args: unknown[]) => RealContext;

  it("R-gc.B16-2 AudioContext は作れるが、止まったまま。resume は何もせず、待っても例外を出さない", async () => {
    for (const key of ["AudioContext", "webkitAudioContext"]) {
      const f = fakeWindow();
      Object.assign(f.win, { [key]: RealContext });
      installGuest(f.win as unknown as Window);
      const Given = (f.win as unknown as Record<string, Ctor>)[key] as Ctor;
      const ctx = new Given({ sampleRate: 44100 });
      expect(ctx, key).toBeInstanceOf(RealContext);
      expect(ctx.given, key).toEqual([{ sampleRate: 44100 }]);
      expect(ctx.state, key).toBe("suspended");
      await ctx.resume();
      expect(ctx.state, key).toBe("suspended");
      // 元のクラスの `resume` を借りても動かない
      await Object.getPrototypeOf(Given.prototype).resume.call(ctx);
      expect(ctx.state, key).toBe("suspended");
    }
  });

  it("R-gc.B16-2 suspend が失敗する端末でも例外を出さない", async () => {
    const f = fakeWindow();
    class Odd extends RealContext {
      override async suspend(): Promise<void> {
        throw new Error("InvalidStateError");
      }
    }
    Object.assign(f.win, { AudioContext: Odd });
    installGuest(f.win as unknown as Window);
    const Given = (f.win as unknown as Record<string, Ctor>).AudioContext as Ctor;
    expect(() => new Given()).not.toThrow();
    await Promise.resolve();
  });

  it("R-gc.B16-2 AudioContext の無い環境では、何も足さない", () => {
    const f = install();
    expect("AudioContext" in f.win).toBe(false);
    expect("webkitAudioContext" in f.win).toBe(false);
  });
});
