/**
 * ランを閉じる（run.md A.3、A.7）。`POST /api/runs/{id}/finish` の本体。
 *
 * 成績表は記録そのもの（`sessions(run_id, turn)` の行）で、サーバは Host の進行を推測しない。
 * 到達本数・平均偏差値・記号列・終わった理由は `@gamefeed/domain` の `summarizeLog` が記録から決め（sc#A.9）、
 * ここは `runs` に凍結する。以後、分布が動いても値は変わらない（I13）。
 * - `runs` の行ロックで、同じランへの結果の追記・ほかの `finish` と直列にする
 * - 記録で閉じたラン（3 回目のミスなど）と期限で閉じたランは、閉じたときに凍結した値を返す
 * - 何度呼んでも同じ成績表を返す
 * 誰が呼べるか、応答の形は run#A.3（#161 の D）。
 */

import { type RunMode, ratioOf } from "@gamefeed/domain";
import { eq, sql } from "drizzle-orm";
import type { Db } from "./db/client.ts";
import { runs } from "./db/schema.ts";
import {
  deviationOfRow,
  freezeRun,
  type LogRow,
  openRun,
  outcomeOfRow,
  type RunRow,
  readLog,
} from "./run-log.ts";
import { type DailyInfo, dailyInfoOf } from "./themes.ts";

export interface FinishDeps {
  db: Db;
  now: () => Date;
}

/** 成績表の 1 手番（run#A.11 の科目欄）。記録にある手番だけが載る */
export interface ReportTurn {
  turn: number;
  post_id: string;
  /** ok: 成立。miss: ミス。skip: 成績に入らない（「—」。満了・`error`・読み込みの skip） */
  kind: "ok" | "miss" | "skip";
  /** 受理時の偏差値。校正中・新作扱い・skip は null */
  deviation: number | null;
  /** 偏差値のない遊んだ結果の `min(1, score / target)`（校正中の表示）。それ以外は null */
  ratio: number | null;
  is_new: boolean;
  speed: number;
}

/** 凍結した成績表（sc#A.9、run#A.11）。Host はこれを描くだけで、計算しない */
export interface RunReport {
  run_id: string;
  mode: RunMode;
  /** lives: 残機切れ。limit: 次の手番が無い。error: 通信エラー。abandoned: 中断・期限・通信が届かなかった */
  ended: "lives" | "limit" | "abandoned" | "error";
  /** 到達手番数 = 記録の長さ（skip を含む） */
  reached: number;
  avg_deviation: number | null;
  /** デイリーの記号列。エンドレスは null */
  symbols: string | null;
  turns: ReportTurn[];
  /** デイリーだけ（#385） */
  theme?: DailyInfo["theme"];
  date?: string;
  /** デイリーだけ。凍結値ではなく今の値（後のランに記録が移ると false になる。run#A.2「デイリーの初回」） */
  recorded?: boolean;
}

export type FinishResult = { ok: true; value: RunReport } | { ok: false; error: "run_not_found" };

/**
 * ランを閉じて成績表を返す。既に閉じたランは凍結した値をそのまま返す。
 * ランが無いか、その主体のものでなければ `run_not_found`（区別しない）。
 */
export async function finishRun(
  deps: FinishDeps,
  input: { runId: string; actorId: string },
): Promise<FinishResult> {
  return deps.db.transaction(async (txn): Promise<FinishResult> => {
    const tx = txn as unknown as Db;
    const now = deps.now();
    const opened = await openRun(tx, input, now);
    if (!opened) return { ok: false, error: "run_not_found" };
    const { log } = opened;
    // 開いていれば、ここで閉じる（run#A.3 の閉じる条件「finish が届いた」）
    const run =
      opened.run.endedAt === null ? await freezeRun(tx, opened.run, log, now) : opened.run;

    return { ok: true, value: { ...reportOf(run, log), ...(await dailyPart(tx, run)) } };
  });
}

/** 本人の成績表に足す、デイリーの分。エンドレスなら何も足さない */
async function dailyPart(
  db: Db,
  run: RunRow,
): Promise<Pick<RunReport, "theme" | "date" | "recorded">> {
  const info = await dailyInfoOf(db, run);
  return info ? { ...info, recorded: run.recorded } : {};
}

/**
 * 閉じたランと記録から、成績表を組む。
 * 手番ごとの値は sessions に凍結されている（受理時の偏差値と miss_below）。閉じたランに手番は
 * 足されないので、何度組んでも同じ並びになる。比は不変の score と meta.target から毎回計算する
 */
function reportOf(run: RunRow, log: readonly LogRow[]): RunReport {
  const turns = log.map((row): ReportTurn => {
    const outcome = outcomeOfRow(row);
    const skip = outcome === "skip" || outcome === "noload";
    const dev = skip ? null : deviationOfRow(row);
    return {
      turn: row.turn,
      post_id: row.post_id,
      kind: skip ? "skip" : outcome,
      deviation: dev,
      ratio: !skip && dev === null && row.score !== null ? ratioOf(row.score, row.target) : null,
      is_new: row.is_new,
      speed: Number(row.speed),
    };
  });
  return {
    run_id: run.id,
    mode: run.mode,
    ended: run.ended ?? "abandoned",
    reached: run.reached ?? log.length,
    avg_deviation: run.avgDeviation === null ? null : Number(run.avgDeviation),
    symbols: run.symbols,
    turns,
  };
}

/** ほかの主体に返す、ランの記録の要約（run#A.3）。本数と総合偏差値だけ（デイリーは、特番のリンクに移すためのお題と日付も） */
export interface RunBrief {
  run_id: string;
  mode: RunMode;
  reached: number;
  avg_deviation: number | null;
  theme?: DailyInfo["theme"];
  date?: string;
}

export type ReadRunResult =
  | { ok: true; value: RunReport | RunBrief }
  | { ok: false; error: "run_not_found" };

/** ULID（dm#A.1）。形の違う ID は DB を引かずに「無い」 */
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/**
 * 閉じたランの成績表を読む（run#A.3。`GET /api/runs/{id}`）。
 * - ランを作った主体（その端末）には、`finish` と同じ成績表
 * - ほかの主体には、本数と総合偏差値だけ（遊ぶ前に読む量を増やさない。手番ごとの値は返さない）
 * - 開いているラン・通信エラーで終わったラン（成績表を出さない。run#A.6）・無いランは、区別せず `run_not_found`
 * 読むだけで、何も書かない: ランを閉じない（期限を過ぎていても、閉じるのは `PUT` と `finish`）。主体の行も作らない
 */
export async function readRun(
  deps: { db: Db },
  input: { runId: string; deviceId: string },
): Promise<ReadRunResult> {
  if (!ULID.test(input.runId)) return { ok: false, error: "run_not_found" };
  const [run] = await deps.db.select().from(runs).where(eq(runs.id, input.runId));
  if (!run || run.endedAt === null || run.ended === "error") {
    return { ok: false, error: "run_not_found" };
  }
  const [owner] = await deps.db.execute<{ id: string }>(
    sql`select id from actors where id = ${run.actorId} and device_id = ${input.deviceId}`,
  );
  if (owner) {
    const report = reportOf(run, await readLog(deps.db, run.id));
    return { ok: true, value: { ...report, ...(await dailyPart(deps.db, run)) } };
  }
  return {
    ok: true,
    value: {
      run_id: run.id,
      mode: run.mode,
      reached: run.reached ?? 0,
      avg_deviation: run.avgDeviation === null ? null : Number(run.avgDeviation),
      ...(await dailyInfoOf(deps.db, run)),
    },
  };
}
