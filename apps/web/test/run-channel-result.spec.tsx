// チャンネルの絵の結果（結果フラッシュ。hd#A.6）。値を受け取って描くだけであることを、描いた結果で確かめる。
// 見た目と動き（数え上げ、山の線、揺れ、声）は `/dev/channel` の見本をブラウザで見る。
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Result } from "../src/run/ChannelResult.tsx";
import { burstOf, CONFETTI_KAMIKAI, punchOf, VOICES, voiceBurst } from "../src/run/channel.ts";
import type { FlashView } from "../src/run/controller.ts";

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const count = (html: string, needle: string) => html.split(needle).length - 1;

const flash = (over: Partial<FlashView>): FlashView => ({
  via: "guest",
  score: 12,
  miss: false,
  replied: false,
  deviation: null,
  ...over,
});
const draw = (f: FlashView | null, more: { lives?: number | null; streak?: number } = {}) =>
  renderToStaticMarkup(
    <Result flash={f} lives={"lives" in more ? more.lives : 3} streak={more.streak ?? 0} />,
  );

describe("R-hd.A6-1 結果のひとことと山（hd#A.6、H1、H2）", () => {
  it("ミスでない手番は、応答が届くまで点数だけ。ひとことも山も出さない", () => {
    const html = draw(flash({}));
    expect(text(html)).toBe("12 点");
    expect(html).not.toContain("ch-word");
    expect(html).not.toContain("ch-peak");
  });

  it("応答の偏差値が届いたら、ひとことと山を出す。札の数字は偏差値を整数に丸めたもの", () => {
    expect(text(draw(flash({ replied: true, deviation: 58.4 })))).toBe(
      "好評！ 12 点 あなたはここ！ 58",
    );
    expect(text(draw(flash({ replied: true, deviation: 71 })))).toBe(
      "神回！ 12 点 あなたはここ！ 71",
    );
    expect(text(draw(flash({ replied: true, deviation: 41.6 })))).toBe(
      "まずまず 12 点 あなたはここ！ 42",
    );
  });

  it("山の印の位置は、応答の偏差値だけで決まる（20〜80 に丸める）", () => {
    expect(draw(flash({ replied: true, deviation: 50 }))).toContain("--p:50%");
    expect(draw(flash({ replied: true, deviation: 80 }))).toContain("--p:100%");
    expect(draw(flash({ replied: true, deviation: 93 }))).toContain("--p:100%");
    expect(draw(flash({ replied: true, deviation: 20 }))).toContain("--p:0%");
    // 点数を変えても位置は変わらない
    expect(draw(flash({ replied: true, deviation: 50, score: 999 }))).toContain("--p:50%");
  });

  it("未校正のゲーム（応答に偏差値が無い）は「OK！」で、山を出さず、「校正中」とも書かない", () => {
    const html = draw(flash({ replied: true, deviation: null }));
    expect(text(html)).toBe("OK！ 12 点");
    expect(html).not.toContain("ch-peak");
    expect(html).not.toMatch(/校正|測定|新作/);
  });

  it("skip（満了・エラー）は点数の代わりに「—」。ひとことも山も出さない", () => {
    const timeout = draw(flash({ via: "timeout", score: null }));
    expect(text(timeout)).toBe("— 時間切れ（成績に入りません）");
    const error = draw(flash({ via: "error", score: null, replied: true, deviation: 55 }));
    expect(text(error)).toBe("— エラー（成績に入りません）");
    for (const html of [timeout, error]) {
      expect(html).not.toContain("ch-word");
      expect(html).not.toContain("ch-peak");
    }
  });

  it("連続が 2 以上なら「n 連続！」を出す。1 と、ミスと、skip には出さない", () => {
    expect(text(draw(flash({}), { streak: 3 }))).toBe("12 点 3 連続！");
    expect(text(draw(flash({ replied: true, deviation: 50 }), { streak: 2 }))).toBe(
      "好評！ 12 点 2 連続！ あなたはここ！ 50",
    );
    expect(draw(flash({}), { streak: 1 })).not.toContain("連続");
    expect(draw(flash({ miss: true }), { streak: 0, lives: 2 })).not.toContain("連続");
    expect(draw(flash({ via: "timeout", score: null }), { streak: 4 })).not.toContain("連続");
  });

  it("まだ結果が無い間は、幕だけ", () => {
    const html = draw(null);
    expect(text(html)).toBe("");
    expect(html).toMatch(/^<div class="ch-veil"/);
  });

  it("Host の層は地を持つ: 結果は暗い幕の上に載る（hd#A.9）", () => {
    expect(draw(flash({}))).toMatch(/^<div class="ch-veil"><\/div><div class="ch-page ch-result"/);
  });
});

