// チャンネルの絵の計算（hd#A.2 の色の組、A.3 の帯、A.5 の熱、A.6 のひとこと・山・声、A.8 の結果発表と折れ線）。DOM に触らない。

import { describe, expect, it } from "vitest";
import {
  bellHeight,
  channelLabel,
  chartPoints,
  finaleWord,
  heatOf,
  peakAt,
  ratingOf,
  type Slot,
  slotAfter,
  slotAt,
  streakOf,
  swapsBefore,
  VOICE_MAX,
  VOICES,
  voiceCount,
  type Word,
  wordOf,
} from "../src/run/channel.ts";

describe("R-hd.A6-1 wordOf（ひとこと。hd#A.6、H1）", () => {
  const cases: [boolean, boolean, number | null, Word | null][] = [
    // ミスは、応答が届く前でも、偏差値が何であっても「放送事故」（凍結した miss_below が正）
    [true, false, null, "jiko"],
    [true, true, null, "jiko"],
    [true, true, 39, "jiko"],
    [true, true, 65, "jiko"],
    // ミスでなければ、応答が届くまでひとことなし
    [false, false, null, null],
    // 応答に偏差値が無い（未校正のゲームの遊んだ結果）は「OK！」
    [false, true, null, "ok"],
    // ミスでない手番は、偏差値が 40 未満でも「まずまず」
    [false, true, 15, "mazumazu"],
    [false, true, 39, "mazumazu"],
    [false, true, 40, "mazumazu"],
    [false, true, 49.9, "mazumazu"],
    [false, true, 50, "kouhyou"],
    [false, true, 59.9, "kouhyou"],
    [false, true, 60, "kamikai"],
    [false, true, 85, "kamikai"],
  ];
  it.each(cases)("miss=%s replied=%s deviation=%s → %s", (miss, replied, deviation, want) => {
    expect(wordOf({ miss, replied, deviation })).toBe(want);
  });
});

describe("R-hd.A6-1 peakAt・bellHeight（偏差値の山。hd#A.6、H2）", () => {
  it("印の位置は偏差値 20 で左端、50 で真ん中、80 で右端", () => {
    expect(peakAt(20)).toBe(0);
    expect(peakAt(50)).toBeCloseTo(0.5, 10);
    expect(peakAt(80)).toBe(1);
    expect(peakAt(40)).toBeCloseTo(1 / 3, 10);
  });
  it("20 未満は 20、80 超は 80 の位置に丸める", () => {
    expect(peakAt(15)).toBe(0);
    expect(peakAt(-3)).toBe(0);
    expect(peakAt(85)).toBe(1);
  });
  it("山は 50 がいちばん高く、左右対称で、どのゲームでも同じ形", () => {
    expect(bellHeight(50)).toBe(1);
    expect(bellHeight(40)).toBeCloseTo(bellHeight(60), 10);
    expect(bellHeight(40)).toBeCloseTo(Math.exp(-0.5), 10);
    expect(bellHeight(20)).toBeLessThan(0.02);
  });
});

describe("R-hd.A5-1 streakOf・heatOf（連続と熱。hd#A.5、H4）", () => {
  it("連続は、直前まで続けてミスでなかった手番の数", () => {
    expect(streakOf([])).toBe(0);
    expect(streakOf(["ok", "ok", "ok"])).toBe(3);
    expect(streakOf(["ok", "miss", "ok", "ok"])).toBe(2);
    expect(streakOf(["ok", "ok", "miss"])).toBe(0);
  });
  it("skip と読み込みの skip は数えず、切らない", () => {
    expect(streakOf(["ok", "skip", "ok"])).toBe(2);
    expect(streakOf(["ok", "noload", "skip"])).toBe(1);
    expect(streakOf(["miss", "skip"])).toBe(0);
  });
  it("熱は min(3, floor(連続 / 2))", () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7, 40].map(heatOf)).toEqual([0, 0, 1, 1, 2, 2, 3, 3, 3]);
  });
});

describe("R-hd.A7-4 slotAt・slotAfter（色の組。hd#A.2、A.7、H8）", () => {
  it("ランの外は端末の時刻で決まる。5 時から朝、16 時からゴールデン、23 時から深夜", () => {
    const want: [number, Slot][] = [
      [0, "yoru"],
      [4, "yoru"],
      [5, "asa"],
      [15, "asa"],
      [16, "gold"],
      [22, "gold"],
      [23, "yoru"],
    ];
    for (const [hour, slot] of want) expect(slotAt(hour)).toBe(slot);
  });
  it("ランの中は、始めの組から番組替わりのたびに 朝 → ゴールデン → 深夜 → 朝", () => {
    expect(slotAfter("asa", 0)).toBe("asa");
    expect(slotAfter("asa", 1)).toBe("gold");
    expect(slotAfter("asa", 2)).toBe("yoru");
    expect(slotAfter("asa", 3)).toBe("asa");
    expect(slotAfter("yoru", 1)).toBe("asa");
    expect(slotAfter("gold", 4)).toBe("yoru");
  });
  it("番組替わりは、手番の番号が 10 の倍数（0 を除く）になるたびに 1 回", () => {
    expect([0, 1, 9, 10, 11, 19, 20, 49].map(swapsBefore)).toEqual([0, 0, 0, 1, 1, 1, 2, 4]);
  });
});

