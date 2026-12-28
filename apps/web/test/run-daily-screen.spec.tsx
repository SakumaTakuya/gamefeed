// 特番（デイリー）の画面の部品（hd#A.3、A.4、A.8。#385）。値の組み立ては run-daily.spec.ts。
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { DailyInfo, RunReport, Today } from "../src/run/api.ts";
import { Band, DailyCover } from "../src/run/Channel.tsx";
import { dailyCover } from "../src/run/daily.ts";
import { type DailyContext, OwnReportScreen } from "../src/run/RunScreen.tsx";
import { Symbols } from "../src/run/Symbols.tsx";

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const DATE = "2026-12-27";
const daily: DailyInfo = {
  theme: { slug: "reflex", title: "はやく押せ" },
  date: DATE,
  recorded: true,
};
const today: Today = { date: DATE, theme: { ...daily.theme, games: 3 } };
const other: Today = { date: DATE, theme: { slug: "rhythm", title: "リズムの日", games: 10 } };
const report: RunReport = {
  run_id: "01M782MV00TMYMTHTGG5C6KS3A",
  mode: "daily",
  ended: "limit",
  reached: 3,
  avg_deviation: 48.3,
  symbols: "◎×—",
  turns: [
    { turn: 0, post_id: "P0", kind: "ok", deviation: 62, ratio: null, is_new: false, speed: 1 },
    { turn: 1, post_id: "P1", kind: "ok", deviation: 34.6, ratio: null, is_new: false, speed: 1 },
    { turn: 2, post_id: "P2", kind: "ok", deviation: null, ratio: 1, is_new: true, speed: 1 },
  ],
  daily,
};
const noop = () => {};

describe("R-hd.A8-3 特番の帯（hd#A.3）", () => {
  it("手番の後ろに山札の本数。ハートは出さない", () => {
    const html = renderToStaticMarkup(
      <Band turn={3} total={10} lives={null} deviations={[62, 55]} />,
    );
    expect(text(html)).toBe("CH 03 / 10 偏差値 58.5 ▼");
    expect(html).not.toContain("ch-life");
  });

  it("エンドレスの帯は今までどおり（本数を出さない）", () => {
    const html = renderToStaticMarkup(<Band turn={3} lives={3} deviations={[]} />);
    expect(text(html)).toBe("CH 03 偏差値 --.-");
  });
});

describe("R-hd.A8-3 特番の表紙（hd#A.4）", () => {
  const draw = (
    over: Partial<Parameters<typeof dailyCover>[0]> = {},
    onStart: (() => void) | null = noop,
  ) =>
    renderToStaticMarkup(
      <DailyCover
        view={dailyCover({ daily, games: 10, linkDate: DATE, today, record: null, ...over })}
        onStart={onStart}
        waiting="読み込んでいます…"
      />,
    );

  it("札、題、日付と本数、「スタート」。ルールは説明しない", () => {
    expect(text(draw())).toBe("今日の特番 はやく押せ 12月27日（日） 全 10 本 スタート");
  });

  it("最初のゲームを読み込むまで、ボタンは無い", () => {
    const html = draw({}, null);
    expect(html).not.toContain("<button");
    expect(text(html)).toContain("読み込んでいます…");
  });

  it("前の日のリンク: 「今日の特番はこちら」は、ボタンの外のリンク", () => {
    const html = draw({ linkDate: "2026-12-25", today: other });
    expect(text(html)).toBe("12月25日の特番 はやく押せ 全 10 本 スタート 今日の特番はこちら ›");
    expect(html).toContain('href="/t/rhythm/2026-12-27"');
    expect(/<button[^>]*>[^<]*<\/button>/.test(html)).toBe(true);
  });
});

