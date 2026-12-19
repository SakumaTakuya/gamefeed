// チャンネルの絵の、ランの終わりの 3 つの画面（放送終了・結果発表・成績表。hd#A.8）。
// 値を受け取って描くだけであることと、出る値が `finish` の凍結値だけであることを確かめる。
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { RunReport } from "../src/run/api.ts";
import { ChannelReportPage, Finale, OffAir } from "../src/run/ChannelReport.tsx";
import { channelReportView, finaleBurst, finalePunch } from "../src/run/channel.ts";

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const count = (html: string, needle: string) => html.split(needle).length - 1;

const turn = (i: number, over: Partial<RunReport["turns"][number]>) => ({
  turn: i,
  post_id: `P${i}`,
  kind: "ok" as const,
  deviation: 50,
  ratio: null,
  is_new: false,
  speed: 1,
  ...over,
});
const report = (over: Partial<RunReport> = {}): RunReport => ({
  run_id: "01M782MV00TMYMTHTGG5C6KS3A",
  mode: "endless",
  ended: "lives",
  reached: 5,
  avg_deviation: 52.1,
  symbols: null,
  turns: [
    turn(0, { deviation: 58.2 }),
    turn(1, { deviation: null, is_new: true, ratio: 0.6 }),
    turn(2, { kind: "miss", deviation: 35.5 }),
    turn(3, { kind: "skip", deviation: null }),
    turn(4, { deviation: 62.6, speed: 1.125 }),
  ],
  ...over,
});
const titles = {
  P0: { title: "もぐらたたき" },
  P2: { title: "スパッと" },
  P4: { title: "ハードル" },
};
const view = (r: RunReport, unsettled = 0) => channelReportView(r, { unsettled, titles });

describe("R-hd.A8-1 成績表の中身（hd#A.8、H5、run#A.11）", () => {
  it("見出し・状態・総合偏差値・ひとことは `finish` の凍結値から", () => {
    const v = view(report());
    expect(v.heading).toBe("5 本");
    expect(v.status).toBe("終了");
    expect(v.overall).toBe("総合偏差値 52.1（参考）");
    expect(v.word).toBe("大好評");
    expect(v.notice).toBeNull();
  });

  it("総合偏差値が無ければ、ひとことの札を出さない", () => {
    const v = view(report({ avg_deviation: null }));
    expect(v.overall).toBe("総合偏差値 —");
    expect(v.word).toBeNull();
  });

  it("科目欄は「CH nn」と題名と偏差値。skip と未校正の手番は偏差値の欄が「—」", () => {
    const rows = view(report()).rows;
    expect(rows.map((r) => r.label)).toEqual(["CH 01", "CH 02", "CH 03", "CH 04", "CH 05"]);
    expect(rows.map((r) => r.value)).toEqual(["58.2", "—", "35.5", "—", "62.6"]);
    expect(rows.map((r) => r.miss)).toEqual([false, false, true, false, false]);
    expect(rows.map((r) => r.title)).toEqual(["もぐらたたき", null, "スパッと", null, "ハードル"]);
    expect(rows[4]?.speed).toBe("×1.125");
  });

  it("折れ線は偏差値の出た手番だけ。skip と未校正は点にしない", () => {
    const chart = view(report()).chart;
    expect(chart).toHaveLength(3);
    expect(chart.map((p) => p.miss)).toEqual([false, true, false]);
    expect(chart.map((p) => p.x)).toEqual([0, 0.5, 1]);
    expect(view(report({ turns: [turn(0, { deviation: null })] })).chart).toEqual([]);
  });

  it("通信できなかった手番があれば知らせる（run#A.7）", () => {
    expect(view(report(), 2).notice).toBe("通信できなかった 2 本は記録されていません");
  });
});

describe("R-hd.A8-1 成績表の部品（hd#A.8）", () => {
  it("見出し、ひとことの札、折れ線、科目欄、ボタンの順に描く", () => {
    const html = renderToStaticMarkup(
      <ChannelReportPage report={view(report())}>
        <button type="button">もう一回</button>
      </ChannelReportPage>,
    );
    expect(text(html)).toBe(
      "エンドレス・終了 5 本 総合偏差値 52.1（参考） 大好評 " +
        "CH 01 もぐらたたき 58.2 › CH 02 — — › CH 03 スパッと 35.5 › CH 04 — — › CH 05 ハードル ×1.125 62.6 › " +
        "もう一回 ゲームをつくる ›",
    );
    expect(html).toContain('class="ch-chart"');
    expect(html).toContain('aria-label="偏差値の移り変わり"');
    // ミスの行と、折れ線のミスの点に印
    expect(count(html, 'data-miss=""')).toBe(2);
    expect(html).not.toMatch(/新作|校正|視聴率/);
  });

  it("偏差値の出た手番が無ければ、折れ線を出さない", () => {
    const html = renderToStaticMarkup(
      <ChannelReportPage
        report={view(report({ avg_deviation: null, turns: [turn(0, { deviation: null })] }))}
      />,
    );
    expect(html).not.toContain("ch-chart");
    expect(html).not.toContain("ch-rank");
  });

  it("知らせがあれば、見出しの下に出す", () => {
    const html = renderToStaticMarkup(<ChannelReportPage report={view(report(), 1)} />);
    expect(text(html)).toContain("通信できなかった 1 本は記録されていません");
  });
});

