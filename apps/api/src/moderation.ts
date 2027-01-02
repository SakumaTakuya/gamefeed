/**
 * 運営の操作（moderation.md A.7）のうち、`post_id` を対象にするもの。ツリー制限・ユーザーの制限・BAN は #427。
 *
 * | 操作 | 効果 | `open` の通報 | 信頼スコア |
 * | --- | --- | --- | --- |
 * | `restrict` | `indiv_restricted = true` | `upheld` | 作者 −20（まだなら）、通報者 +1 |
 * | `restore` | `indiv_restricted = false`。昇格の条件（mo#A.2、B.9）を満たせば `public` | `dismissed` | 通報者 −2。作者は戻さない |
 * | `remove` | `base_status = removed`。`indiv_restricted` は残す | `upheld` | 作者 −50（−20 がまだなら足す）、通報者 +1 |
 * | `calibration_confirm` / `_invalidate` | `review` → `calibrated`（と昇格） / `invalid` | 変えない | 変えない |
 *
 * どれも `moderation_actions` に 1 行残し、状態の変更と同じトランザクションにする（I6）。
 * 配信に関わる操作は、確定後に KV `serve:<post_id>` を合わせる（se#A.5）。書けなくても操作は確定していて、
 * `served: false` を返し、呼び直しで書き直す。
 *
 * ツリー制限（`tree_locks`）は触らない。ツリー制限が効いていれば投稿状態は `restricted` のまま（mo#A.6）。
 * 誰が呼べるか（se#A.8 の `MODERATOR_IDS`）は呼び出し側（app.ts）が先に確かめる。
 */

import {
  TRUST_DELTA_REMOVED,
  TRUST_DELTA_REPORT_DISMISSED,
  TRUST_DELTA_REPORT_UPHELD,
  TRUST_DELTA_RESTRICTED,
} from "@gamefeed/domain";
import { and, eq, type SQL, sql } from "drizzle-orm";
import type { Db } from "./db/client.ts";
import { moderationActions, posts, reports, users } from "./db/schema.ts";
import { type PostStatus, type ServeKv, statusOf, syncServe } from "./publish.ts";
import { type Calibration, promoteCalibrated } from "./turns.ts";

/** ULID（dm#A.1）。形の違う ID は DB を引かずに「無い」 */
const POST_ID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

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
}
export interface ModerationInput {
  postId: string;
  moderatorId: string;
  reason: string;
}

type LockedPost = { baseStatus: string; calibration: Calibration };

/**
 * 1 つの操作を 1 トランザクションで行う: 運営と投稿を確かめ、投稿を行ロックし、`apply` を呼ぶ。
 * 監査行は `apply` が `record` で残す（何もしない呼び直しでは残さない）。
 */
async function moderate<T extends { post_id: string }>(
  deps: ModerationDeps,
  input: ModerationInput,
  o: {
    kind: (typeof moderationActions.$inferInsert)["kind"];
    /** 作者の信頼スコアを変える操作。作者の行を、投稿より先にロックする */
    author?: boolean;
    apply: (tx: Db, post: LockedPost, record: () => Promise<void>) => Promise<T | "invalid_state">;
  },
): Promise<Moderated<T>> {
  const { postId, moderatorId, reason } = input;
  if (!POST_ID.test(postId)) return { ok: false, error: "not_found" };
  const done = await deps.db.transaction(async (txn) => {
    const tx = txn as unknown as Db;
    // 運営の操作どうしは 1 つずつ。作者と通報者の行を続けて更新するので、同時に走ると待ち合ってデッドロックになる
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('moderation', 0))`);
    // 監査行の moderator_id は users を指す。users 行の無いログイン（遊ぶだけの人）は運営になれない
    const [moderator] = await tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, moderatorId));
    if (!moderator) return "forbidden" as const;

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
    if (!post) return "not_found" as const;
    return o.apply(tx, post, async () => {
      await tx
        .insert(moderationActions)
        .values({ moderatorId, kind: o.kind, postId, reason, createdAt: deps.now() });
    });
  });
  return typeof done === "string" ? { ok: false, error: done } : { ok: true, value: done };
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

/** 配信を DB の状態に合わせる（se#A.5）。書けなければ false */
async function serve(deps: ModerationDeps, kind: string, postId: string): Promise<boolean> {
  const served = await syncServe(deps.db, deps.kv, postId);
  if (!served) console.error(`${kind} した投稿 ${postId} の配信の状態が KV に反映されていない`);
  return served;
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

/** `POST /api/moderation/posts/{id}/{kind}` の `kind` と、その操作 */
export const POST_OPERATIONS = {
  restore: restorePost,
  restrict: restrictPost,
  remove: removePost,
  calibration_confirm: decideCalibration("calibration_confirm", "calibrated"),
  calibration_invalidate: decideCalibration("calibration_invalidate", "invalid"),
} as const;
