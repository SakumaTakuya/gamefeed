/**
 * 運営の操作（moderation.md A.7）。`unban_user` だけは Phase 2。
 *
 * 投稿（`post_id`）が対象:
 *
 * | 操作 | 効果 | `open` の通報 | 信頼スコア |
 * | --- | --- | --- | --- |
 * | `restrict` | `indiv_restricted = true` | `upheld` | 作者 −20（まだなら）、通報者 +1 |
 * | `restore` | `indiv_restricted = false`。昇格の条件（mo#A.2、B.9）を満たせば `public` | `dismissed` | 通報者 −2。作者は戻さない |
 * | `remove` | `base_status = removed`。`indiv_restricted` は残す | `upheld` | 作者 −50（−20 がまだなら足す）、通報者 +1 |
 * | `restrict_tree` | `tree_locks` に 1 行。根と子孫が制限される（mo#A.6） | 根と子孫の分を `upheld` | 根の作者 −20（まだなら）、通報者 +1 |
 * | `restore_tree` | `tree_locks` から消す。根と子孫のうち昇格の条件を満たすものは `public` | 変えない | 変えない |
 * | `calibration_confirm` / `_invalidate` | `review` → `calibrated`（と昇格） / `invalid` | 変えない | 変えない |
 *
 * ユーザー（`user_id`）が対象:
 *
 * | 操作 | 効果 | `open` の通報 | 信頼スコア |
 * | --- | --- | --- | --- |
 * | `restrict` / `restore` | `post_restricted` / `active` | 変えない | 変えない |
 * | `ban_user` | `banned`。投稿はすべて `removed`（`draft` は行を消す）。ログインを無効にする | その人の投稿の分を `upheld` | 本人は変えない。通報者 +1 |
 *
 * どれも `moderation_actions` に 1 行残し、状態の変更と同じトランザクションにする（I6）。
 * 配信に関わる操作は、確定後に KV `serve:<post_id>` を合わせる（se#A.5）。書けなくても操作は確定していて、
 * `served: false` を返し、呼び直しで書き直す。
 *
 * `tree_locks` は `restrict_tree` / `restore_tree` だけが触る。ツリー制限が効いていれば、`restore` しても投稿状態は
 * `restricted` のまま（mo#A.6）。誰が呼べるか（se#A.8 の `MODERATOR_IDS`）は呼び出し側（app.ts）が先に確かめる。
 */

import {
  TRUST_DELTA_REMOVED,
  TRUST_DELTA_REPORT_DISMISSED,
  TRUST_DELTA_REPORT_UPHELD,
  TRUST_DELTA_RESTRICTED,
} from "@gamefeed/domain";
import { and, eq, inArray, ne, type SQL, sql } from "drizzle-orm";
import { deleteDraftRow, type ReplayCleaner, stopServe } from "./daily.ts";
import { oauthAccessToken, oauthRefreshToken, session } from "./db/auth-schema.ts";
import type { Db } from "./db/client.ts";
import { moderationActions, posts, reports, sessions, treeLocks, users } from "./db/schema.ts";
import { type PostStatus, type ServeKv, statusOf, syncServe } from "./publish.ts";
import { type Calibration, promoteCalibrated } from "./turns.ts";

/** ULID（dm#A.1）。形の違う ID は DB を引かずに「無い」 */
const POST_ID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
/** Better Auth の ID に出る文字。形の違う ID は DB を引かずに「無い」 */
const USER_ID = /^[\w-]{1,64}$/;
/** 確定後の後始末を同時に走らせる数。配信の書き直しは 1 つが DB の接続を 1 本使う（`createDb` の既定は 5 本） */
const CONCURRENCY = 4;

/** `{reason}` を確かめる。`reason` は必須（mo#A.7）。前後の空白を落として空なら null */
export function parseModerationReason(body: unknown): string | null {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return null;
  const { reason } = body as { reason?: unknown };
  if (typeof reason !== "string") return null;
  const trimmed = reason.trim();
  return trimmed === "" ? null : trimmed;
}

export type ModerationError = "forbidden" | "not_found" | "invalid_state";
export type Moderated<T> = { ok: true; value: T } | { ok: false; error: ModerationError };

