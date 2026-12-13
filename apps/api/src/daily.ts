/**
 * 日次ジョブ（plan#19、#96）。Actions の `daily` から 1 日 1 回実行する（scripts/daily.ts）。
 *
 * - `deleteStaleDrafts`: `updated_at` から 30 日触られていない `draft` を消す（dm#A.5 I11、mo#A.2）。KV は `no`（se#A.5）
 * - `reconcileServe`: DB の投稿状態と KV `serve:<post_id>` を突き合わせ、ずれていれば書き直す（se#A.5）
 * - `unstoredGames`: R2 に置けていないゲーム（`games.stored_at` が NULL）を報告する（mc#A.6、C7）。
 *   HTML は R2 にしか置かないので、ジョブからは置き直せない。直すのは同じ入力での `publish_game` の呼び直し
 */

import { sql } from "drizzle-orm";
import type { Db } from "./db/client.ts";
import type { ServeKvReader } from "./kv.ts";
import {
  type PostStatus,
  type ServeKv,
  type ServeValue,
  serveStatus,
  syncServe,
} from "./publish.ts";

/** 触られていない下書きを消すまでの日数（dm#A.5 I11） */
export const DRAFT_TTL_DAYS = 30;
/** R2 に置けていないゲームを報告するまでの時間（#96） */
export const UNSTORED_AFTER_MS = 60 * 60 * 1000;
const KV_ATTEMPTS = 3;

/** 消えた下書きの入力ログ（R2 の `replays/`）を消す側 */
export interface ReplayCleaner {
  deleteReplay(key: string): Promise<void>;
}

export interface StaleDraftsResult {
  /** 行を消した投稿 */
  deleted: string[];
  /** 行は消したが、KV を `no` に書けなかった投稿。試遊トークンはもう出ないので配信はされない */
  kvFailed: string[];
  /** 消せなかった投稿（入力ログを R2 から消せなかった、ほかの行が指している、など）。行は残り、次の回にまた試す */
  failed: string[];
  replaysDeleted: number;
  replaysFailed: number;
}

/**
 * `updated_at` から 30 日を超えて触られていない下書きを消す。行を消すと試遊の記録はカスケードで消える（dm#A.3）。
 * ゲームの行（内容）は消さない。1 件ずつ別のトランザクションで、行ロックの中で「まだ下書きで、まだ古い」を確かめる
 * （作者が同時に置き換え・公開したものを消さない）。
 */
export async function deleteStaleDrafts(deps: {
  db: Db;
  now: () => Date;
  /** 無い構成では KV を書かない */
  kv?: ServeKv;
  /** 無い構成では入力ログを残す */
  replays?: ReplayCleaner;
}): Promise<StaleDraftsResult> {
  const cutoff = new Date(deps.now().getTime() - DRAFT_TTL_DAYS * 86_400_000).toISOString();
  const result: StaleDraftsResult = {
    deleted: [],
    kvFailed: [],
    failed: [],
    replaysDeleted: 0,
    replaysFailed: 0,
  };
  const candidates = (await deps.db.execute(sql`
    select p.id from posts p join post_status ps on ps.id = p.id
    where ps.status = 'draft' and p.updated_at < ${cutoff}::timestamptz
    order by p.id
  `)) as unknown as { id: string }[];

  for (const { id } of candidates) {
    let gone: { hash: string } | null;
    let replays = 0;
    try {
      gone = await deps.db.transaction(async (txn) => {
        const tx = txn as unknown as Db;
        const rows = (await tx.execute(sql`
          select p.game_hash as hash from posts p
          where p.id = ${id} and p.updated_at < ${cutoff}::timestamptz
            and (select status from post_status ps where ps.id = p.id) = 'draft'
          for update of p
        `)) as unknown as { hash: string }[];
        const row = rows[0];
        if (!row) return null;
        // 1 つでも入力ログを消せなければ、この下書きは残して次の回にやり直す
        try {
          replays = await deleteDraftRow(tx, id, deps.replays);
        } catch (e) {
          if (e instanceof ReplayDeleteError) result.replaysFailed++;
          throw e;
        }
        return { hash: row.hash };
      });
    } catch (e) {
      console.error(`下書き ${id} を消せなかった`, e);
      result.failed.push(id);
      continue;
    }
    if (!gone) continue;
    result.deleted.push(id);
    result.replaysDeleted += replays;

    // 確定した後に KV を `no` にする（se#A.5。キーは残す）。行はもう無いので `syncServe` は使えない
    if (deps.kv && !(await stopServe(deps.kv, id, gone.hash))) {
      result.kvFailed.push(id);
    }
  }
  return result;
}

/** 入力ログを R2 から消せなかった */
export class ReplayDeleteError extends Error {}

