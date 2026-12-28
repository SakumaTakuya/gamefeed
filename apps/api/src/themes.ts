/**
 * デイリーのお題（run.md A.2、A.3）。
 *
 * 今日のお題は列に持たず、`open` のお題と JST の暦日から決める（`@gamefeed/domain` の `todayThemeIndex`。#377）。
 * ランに出せる投稿の基準は、エンドレスと同じ `post_eligibility`（sc#A.8、run#A.2）。
 */

import { type Deck, dailyDate, todayThemeIndex } from "@gamefeed/domain";
import { asc, eq, sql } from "drizzle-orm";
import type { Db } from "./db/client.ts";
import { themes } from "./db/schema.ts";

/**
 * お題の山札: 今ランに出せる投稿を `position` の順に（run#A.2。日付では並べ替えない）。
 * 未校正の位置はすべて新作扱い。1 本も出せなければ空の Deck
 */
export async function themeDeck(db: Db, themeId: string): Promise<Deck> {
  const rows = await db.execute<{ id: string; eligibility: "normal" | "new" }>(sql`
    select e.id, e.eligibility
    from theme_posts tp join post_eligibility e on e.id = tp.post_id
    where tp.theme_id = ${themeId} and e.eligibility in ('normal', 'new')
    order by tp.position`);
  return {
    deck: rows.map((r) => r.id),
    newIndexes: [...rows].flatMap((r, i) => (r.eligibility === "new" ? [i] : [])),
  };
}

/** デイリーのランの応答に足す、お題と日付（run#A.3、#385） */
export interface DailyInfo {
  theme: { slug: string; title: string };
  /** ランの日付（`runs.date`） */
  date: string;
}

/** ランのお題と日付。エンドレスのランは null */
export async function dailyInfoOf(
  db: Db,
  run: { themeId: string | null; date: string | null },
): Promise<DailyInfo | null> {
  if (run.themeId === null || run.date === null) return null;
  const [theme] = await db
    .select({ slug: themes.slug, title: themes.title })
    .from(themes)
    .where(eq(themes.id, run.themeId));
  return theme ? { theme, date: run.date } : null;
}

/** `GET /themes/today` の応答（run#A.3） */
export interface TodayTheme {
  /** JST の暦日 */
  date: string;
  /** 今日のお題。`open` のお題が無い、または今ランに出せる投稿が無ければ null */
  theme: { slug: string; title: string; games: number } | null;
}

export async function readTodayTheme(deps: { db: Db; now: () => Date }): Promise<TodayTheme> {
  const nowMs = deps.now().getTime();
  const date = dailyDate(nowMs);
  const open = await deps.db
    .select({ id: themes.id, slug: themes.slug, title: themes.title })
    .from(themes)
    .where(eq(themes.status, "open"))
    .orderBy(asc(themes.createdAt), asc(themes.id));
  const theme = open[todayThemeIndex(nowMs, open.length) ?? -1];
  if (!theme) return { date, theme: null };
  const games = (await themeDeck(deps.db, theme.id)).deck.length;
  return { date, theme: games === 0 ? null : { slug: theme.slug, title: theme.title, games } };
}
