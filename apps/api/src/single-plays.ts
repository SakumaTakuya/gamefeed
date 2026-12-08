/**
 * ゲームページの結果（scoring.md A.13）。`POST /api/posts/{id}/plays`。
 *
 * ゲームページ（`/g/<post_id>`。run#A.14）の遊んだ結果を受け取り、`sessions` に 1 行（`run_id` NULL、
 * `origin = single`、等速）保存する。作った人が配ったリンクで遊ばれた分を、作った人に見えるようにする（sc#B.14）。
 *
 * - プレイ数（`post_stats.plays`）には全部数える
 * - 分布には、その主体・そのゲームの最初の 3 件（`SINGLE_DISTRIBUTION_FIRST`）だけ入れる。
 *   sc#A.4 のほかの条件（`frames ≥ 0.9 × time_limit`、5 件の窓）も掛かる。集計の更新は `turns.ts` の `applyTally`
 * - 実時間は確かめない（サーバ側に始まりの時刻が無い）。再実行（sc#A.3）の対象にはなるので、入力ログは R2 に置く
 * - 偏差値は返さない（ゲームページは `GET /posts/{id}/deviation` で読む）
 */

import { gzipSync } from "node:zlib";
import {
  checkPlayed,
  type PlayedRejection,
  SINGLE_DISTRIBUTION_FIRST,
  tallyOf,
} from "@gamefeed/domain";
import { sql } from "drizzle-orm";
import type { Actor } from "./actors.ts";
import type { Db } from "./db/client.ts";
import { sessions } from "./db/schema.ts";
import { ulid } from "./id.ts";
import {
  applyTally,
  calibrationOf,
  countPlay,
  type DeviceKind,
  type ReplayStorage,
  replayKey,
} from "./turns.ts";

export interface SinglePlayDeps {
  db: Db;
  now: () => Date;
  /** 入力ログの置き場（R2）。無い環境では保存しない */
  replays?: ReplayStorage;
}

export interface SinglePlayInput {
  postId: string;
  actor: Actor;
  deviceKind: DeviceKind;
  body: unknown;
}

export type SinglePlayResult =
  | { ok: true; value: { counted: boolean } }
  | { ok: false; error: "not_found" | "invalid_request" }
  | { ok: false; error: "invalid_result"; reason: Exclude<PlayedRejection, "realtime"> };

/** ULID（dm#A.1）。形の違う ID は DB を引かずに「無い」 */
const POST_ID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
/** seed は 32 bit 符号なし（pr#A.3） */
const SEED_MAX = 2 ** 32 - 1;
/** ゲームページは常に等速（run#A.14） */
const SPEED = 1;

interface Body {
  seed: number;
  score: unknown;
  frames: unknown;
  inputs: unknown;
}

/** 本文の形。値の範囲（結果の述語）は投稿を引いてから見る */
function readBody(raw: unknown): Body | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const b = raw as Record<string, unknown>;
  if (typeof b.seed !== "number" || !Number.isInteger(b.seed)) return null;
  if (b.seed < 0 || b.seed > SEED_MAX) return null;
  return { seed: b.seed, score: b.score, frames: b.frames, inputs: b.inputs };
}

interface PostRow extends Record<string, unknown> {
  game_hash: string;
  user_id: string;
  time_limit: number;
}

export async function recordSinglePlay(
  deps: SinglePlayDeps,
  input: SinglePlayInput,
): Promise<SinglePlayResult> {
  const body = readBody(input.body);
  if (!body) return { ok: false, error: "invalid_request" };
  if (!POST_ID.test(input.postId)) return { ok: false, error: "not_found" };
  const now = deps.now();
  const { postId } = input;

  const outcome = await deps.db.transaction(async (txn) => {
    const tx = txn as unknown as Db;
    // 見える投稿（limited / public）だけ。無い投稿・見えない投稿は、理由を区別しない
    const [post] = await tx.execute<PostRow>(sql`
      select p.game_hash, p.user_id, (g.meta->>'duration_frames')::int as time_limit
      from posts p
        join post_status ps on ps.id = p.id
        join games g on g.hash = p.game_hash
      where p.id = ${postId} and ps.status in ('limited', 'public')`);
    if (!post) return { ok: false, error: "not_found" } as const;
    const rejected = checkPlayed(body, post.time_limit);
    if (rejected) return { ok: false, error: "invalid_result", reason: rejected } as const;
    // checkPlayed を通ったので、score と frames は整数、inputs は配列
    const score = body.score as number;
    const frames = body.frames as number;

    // プレイ数は全部数える。この文で post_stats の行ができ、行ロックも取れる
    // （同じゲームへの同時の受理と、同じ主体の「何件目か」の数え方を直列にする）
    await countPlay(tx, postId);
    const [stat] = await tx.execute<{ scores: number[]; failures: number }>(
      sql`select scores, failures from post_stats where post_id = ${postId} for update`,
    );
    // 分布に入れるのは、この主体・このゲームの、受理したゲームページの結果を古い順に数えて 3 件目まで
    const [prior] = await tx.execute<{ n: number }>(sql`
      select count(*)::int as n from sessions
      where post_id = ${postId} and actor_id = ${input.actor.id}
        and origin = 'single' and state = 'submitted'`);
    const early = (prior?.n ?? 0) < SINGLE_DISTRIBUTION_FIRST;
    const tally = early
      ? tallyOf({
          via: "guest",
          verdict: "provisional",
          speed: SPEED,
          frames,
          timeLimit: post.time_limit,
        })
      : null;
    if (tally) {
      await applyTally(tx, {
        postId,
        actorId: input.actor.id,
        tally,
        score,
        // post_stats.scores は昇順（dm#A.3）。並びが崩れていても引く 1 件がずれないよう、ここで並べ直す
        dist: [...(stat?.scores ?? [])].sort((a, b) => a - b),
        failures: stat?.failures ?? 0,
        calibration: await calibrationOf(tx, postId),
        now,
      });
    }

    const sessionId = ulid(now.getTime());
    await tx.insert(sessions).values({
      id: sessionId,
      postId,
      gameHash: post.game_hash,
      actorId: input.actor.id,
      deviceKind: input.deviceKind,
      origin: "single",
      mode: "play",
      seed: body.seed,
      speed: SPEED.toFixed(3),
      timeLimit: post.time_limit,
      author: input.actor.userId !== null && input.actor.userId === post.user_id,
      state: "submitted",
      via: "guest",
      score,
      frames,
      issuedAt: now,
      submittedAt: now,
    });
    return { ok: true, sessionId, counted: tally === "distribution" } as const;
  });
  if (!outcome.ok) return outcome;

  if (deps.replays) {
    // 再実行（sc#A.3）の材料。記録は確定しているので、置けなくても結果は返す（log_key が NULL のまま残る）
    const key = replayKey(outcome.sessionId);
    try {
      await deps.replays.putReplay(
        key,
        gzipSync(JSON.stringify({ seed: body.seed, speed: SPEED, inputs: body.inputs })),
      );
      await deps.db.execute(
        sql`update sessions set log_key = ${key} where id = ${outcome.sessionId}`,
      );
    } catch (e) {
      console.error(`recordSinglePlay: 入力ログ ${key} を保存できなかった`, e);
    }
  }
  return { ok: true, value: { counted: outcome.counted } };
}
