/**
 * 下書きの試遊トークン（security.md A.5）。
 *
 * 形: base64url(post_id + "." + exp + "." + game_hash) + "." + base64url(HMAC-SHA256(secret, 同じ文字列))。exp は Unix 秒。
 * game_hash は発行時の posts.game_hash。配信 Worker（apps/games/src/play-token.ts）は同じ秘密 `GAMES_SIGNING_SECRET` で
 * 検証し、トークンが名指しした内容が KV の内容と同じときだけ下書きを配信する。試遊ページが読み込んだ内容と、
 * ページが「作者の点」の記録に添えるハッシュが、必ず同じになる（se#B.5、sc#A.12、#254）。
 */

import { createHmac } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import type { Db } from "./db/client.ts";
import { posts } from "./db/schema.ts";

/** 発行からの有効期間（se#A.5、暫定） */
export const PLAY_TOKEN_TTL_SEC = 10 * 60;

export function signPlayToken(
  secret: string,
  postId: string,
  exp: number,
  gameHash: string,
): string {
  const payload = `${postId}.${exp}.${gameHash}`;
  const signature = createHmac("sha256", secret).update(payload).digest("base64url");
  return `${Buffer.from(payload).toString("base64url")}.${signature}`;
}

export interface PlayToken {
  /** 投稿状態。試遊ページは `limited` / `public` なら公開後として開く（run#A.12、#276） */
  status: "draft" | "limited" | "public";
  /** `draft` のときだけ。公開後はトークンなしで配信するので null（se#A.5） */
  token: string | null;
  /** 期限（Unix 秒）。Host はこれを過ぎる前に取り直す。公開後は null */
  exp: number | null;
  /** 今の内容（posts.game_hash）。`draft` ではトークンが名指しした内容。試遊の結果に添えて送る（sc#A.12） */
  game_hash: string;
}

/**
 * 作者本人の `draft` にトークンを発行する。作者本人の `limited` / `public` には、状態と内容のハッシュだけを答える
 * （トークンは出さない。#276）。それ以外（他人・制限中・非公開・削除済み・存在しない）は null で、
 * 呼び出し側は理由を区別せず `not_found` を返す（投稿の有無と状態を漏らさない）。
 * 署名鍵が無い構成では、作者本人の `draft` にだけ `not_configured` を返す。
 */
export async function issuePlayToken(
  deps: { db: Db; now: () => Date; secret: string | undefined },
  userId: string,
  postId: string,
): Promise<PlayToken | "not_configured" | null> {
  const [row] = await deps.db
    .select({
      gameHash: posts.gameHash,
      // 投稿状態はビュー post_status で導出する（dm#A.4）
      status: sql<string>`(select ps.status from post_status ps where ps.id = ${posts}.id)`,
    })
    .from(posts)
    .where(and(eq(posts.id, postId), eq(posts.userId, userId)));
  if (!row) return null;
  if (row.status === "limited" || row.status === "public") {
    return { status: row.status, token: null, exp: null, game_hash: row.gameHash };
  }
  if (row.status !== "draft") return null;
  // 署名鍵が要るのは下書きのトークンだけ。公開後の応答は鍵が無くても返す
  if (!deps.secret) return "not_configured";
  const exp = Math.floor(deps.now().getTime() / 1000) + PLAY_TOKEN_TTL_SEC;
  return {
    status: "draft",
    token: signPlayToken(deps.secret, postId, exp, row.gameHash),
    exp,
    game_hash: row.gameHash,
  };
}
