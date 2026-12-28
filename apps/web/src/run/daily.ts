// 特番（デイリー）の値の組み立てと、端末の記憶（host-design.md A.4、A.8、A.12、run#A.11。#385）。
// DOM と通信には触らない。偏差値と記号列は `finish` の凍結値を文字にするだけで、計算しない（H5）。
import { dailyDate, themeLink } from "@gamefeed/domain";
import type { DailyInfo, RunReport, Today } from "./api.ts";

type Titles = Readonly<Record<string, { title: string }>>;
/** お題と日付。ランと、端末の記憶と、今日のお題を突き合わせるのに使う */
type At = { theme: { slug: string }; date: string };

/* ---------- 日付 ---------- */

const WEEK = "日月火水木金土";

/** 「12月27日」。`week` なら「12月27日（日）」。date は JST の暦日なので、端末の時刻帯で読まない */
export function dayLabel(date: string, o: { week?: boolean } = {}): string {
  const at = new Date(`${date}T00:00:00Z`);
  const day = `${at.getUTCMonth() + 1}月${at.getUTCDate()}日`;
  return o.week ? `${day}（${WEEK[at.getUTCDay()]}）` : day;
}

/**
 * そのランが今日のお題か（`GET /themes/today` と、お題も日付も同じ）。
 * 読めなかったとき（null）は false: `open` のお題はどれもリンクで遊べるので、今日のものとは言い切れない
 */
export const isToday = (run: At, today: Today | null): boolean =>
  today?.theme?.slug === run.theme.slug && today.date === run.date;

/**
 * 今日のお題を読み直した後に、どれを出すか。読めなかったときは、まだ同じ日（JST）なら前のものを残し、
 * 日が替わっていれば出さない（前の日の特番を「今日の」と言わない）
 */
export const keepToday = (prev: Today | null, next: Today | null, nowMs: number): Today | null =>
  next ?? (prev?.date === dailyDate(nowMs) ? prev : null);

/* ---------- 表紙（hd#A.4） ---------- */

export interface DailyCoverView {
  /** 赤い帯の札 */
  tag: string;
  title: string;
  /** 画面表示の 1 行（日付と本数） */
  sub: string;
  /** 2 回目からの箱。`head` が null なら 1 行だけ */
  record: { head: string | null; value: string } | null;
  /** ボタンの文字 */
  start: string;
  foot: string | null;
  /** 「今日の特番はこちら」の行き先。出さないなら null */
  todayHref: string | null;
}

export function dailyCover(v: {
  daily: DailyInfo;
  /** 山札の本数 */
  games: number;
  /** リンクの `<date>`（共有した人が遊んだ日） */
  linkDate: string;
  today: Today | null;
  /** この端末が覚えている、このお題・日付の記録 */
  record: DailyRecord | null;
}): DailyCoverView {
  const { daily, today, record } = v;
  const now = isToday(daily, today);
  const count = `全 ${v.games} 本`;
  const practice = !daily.recorded;
  return {
    tag: now ? "今日の特番" : `${dayLabel(v.linkDate)}の特番`,
    title: daily.theme.title,
    sub: now ? `${dayLabel(daily.date, { week: true })}　${count}` : count,
    record: !practice
      ? null
      : record?.done && record.avg !== null
        ? { head: "今日の記録", value: `偏差値 ${record.avg.toFixed(1)}` }
        : { head: null, value: "今日はもう遊びました" },
    start: practice ? "練習する" : "スタート",
    foot: practice ? "練習は記録に残りません" : null,
    todayHref:
      now || !today?.theme ? null : themeLink({ theme: today.theme.slug, date: today.date }),
  };
}

/* ---------- 成績表（hd#A.8） ---------- */

export interface DailyHead {
  /** 種類と日付（画面表示） */
  kicker: string;
  title: string;
  /** 大きい数字 */
  heading: string;
  overall: string;
  /** 練習のランの、見出しの下の 1 行 */
  note: string | null;
}

export function dailyHead(
  report: { avg_deviation: number | null },
  daily: DailyInfo,
  ctx: { today: Today | null; record: DailyRecord | null },
): DailyHead {
  const name = isToday(daily, ctx.today) ? "今日の特番" : "特番";
  const kept = ctx.record?.done ? ctx.record.avg : null;
  return {
    kicker: `${name}　${daily.recorded ? dayLabel(daily.date, { week: true }) : "練習"}`,
    title: daily.theme.title,
    heading: report.avg_deviation === null ? "--.-" : report.avg_deviation.toFixed(1),
    overall: "平均偏差値",
    note: daily.recorded
      ? null
      : kept === null
        ? "練習（記録は初回だけ）"
        : `今日の記録は ${kept.toFixed(1)} のまま（記録は初回だけ）`,
  };
}

/** カード「今日の特番」（hd#A.8）。今日のお題があって、この端末がまだ遊んでいないときだけ */
export function todayCard(
  today: Today | null,
  record: DailyRecord | null,
): { title: string; href: string } | null {
  if (!today?.theme || record) return null;
  const { slug, title } = today.theme;
  return { title, href: themeLink({ theme: slug, date: today.date }) };
}

