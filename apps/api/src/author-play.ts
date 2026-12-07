/**
 * 作者の点（scoring.md A.12）。`PUT /api/posts/{id}/author-play`。
 *
 * 試遊ページの遊んだ結果を受け取り、`sessions` に 1 行（`run_id` NULL、`author = true`）保存する。
 * 等速で 1 点以上なら、その投稿の `author_score`（校正前の目標点。sc#A.1）を置き換える。
 * 分布にも失敗の数にも入れない（sc#A.4）。実時間の検査も再実行もしない（作者の申告として扱う。sc#B.13）。
 */

import { gzipSync } from "node:zlib";
import { checkPlayed, type PlayedRejection, SPEEDS } from "@gamefeed/domain";
import { sql } from "drizzle-orm";
import type { Actor } from "./actors.ts";
import type { Db } from "./db/client.ts";
import { sessions } from "./db/schema.ts";
import { ulid } from "./id.ts";
import { type DeviceKind, type ReplayStorage, replayKey } from "./turns.ts";

export interface AuthorPlayDeps {
  db: Db;
  now: () => Date;
  /** 入力ログの置き場（R2）。無い環境では保存しない */
  replays?: ReplayStorage;
}

export interface AuthorPlayInput {
  /** ログイン中の利用者 */
  userId: string;
  postId: string;
  actor: Actor;
  deviceKind: DeviceKind;
  body: unknown;
}

export type AuthorPlayResult =
  | { ok: true; value: { author_score: number | null } }
  | { ok: false; error: "not_found" | "stale" | "invalid_request" }
  | {
      ok: false;
      error: "invalid_result";
      reason: Exclude<PlayedRejection, "realtime"> | "speed";
    };

/** seed は 32 bit 符号なし（pr#A.3） */
const SEED_MAX = 2 ** 32 - 1;

interface Body {
  /** 試遊ページが読み込んだ内容。`play-token` の応答の値（se#A.5）。公開後は無くてよい */
  gameHash: string | null;
  speed: number;
  seed: number;
  score: unknown;
  frames: unknown;
  inputs: unknown;
}

/** 本文の形。値の範囲（速度の 5 値、結果の述語）は投稿を引いてから見る */
function readBody(raw: unknown): Body | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const b = raw as Record<string, unknown>;
  if (b.game_hash !== undefined && typeof b.game_hash !== "string") return null;
  if (typeof b.speed !== "number") return null;
  if (typeof b.seed !== "number" || !Number.isInteger(b.seed)) return null;
  if (b.seed < 0 || b.seed > SEED_MAX) return null;
  return {
    gameHash: typeof b.game_hash === "string" ? b.game_hash : null,
    speed: b.speed,
    seed: b.seed,
    score: b.score,
    frames: b.frames,
    inputs: b.inputs,
  };
}

interface PostRow extends Record<string, unknown> {
  game_hash: string;
  status: string;
  author_score: number | null;
  time_limit: number;
}

export async function recordAuthorPlay(
  deps: AuthorPlayDeps,
  input: AuthorPlayInput,
): Promise<AuthorPlayResult> {
  const body = readBody(input.body);
  if (!body) return { ok: false, error: "invalid_request" };
  const now = deps.now();

  const outcome = await deps.db.transaction(async (txn) => {
    const tx = txn as unknown as Db;
    // 置き換え（publish_game）と直列にする。posts の行ロックの中で、内容と状態を読む
    const [post] = await tx.execute<PostRow>(sql`
      select p.game_hash, ps.status, p.author_score, (g.meta->>'duration_frames')::int as time_limit
      from posts p
        join post_status ps on ps.id = p.id
        join games g on g.hash = p.game_hash
      where p.id = ${input.postId} and p.user_id = ${input.userId}
      for update of p`);
    // 他人の投稿・無い投稿・配信されない状態は、理由を区別しない
    if (!post || !["draft", "limited", "public"].includes(post.status)) {
      return { ok: false, error: "not_found" } as const;
    }
    // 下書きは内容が置き換わる。開いたままのページで古い内容を遊んだ結果を、新しい内容の記録にしない。
    // 公開後は内容が変わらない（I10）ので見ない
    if (post.status === "draft" && body.gameHash !== post.game_hash) {
      return { ok: false, error: "stale" } as const;
    }
    if (!(SPEEDS as readonly number[]).includes(body.speed)) {
      return { ok: false, error: "invalid_result", reason: "speed" } as const;
    }
    const rejected = checkPlayed(body, post.time_limit);
    if (rejected) return { ok: false, error: "invalid_result", reason: rejected } as const;
    // checkPlayed を通ったので、score と frames は整数、inputs は配列
    const score = body.score as number;
    const frames = body.frames as number;

    const sessionId = ulid(now.getTime());
    await tx.insert(sessions).values({
      id: sessionId,
      postId: input.postId,
      gameHash: post.game_hash,
      actorId: input.actor.id,
      deviceKind: input.deviceKind,
      origin: "trial",
      mode: "play",
      seed: body.seed,
      speed: body.speed.toFixed(3),
      timeLimit: post.time_limit,
      author: true,
      state: "submitted",
      via: "guest",
      score,
      frames,
      issuedAt: now,
      submittedAt: now,
    });

    // 作者の点にするのは、等速で 1 点以上の結果だけ。0 点では線が引けない（半分が 0）
    let authorScore = post.author_score;
    if (body.speed === 1 && score >= 1) {
      await tx.execute(sql`
        update posts set author_score = ${score}, author_played_at = ${now.toISOString()}::timestamptz
        where id = ${input.postId}`);
      authorScore = score;
    }
    return { ok: true, sessionId, authorScore } as const;
  });
  if (!outcome.ok) return outcome;

  if (deps.replays) {
    // 入力ログ。記録は確定しているので、置けなくても結果は返す（log_key が NULL のまま残る）
    const key = replayKey(outcome.sessionId);
    try {
      await deps.replays.putReplay(
        key,
        gzipSync(JSON.stringify({ seed: body.seed, speed: body.speed, inputs: body.inputs })),
      );
      await deps.db.execute(
        sql`update sessions set log_key = ${key} where id = ${outcome.sessionId}`,
      );
    } catch (e) {
      console.error(`recordAuthorPlay: 入力ログ ${key} を保存できなかった`, e);
    }
  }
  return { ok: true, value: { author_score: outcome.authorScore } };
}
