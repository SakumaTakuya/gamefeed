/**
 * デイリーのお題を作る・差し替える・開け閉めする（#383）。運用の道具で、API からは呼ばない。
 *
 * 運営画面（W6）ができるまでの代わりで、オーナーが Actions の `theme-set` から動かす（run#B.3 の #223）。
 * お題は `slug` で引き、題と 10 本を置き換える。`created_at` は変えない（お題を回す順。dm#A.3、#377）。
 * 遊んでいる途中のランは計画が凍結されているので、差し替えの影響を受けない（I13）。
 */
import { asc, eq, sql } from "drizzle-orm";
import type { Db } from "./db/client.ts";
import { themePosts, themes } from "./db/schema.ts";
import { ulid } from "./id.ts";

/** お題の本数（dm#A.3） */
export const THEME_POSTS = 10;
/** `POST /runs` の `theme` と `/t/<theme>/<date>` に入る（`runs.ts` の上限と同じ） */
export const THEME_SLUG_MAX = 64;
/** 投稿の題（`TITLE_MAX`）と同じ */
export const THEME_TITLE_MAX = 40;

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** ULID（Crockford Base32、26 文字、大文字） */
const POST_ID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const STATUSES = ["draft", "open", "closed"] as const;
export type ThemeStatus = (typeof STATUSES)[number];

export interface ThemeSetInput {
  slug: string;
  status: ThemeStatus;
  /** null: 今の題のまま */
  title: string | null;
  /** 山札の順。null: 今の 10 本のまま */
  postIds: string[] | null;
}

export type ParsedThemeSet =
  | { ok: true; input: ThemeSetInput }
  | { ok: false; error: "bad_slug" | "bad_status" | "bad_title" }
  /** 10 個でない、形が違う、同じものが 2 つある */
  | { ok: false; error: "bad_post_ids"; count: number; malformed: string[]; repeated: string[] };

/** ワークフローの入力（すべて文字列）を読む。`title` と `post_ids` の空は「今のまま」 */
export function parseThemeSet(raw: {
  slug: string;
  status: string;
  title: string;
  postIds: string;
}): ParsedThemeSet {
  const slug = raw.slug.trim();
  if (!SLUG.test(slug) || slug.length > THEME_SLUG_MAX) return { ok: false, error: "bad_slug" };
  const status = STATUSES.find((s) => s === raw.status.trim());
  if (!status) return { ok: false, error: "bad_status" };
  const title = raw.title.trim();
  if ([...title].length > THEME_TITLE_MAX || /\p{Cc}/u.test(title)) {
    return { ok: false, error: "bad_title" };
  }
  // カンマ区切り。スマートフォンから貼るときに混ざる空白・改行・読点も区切りとみなす
  const ids = raw.postIds.split(/[\s,、]+/).filter((x) => x !== "");
  if (ids.length > 0) {
    const malformed = ids.filter((x) => !POST_ID.test(x));
    const repeated = [...new Set(ids.filter((x, i) => ids.indexOf(x) !== i))];
    if (ids.length !== THEME_POSTS || malformed.length > 0 || repeated.length > 0) {
      return { ok: false, error: "bad_post_ids", count: ids.length, malformed, repeated };
    }
  }
  return {
    ok: true,
    input: { slug, status, title: title || null, postIds: ids.length > 0 ? ids : null },
  };
}

type Eligibility = "normal" | "new" | "none";

export interface ThemePostInfo {
  postId: string;
  title: string;
  /** 投稿状態（dm#A.4 の `post_status`） */
  status: string;
  calibration: string;
  eligibility: Eligibility;
}

export type ThemeSetResult =
  | {
      ok: true;
      created: boolean;
      title: string;
      /** 山札の順 */
      posts: ThemePostInfo[];
    }
  /** 新しいお題なのに題か 10 本が無い */
  | { ok: false; error: "title_required" }
  | { ok: false; error: "posts_required" }
  | { ok: false; error: "posts_not_found"; postIds: string[] }
  /** ランに出せない投稿がある（`closed` にするときは見ない） */
  | { ok: false; error: "not_playable"; posts: ThemePostInfo[] };

async function readPosts(db: Db, ids: string[]): Promise<ThemePostInfo[]> {
  if (ids.length === 0) return [];
  const rows = await db.execute<{
    id: string;
    title: string;
    status: string;
    calibration: string;
    eligibility: Eligibility;
  }>(sql`
    select p.id, p.title, s.status, p.calibration::text as calibration, e.eligibility
    from posts p join post_status s on s.id = p.id join post_eligibility e on e.id = p.id
    where p.id in (${sql.join(
      ids.map((id) => sql`${id}`),
      sql`, `,
    )})`);
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids.flatMap((id) => {
    const r = byId.get(id);
    return r
      ? [
          {
            postId: id,
            title: r.title,
            status: r.status,
            calibration: r.calibration,
            eligibility: r.eligibility,
          },
        ]
      : [];
  });
}

/**
 * お題を入れる。何度実行しても同じ結果になる。だめなときは何も書かない。
 * 閉じる（`closed`）ときは、10 本が今も出せるかを見ない。出せなくなったお題こそ閉じたいため
 */
export async function setTheme(
  deps: { db: Db; now: () => Date },
  input: ThemeSetInput,
): Promise<ThemeSetResult> {
  return deps.db.transaction(async (tx) => {
    const [current] = await tx
      .select({ id: themes.id, title: themes.title })
      .from(themes)
      .where(eq(themes.slug, input.slug))
      .for("update");
    const title = input.title ?? current?.title;
    if (title === undefined) return { ok: false, error: "title_required" };
    const postIds =
      input.postIds ??
      (current
        ? await tx
            .select({ postId: themePosts.postId })
            .from(themePosts)
            .where(eq(themePosts.themeId, current.id))
            .orderBy(asc(themePosts.position))
        : []
      ).map((r) => r.postId);
    if (postIds.length !== THEME_POSTS) return { ok: false, error: "posts_required" };

    const posts = await readPosts(tx, postIds);
    if (posts.length !== postIds.length) {
      const found = new Set(posts.map((p) => p.postId));
      return {
        ok: false,
        error: "posts_not_found",
        postIds: postIds.filter((id) => !found.has(id)),
      };
    }
    const bad = posts.filter((p) => p.eligibility === "none");
    if (input.status !== "closed" && bad.length > 0) {
      return { ok: false, error: "not_playable", posts: bad };
    }

    const id = current?.id ?? ulid(deps.now().getTime());
    if (current) {
      await tx.update(themes).set({ title, status: input.status }).where(eq(themes.id, id));
    } else {
      await tx
        .insert(themes)
        .values({ id, slug: input.slug, title, status: input.status, createdAt: deps.now() });
    }
    if (input.postIds) {
      await tx.delete(themePosts).where(eq(themePosts.themeId, id));
      await tx
        .insert(themePosts)
        .values(postIds.map((postId, position) => ({ themeId: id, position, postId })));
    }
    return { ok: true, created: !current, title, posts };
  });
}

/** 今ランに出せる投稿（お題に入れられる候補）を、公開の新しい順に */
export async function themeCandidates(
  db: Db,
): Promise<{ postId: string; title: string; eligibility: Eligibility }[]> {
  const rows = await db.execute<{ id: string; title: string; eligibility: Eligibility }>(sql`
    select p.id, p.title, e.eligibility
    from posts p join post_eligibility e on e.id = p.id
    where e.eligibility in ('normal', 'new')
    order by p.published_at desc, p.id desc`);
  return rows.map((r) => ({ postId: r.id, title: r.title, eligibility: r.eligibility }));
}