/* ---------- ホームのカード（hd#A.12） ---------- */

export type HomeCard =
  /** まだ遊んでいない・途中でやめた。`href` は今日の表紙 */
  | { state: "new" | "half"; title: string; sub: string; button: string; href: string }
  /** 成績表まで出した。`href` は成績表（`/r/<run_id>`） */
  | { state: "done"; title: string; avg: string; symbols: string | null; href: string };

/** ホームの「今日の特番」。お題が無い・読めなければ null（カードごと出さない） */
export function homeCard(today: Today | null, record: DailyRecord | null): HomeCard | null {
  if (!today?.theme) return null;
  const { slug, title, games } = today.theme;
  if (record?.done) {
    const avg = record.avg === null ? "--.-" : record.avg.toFixed(1);
    return { state: "done", title, avg, symbols: record.symbols, href: `/r/${record.runId}` };
  }
  return {
    state: record ? "half" : "new",
    title,
    sub: `${games} 本・${record ? "途中まで遊びました" : "まだ遊んでいません"}`,
    button: record ? "練習する" : "あそぶ",
    href: themeLink({ theme: slug, date: today.date }),
  };
}

/* ---------- 端末の記憶（hd#A.12） ---------- */

/** この端末で、記録になるランを遊んだこと。お題と日付ごとに 1 つ */
export interface DailyRecord {
  slug: string;
  date: string;
  runId: string;
  /** 成績表を出した。false なら途中（1 手番以上が記録に入り、成績表をまだ出していない） */
  done: boolean;
  avg: number | null;
  symbols: string | null;
  /** 成績表の科目欄の題名（サーバの成績表には無い。run#A.14） */
  titles: Titles;
}

const KEY = "gf:daily";

function readRecord(x: unknown): DailyRecord[] {
  if (!x || typeof x !== "object") return [];
  const r = x as Record<string, unknown>;
  if (typeof r.slug !== "string" || typeof r.date !== "string" || typeof r.runId !== "string") {
    return [];
  }
  const titles: Record<string, { title: string }> = {};
  if (r.titles && typeof r.titles === "object") {
    for (const [id, v] of Object.entries(r.titles)) {
      const title = (v as { title?: unknown } | null)?.title;
      if (typeof title === "string") titles[id] = { title };
    }
  }
  return [
    {
      slug: r.slug,
      date: r.date,
      runId: r.runId,
      done: r.done === true,
      avg: typeof r.avg === "number" && Number.isFinite(r.avg) ? r.avg : null,
      symbols: typeof r.symbols === "string" ? r.symbols : null,
      titles,
    },
  ];
}

/**
 * 今日の特番を遊んだかどうかと、その記録。覚えるのはいちばん新しい日付の分だけ。
 * 保存が使えない・壊れている端末では、何も覚えていないものとして動く
 */
export function dailyRecords(store: {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
}) {
  const read = (): DailyRecord[] => {
    try {
      const parsed: unknown = JSON.parse(store.getItem(KEY) ?? "[]");
      return Array.isArray(parsed) ? parsed.flatMap(readRecord) : [];
    } catch {
      return [];
    }
  };
  const write = (all: DailyRecord[]): void => {
    // 古い日の成績表を開き直しても、今日の分は消さない。日付は `YYYY-MM-DD` なので文字のまま比べられる
    const latest = all.reduce((d, r) => (r.date > d ? r.date : d), "");
    try {
      store.setItem(KEY, JSON.stringify(all.filter((r) => r.date === latest)));
    } catch {
      // 覚えられない端末では「まだ遊んでいません」のまま
    }
  };
  const at = (run: At) => (r: DailyRecord) => r.slug === run.theme.slug && r.date === run.date;
  const put = (daily: DailyInfo, r: Omit<DailyRecord, "slug" | "date">): void => {
    const rest = read().filter((x) => !at(daily)(x));
    write([{ slug: daily.theme.slug, date: daily.date, ...r }, ...rest]);
  };
  return {
    find: (run: At): DailyRecord | null => read().find(at(run)) ?? null,
    has: (runId: string): boolean => read().some((r) => r.runId === runId),
    titles: (runId: string): Titles => read().find((r) => r.runId === runId)?.titles ?? {},
    /** 記録になるランの手番が記録に入った（初回を使った） */
    began(runId: string, daily: DailyInfo): void {
      if (!daily.recorded || read().some((r) => r.runId === runId)) return;
      put(daily, { runId, done: false, avg: null, symbols: null, titles: {} });
    },
    /**
     * 成績表が届いた。記録か練習かは `finish` の `recorded` で決める（作成時の値は、別のタブで開くと古くなる。run#A.3）。
     * 記録でなければ、そのランの分を消す。1 手番も無いランは初回を使っていないので覚えない（run#A.2）
     */
    settle(report: RunReport, titles: Titles): void {
      const { daily, run_id: runId } = report;
      if (!daily) return;
      if (!daily.recorded || report.reached < 1) {
        const all = read();
        if (all.some((r) => r.runId === runId)) write(all.filter((r) => r.runId !== runId));
        return;
      }
      put(daily, { runId, done: true, avg: report.avg_deviation, symbols: report.symbols, titles });
    },
  };
}
