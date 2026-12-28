// 特番（デイリー）の値の組み立てと、端末の記憶（hd#A.4、A.8、A.12、run#A.11、A.14。#385）。
import { describe, expect, it } from "vitest";
import type { DailyInfo, RunReport, Today } from "../src/run/api.ts";
import {
  type DailyRecord,
  dailyCover,
  dailyHead,
  dailyRecords,
  dayLabel,
  homeCard,
  isToday,
  keepToday,
  todayCard,
} from "../src/run/daily.ts";
import { dailyShareText } from "../src/run/share.ts";

const RUN = "01M782MV00TMYMTHTGG5C6KS3A";
const RUN2 = "01M782MV00TMYMTHTGG5C6KS3B";
const DATE = "2026-12-27";
const theme = { slug: "reflex", title: "はやく押せ" };
const info = (over: Partial<DailyInfo> = {}): DailyInfo => ({
  theme,
  date: DATE,
  recorded: true,
  ...over,
});
const today: Today = { date: DATE, theme: { ...theme, games: 10 } };
const other: Today = { date: DATE, theme: { slug: "rhythm", title: "リズムの日", games: 10 } };
const report = (over: Partial<RunReport> = {}): RunReport => ({
  run_id: RUN,
  mode: "daily",
  ended: "limit",
  reached: 10,
  avg_deviation: 52.2,
  symbols: "◎○△○◎×○○△—",
  turns: [],
  daily: info(),
  ...over,
});
const record = (over: Partial<DailyRecord> = {}): DailyRecord => ({
  slug: "reflex",
  date: DATE,
  runId: RUN,
  done: true,
  avg: 52.2,
  symbols: "◎○△○◎×○○△—",
  titles: {},
  ...over,
});
function memory(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    data,
  };
}

describe("日付と、今日のお題かどうか", () => {
  it("「12月27日（日）」。端末の時刻帯に左右されない", () => {
    expect(dayLabel(DATE)).toBe("12月27日");
    expect(dayLabel(DATE, { week: true })).toBe("12月27日（日）");
    expect(dayLabel("2027-01-01", { week: true })).toBe("1月1日（金）");
  });

  it("お題と日付の両方が合うときだけ今日。読めなければ今日とは言わない", () => {
    expect(isToday(info(), today)).toBe(true);
    expect(isToday(info(), other)).toBe(false);
    // 日が替わった直後に、前の日の応答（キャッシュ）が届いた
    expect(isToday(info({ date: "2026-12-28" }), today)).toBe(false);
    expect(isToday(info(), { date: DATE, theme: null })).toBe(false);
    expect(isToday(info(), null)).toBe(false);
  });
});

describe("R-hd.A8-3 特番の表紙（hd#A.4）", () => {
  const cover = (over: Partial<Parameters<typeof dailyCover>[0]> = {}) =>
    dailyCover({ daily: info(), games: 10, linkDate: DATE, today, record: null, ...over });

  it("1 回目: 札「今日の特番」、題、日付と本数、「スタート」。箱も注も無い", () => {
    expect(cover()).toEqual({
      tag: "今日の特番",
      title: "はやく押せ",
      sub: "12月27日（日）　全 10 本",
      record: null,
      start: "スタート",
      foot: null,
      todayHref: null,
    });
  });

  it("2 回目から: 今日の記録の箱と「練習する」、「練習は記録に残りません」", () => {
    expect(cover({ daily: info({ recorded: false }), record: record() })).toMatchObject({
      record: { head: "今日の記録", value: "偏差値 52.2" },
      start: "練習する",
      foot: "練習は記録に残りません",
    });
  });

  it("2 回目からで値が無い（途中でやめた・覚えていない・平均偏差値なし）: 「今日はもう遊びました」", () => {
    for (const r of [null, record({ done: false, avg: null }), record({ avg: null })]) {
      expect(cover({ daily: info({ recorded: false }), record: r })).toMatchObject({
        record: { head: null, value: "今日はもう遊びました" },
        start: "練習する",
      });
    }
  });

  it("前の日のリンク: 札はリンクの日付、本数だけ、今日の特番への道", () => {
    expect(cover({ linkDate: "2026-12-25", today: other })).toMatchObject({
      tag: "12月25日の特番",
      sub: "全 10 本",
      start: "スタート",
      todayHref: "/t/rhythm/2026-12-27",
    });
  });

  it("前の日のリンクでも、今日のお題と同じなら「今日の特番」（日付はランの日）", () => {
    expect(cover({ linkDate: "2026-12-24" })).toMatchObject({
      tag: "今日の特番",
      sub: "12月27日（日）　全 10 本",
      todayHref: null,
    });
  });

  it("今日のお題を読めない: 「今日の」と言わず、道も出さない", () => {
    expect(cover({ today: null })).toMatchObject({ tag: "12月27日の特番", todayHref: null });
  });
});