describe("R-hd.A8-2 科目欄の行からゲームページへ（run#A.11、hd#A.8）", () => {
  const hrefs = (html: string) =>
    [...html.matchAll(/<a class="ch-row" href="([^"]+)"/g)].map((m) => m[1]);

  it("どの行も、そのゲームのゲームページへのリンク。skip の行も、題名を受け取っていない行も", () => {
    const v = view(report());
    expect(v.rows.map((r) => r.href)).toEqual(["/g/P0", "/g/P1", "/g/P2", "/g/P3", "/g/P4"]);
    const html = renderToStaticMarkup(<ChannelReportPage report={v} />);
    expect(hrefs(html)).toEqual(["/g/P0", "/g/P1", "/g/P2", "/g/P3", "/g/P4"]);
    // 押せることは、行の右端の「›」で示す
    // 行の右端の「›」は 5 行ぶん（赤い帯の「›」は数えない）
    expect(count(html, 'class="ch-row-go"')).toBe(5);
    expect(html).toContain('<span class="ch-row-go" aria-hidden="true">›</span></a>');
  });

  it("同じゲームが周回で 2 行あれば、どちらも同じゲームページへ", () => {
    const v = view(
      report({ turns: [turn(0, {}), turn(1, { post_id: "P0", speed: 1.125 })], reached: 2 }),
    );
    expect(v.rows.map((r) => r.href)).toEqual(["/g/P0", "/g/P0"]);
    const html = renderToStaticMarkup(<ChannelReportPage report={v} />);
    expect(hrefs(html)).toEqual(["/g/P0", "/g/P0"]);
  });

  it("投稿の ID はパスの 1 区切りとして入れる", () => {
    const v = view(report({ turns: [turn(0, { post_id: "a/b?c" })], reached: 1 }));
    expect(v.rows[0]?.href).toBe("/g/a%2Fb%3Fc");
  });

  it("ボタンの下に、赤い帯「ゲームをつくる」（`/me`。#366）。全員に出す。「今日のお題」はデイリーができるまで出さない", () => {
    const html = renderToStaticMarkup(
      <ChannelReportPage report={view(report())}>
        <button type="button">もう一回</button>
      </ChannelReportPage>,
    );
    expect(html).toContain(
      '<a class="ch-make" href="/me"><span>ゲームをつくる</span><span aria-hidden="true">›</span></a>',
    );
    // ボタン（「もう一回」、共有）の下
    expect(html.indexOf("もう一回")).toBeLessThan(html.indexOf("ゲームをつくる"));
    expect(count(html, "ゲームをつくる")).toBe(1);
    expect(html).not.toContain("今日のお題");
    expect(html).not.toContain("今日の特番");
  });
});

describe("R-hd.A8-1 放送終了（hd#A.8）", () => {
  it("カラーバーの地に、言葉と、渡された中身を出す", () => {
    const html = renderToStaticMarkup(
      <OffAir word="放送終了">
        <p>成績表を読み込んでいます…</p>
      </OffAir>,
    );
    expect(html).toMatch(/^<div class="ch-page ch-bars"/);
    expect(text(html)).toBe("放送終了 成績表を読み込んでいます…");
    expect(text(renderToStaticMarkup(<OffAir word="中断" />))).toBe("中断");
  });
});

describe("R-run.A5-10 結果発表（hd#A.8）", () => {
  it("止まった後は、本数・総合偏差値（凍結値）・ひとことを出す", () => {
    const html = renderToStaticMarkup(<Finale reached={12} avg={52.14} onSkip={() => {}} still />);
    expect(text(html)).toBe("結果発表 12 本 放送 総合 偏差値 52.1 大好評");
  });

  it("回っている間は、凍結値もひとことも出さない", () => {
    const html = renderToStaticMarkup(<Finale reached={12} avg={52.14} onSkip={() => {}} />);
    expect(text(html)).toBe("結果発表 12 本 放送 総合 偏差値 --.-");
    expect(html).not.toContain("ch-rank");
  });

  it("画面全体が、押すと飛ばせるボタン。地は回る光の筋", () => {
    const html = renderToStaticMarkup(<Finale reached={3} avg={40} onSkip={() => {}} still />);
    // 地と中身は別の層（声をその間に通す）
    expect(html).toMatch(
      /^<div class="ch-page ch-rays ch-finale-bg"><\/div><button type="button" class="ch-page ch-finale"/,
    );
    expect(html).toContain('aria-label="成績表へ進む"');
  });

  it("止まった瞬間の声と舞台の動きは、総合偏差値だけで決まる", () => {
    // 声の段は、出ているひとこと（神回 / 大好評 / まずまず / 打ち切り）と同じ 60 / 52 / 45 の境。数は段の数に 12 を足す。
    // 大好評から上は紙吹雪 40 枚
    expect(finaleBurst(60)).toEqual({ word: "kamikai", count: 26, confetti: 40 });
    expect(finaleBurst(59.9)).toEqual({ word: "kouhyou", count: 20, confetti: 40 });
    expect(finaleBurst(52)).toEqual({ word: "kouhyou", count: 20, confetti: 40 });
    expect(finaleBurst(51.9)).toEqual({ word: "mazumazu", count: 16, confetti: 0 });
    expect(finaleBurst(45)).toEqual({ word: "mazumazu", count: 16, confetti: 0 });
    // 「打ち切り」には、放送事故の声（青い声）
    expect(finaleBurst(44.9)).toEqual({ word: "jiko", count: 19, confetti: 0 });
    // 45 以上は弾ませ、それ未満は揺らす
    expect(finalePunch(45)).toBe("bump");
    expect(finalePunch(44.9)).toBe("quake");
  });
});