describe("R-hd.A6-2 ミスの結果（hd#A.6、H6）", () => {
  it("ミスは、応答が届く前でも「放送事故」。幕を赤くし、ハートを 3 つ並べて、失った 1 つを割る", () => {
    const html = draw(flash({ score: 3, miss: true }), { lives: 2 });
    expect(text(html)).toBe("放送事故 3 点");
    expect(html).toMatch(/^<div class="ch-veil" data-miss="">/);
    expect(html).toContain('aria-label="のこり 2"');
    expect(count(html, 'class="ch-heart"')).toBe(3);
    expect(count(html, 'data-on=""')).toBe(2);
    expect(count(html, 'data-broken=""')).toBe(1);
    // 割れるのは、残っている 2 つの次の 1 つ
    expect(html).toMatch(
      /class="ch-heart" data-on=""[^]*class="ch-heart" data-on=""[^]*class="ch-heart" data-broken=""/,
    );
  });

  it("ミスの手番に偏差値が届いたら、山も出す（塗りは赤）。ひとことは「放送事故」のまま", () => {
    const html = draw(flash({ score: 3, miss: true, replied: true, deviation: 35.2 }), {
      lives: 1,
    });
    expect(text(html)).toBe("放送事故 3 点 あなたはここ！ 35");
    expect(html).toContain('class="ch-peak" data-miss=""');
    expect(count(html, 'data-on=""')).toBe(1);
  });

  it("ミスでない結果と、残機の無いランには、ハートを出さない", () => {
    expect(draw(flash({ replied: true, deviation: 30 }))).not.toContain("ch-heart");
    expect(draw(flash({ miss: true }), { lives: null })).not.toContain("ch-heart");
    expect(draw(flash({ replied: true, deviation: 30 }))).not.toContain("data-miss");
  });
});

describe("R-hd.A6-3 視聴者の声を流す時点と中身（hd#A.6、H7）", () => {
  it("放送事故の声は `end` の瞬間（応答を待たない）。応答が届いても、もう一度は流さない", () => {
    const before = burstOf(flash({ miss: true }), 0);
    expect(before).toEqual({ word: "jiko", count: 7, confetti: 0 });
    expect(burstOf(flash({ miss: true, replied: true, deviation: 30 }), 0)).toEqual(before);
  });

  it("ほかの声は応答が届いてから。届かなければ流さない", () => {
    expect(burstOf(flash({}), 3)).toBeNull();
    expect(burstOf(flash({ replied: true, deviation: 55 }), 3)).toEqual({
      word: "kouhyou",
      count: 14,
      confetti: 0,
    });
    expect(burstOf(flash({ replied: true, deviation: null }), 0)).toEqual({
      word: "ok",
      count: 8,
      confetti: 0,
    });
  });

  it("神回のときは紙吹雪も降らせる", () => {
    expect(burstOf(flash({ replied: true, deviation: 66 }), 0)).toEqual({
      word: "kamikai",
      count: 14,
      confetti: CONFETTI_KAMIKAI,
    });
  });

  it("skip には流さない", () => {
    expect(burstOf(flash({ via: "timeout", score: null }), 5)).toBeNull();
    expect(
      burstOf(flash({ via: "error", score: null, replied: true, deviation: 70 }), 5),
    ).toBeNull();
  });

  it("声の文言は、決まった一覧からだけ選ぶ。数は頼んだ数", () => {
    let seed = 1;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    for (const word of ["jiko", "kamikai", "kouhyou", "mazumazu", "ok"] as const) {
      const voices = voiceBurst(word, 20, rand);
      expect(voices).toHaveLength(20);
      for (const v of voices) {
        expect(VOICES[word]).toContain(v.text);
        // 画面の上下の端に寄せすぎない（% で、6 から 86 の間）
        expect(v.top).toBeGreaterThanOrEqual(6);
        expect(v.top).toBeLessThanOrEqual(86);
        // 1 つ 0.9〜1.7 秒で流れる
        expect(v.ms).toBeGreaterThanOrEqual(900);
        expect(v.ms).toBeLessThanOrEqual(1700);
      }
    }
    expect(voiceBurst("kamikai", 0, rand)).toEqual([]);
  });
});

describe("R-hd.A6-2 舞台の動き（hd#A.6）", () => {
  it("遊んだ結果は、ミスなら揺らし、ミスでなければ弾ませる。`end` の瞬間に決まる（応答を待たない）", () => {
    expect(punchOf(flash({}))).toBe("bump");
    expect(punchOf(flash({ replied: true, deviation: 30 }))).toBe("bump");
    expect(punchOf(flash({ miss: true }))).toBe("quake");
  });
  it("skip と、結果がまだ無い間は動かさない", () => {
    expect(punchOf(flash({ via: "timeout", score: null }))).toBeNull();
    expect(punchOf(null)).toBeNull();
  });
});