describe("R-hd.A8-3 特番の成績表の見出し（hd#A.8）", () => {
  it("記録: 種類と日付、題、平均偏差値", () => {
    expect(dailyHead(report(), info(), { today, record: null })).toEqual({
      kicker: "今日の特番　12月27日（日）",
      title: "はやく押せ",
      heading: "52.2",
      overall: "平均偏差値",
      note: null,
    });
  });

  it("練習: 「練習」と、今日の記録がそのままであること。値が無ければ言い切らない", () => {
    const d = info({ recorded: false });
    expect(dailyHead(report(), d, { today, record: record({ avg: 48 }) })).toMatchObject({
      kicker: "今日の特番　練習",
      note: "今日の記録は 48.0 のまま（記録は初回だけ）",
    });
    expect(dailyHead(report(), d, { today, record: null }).note).toBe("練習（記録は初回だけ）");
  });

  it("今日のお題でない・読めない: 「特番」。平均偏差値が無ければ「--.-」", () => {
    for (const t of [other, null]) {
      expect(dailyHead(report(), info(), { today: t, record: null }).kicker).toBe(
        "特番　12月27日（日）",
      );
    }
    expect(
      dailyHead(report({ avg_deviation: null }), info(), { today, record: null }).heading,
    ).toBe("--.-");
  });

  it("カード「今日の特番」は、今日のお題があって、この端末がまだ遊んでいないときだけ", () => {
    expect(todayCard(today, null)).toEqual({ title: "はやく押せ", href: "/t/reflex/2026-12-27" });
    expect(todayCard(today, record())).toBeNull();
    expect(todayCard(today, record({ done: false }))).toBeNull();
    expect(todayCard({ date: DATE, theme: null }, null)).toBeNull();
    expect(todayCard(null, null)).toBeNull();
  });
});

describe("R-run.A11-3 特番の共有の文面（run#A.11）", () => {
  const text = (
    over: Partial<RunReport> = {},
    o: { today?: Today | null; games?: number } = {},
  ) => {
    const r = report(over);
    return dailyShareText(r, r.daily ?? info(), {
      isToday: isToday(r.daily ?? info(), o.today === undefined ? today : o.today),
      games: o.games ?? null,
    });
  };

  it("題、日付、平均偏差値、記号列、本数", () => {
    expect(text()).toBe(
      "今日の特番「はやく押せ」12/27　平均偏差値 52.2　◎○△○◎×○○△—　同じ 10 本で挑戦 →",
    );
  });

  it("練習は日付の後に（練習）。今日のお題でない・読めないときは「特番」", () => {
    expect(text({ daily: info({ recorded: false }) })).toContain("12/27（練習）　平均偏差値");
    expect(text({}, { today: other }).startsWith("特番「はやく押せ」")).toBe(true);
    expect(text({}, { today: null }).startsWith("特番「はやく押せ」")).toBe(true);
  });

  it("平均偏差値が無ければ出さない。記号が無ければ空けない", () => {
    expect(text({ avg_deviation: null, symbols: "——", reached: 2 })).toBe(
      "今日の特番「はやく押せ」12/27　——　同じ 2 本で挑戦 →",
    );
    expect(text({ avg_deviation: null, symbols: "", reached: 0, ended: "abandoned" })).toBe(
      "今日の特番「はやく押せ」12/27　同じ特番で挑戦 →",
    );
  });

  it("本数は山札の本数。途中でやめたランで山札の本数が分からなければ、本数を言わない", () => {
    expect(text({ ended: "abandoned", reached: 3 }, { games: 9 })).toContain("同じ 9 本で挑戦 →");
    expect(text({ ended: "abandoned", reached: 3 })).toContain("同じ特番で挑戦 →");
  });
});

describe("R-hd.A12-4 ホームのカードの中身（hd#A.12）", () => {
  it("まだ: 本数と「まだ遊んでいません」、「あそぶ」は今日の表紙へ", () => {
    expect(homeCard(today, null)).toEqual({
      state: "new",
      title: "はやく押せ",
      sub: "10 本・まだ遊んでいません",
      button: "あそぶ",
      href: "/t/reflex/2026-12-27",
    });
  });

  it("途中: 「途中まで遊びました」と「練習する」", () => {
    expect(homeCard(today, record({ done: false, avg: null, symbols: null }))).toMatchObject({
      state: "half",
      sub: "10 本・途中まで遊びました",
      button: "練習する",
      href: "/t/reflex/2026-12-27",
    });
  });

  it("遊んだ後: 平均偏差値と記号列、成績表は `/r/<run_id>`。平均偏差値が無ければ「--.-」", () => {
    expect(homeCard(today, record({ avg: 48 }))).toEqual({
      state: "done",
      title: "はやく押せ",
      avg: "48.0",
      symbols: "◎○△○◎×○○△—",
      href: `/r/${RUN}`,
    });
    expect(homeCard(today, record({ avg: null }))).toMatchObject({ state: "done", avg: "--.-" });
  });

  it("タブに戻って読み直す: 届けば替える。読めなければ、まだ同じ日のうちだけ前のものを残す", () => {
    const noon = Date.parse("2026-12-27T12:00:00+09:00");
    const next: Today = {
      date: "2026-12-28",
      theme: { slug: "rhythm", title: "リズムの日", games: 10 },
    };
    expect(keepToday(today, next, noon)).toBe(next);
    expect(keepToday(today, null, noon)).toBe(today);
    // JST の 0 時を過ぎたら、前の日の特番を「今日の」と言わない
    expect(keepToday(today, null, Date.parse("2026-12-28T00:00:00+09:00"))).toBeNull();
    expect(keepToday(null, null, noon)).toBeNull();
  });

  it("お題が無い・読めないときは、カードごと出さない", () => {
    expect(homeCard(null, null)).toBeNull();
    expect(homeCard({ date: DATE, theme: null }, null)).toBeNull();
  });
});

