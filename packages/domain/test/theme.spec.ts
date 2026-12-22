/** デイリーの日付と「今日のお題」（run#A.2、#377）。R-run.A2-3 */
import { describe, expect, it } from "vitest";
import { dailyDate, dailyDay, todayThemeIndex } from "../src/index.ts";

const at = (iso: string) => Date.parse(iso);
const DAY = 24 * 60 * 60 * 1000;

describe("デイリーの日付（run#A.2）", () => {
  it("R-run.A2-3 JST の暦日と、1970-01-01 から数えた日数。2026-12-22 は 20809", () => {
    const noon = at("2026-12-22T12:00:00+09:00");
    expect(dailyDate(noon)).toBe("2026-12-22");
    expect(dailyDay(noon)).toBe(20809);
  });

  it("R-run.A2-2 日の境は JST の 0 時。直前と直後で日付が変わる（UTC の 0 時では変わらない）", () => {
    const midnight = at("2026-12-23T00:00:00+09:00");
    expect(dailyDate(midnight - 1)).toBe("2026-12-22");
    expect(dailyDate(midnight)).toBe("2026-12-23");
    expect(dailyDay(midnight) - dailyDay(midnight - 1)).toBe(1);
    const utc = at("2026-12-23T00:00:00Z");
    expect(dailyDate(utc - 1)).toBe(dailyDate(utc));
  });

  it("年をまたぐ", () => {
    expect(dailyDate(at("2026-12-31T14:59:59Z"))).toBe("2026-12-31");
    expect(dailyDate(at("2026-12-31T15:00:00Z"))).toBe("2027-01-01");
  });
});

describe("今日のお題の番目（run#A.2）", () => {
  const today = at("2026-12-22T12:00:00+09:00");

  it("R-run.A2-3 お題が 3 つなら 3 日で一巡し、4 日目に戻る。2026-12-22 は 1 番目（0 始まり）", () => {
    expect([0, 1, 2, 3].map((d) => todayThemeIndex(today + d * DAY, 3))).toEqual([1, 2, 0, 1]);
  });

  it("R-run.A2-3 同じ日のうちは変わらない", () => {
    const first = at("2026-12-22T00:00:00+09:00");
    expect(todayThemeIndex(first, 3)).toBe(todayThemeIndex(first + DAY - 1, 3));
  });

  it("R-run.A2-3 お題が 1 つなら毎日それ。0 なら無い", () => {
    expect(todayThemeIndex(today, 1)).toBe(0);
    expect(todayThemeIndex(today + DAY, 1)).toBe(0);
    expect(todayThemeIndex(today, 0)).toBeNull();
  });
});
