// デイリーの日付と「今日のお題」（run#A.2、#377）。I/O を持たない。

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