/**
 * 下書きの行を消す（mo#A.2 の「`draft` の削除」）。日次ジョブと、作者の削除（mc#A.13）が使う。
 * 呼び出し側が、行ロックの中で「まだ下書き」を確かめてから呼ぶ。行を消すと試遊の記録はカスケードで消える（dm#A.3）。
 * 入力ログは、行を消す前に R2 から消す。行（`sessions.log_key`）が消えた後では、消し損ねたキーが分からなくなる。
 * 1 つでも消せなければ `ReplayDeleteError` を投げ、行は消さない（R2 の削除は、もう無いものにも成功する）。
 * 消した入力ログの数を返す。`replays` が無い構成では入力ログを残す
 */
export async function deleteDraftRow(
  tx: Db,
  postId: string,
  replays: ReplayCleaner | undefined,
): Promise<number> {
  let deleted = 0;
  if (replays) {
    const logs = (await tx.execute(
      sql`select log_key from sessions where post_id = ${postId} and log_key is not null`,
    )) as unknown as { log_key: string }[];
    for (const { log_key } of logs) {
      try {
        await replays.deleteReplay(log_key);
        deleted++;
      } catch (e) {
        throw new ReplayDeleteError(`入力ログ ${log_key} を消せなかった`, { cause: e });
      }
    }
  }
  await tx.execute(sql`delete from posts where id = ${postId}`);
  return deleted;
}

/** 消えた下書きの KV を `no` にする（se#A.5。キーは残す）。書けなければ false */
export const stopServe = (kv: ServeKv, postId: string, hash: string): Promise<boolean> =>
  putWithRetry(kv, postId, { hash, status: "no" });

async function putWithRetry(kv: ServeKv, postId: string, value: ServeValue): Promise<boolean> {
  for (let i = 0; i < KV_ATTEMPTS; i++) {
    try {
      await kv.put(postId, value);
      return true;
    } catch (e) {
      if (i === KV_ATTEMPTS - 1) console.error(`KV serve:${postId} の書き込みに失敗した`, e);
    }
  }
  return false;
}

export interface ReconcileResult {
  /** 見た投稿の数 */
  checked: number;
  /** KV が DB と違っていて、書き直した投稿 */
  fixed: string[];
  /** 読めなかった・書けなかった投稿。次の回にまた試す */
  failed: string[];
  /** いまの内容が R2 に無いので書かなかった投稿（C7。`unstoredGames` が報告する） */
  skipped: string[];
}

/**
 * すべての投稿について、KV `serve:<post_id>` が DB の状態（se#A.5 の対応）と同じかを見て、違えば書き直す。
 * 書き直しは `syncServe`（投稿ごとのロックの中で DB を読み直して書く）なので、並行する公開・非公開と順が入れ替わらない。
 * 合っているキーには書かない（KV の書き込みは回数に上限がある）。
 */
export async function reconcileServe(deps: {
  db: Db;
  kv: ServeKv;
  reader: ServeKvReader;
}): Promise<ReconcileResult> {
  const rows = (await deps.db.execute(sql`
    select p.id, p.game_hash as hash, g.stored_at as stored_at, ps.status as status
    from posts p
    join games g on g.hash = p.game_hash
    join post_status ps on ps.id = p.id
    order by p.id
  `)) as unknown as { id: string; hash: string; stored_at: Date | null; status: PostStatus }[];
  const result: ReconcileResult = { checked: rows.length, fixed: [], failed: [], skipped: [] };

  for (const row of rows) {
    const status = serveStatus(row.status);
    if (status !== "no" && !row.stored_at) {
      result.skipped.push(row.id);
      continue;
    }
    try {
      const current = await deps.reader.get(row.id);
      if (current && current.hash === row.hash && current.status === status) continue;
      if (await syncServe(deps.db, deps.kv, row.id)) result.fixed.push(row.id);
      else result.failed.push(row.id);
    } catch (e) {
      console.error(`KV serve:${row.id} の突き合わせに失敗した`, e);
      result.failed.push(row.id);
    }
  }
  return result;
}

export interface UnstoredGame {
  hash: string;
  /** この内容を指している投稿 */
  post_ids: string[];
}

/** `stored_at` が NULL のまま 1 時間を超えたゲーム。報告だけで、何も書かない */
export async function unstoredGames(deps: { db: Db; now: () => Date }): Promise<UnstoredGame[]> {
  const cutoff = new Date(deps.now().getTime() - UNSTORED_AFTER_MS).toISOString();
  const rows = (await deps.db.execute(sql`
    select g.hash,
      coalesce(array_agg(p.id order by p.id) filter (where p.id is not null), '{}') as post_ids
    from games g left join posts p on p.game_hash = g.hash
    where g.stored_at is null and g.created_at < ${cutoff}::timestamptz
    group by g.hash order by g.hash
  `)) as unknown as { hash: string; post_ids: string[] }[];
  return rows.map((r) => ({ hash: r.hash, post_ids: r.post_ids }));
}
