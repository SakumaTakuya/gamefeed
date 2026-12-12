// ラン画面の表示の組み立て（run#A.5、A.7、A.10、A.11）。Host は成績を計算せず、受け取った値を文字にするだけ。
import { describe, expect, it } from "vitest";
import type { RunReport } from "../src/run/api.ts";
import type { FlashView } from "../src/run/controller.ts";
import {
  flashText,
  inputLabel,
  lapLabel,
  livesText,
  lostLife,
  reportView,
} from "../src/run/display.ts";

const A = "01M782MV00TMYMTHTGG5C6KS3A";
const B = "01M782MV00TMYMTHTGG5C6KS3B";

const flash = (over: Partial<FlashView>): FlashView => ({
  via: "guest",
  score: 12,
  miss: false,
  replied: false,
  deviation: null,
  ...over,
});

describe("flashText（結果フラッシュ。run#A.5 の 2、A.10）", () => {
  it("点を出す。応答の偏差値が届いたら足す", () => {
    expect(flashText(flash({}))).toEqual({ main: "12 点", sub: null, miss: false });
    expect(flashText(flash({ replied: true, deviation: 52.34 }))).toEqual({
      main: "12 点",
      sub: "偏差値 52.3",
      miss: false,
    });
  });

  it("ミスには印を出す", () => {
    expect(flashText(flash({ miss: true, replied: true, deviation: 38 }))).toEqual({
      main: "12 点",
      sub: "偏差値 38.0",
      miss: true,
    });
  });

  it("R-hd.A6-1 未校正の手番は点だけ。偏差値の行を出さず、「校正中」とも比とも書かない（run#A.10、#254）", () => {
    expect(flashText(flash({ replied: true }))).toEqual({ main: "12 点", sub: null, miss: false });
    expect(flashText(flash({ replied: true, miss: true, score: 3 }))).toEqual({
      main: "3 点",
      sub: null,
      miss: true,
    });
  });

  it("満了と error は点を出さず、成績に入らないことを伝える", () => {
    expect(flashText(flash({ via: "timeout", score: null }))).toEqual({
      main: "—",
      sub: "時間切れ（成績に入りません）",
      miss: false,
    });
    expect(flashText(flash({ via: "error", score: null }))).toEqual({
      main: "—",
      sub: "エラー（成績に入りません）",
      miss: false,
    });
  });
});

describe("livesText（残機。run#A.7）", () => {
  it("残りを ♥、失ったぶんを ♡ で出す。デイリー（null）は出さない", () => {
    expect(livesText(3)).toBe("♥♥♥");
    expect(livesText(1)).toBe("♥♡♡");
    expect(livesText(0)).toBe("♡♡♡");
    expect(livesText(null)).toBe("");
  });
});

describe("reportView（成績表。run#A.11）", () => {
  const report: RunReport = {
    run_id: "01M782MV00TMYMTHTGG5C6KS3R",
    mode: "endless",
    ended: "lives",
    reached: 5,
    avg_deviation: 47.25,
    symbols: null,
    turns: [
      { turn: 0, post_id: A, kind: "ok", deviation: 55.5, ratio: null, is_new: false, speed: 1 },
      { turn: 1, post_id: B, kind: "ok", deviation: null, ratio: 0.5, is_new: true, speed: 1 },
      {
        turn: 2,
        post_id: A,
        kind: "miss",
        deviation: 39,
        ratio: null,
        is_new: false,
        speed: 1.125,
      },
      {
        turn: 3,
        post_id: B,
        kind: "skip",
        deviation: null,
        ratio: null,
        is_new: true,
        speed: 1.125,
      },
      { turn: 4, post_id: B, kind: "miss", deviation: null, ratio: 0.25, is_new: true, speed: 1 },
    ],
  };
  const titles = { [A]: { title: "まるタップ", verb: "タップ！" } };

  it("R-hd.A8-1 見出しは到達手番数、総合は総合偏差値（参考）。科目欄は手番ごとの偏差値。未校正は「—」、skip は「—」で印なし", () => {
    expect(reportView(report, { unsettled: 0, titles })).toEqual({
      heading: "5 本",
      status: "終了",
      overall: "総合偏差値 47.3（参考）",
      notice: null,
      rows: [
        {
          no: 1,
          postId: A,
          title: "まるタップ",
          value: "55.5",
          miss: false,
          speed: null,
        },
        {
          no: 2,
          postId: B,
          title: null,
          value: "—",
          miss: false,
          speed: null,
        },
        {
          no: 3,
          postId: A,
          title: "まるタップ",
          value: "39.0",
          miss: true,
          speed: "×1.125",
        },
        {
          no: 4,
          postId: B,
          title: null,
          value: "—",
          miss: false,
          speed: "×1.125",
        },
        {
          no: 5,
          postId: B,
          title: null,
          value: "—",
          miss: true,
          speed: null,
        },
      ],
    });
  });

  it("終わり方: 上限は「完走」、中断・期限は「中断」", () => {
    const opts = { unsettled: 0, titles: {} };
    expect(reportView({ ...report, ended: "limit" }, opts).status).toBe("完走");
    expect(reportView({ ...report, ended: "abandoned" }, opts).status).toBe("中断");
    expect(reportView({ ...report, ended: "error" }, opts).status).toBe("通信エラー");
  });

  it("偏差値のある手番が無ければ総合は「—」", () => {
    expect(
      reportView({ ...report, avg_deviation: null }, { unsettled: 0, titles: {} }).overall,
    ).toBe("総合偏差値 —");
  });

  it("記録に入らなかった手番があれば、その本数を伝える（run#A.7）", () => {
    expect(reportView(report, { unsettled: 2, titles: {} }).notice).toBe(
      "通信できなかった 2 本は記録されていません",
    );
  });
});

describe("inputLabel（幕間の入力の種類。run#A.5 の 4）", () => {
  it("入力の種類ごとの文字", () => {
    expect(inputLabel("tap")).toBe("タップ");
    expect(inputLabel("hold")).toBe("長押し");
    expect(inputLabel("swipe")).toBe("スワイプ");
    expect(inputLabel("drag")).toBe("ドラッグ");
    expect(inputLabel("stick")).toBe("スティック");
  });
});

describe("lapLabel（周回。run#A.8）", () => {
  it("周回は 2 周目から出す", () => {
    expect(lapLabel(0)).toBeNull();
    expect(lapLabel(1)).toBe("2 周目");
    expect(lapLabel(3)).toBe("4 周目");
  });
});

describe("lostLife（帯のハートを点滅させる間。hd#A.6）", () => {
  it("直前の手番がミスで、結果から次の幕間の間だけ（間に番組替わりがあれば、その間も）", () => {
    expect(lostLife("swap", ["ok", "miss"])).toBe(true);
    expect(lostLife("flash", ["ok", "miss"])).toBe(true);
    expect(lostLife("interlude", ["ok", "miss"])).toBe(true);
    expect(lostLife("running", ["ok", "miss"])).toBe(false);
    expect(lostLife("closing", ["ok", "miss"])).toBe(false);
    expect(lostLife("flash", ["miss", "ok"])).toBe(false);
    expect(lostLife("interlude", ["miss", "skip"])).toBe(false);
    expect(lostLife("flash", [])).toBe(false);
  });
});