describe("R-hd.A3-1 ratingOf・channelLabel（帯。hd#A.3、H5）", () => {
  it("まだ 1 つも届いていなければ「偏差値 --.-」", () => {
    expect(ratingOf([])).toEqual({ avg: null, trend: null, text: "偏差値 --.-" });
  });
  it("届いた偏差値の平均を小数 1 桁で出す。1 つ目には ▲▼ を付けない", () => {
    expect(ratingOf([62])).toEqual({ avg: 62, trend: null, text: "偏差値 62.0" });
  });
  it("直前の値より上がれば ▲、下がれば ▼、同じなら何も付けない", () => {
    expect(ratingOf([50, 60])).toEqual({ avg: 55, trend: "up", text: "偏差値 55.0 ▲" });
    expect(ratingOf([50, 60, 40]).text).toBe("偏差値 50.0 ▼");
    expect(ratingOf([50, 50]).text).toBe("偏差値 50.0");
  });
  it("▲▼ は出ている数字（小数 1 桁）が変わったときだけ付く", () => {
    // 平均は 50.00 → 50.01。出ている数字は 50.0 のまま
    expect(ratingOf([50, 50, 50, 50.04]).text).toBe("偏差値 50.0");
  });
  it("手番は CH と 2 桁の番号", () => {
    expect(channelLabel(1)).toBe("CH 01");
    expect(channelLabel(12)).toBe("CH 12");
    expect(channelLabel(50)).toBe("CH 50");
  });
});

describe("R-hd.A6-3 voiceCount・VOICES（視聴者の声。hd#A.6、H7）", () => {
  it("数は、ひとことごとの数に連続 × 2 を足す", () => {
    expect(voiceCount("kamikai", 0)).toBe(14);
    expect(voiceCount("kouhyou", 0)).toBe(8);
    expect(voiceCount("mazumazu", 0)).toBe(4);
    expect(voiceCount("ok", 0)).toBe(8);
    expect(voiceCount("kouhyou", 3)).toBe(14);
  });
  it("上限は 26", () => {
    expect(VOICE_MAX).toBe(26);
    expect(voiceCount("kamikai", 6)).toBe(26);
    expect(voiceCount("kamikai", 30)).toBe(26);
  });
  it("放送事故には連続を足さない", () => {
    expect(voiceCount("jiko", 0)).toBe(7);
    expect(voiceCount("jiko", 9)).toBe(7);
  });
  it("文言は決まった一覧で、どのひとことにも 1 つ以上ある", () => {
    for (const word of ["jiko", "kamikai", "kouhyou", "mazumazu", "ok"] as const) {
      expect(VOICES[word].length).toBeGreaterThan(0);
      for (const text of VOICES[word]) expect(text.length).toBeGreaterThan(0);
    }
  });
});

describe("R-hd.A8-1 finaleWord・chartPoints（結果発表と折れ線。hd#A.8、H5）", () => {
  it("結果発表のひとことは 60・52・45 の境で 4 つ。総合偏差値が無ければ出さない", () => {
    expect(finaleWord(null)).toBeNull();
    const want: [number, string][] = [
      [44.9, "打ち切り"],
      [45, "まずまず"],
      [51.9, "まずまず"],
      [52, "大好評"],
      [59.9, "大好評"],
      [60, "神回"],
    ];
    for (const [avg, word] of want) expect(finaleWord(avg)).toBe(word);
  });
  it("折れ線は偏差値の出た手番だけを、順に左から右へ結ぶ", () => {
    const pts = chartPoints([
      { deviation: 50, miss: false },
      { deviation: null, miss: false },
      { deviation: 35, miss: true },
      { deviation: 80, miss: false },
    ]);
    expect(pts.map((p) => p.x)).toEqual([0, 0.5, 1]);
    expect(pts.map((p) => p.miss)).toEqual([false, true, false]);
    expect(pts[0]?.y).toBeCloseTo(0.5, 10);
    expect(pts[1]?.y).toBeCloseTo(0.25, 10);
    expect(pts[2]?.y).toBe(1);
  });
  it("縦は 20 から 80 に丸める。1 点だけなら真ん中に置く。無ければ空", () => {
    expect(chartPoints([{ deviation: 12, miss: true }])).toEqual([{ x: 0.5, y: 0, miss: true }]);
    expect(chartPoints([{ deviation: 91, miss: false }])[0]?.y).toBe(1);
    expect(chartPoints([{ deviation: null, miss: false }])).toEqual([]);
  });
});
