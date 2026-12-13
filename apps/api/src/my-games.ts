/**
 * `list_my_games` と `unpublish_game` の本体（mcp.md A.3、moderation.md A.2 の `unpublish` の行）と、
 * 「作る」ページだけの操作（mcp.md A.13）: 一覧の `thumb`、再公開、下書きの削除。
 * どちらも DB だけで動く（mc#A.2）。KV があれば `unpublish_game` が `serve:<post_id>` を `no` にする（se#A.5）。
 * KV に書けなかったら `storage_failed` を返し、呼び直しで KV だけ書き直す（DB は既に `unpublished`）。
 */

import { CALIBRATION_MIN_PLAYS } from "@gamefeed/domain";
import { and, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { deleteDraftRow, type ReplayCleaner, ReplayDeleteError, stopServe } from "./daily.ts";
import type { Db } from "./db/client.ts";
import { likes, postStats, posts, reports } from "./db/schema.ts";
import { hasThumb } from "./post-read.ts";
import {
  fail,
  lockUser,
  NOT_FOUND,
  type PostStatus,
  type PublishDeps,
  statusOf,
  syncServe,
  type ToolOutcome,
  TRUST_PUBLIC_THRESHOLD,
} from "./publish.ts";

/** 一覧の上限（mc#A.3、暫定） */
export const LIST_LIMIT = 50;

export interface MyGame {
  post_id: string;
  title: string;
  status: PostStatus;
  url: string;
  /** 試遊ページ（mc#A.9）。開けるのは `draft` / `limited` / `public` だけで、他は null（se#A.5、#276） */
  trial_url: string | null;
  calibration: "uncalibrated" | "calibrated" | "review" | "invalid";
  plays: number;
  likes: number;
  /** `uncalibrated` のときだけ */
  calibration_remaining?: number;
  /** `restricted` のときだけ。通報カテゴリごとの件数（`dismissed` を除く） */
  restricted_reason?: Record<string, number>;
  /** 作者の点（sc#A.12）。無ければ null。`draft` で null の間は公開できない（mc#A.3） */
  author_score: number | null;
  published_at: string | null;
  updated_at: string;
}

/** 「作る」ページの一覧の 1 件（mc#A.13）。静止サムネがあるか（共有してよい合図）を足す */
export type MyGameRow = MyGame & { thumb: boolean };

export function listMyGames(
  deps: PublishDeps,
  userId: string,
): Promise<ToolOutcome<{ games: MyGame[] }>>;
export function listMyGames(
  deps: PublishDeps,
  userId: string,
  opts: { thumb: true },
): Promise<ToolOutcome<{ games: MyGameRow[] }>>;
export async function listMyGames(
  deps: PublishDeps,
  userId: string,
  opts: { thumb?: boolean } = {},
): Promise<ToolOutcome<{ games: MyGame[] }>> {
  return deps.db.transaction(async (txn) => {
    const tx = txn as unknown as Db;
    const me = await lockUser(tx, userId);
    if ("ok" in me) return me;

    const rows = await tx
      .select({
        id: posts.id,
        title: posts.title,
        calibration: posts.calibration,
        authorScore: posts.authorScore,
        publishedAt: posts.publishedAt,
        updatedAt: posts.updatedAt,
        thumbKey: posts.thumbKey,
        plays: postStats.plays,
        // 分布の件数。校正までの残りはここから出す（プレイ数とは別。sc#A.13）
        n: postStats.n,
      })
      .from(posts)
      .leftJoin(postStats, eq(postStats.postId, posts.id))
      .where(eq(posts.userId, userId))
      .orderBy(desc(posts.updatedAt), desc(posts.id))
      .limit(LIST_LIMIT);
    if (rows.length === 0) return { ok: true, value: { games: [] } };
    const ids = rows.map((r) => r.id);

    const statusRows = (await tx.execute(
      sql`select id, status from post_status where id in ${ids}`,
    )) as unknown as { id: string; status: PostStatus }[];
    const status = new Map(statusRows.map((r) => [r.id, r.status]));

    const likeRows = await tx
      .select({ postId: likes.postId, n: sql<number>`count(*)::int` })
      .from(likes)
      .where(inArray(likes.postId, ids))
      .groupBy(likes.postId);
    const likeCount = new Map(likeRows.map((r) => [r.postId, r.n]));

    const restricted = ids.filter((id) => status.get(id) === "restricted");
    const reasons = new Map<string, Record<string, number>>();
    if (restricted.length > 0) {
      const reportRows = await tx
        .select({
          postId: reports.postId,
          category: reports.category,
          n: sql<number>`count(*)::int`,
        })
        .from(reports)
        .where(and(inArray(reports.postId, restricted), ne(reports.resolution, "dismissed")))
        .groupBy(reports.postId, reports.category);
      for (const r of reportRows) {
        const m = reasons.get(r.postId) ?? {};
        m[r.category] = r.n;
        reasons.set(r.postId, m);
      }
    }

    const games = rows.map((r): MyGame => {
      const st = status.get(r.id);
      if (!st) throw new Error(`listMyGames: post_status に ${r.id} がない`);
      const plays = r.plays ?? 0;
      return {
        post_id: r.id,
        title: r.title,
        status: st,
        url: `${deps.appOrigin}/${st === "draft" ? "draft" : "g"}/${r.id}`,
        trial_url:
          st === "draft" || st === "limited" || st === "public"
            ? `${deps.appOrigin}/draft/${r.id}`
            : null,
        calibration: r.calibration,
        plays,
        likes: likeCount.get(r.id) ?? 0,
        ...(r.calibration === "uncalibrated"
          ? { calibration_remaining: Math.max(0, CALIBRATION_MIN_PLAYS - (r.n ?? 0)) }
          : {}),
        ...(st === "restricted" ? { restricted_reason: reasons.get(r.id) ?? {} } : {}),
        author_score: r.authorScore,
        published_at: r.publishedAt ? r.publishedAt.toISOString() : null,
        updated_at: r.updatedAt.toISOString(),
        ...(opts.thumb ? { thumb: hasThumb(r.thumbKey) } : {}),
      };
    });
    return { ok: true, value: { games } };
  });
}

export async function unpublishGame(
  deps: PublishDeps,
  userId: string,
  input: { post_id: string },
): Promise<ToolOutcome<{ post_id: string; status: PostStatus }>> {
  const done = await deps.db.transaction(async (txn) => {
    const tx = txn as unknown as Db;
    const me = await lockUser(tx, userId);
    if ("ok" in me) return me;

    const [p] = await tx
      .select({
        id: posts.id,
        userId: posts.userId,
        baseStatus: posts.baseStatus,
      })
      .from(posts)
      .where(eq(posts.id, input.post_id))
      .for("update");
    if (!p || p.userId !== userId) return fail("not_found", NOT_FOUND);
    if (p.baseStatus === "removed") {
      return fail(
        "invalid_state",
        "この投稿は運営によって削除されているので、非公開にできません。",
      );
    }
    // unpublished / draft には何もせず成功。制限（indiv_restricted、tree_locks）と通報は触らない
    if (p.baseStatus === "limited" || p.baseStatus === "public") {
      await tx.update(posts).set({ baseStatus: "unpublished" }).where(eq(posts.id, p.id));
    }
    return { postId: p.id, status: await statusOf(tx, p.id) };
  });
  if ("ok" in done) return done;

  // KV は状態が変わらなかったときも書き直す。前回の呼び出しで KV だけ失敗した場合に、呼び直しで配信が止まるように。
  // 下書きは止める配信が無いので触らない（R2 に内容が無い下書きで syncServe が false を返し、何もしない呼び出しが失敗になるのを避ける）
  if (deps.kv && done.status !== "draft") {
    if (!(await syncServe(deps.db, deps.kv, done.postId))) {
      return fail(
        "storage_failed",
        "非公開にしましたが、配信の停止がまだ反映されていません。もう一度 unpublish_game を呼んでください。",
      );
    }
  }
  return { ok: true, value: { post_id: done.postId, status: done.status } };
}

/**
 * 再公開（mo#A.2 の `unpublished` → `limited` / `public`。mc#A.13）。「作る」ページだけの操作で、ツールには無い。
 * 既に `calibrated` で、`indiv_restricted` も `upheld` の通報も無い投稿は、`trust_score` によらず `public`
 * （昇格の条件を満たしているため。mo#B.3）。それ以外は、再公開時点の `trust_score` で公開のときと同じ分岐。
 * 内容・公開時刻・`updated_at` は変えない。制限が残っていれば投稿状態は `restricted` のまま（M4）。
 *
 * KV に書けなかったら `unpublished` に戻して `storage_failed` を返す。`unpublished` 以外は `invalid_state` なので、
 * DB だけ公開に進めたままにすると、呼び直しても配信を戻せなくなる
 */
export async function republishGame(
  deps: PublishDeps,
  userId: string,
  input: { post_id: string },
): Promise<ToolOutcome<{ post_id: string; status: PostStatus }>> {
  const done = await deps.db.transaction(async (txn) => {
    const tx = txn as unknown as Db;
    const me = await lockUser(tx, userId);
    if ("ok" in me) return me;

    const [p] = await tx
      .select({
        id: posts.id,
        userId: posts.userId,
        baseStatus: posts.baseStatus,
        calibration: posts.calibration,
        indivRestricted: posts.indivRestricted,
      })
      .from(posts)
      .where(eq(posts.id, input.post_id))
      .for("update");
    if (!p || p.userId !== userId) return fail("not_found", NOT_FOUND);
    if (p.baseStatus !== "unpublished") {
      return fail("invalid_state", "再公開できるのは、非公開にした投稿だけです。");
    }
    const [upheld] = await tx
      .select({ id: reports.id })
      .from(reports)
      .where(and(eq(reports.postId, p.id), eq(reports.resolution, "upheld")))
      .limit(1);
    const promoted = p.calibration === "calibrated" && !p.indivRestricted && !upheld;
    const to: "public" | "limited" =
      promoted || me.trustScore >= TRUST_PUBLIC_THRESHOLD ? "public" : "limited";
    await tx.update(posts).set({ baseStatus: to }).where(eq(posts.id, p.id));
    return { postId: p.id, to, status: await statusOf(tx, p.id) };
  });
  if ("ok" in done) return done;

  if (deps.kv && !(await syncServe(deps.db, deps.kv, done.postId))) {
    // 配信を戻せなかった。公開をやめて、呼び直せる状態（unpublished）に戻す。
    // 間に別の操作が状態を変えていたら（運営の削除など）触らない
    await deps.db
      .update(posts)
      .set({ baseStatus: "unpublished" })
      .where(and(eq(posts.id, done.postId), eq(posts.baseStatus, done.to)));
    return fail(
      "storage_failed",
      "配信の再開が反映できなかったので、非公開のままにしました。もう一度試してください。",
    );
  }
  return { ok: true, value: { post_id: done.postId, status: done.status } };
}

/** 下書きの配信（KV）を止められなかった */
class ServeStopError extends Error {}

/**
 * 下書きの削除（mo#A.2 の「`draft` の削除」。mc#A.13）。行を消し、配信（KV）を止め、試遊の入力ログも消す
 * （日次ジョブの下書きの自動削除と同じ後始末）。入力ログを消せなければ `storage_failed` で、下書きは残る。
 *
 * KV は、行を消すトランザクションの中で先に `no` にする。書けなければ `storage_failed` で、下書きは残る。
 * 日次ジョブ（30 日触られていない下書き）と違い、作者は直前に試遊トークン（10 分有効）を受け取っていることがある。
 * KV が `draft` のまま行だけ消えると、その間は配信が続く。
 * KV を書いた後で確定に失敗したら、KV を今の DB の状態に書き戻す（下書きが試遊できなくならないように）
 */
export async function deleteDraft(
  deps: PublishDeps & { replays?: ReplayCleaner },
  userId: string,
  input: { post_id: string },
): Promise<ToolOutcome<{ post_id: string }>> {
  let done: { hash: string } | ToolOutcome<never>;
  let stopped = false;
  try {
    done = await deps.db.transaction(async (txn) => {
      const tx = txn as unknown as Db;
      const me = await lockUser(tx, userId);
      if ("ok" in me) return me;

      const [p] = await tx
        .select({ id: posts.id, userId: posts.userId, hash: posts.gameHash })
        .from(posts)
        .where(eq(posts.id, input.post_id))
        .for("update");
      if (!p || p.userId !== userId) return fail("not_found", NOT_FOUND);
      if ((await statusOf(tx, p.id)) !== "draft") {
        return fail("invalid_state", "削除できるのは下書きだけです。");
      }
      await deleteDraftRow(tx, p.id, deps.replays);
      if (deps.kv) {
        if (!(await stopServe(deps.kv, p.id, p.hash))) throw new ServeStopError();
        stopped = true;
      }
      return { hash: p.hash };
    });
  } catch (e) {
    // 配信を止めた後で確定できなかった。行は残っているので、KV を DB の状態（draft）に書き戻す
    if (stopped && deps.kv) await syncServe(deps.db, deps.kv, input.post_id).catch(() => false);
    if (!(e instanceof ReplayDeleteError || e instanceof ServeStopError)) throw e;
    console.error(`下書き ${input.post_id} を消せなかった`, e);
    return fail("storage_failed", "下書きを削除できませんでした。もう一度試してください。");
  }
  if ("ok" in done) return done;
  return { ok: true, value: { post_id: input.post_id } };
}