describe("R-hd.A8-3 特番の成績表（hd#A.8）", () => {
  const draw = (
    r: RunReport = report,
    context: Partial<DailyContext> = {},
    todayCard: { title: string; href: string } | null = null,
  ) =>
    renderToStaticMarkup(
      <OwnReportScreen
        report={r}
        titles={{ P0: { title: "もぐらたたき" } }}
        slot="gold"
        shareUrl="https://gamefeed.example/t/reflex/2026-12-27"
        daily={{ today, record: null, games: 3, ...context }}
        todayCard={todayCard}
        busy={false}
        onAgain={noop}
      />,
    );

  it("種類と日付、題、平均偏差値、記号列、科目欄、ボタン、「次の特番は 0 時から」、エンドレス、つくる", () => {
    expect(text(draw())).toBe(
      "GameFeed 結果 今日の特番 12月27日（日） はやく押せ 48.3 平均偏差値 まずまず ◎ × — " +
        "CH 01 もぐらたたき 62.0 › CH 02 — 34.6 › CH 03 — — › " +
        "もう一回（練習） X 共有する 次の特番は 0 時から エンドレス はじめる › ゲームをつくる ›",
    );
  });

  it("共有は特番の文面と `/t/` のリンク", () => {
    const url = /href="(https:\/\/x\.com[^"]+)"/.exec(draw())?.[1]?.replaceAll("&amp;", "&");
    const q = new URL(url ?? "").searchParams;
    expect(q.get("text")).toBe(
      "今日の特番「はやく押せ」12/27　平均偏差値 48.3　◎×—　同じ 3 本で挑戦 →",
    );
    expect(q.get("url")).toBe("https://gamefeed.example/t/reflex/2026-12-27");
  });

  it("練習: 今日の記録がそのままであることを 1 行で", () => {
    const html = text(draw({ ...report, daily: { ...daily, recorded: false } }));
    expect(html).toContain("今日の特番 練習");
    expect(html).toContain("練習（記録は初回だけ）");
  });

  it("今日のお題でない: 「次の特番は 0 時から」の代わりに、まだ遊んでいない今日の特番", () => {
    const html = text(
      draw(report, { today: other }, { title: "リズムの日", href: "/t/rhythm/2026-12-27" }),
    );
    expect(html).not.toContain("次の特番は 0 時から");
    expect(html).toContain("共有する 今日の特番「リズムの日」 あそぶ › エンドレス はじめる ›");
  });

  it("平均偏差値が無い: 「--.-」で、ひとことの札も折れ線も出さない", () => {
    const html = draw({
      ...report,
      avg_deviation: null,
      symbols: "——",
      reached: 2,
      turns: report.turns.slice(2),
    });
    expect(text(html)).toContain("はやく押せ --.- 平均偏差値 — —");
    expect(html).not.toContain("ch-rank");
    expect(html).not.toContain("ch-chart");
  });

  it("エンドレスの成績表にも、まだ遊んでいない今日の特番のカード。遊んでいれば出さない", () => {
    const { daily: _daily, ...rest } = report;
    const endless = { ...rest, mode: "endless", ended: "lives", symbols: null } as RunReport;
    const draw2 = (card: { title: string; href: string } | null) =>
      text(
        renderToStaticMarkup(
          <OwnReportScreen
            report={endless}
            titles={{}}
            slot="gold"
            shareUrl="https://gamefeed.example/r/x"
            todayCard={card}
            busy={false}
            onAgain={noop}
          />,
        ),
      );
    expect(draw2({ title: "はやく押せ", href: "/t/reflex/2026-12-27" })).toContain(
      "もう一回 X 共有する 今日の特番「はやく押せ」 あそぶ › ゲームをつくる ›",
    );
    expect(draw2(null)).toContain("もう一回 X 共有する ゲームをつくる ›");
  });
});

describe("記号列", () => {
  it("記号ごとに色の印を付け、まとめて読み上げる", () => {
    const html = renderToStaticMarkup(<Symbols className="s" symbols="◎○△×—" />);
    expect([...html.matchAll(/data-s="(\w)"/g)].map((m) => m[1]).join("")).toBe("abcde");
    expect(html).toContain('aria-label="1 本ごとの成績 ◎○△×—"');
  });
});