export interface ModerationDeps {
  db: Db;
  now: () => Date;
  kv: ServeKv;
  /** BAN で消した下書きの入力ログを R2 から消す側。無ければ残す */
  replays?: ReplayCleaner;
}
interface By {
  moderatorId: string;
  reason: string;
}
export interface ModerationInput extends By {
  postId: string;
}
export interface UserModerationInput extends By {
  userId: string;
}

type Kind = (typeof moderationActions.$inferInsert)["kind"];
type LockedPost = { baseStatus: string; calibration: Calibration };

/**
 * 1 つの操作を 1 トランザクションで行う（I6）。運営であることを確かめてから `run` を呼ぶ。
 * 監査行は `run` が `record` で残し（何もしない呼び直しでは残さない）、その id を受け取る
 */
async function asModerator<T extends object>(
  deps: ModerationDeps,
  kind: Kind,
  by: By,
  target: { postId: string } | { userId: string },
  run: (tx: Db, record: () => Promise<number>) => Promise<T | ModerationError>,
): Promise<Moderated<T>> {
  const done = await deps.db.transaction(async (txn) => {
    const tx = txn as unknown as Db;
    // 運営の操作どうしは 1 つずつ。作者と通報者の行を続けて更新するので、同時に走ると待ち合ってデッドロックになる
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('moderation', 0))`);
    // 監査行の moderator_id は users を指す。users 行の無いログイン（遊ぶだけの人）は運営になれない
    const [moderator] = await tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, by.moderatorId));
    if (!moderator) return "forbidden" as const;
    return run(tx, async () => {
      const [action] = await tx
        .insert(moderationActions)
        .values({
          moderatorId: by.moderatorId,
          kind,
          ...target,
          reason: by.reason,
          createdAt: deps.now(),
        })
        .returning({ id: moderationActions.id });
      if (!action) throw new Error(`${kind} の監査行を入れられなかった`);
      return action.id;
    });
  });
  return typeof done === "string" ? { ok: false, error: done } : { ok: true, value: done };
}

/** 投稿 1 件が対象の操作。投稿を行ロックしてから `apply` を呼ぶ */
async function moderate<T extends { post_id: string }>(
  deps: ModerationDeps,
  input: ModerationInput,
  o: {
    kind: Kind;
    /** 作者の信頼スコアを変える操作。作者の行を、投稿より先にロックする */
    author?: boolean;
    apply: (
      tx: Db,
      post: LockedPost,
      record: () => Promise<number>,
    ) => Promise<T | "invalid_state">;
  },
): Promise<Moderated<T>> {
  const { postId } = input;
  if (!POST_ID.test(postId)) return { ok: false, error: "not_found" };
  return asModerator<T>(deps, o.kind, input, { postId }, async (tx, record) => {
    // 作者の公開・非公開・再公開は users → posts の順にロックする。逆の順にすると、同時に来たときデッドロックになる
    if (o.author) {
      await tx.execute(sql`
        select 1 from users where id = (select user_id from posts where id = ${postId})
        for no key update`);
    }
    // 通報の受付（reportPost）と同じ行ロック。合計の判定と入れ違いにならない
    const [post] = await tx
      .select({ baseStatus: posts.baseStatus, calibration: posts.calibration })
      .from(posts)
      .where(eq(posts.id, postId))
      .for("update");
    return post ? o.apply(tx, post, record) : "not_found";
  });
}

/**
 * `who` に当たるユーザーの信頼スコアを動かす（mo#A.5）。0〜100 に切り詰め、0 になった `active` は
 * `post_restricted` にする（`banned` はそのまま）
 */
async function addTrust(tx: Db, delta: number, who: SQL): Promise<void> {
  await tx.execute(sql`
    update users u set
      trust_score = greatest(least(u.trust_score + ${delta}::int, 100), 0),
      status = case
        when u.status = 'active' and u.trust_score + ${delta}::int <= 0
          then 'post_restricted'::user_status
        else u.status end
    where ${who}`);
}

/**
 * その投稿の `open` の通報を解決し、通報者の信頼スコアを変える（mo#A.5、A.7）。解決した件数を返す。
 * 匿名（`actors.user_id` が NULL）は `users` に当たらない。投稿ごとに 1 回: この投稿で前に同じ結論を受けた通報者
 * （別の端末からの通報を含む）は変えない
 */
async function resolveReports(
  tx: Db,
  postId: string,
  resolution: "upheld" | "dismissed",
): Promise<number> {
  const resolved = await tx
    .update(reports)
    .set({ resolution })
    .where(and(eq(reports.postId, postId), eq(reports.resolution, "open")))
    .returning({ id: reports.id });
  if (resolved.length === 0) return 0;
  const ids = sql.join(
    resolved.map((r) => sql`${r.id}`),
    sql`, `,
  );
  await addTrust(
    tx,
    resolution === "upheld" ? TRUST_DELTA_REPORT_UPHELD : TRUST_DELTA_REPORT_DISMISSED,
    sql`u.id in (
        select a.user_id from reports r join actors a on a.id = r.actor_id
        where r.id in (${ids}) and a.user_id is not null)
      and not exists (
        select 1 from reports r join actors a on a.id = r.actor_id
        where r.post_id = ${postId} and r.resolution = ${resolution}
          and a.user_id = u.id and r.id not in (${ids}))`,
  );
  return resolved.length;
}

/** `of` の投稿の `open` の通報をまとめて `upheld` にする。通報者の +1 は投稿ごと（mo#A.5）。解決した件数を返す */
async function upholdReports(tx: Db, of: string[]): Promise<number> {
  if (of.length === 0) return 0;
  const reported = await tx
    .selectDistinct({ id: reports.postId })
    .from(reports)
    .where(and(inArray(reports.postId, of), eq(reports.resolution, "open")));
  let upheld = 0;
  for (const { id } of reported) upheld += await resolveReports(tx, id, "upheld");
  return upheld;
}

/**
 * 作者の −20 がまだか（投稿ごとに 1 回。mo#A.5）。運営の `restrict` / `remove` と、この投稿を根にした
 * `restrict_tree` で適用される。自動制限（`moderator_id` が NULL）と、祖先のツリー制限では適用されない（mo#A.7）。
 * 監査行を足す前に呼ぶ
 */
async function restrictionPenalty(tx: Db, postId: string): Promise<number> {
  const applied = await tx.execute(sql`
    select 1 from moderation_actions
    where post_id = ${postId} and moderator_id is not null
      and kind in ('restrict', 'remove', 'restrict_tree')
    limit 1`);
  return applied.length > 0 ? 0 : TRUST_DELTA_RESTRICTED;
}

const authorOf = (postId: string): SQL =>
  sql`u.id = (select p.user_id from posts p where p.id = ${postId})`;

/**
 * 配信を DB の状態に合わせる（se#A.5）。書けなければ false。操作はもう確定しているので、
 * DB の失敗でも投げない（500 にすると、止まったのかどうかが運営に分からない）
 */
async function serve(deps: ModerationDeps, kind: string, postId: string): Promise<boolean> {
  let cause: unknown;
  const served = await syncServe(deps.db, deps.kv, postId).catch((e) => {
    cause = e;
    return false;
  });
  if (!served) {
    console.error(`${kind} した投稿 ${postId} の配信の状態が KV に反映されていない`, cause ?? "");
  }
  return served;
}

/** 全部に `run` を行い（同時に `CONCURRENCY` 件まで）、1 件でも false なら false。途中で false が出ても残りを続ける */
async function all<T>(items: T[], run: (item: T) => Promise<boolean>): Promise<boolean> {
  const queue = items.values();
  let ok = true;
  const worker = async () => {
    for (const item of queue) if (!(await run(item))) ok = false;
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  return ok;
}

export interface Restored {
  post_id: string;
  /** 復帰後の投稿状態。ツリー制限が残っていれば `restricted`、作者が非公開にしていれば `unpublished` */
  status: PostStatus;
  /** `dismissed` にした通報の数 */
  dismissed: number;
  /** KV `serve:<post_id>` を書けたか。false なら配信は前のままで、同じ呼び出しをもう一度すると書き直す */
  served: boolean;
}

/** `limited` / `public` / `unpublished` が対象。制限されていない投稿では、通報を退けるだけ（mo#B.5） */
export async function restorePost(
  deps: ModerationDeps,
  input: ModerationInput,
): Promise<Moderated<Restored>> {
  const { postId } = input;
  const done = await moderate(deps, input, {
    kind: "restore",
    apply: async (tx, post, record) => {
      if (post.baseStatus === "draft" || post.baseStatus === "removed") return "invalid_state";
      const dismissed = await resolveReports(tx, postId, "dismissed");
      // 制限を下ろし、昇格の条件を見直す（mo#A.7、B.9）。upheld はこの操作では増えも減りもしない
      await tx.execute(sql`
        update posts set
          indiv_restricted = false,
          base_status = case
            when base_status = 'limited' and calibration = 'calibrated' and not exists (
              select 1 from reports r where r.post_id = posts.id and r.resolution = 'upheld')
              then 'public'::base_status
            else base_status end
        where id = ${postId}`);
      await record();
      return { post_id: postId, status: await statusOf(tx, postId), dismissed };
    },
  });
  if (!done.ok) return done;
  return { ok: true, value: { ...done.value, served: await serve(deps, "restore", postId) } };
}

export interface Upheld {
  post_id: string;
  status: PostStatus;
  /** `upheld` にした通報の数 */
  upheld: number;
  /** KV `serve:<post_id>` を書けたか。false なら配信は止まっておらず、同じ呼び出しをもう一度すると書き直す */
  served: boolean;
}

/**
 * `limited` / `public` / `unpublished` が対象。自動制限された投稿にも使う: 制限は変わらず、ここで通報が `upheld` に、
 * 作者が −20 になる（mo#A.7）
 */
export async function restrictPost(
  deps: ModerationDeps,
  input: ModerationInput,
): Promise<Moderated<Upheld>> {
  const { postId } = input;
  const done = await moderate(deps, input, {
    kind: "restrict",
    author: true,
    apply: async (tx, post, record) => {
      if (post.baseStatus === "draft" || post.baseStatus === "removed") return "invalid_state";
      const penalty = await restrictionPenalty(tx, postId);
      if (penalty !== 0) await addTrust(tx, penalty, authorOf(postId));
      const upheld = await resolveReports(tx, postId, "upheld");
      await tx.update(posts).set({ indivRestricted: true }).where(eq(posts.id, postId));
      await record();
      return { post_id: postId, status: await statusOf(tx, postId), upheld };
    },
  });
  if (!done.ok) return done;
  return { ok: true, value: { ...done.value, served: await serve(deps, "restrict", postId) } };
}

/**
 * `limited` / `public` / `unpublished` が対象（`draft` は `removed` にしない。mo#A.2）。終端なので戻せない（I5）。
 * 既に `removed` の投稿には DB では何もせず、KV だけ書き直す。前の呼び出しで KV に書けなかったとき、
 * 呼び直しで配信が止まるように
 */
export async function removePost(
  deps: ModerationDeps,
  input: ModerationInput,
): Promise<Moderated<Upheld>> {
  const { postId } = input;
  const done = await moderate(deps, input, {
    kind: "remove",
    author: true,
    apply: async (tx, post, record) => {
      if (post.baseStatus === "draft") return "invalid_state";
      let upheld = 0;
      if (post.baseStatus !== "removed") {
        const penalty = TRUST_DELTA_REMOVED + (await restrictionPenalty(tx, postId));
        await addTrust(tx, penalty, authorOf(postId));
        upheld = await resolveReports(tx, postId, "upheld");
        await tx.update(posts).set({ baseStatus: "removed" }).where(eq(posts.id, postId));
        await record();
      }
      return { post_id: postId, status: await statusOf(tx, postId), upheld };
    },
  });
  if (!done.ok) return done;
  return { ok: true, value: { ...done.value, served: await serve(deps, "remove", postId) } };
}

export interface CalibrationDecided {
  post_id: string;
  status: PostStatus;
  calibration: "calibrated" | "invalid";
}

/**
 * `review`（運営の確認待ち。sc#A.7）の投稿の校正を決める。`calibrated` にした `limited` は、同じトランザクションで
 * `public` に昇格する（mo#A.2）。配信できるかどうかは変わらないので、KV は書かない（se#A.5）
 */
const decideCalibration =
  (kind: "calibration_confirm" | "calibration_invalidate", to: CalibrationDecided["calibration"]) =>
  (deps: ModerationDeps, input: ModerationInput): Promise<Moderated<CalibrationDecided>> =>
    moderate(deps, input, {
      kind,
      apply: async (tx, post, record) => {
        if (post.calibration !== "review") return "invalid_state";
        await tx.update(posts).set({ calibration: to }).where(eq(posts.id, input.postId));
        if (to === "calibrated") await promoteCalibrated(tx, input.postId);
        await record();
        return {
          post_id: input.postId,
          status: await statusOf(tx, input.postId),
          calibration: to,
        };
      },
    });

// ---- ツリー（mo#A.6） ------------------------------------------------------------------------

/** 根から `parent_id` を辿って届く子孫（根を含む）。ビュー `post_status` がツリー制限を導く範囲と同じ（dm#A.4） */
async function subtreeOf(db: Db, rootId: string): Promise<{ ids: string[]; authors: string[] }> {
  const rows = (await db.execute(sql`
    with recursive tree as (
      select id, user_id from posts where id = ${rootId}
      union all
      select p.id, p.user_id from posts p join tree t on p.parent_id = t.id
    )
    select id, user_id from tree`)) as unknown as { id: string; user_id: string }[];
  return { ids: rows.map((r) => r.id), authors: [...new Set(rows.map((r) => r.user_id))] };
}

/** ツリーが対象の操作。子孫の作者と投稿をすべて行ロックしてから `apply` を呼び、確定後に子孫全員の配信を合わせる */
async function moderateTree<T extends { post_id: string }>(
  deps: ModerationDeps,
  input: ModerationInput,
  kind: "restrict_tree" | "restore_tree",
  apply: (
    tx: Db,
    tree: { root: string; ids: string[] },
    record: () => Promise<number>,
  ) => Promise<T | "invalid_state">,
): Promise<Moderated<T & { served: boolean }>> {
  const { postId } = input;
  if (!POST_ID.test(postId)) return { ok: false, error: "not_found" };
  const done = await asModerator<T>(deps, kind, input, { postId }, async (tx, record) => {
    const { ids, authors } = await subtreeOf(tx, postId);
    if (ids.length === 0) return "not_found";
    // 作者の操作と同じ users → posts の順。通報者の点を変えるとき、その人がツリーの中の作者でもありうるので、
    // 子孫の作者も先にロックする
    await tx
      .select({ id: users.id })
      .from(users)
      .where(inArray(users.id, authors))
      .orderBy(users.id)
      .for("no key update");
    const locked = await tx
      .select({ id: posts.id, baseStatus: posts.baseStatus })
      .from(posts)
      .where(inArray(posts.id, ids))
      .orderBy(posts.id)
      .for("no key update");
    const root = locked.find((p) => p.id === postId);
    if (!root) return "not_found";
    return apply(tx, { root: root.baseStatus, ids: locked.map((p) => p.id) }, record);
  });
  if (!done.ok) return done;
  // 子孫は確定後に読み直す。これより後に足された子孫は、自分の公開の側で、確定済みの制限を見て KV を書く
  const { ids } = await subtreeOf(deps.db, postId);
  const served = await all(ids, (id) => serve(deps, kind, id));
  return { ok: true, value: { ...done.value, served } };
}

/**
 * 根が `draft` 以外なら使える。根が `removed` / `unpublished` でも、見えている子孫は止まる（mo#A.6）。
 * 制限中の根への呼び直しでは制限はそのままで、そのあと付いた通報を `upheld` にする
 */
export const restrictTree = (
  deps: ModerationDeps,
  input: ModerationInput,
): Promise<Moderated<Upheld>> =>
  moderateTree(deps, input, "restrict_tree", async (tx, { root, ids }, record) => {
    const { postId } = input;
    if (root === "draft") return "invalid_state";
    const penalty = await restrictionPenalty(tx, postId);
    if (penalty !== 0) await addTrust(tx, penalty, authorOf(postId));
    const upheld = await upholdReports(tx, ids);
    await tx
      .insert(treeLocks)
      .values({ rootPostId: postId, actionId: await record() })
      .onConflictDoNothing();
    return { post_id: postId, status: await statusOf(tx, postId), upheld };
  });

export interface TreeRestored {
  post_id: string;
  /** 復帰後の根の投稿状態。個別制限か、外側のツリー制限が残っていれば `restricted` */
  status: PostStatus;
  /** 子孫全員の KV を書けたか */
  served: boolean;
}

/**
 * この根のツリー制限だけを解く。子孫の個別制限と、別の根の制限は残る（mo#A.6）。
 * この根の制限が無ければ DB では何もせず、KV だけ書き直す
 */
export const restoreTree = (
  deps: ModerationDeps,
  input: ModerationInput,
): Promise<Moderated<TreeRestored>> =>
  moderateTree(deps, input, "restore_tree", async (tx, { ids }, record) => {
    const { postId } = input;
    const unlocked = await tx
      .delete(treeLocks)
      .where(eq(treeLocks.rootPostId, postId))
      .returning({ id: treeLocks.rootPostId });
    if (unlocked.length > 0) {
      // 制限中に校正済みになった分の昇格（mo#A.7、B.9）
      await tx
        .update(posts)
        .set({ baseStatus: "public" })
        .where(
          and(
            inArray(posts.id, ids),
            eq(posts.baseStatus, "limited"),
            eq(posts.calibration, "calibrated"),
            eq(posts.indivRestricted, false),
            sql`not exists (
              select 1 from reports r where r.post_id = ${posts.id} and r.resolution = 'upheld')`,
          ),
        );
      await record();
    }
    return { post_id: postId, status: await statusOf(tx, postId) };
  });

// ---- ユーザー（mo#A.5 の処分） ------------------------------------------------------------------

type UserStatus = (typeof users.$inferSelect)["status"];

/** ユーザーが対象の操作。`users` の行をロックしてから `apply` を呼ぶ */
async function moderateUser<T extends { user_id: string }>(
  deps: ModerationDeps,
  input: UserModerationInput,
  kind: "restrict" | "restore" | "ban_user",
  apply: (
    tx: Db,
    status: UserStatus,
    record: () => Promise<number>,
  ) => Promise<T | "invalid_state">,
): Promise<Moderated<T>> {
  const { userId } = input;
  if (!USER_ID.test(userId)) return { ok: false, error: "not_found" };
  return asModerator<T>(deps, kind, input, { userId }, async (tx, record) => {
    // 投稿の挿入と公開は users を FOR SHARE で持つ（I3）。進行中の publish_game は、ここで終わるのを待つ
    const [user] = await tx
      .select({ status: users.status })
      .from(users)
      .where(eq(users.id, userId))
      .for("no key update");
    return user ? apply(tx, user.status, record) : "not_found";
  });
}

export interface UserDecided {
  user_id: string;
  status: UserStatus;
}

/** 投稿制限と、その解除。`banned` には使えない（解くのは `unban_user`）。投稿・通報・信頼スコアは変えない */
const decideUser =
  (kind: "restrict" | "restore", to: UserStatus) =>
  (deps: ModerationDeps, input: UserModerationInput): Promise<Moderated<UserDecided>> =>
    moderateUser(deps, input, kind, async (tx, status, record) => {
      if (status === "banned") return "invalid_state";
      await tx.update(users).set({ status: to }).where(eq(users.id, input.userId));
      await record();
      return { user_id: input.userId, status: to };
    });

export interface Banned extends UserDecided {
  /** `removed` にした投稿の数 */
  removed: number;
  /** 行を消した下書きの数 */
  drafts_deleted: number;
  /** `upheld` にした通報の数 */
  upheld: number;
  /**
   * 投稿と、消した下書きの KV をすべて書けたか。false なら、同じ呼び出しをもう一度すると投稿の分を書き直す。
   * 下書きの分は行が無いので書き直せない。出ている試遊トークンが切れるまで（最大 10 分。se#A.5）配られうる
   */
  served: boolean;
}

/**
 * BAN（mo#A.5、I3）。`users` の行を持ったまま全投稿を消すので、並行する `publish_game` の投稿も残らない。
 * ログインは、セッションと OAuth のトークンの行を消し、新しいセッションを作らせない（auth.ts）ことで無効にする。
 * 期限の残るアクセストークン（JWT）は MCP の入口が 401 で断る（app.ts）。
 * 既に `banned` なら DB では何もせず、KV だけ書き直す
 */
export async function banUser(
  deps: ModerationDeps,
  input: UserModerationInput,
): Promise<Moderated<Banned>> {
  const { userId } = input;
  const drafts: { id: string; hash: string }[] = [];
  const logs: string[] = [];
  const done = await moderateUser(deps, input, "ban_user", async (tx, status, record) => {
    const result = { user_id: userId, status: "banned" as const };
    if (status === "banned") return { ...result, removed: 0, drafts_deleted: 0, upheld: 0 };

    const mine = await tx
      .select({ id: posts.id, hash: posts.gameHash, baseStatus: posts.baseStatus })
      .from(posts)
      .where(eq(posts.userId, userId))
      .orderBy(posts.id)
      .for("no key update");
    drafts.push(...mine.filter((p) => p.baseStatus === "draft"));
    for (const { id } of drafts) {
      const rows = await tx
        .select({ key: sessions.logKey })
        .from(sessions)
        .where(eq(sessions.postId, id));
      for (const { key } of rows) if (key) logs.push(key);
      // 入力ログは確定後に消す。R2 に届かないことで BAN を止めない
      await deleteDraftRow(tx, id, undefined);
    }
    const removed = await tx
      .update(posts)
      .set({ baseStatus: "removed" })
      .where(and(eq(posts.userId, userId), ne(posts.baseStatus, "removed")))
      .returning({ id: posts.id });
    const upheld = await upholdReports(
      tx,
      removed.map((p) => p.id),
    );
    await tx.update(users).set({ status: "banned" }).where(eq(users.id, userId));
    await tx.delete(oauthAccessToken).where(eq(oauthAccessToken.userId, userId));
    await tx.delete(oauthRefreshToken).where(eq(oauthRefreshToken.userId, userId));
    await tx.delete(session).where(eq(session.userId, userId));
    await record();
    return { ...result, removed: removed.length, drafts_deleted: drafts.length, upheld };
  });
  if (!done.ok) return done;

  // 下書きの後始末を先にする。行が無いので、ここで途切れると呼び直しでは探せない（投稿の配信は呼び直しで直る）
  const stopped = await all(drafts, ({ id, hash }) => stopServe(deps.kv, id, hash));
  await all(logs, async (key) => {
    try {
      await deps.replays?.deleteReplay(key);
      return true;
    } catch (e) {
      console.error(`BAN で消した下書きの入力ログ ${key} が R2 に残っている`, e);
      return false;
    }
  });
  const left = await deps.db.select({ id: posts.id }).from(posts).where(eq(posts.userId, userId));
  const served = await all(left, ({ id }) => serve(deps, "ban_user", id));
  return { ok: true, value: { ...done.value, served: stopped && served } };
}

/** `POST /api/moderation/posts/{id}/{kind}` の `kind` と、その操作 */
export const POST_OPERATIONS = {
  restore: restorePost,
  restrict: restrictPost,
  remove: removePost,
  restrict_tree: restrictTree,
  restore_tree: restoreTree,
  calibration_confirm: decideCalibration("calibration_confirm", "calibrated"),
  calibration_invalidate: decideCalibration("calibration_invalidate", "invalid"),
} as const;

/** `POST /api/moderation/users/{id}/{kind}` の `kind` と、その操作 */
export const USER_OPERATIONS = {
  restrict: decideUser("restrict", "post_restricted"),
  restore: decideUser("restore", "active"),
  ban_user: banUser,
} as const;
