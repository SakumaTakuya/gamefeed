// デイリーの日付と「今日のお題」（run#A.2、#377）、共有リンクの形（run#A.14）。I/O を持たない。

/** デイリーの日の境を決める UTC からのずれ（分）。JST の 0 時（run#A.2。暫定） */
export const DAILY_UTC_OFFSET_MIN = 540;

const DAY_MS = 24 * 60 * 60 * 1000;

/** JST の暦日を 1970-01-01 から数えた日数（run#A.2 の `d`）。nowMs はエポックミリ秒 */
export function dailyDay(nowMs: number): number {
  return Math.floor((nowMs + DAILY_UTC_OFFSET_MIN * 60 * 1000) / DAY_MS);
}

/** JST の暦日（`YYYY-MM-DD`）。デイリーのランの日付（`runs.date`） */
export function dailyDate(nowMs: number): string {
  return new Date(dailyDay(nowMs) * DAY_MS).toISOString().slice(0, 10);
}

/**
 * 今日のお題の番目（0 始まり）。`open` のお題を作成の古い順に並べた列での位置で、日替わりで順に回る。
 * お題が無ければ null
 */
export function todayThemeIndex(nowMs: number, openThemes: number): number | null {
  return openThemes > 0 ? dailyDay(nowMs) % openThemes : null;
}

/** お題の `slug`。URL（`/t/<theme>/<date>`）に入るので、英小文字・数字・ハイフンだけ */
export const THEME_SLUG_MAX = 64;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const isThemeSlug = (s: string): boolean => s.length <= THEME_SLUG_MAX && SLUG.test(s);

/** 特番の共有リンクの中身（run#A.14）。`date` は共有した人が遊んだ日で、表示にだけ使う */
export interface ThemeLink {
  /** お題の `slug` */
  theme: string;
  /** `YYYY-MM-DD` */
  date: string;
}

export const themeLink = (l: ThemeLink): string => `/t/${l.theme}/${l.date}`;

/** `/t/<theme>/<date>` を読む。slug か日付の形が違う・暦に無い日なら null */
export function parseThemeLink(pathname: string): ThemeLink | null {
  const m = /^\/t\/([^/]+)\/(\d{4}-\d{2}-\d{2})\/?$/.exec(pathname);
  const [, theme, date] = m ?? [];
  if (theme === undefined || date === undefined || !isThemeSlug(theme)) return null;
  // 2 月 30 日のような日は、Date が 3 月に繰り上げるか NaN になる
  const at = Date.parse(`${date}T00:00:00Z`);
  if (Number.isNaN(at) || new Date(at).toISOString().slice(0, 10) !== date) return null;
  return { theme, date };
}
