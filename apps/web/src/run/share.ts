// 成績表の共有（run#A.11「共有のボタン」）。文面と行き先を組み立てるだけで、DOM には触らない。
// ゲームページの共有（run#A.14、#311）も同じ部品を使う。

/** 共有するもの。`text` はリンクを含まない文面、`url` は共有リンク */
export interface ShareTarget {
  text: string;
  url: string;
}

/**
 * エンドレスの成績表の文面（run#A.11）。リンクは後ろに付く（X は `url`、共有シートは `url` として渡す）。
 * 総合偏差値は成績表と同じ小数 1 桁。出ないラン（偏差値の出た手番が無い）は括弧ごと出さない
 */
export function runShareText(report: { reached: number; avg_deviation: number | null }): string {
  const avg =
    report.avg_deviation === null ? "" : `（総合 偏差値 ${report.avg_deviation.toFixed(1)}）`;
  return `エンドレス ${report.reached} 本${avg}。同じ山札で挑戦 →`;
}

/**
 * 特番（デイリー）の成績表の文面（run#A.11、#385）。リンクは後ろに付く。
 * @param o.games 山札の本数。途中でやめたランを読み直したときは分からない（null）ので、本数を言わない
 */
export function dailyShareText(
  report: { ended: string; reached: number; avg_deviation: number | null; symbols: string | null },
  daily: { theme: { title: string }; date: string; recorded: boolean },
  o: { isToday: boolean; games: number | null },
): string {
  const [, month, day] = daily.date.split("-").map(Number);
  const games = o.games ?? (report.ended === "limit" ? report.reached : null);
  return [
    `${o.isToday ? "今日の特番" : "特番"}「${daily.theme.title}」${month}/${day}${daily.recorded ? "" : "（練習）"}`,
    report.avg_deviation === null ? "" : `平均偏差値 ${report.avg_deviation.toFixed(1)}`,
    report.symbols ?? "",
    `同じ${games === null ? "特番" : ` ${games} 本`}で挑戦 →`,
  ]
    .filter((x) => x !== "")
    .join("　");
}

/**
 * X の投稿画面を、文面とリンクを入れた状態で開く URL（X の Web Intent。`text` と `url` を別々に渡す）。
 * アプリが入っている端末では、このリンクからアプリが開く（実機で確かめる。#308）
 */
export function xIntentUrl(target: ShareTarget): string {
  const q = new URLSearchParams({ text: target.text, url: target.url });
  return `https://x.com/intent/tweet?${q.toString()}`;
}

/** `navigator` のうち使う部分。共有シートが無い端末には `share` が無い */
export interface ShareNavigator {
  share?: (data: { text: string; url: string }) => Promise<void>;
  clipboard?: { writeText: (text: string) => Promise<void> };
}

export type ShareOutcome = "shared" | "copied" | "cancelled" | "failed";

/**
 * 「共有する」（run#A.11）。共有シートに文面とリンクを渡す。無い端末と、開けなかったときは、リンクをコピーする。
 * 本人が共有シートを閉じたとき（AbortError）は何もしない。コピーもできなければ `failed`（呼ぶ側がリンクを見せる）
 */
export async function share(target: ShareTarget, nav: ShareNavigator): Promise<ShareOutcome> {
  if (nav.share) {
    try {
      await nav.share({ text: target.text, url: target.url });
      return "shared";
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError") return "cancelled";
    }
  }
  try {
    if (!nav.clipboard) return "failed";
    await nav.clipboard.writeText(target.url);
    return "copied";
  } catch {
    return "failed";
  }
}
