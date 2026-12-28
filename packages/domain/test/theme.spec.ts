/** デイリーの日付と「今日のお題」（run#A.2、#377）、共有リンクの形（run#A.14）。R-run.A2-3、R-run.A14-13、R-run.A14-14 */
import { describe, expect, it } from "vitest";
import {
  dailyDate,
  dailyDay,
  isThemeSlug,
  parseThemeLink,
  themeLink,
  todayThemeIndex,
} from "../src/index.ts";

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

describe("特番のリンク /t/<theme>/<date>（run#A.14）", () => {
  it("R-run.A14-13 組み立てたリンクを読み戻せる。末尾の / は無視する", () => {
    const link = { theme: "2026-winter", date: "2026-12-27" };
    expect(themeLink(link)).toBe("/t/2026-winter/2026-12-27");
    expect(parseThemeLink(themeLink(link))).toEqual(link);
    expect(parseThemeLink(`${themeLink(link)}/`)).toEqual(link);
    expect(parseThemeLink("/t/x/2028-02-29")).toEqual({ theme: "x", date: "2028-02-29" });
  });

  it("R-run.A14-13 日付でない・無い日・slug の形が違う・足りない・余分は null", () => {
    for (const path of [
      "/t/x/today",
      "/t/x/2026-13-01",
      "/t/x/2026-02-30",
      "/t/x/2026-1-1",
      "/t/x/20261227",
      "/t/X/2026-12-27",
      "/t/a%2Fb/2026-12-27",
      `/t/${"a".repeat(65)}/2026-12-27`,
      "/t//2026-12-27",
      "/t/x",
      "/t/x/",
      "/t/x/2026-12-27/y",
      "/r/x/2026-12-27",
      "/t/x/2026-12-27\n",
    ]) {
      expect(parseThemeLink(path), path).toBeNull();
    }
  });

  it("slug は英小文字・数字・ハイフンで 64 文字まで", () => {
    for (const ok of ["a", "2026-winter", "a".repeat(64)]) expect(isThemeSlug(ok), ok).toBe(true);
    for (const ng of ["", "A", "-a", "a-", "a--b", "a b", "a".repeat(65)]) {
      expect(isThemeSlug(ng), ng).toBe(false);
    }
  });
});