describe("R-hd.A12-4 端末が覚える、今日の特番（hd#A.12）", () => {
  const run = { theme, date: DATE };

  it("記録のランの最初の手番で「途中」、成績表で「遊んだ」。題名も覚える", () => {
    const d = dailyRecords(memory());
    expect(d.find(run)).toBeNull();
    d.began(RUN, info());
    expect(d.find(run)).toMatchObject({ runId: RUN, done: false, avg: null, symbols: null });
    d.settle(report(), { P1: { title: "ほしキャッチ" } });
    expect(d.find(run)).toMatchObject({ runId: RUN, done: true, avg: 52.2, symbols: "◎○△○◎×○○△—" });
    expect(d.has(RUN)).toBe(true);
    expect(d.titles(RUN)).toEqual({ P1: { title: "ほしキャッチ" } });
    // 同じランの手番がもう一度届いても、「途中」に戻さない
    d.began(RUN, info());
    expect(d.find(run)).toMatchObject({ done: true });
  });

  it("練習のランは覚えない。覚えてある記録も変えない", () => {
    const d = dailyRecords(memory());
    d.settle(report(), {});
    d.began(RUN2, info({ recorded: false }));
    d.settle(report({ run_id: RUN2, avg_deviation: 70, daily: info({ recorded: false }) }), {});
    expect(d.find(run)).toMatchObject({ runId: RUN, avg: 52.2 });
  });

  it("作成時は記録だったのに、成績表では記録でなかった（2 つのタブ）: そのランの分だけ消す", () => {
    const d = dailyRecords(memory());
    d.began(RUN, info());
    d.settle(report({ daily: info({ recorded: false }) }), {});
    expect(d.find(run)).toBeNull();
    d.began(RUN2, info());
    d.settle(report({ daily: info({ recorded: false }) }), {});
    expect(d.find(run)).toMatchObject({ runId: RUN2 });
  });

  it("1 手番も無い成績表は覚えない（初回を使っていない。run#A.2）", () => {
    const d = dailyRecords(memory());
    d.settle(report({ reached: 0, avg_deviation: null, symbols: "", ended: "abandoned" }), {});
    expect(d.find(run)).toBeNull();
  });

  it("お題と日付の両方が合うものだけ。新しい日の分を覚えたら古い日の分は消し、古い日の成績表を開き直しても今日の分は残る", () => {
    const store = memory();
    const d = dailyRecords(store);
    d.settle(report(), {});
    expect(d.find({ theme: { slug: "rhythm" }, date: DATE })).toBeNull();
    expect(d.find({ theme, date: "2026-12-28" })).toBeNull();
    const next = info({ theme: { slug: "rhythm", title: "リズムの日" }, date: "2026-12-28" });
    d.settle(report({ run_id: RUN2, daily: next }), {});
    expect(d.has(RUN)).toBe(false);
    d.settle(report(), {});
    expect(d.has(RUN)).toBe(false);
    expect(d.find(next)).toMatchObject({ runId: RUN2 });
  });

  it("同じ日の別のお題は、どちらも覚える", () => {
    const d = dailyRecords(memory());
    d.settle(report(), {});
    d.settle(
      report({ run_id: RUN2, daily: info({ theme: { slug: "rhythm", title: "リズムの日" } }) }),
      {},
    );
    expect(d.has(RUN) && d.has(RUN2)).toBe(true);
  });

  it("エンドレスの成績表は無視する。保存が使えない・壊れている端末では、覚えていないものとして動く", () => {
    const d = dailyRecords(memory());
    const { daily: _daily, ...endless } = report({ mode: "endless" });
    d.settle(endless, {});
    expect(d.has(RUN)).toBe(false);
    const deny = () => {
      throw new Error("denied");
    };
    const broken = dailyRecords({ getItem: deny, setItem: deny });
    expect(() => broken.settle(report(), {})).not.toThrow();
    expect(broken.find(run)).toBeNull();
    for (const bad of ["{", "{}", "[1,null]", '[{"slug":"reflex","date":"2026-12-27"}]']) {
      expect(dailyRecords(memory({ "gf:daily": bad })).find(run), bad).toBeNull();
    }
  });
});
