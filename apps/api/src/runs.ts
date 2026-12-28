/**
 * ランの作成（run.md A.2、A.3）。`POST /api/runs` の本体。
 *
 * 計画（山札、位置ごとの `is_new`・`miss_below`・内容、ランの seed）を凍結して `runs` に 1 行入れる。
 * 手番（`sessions`）はここでは作らない。
 * 山札の組み方は `@gamefeed/domain` の `buildEndlessDeck`、閾値は `missBelow`。ここは DB から集めて写すだけ。
 * エラーの形は run#A.3、「引いた」の定義は run#A.2（#161 の A・B）。`from_run` は run#A.3（#175）。
 * デイリーの山札は `themes.ts`、記録になるのは同じ主体・お題・日付の初回だけ（I16。#223）。
 */

import {
  authorMissBelow,
  buildEndlessDeck,
  CALIBRATION_MIN_PLAYS,
  DECK_RECENT_DAYS,
  type Deck,
  type DeckCandidate,
  dailyDate,
  ENDLESS_LIVES,
  missBelow,
  type RunMode,
  SCORE_MAX,
} from "@gamefeed/domain";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "./db/client.ts";
import { actors, runs, themes } from "./db/schema.ts";
import { ulid } from "./id.ts";
import { type DailyInfo, themeDeck } from "./themes.ts";

export interface RunDeps {
  db: Db;
  now: () => Date;
  /** [0, 1) の乱数。山札の抽選と並び、新作枠の位置（run#A.10）、ランの seed（run#A.3）に使う */
  random: () => number;
}

export type CreateRunInput =
  | {
      mode: "endless";
      /** 共有リンク `/r/<run_id>` からの再現（run#A.14） */
      fromRun?: string;
    }
  | {
      mode: "daily";
      /** お題の `slug` */
      theme: string;
    };

/** 計画の、山札の 1 つの位置（run#A.3） */
export interface PlannedTurn {
  post_id: string;
  /** 新作扱いの位置 */
  is_new: boolean;
  /** 何点未満ならミスか（sc#A.6）。エンドレスでは、目標点の無い内容を除いて null にならない */
  miss_below: number | null;
  /** 内容の `meta.duration_frames`。Host は `init.time_limit` にこの値を入れる */
  time_limit: number;
}

export interface CreatedRun {
  run_id: string;
  /** ランの seed（32 bit 符号なし）。手番の seed は `turnSeed(seed, t)` */
  seed: number;
  /** 山札の順 */
  deck: PlannedTurn[];
  /** デイリーだけ。作成の時点で、このランが記録になるか（同じ主体・お題・日付の初回だけ true） */
  recorded?: boolean;
  /** デイリーだけ（#385） */
  theme?: DailyInfo["theme"];
  date?: string;
}

export type RunError =
  | "invalid_request"
  | "run_not_found"
  | "theme_not_found"
  | "theme_closed"
  | "no_games";
export type CreateRunResult = { ok: true; value: CreatedRun } | { ok: false; error: RunError };

const isKey = (x: unknown): x is string => typeof x === "string" && x.length > 0 && x.length <= 64;

/**
 * `POST /runs` の本文 `{mode, theme?, from_run?}`（run#A.3）を読む。形式外は null（400 `invalid_request`）。
 * デイリーは `theme`（お題の `slug`）が要り、`from_run` とは併用しない。
 */
export function parseCreateRunInput(body: unknown): CreateRunInput | null {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return null;
  const { mode, theme, from_run: fromRun } = body as Record<string, unknown>;
  const noFromRun = fromRun === undefined || fromRun === null;
  if (mode === "daily") return noFromRun && isKey(theme) ? { mode, theme } : null;
  if (mode !== "endless") return null;
  if (noFromRun) return { mode };
  return isKey(fromRun) ? { mode, fromRun } : null;
}

/**
 * ランに出せるゲーム（`post_eligibility`。sc#A.8）と、その主体が直近 DECK_RECENT_DAYS 日に引いた日時。
 * 「引いた」はその主体のランの山札に入ったこと。日時は `runs.started_at` の新しい方（#141）。
 */
async function deckCandidates(deps: RunDeps, actorId: string): Promise<DeckCandidate[]> {
  const since = new Date(deps.now().getTime() - DECK_RECENT_DAYS * 24 * 60 * 60 * 1000);
  const rows = await deps.db.execute<{
    id: string;
    eligibility: "normal" | "new";
    drawn_at: number | null;
  }>(sql`
    select e.id, e.eligibility, d.drawn_at
    from post_eligibility e
    left join (
      select p.post_id, (extract(epoch from max(r.started_at)) * 1000)::float8 as drawn_at
      from runs r cross join lateral unnest(r.deck) as p(post_id)
      where r.actor_id = ${actorId} and r.started_at > ${since.toISOString()}::timestamptz
      group by p.post_id
    ) d on d.post_id = e.id
    where e.eligibility in ('normal', 'new')`);
  return rows.map((r) => ({ postId: r.id, kind: r.eligibility, drawnAt: r.drawn_at }));
}

/**
 * `from_run` の山札を写す（run#A.3）。作成時点でランに出せない投稿は落とし、残りの順と新作扱いの位置は保つ。
 * 基準は新規のランと同じ `post_eligibility`（sc#A.8）。計画にはランに出せる投稿だけが入る（run#A.2、#175）。
 * 元のランが無ければ null、全部落ちたら山札が空の Deck を返す。
 */
async function copyDeck(db: Db, fromRun: string): Promise<Deck | null> {
  const [src] = await db
    .select({ deck: runs.deck, newIndexes: runs.newIndexes })
    .from(runs)
    .where(and(eq(runs.id, fromRun), eq(runs.mode, "endless")));
  if (!src) return null;
  if (src.deck.length === 0) return { deck: [], newIndexes: [] };
  const rows = await db.execute<{ id: string }>(sql`
    select id from post_eligibility
    where id in (${sql.join(
      src.deck.map((id) => sql`${id}`),
      sql`, `,
    )}) and eligibility in ('normal', 'new')`);
  const servable = new Set(rows.map((r) => r.id));
  const wasNew = new Set(src.newIndexes);
  const deck: string[] = [];
  const newIndexes: number[] = [];
  src.deck.forEach((postId, i) => {
    if (!servable.has(postId)) return;
    if (wasNew.has(i)) newIndexes.push(deck.length);
    deck.push(postId);
  });
  return { deck, newIndexes };
}

interface PlanRow extends Record<string, unknown> {
  id: string;
  game_hash: string;
  calibration: string;
  time_limit: number;
  /**
   * 目標点（sc#A.1）: 作者の点（`posts.author_score`）。無い投稿（#254 より前の公開）は、宣言されていた
   * `games.meta.target`。静的検査は安全な整数までの target を通すので、int ではなく float8 で読む
   */
  target: number | null;
  scores: number[] | null;
}

/**
 * 作成時点の `miss_below`（sc#A.6）。エンドレスだけが持つ。
 * - 新作扱いでない位置の、校正済みで分布が 5 件以上のゲーム: 分布から、偏差値 40 に相当する点
 * - それ以外（未校正。新作枠と、空きを埋めた手番。分布が 5 件を割った校正済みも）: 目標点の半分
 *
 * 新作扱いの位置は、ゲームが校正済みでも目標点の半分にする。新しく組んだ山札では「新作扱い = 未校正」だが、
 * `from_run` は元のランの新作扱いを写すので、その後に校正済みになったゲームが新作扱いで入る。その手番は
 * 偏差値を出さず比を出す（`turns.ts`）ので、ミスも同じ基準（作者の点）で決める（sc#B.13）。
 *
 * 目標点は作者の点、無ければ宣言されていた target（sc#A.1）。どちらも無い内容は線を引けないので null（ミスにならない）。
 * 公開の条件（#257）が入れば、公開された投稿には必ずどちらかがある。
 */
function planMissBelow(mode: RunMode, isNew: boolean, post: PlanRow): number | null {
  if (mode !== "endless") return null;
  const scores = post.scores ?? [];
  if (!isNew && post.calibration === "calibrated" && scores.length >= CALIBRATION_MIN_PLAYS) {
    // post_stats.scores は昇順（dm#A.3）。並びが崩れていても閾値がずれないよう、ここで並べ直す
    return missBelow([...scores].sort((a, b) => a - b));
  }
  if (post.target === null || !Number.isInteger(post.target) || post.target < 1) return null;
  // 計画の列は int。点数の上限（sc#A.2）を超える線は、上限で頭打ちにする
  return Math.min(authorMissBelow(post.target), SCORE_MAX);
}

/**
 * 山札の位置ごとの計画の値（内容、`time_limit`、`miss_below`）を集める（run#A.3）。
 * 山札を決めた読みとは別の文なので、その間に投稿の状態や分布が動くことはある。動いた結果は
 * 「作成の直後に動いた」のと同じ扱いになる（出せなくなった投稿は読み込みの skip。公開後の内容は変わらない。I10）。
 */
async function planFor(
  db: Db,
  mode: RunMode,
  built: Deck,
): Promise<{ gameHashes: string[]; targets: (number | null)[]; turns: PlannedTurn[] }> {
  const rows = await db.execute<PlanRow>(sql`
    select p.id, p.game_hash, p.calibration,
           (g.meta->>'duration_frames')::int as time_limit,
           coalesce(p.author_score::float8, (g.meta->>'target')::float8) as target, st.scores
    from posts p
    join games g on g.hash = p.game_hash
    left join post_stats st on st.post_id = p.id
    where ${inArray(sql`p.id`, built.deck)}`);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const isNew = new Set(built.newIndexes);
  const gameHashes: string[] = [];
  // 位置ごとの目標点（sc#A.1）。未校正の手番の比の分母として計画に凍結する（sc#A.2、#269）。
  // 作者の点は公開後も置き換わるので、ここで読んだ値を使い続ける
  const targets: (number | null)[] = [];
  const turns = built.deck.map((postId, i): PlannedTurn => {
    const post = byId.get(postId);
    // 山札に入るのは公開済みの投稿で、行が消えるのは draft だけ（mo#B.6）
    if (!post) throw new Error(`山札の投稿が無い: ${postId}`);
    gameHashes.push(post.game_hash);
    targets.push(
      post.target !== null && Number.isFinite(post.target) && post.target >= 1 ? post.target : null,
    );
    return {
      post_id: postId,
      is_new: isNew.has(i),
      miss_below: planMissBelow(mode, isNew.has(i), post),
      time_limit: post.time_limit,
    };
  });
  return { gameHashes, targets, turns };
}

/** 計画のもと: 山札と、デイリーならお題 */
interface Source {
  built: Deck;
  theme: { id: string; slug: string; title: string } | null;
}

/** 山札を決める。出せるゲームが 1 本も無ければ `no_games` */
async function sourceOf(
  deps: RunDeps,
  actorId: string,
  input: CreateRunInput,
): Promise<Source | RunError> {
  if (input.mode === "daily") {
    const [theme] = await deps.db
      .select({ id: themes.id, slug: themes.slug, title: themes.title, status: themes.status })
      .from(themes)
      .where(eq(themes.slug, input.theme));
    if (!theme) return "theme_not_found";
    if (theme.status !== "open") return "theme_closed";
    const built = await themeDeck(deps.db, theme.id);
    return built.deck.length === 0 ? "no_games" : { built, theme };
  }
  if (input.fromRun !== undefined) {
    const built = await copyDeck(deps.db, input.fromRun);
    if (!built) return "run_not_found";
    return built.deck.length === 0 ? "no_games" : { built, theme: null };
  }
  const built = buildEndlessDeck(await deckCandidates(deps, actorId), deps.random);
  return built ? { built, theme: null } : "no_games";
}

/** ランを作る。計画はこの時点で凍結し、以後変わらない（run#A.3、I13） */
export async function createRun(
  deps: RunDeps,
  actorId: string,
  input: CreateRunInput,
): Promise<CreateRunResult> {
  const source = await sourceOf(deps, actorId, input);
  if (typeof source === "string") return { ok: false, error: source };
  const { built, theme } = source;
  const plan = await planFor(deps.db, input.mode, built);
  // ランの seed は 32 bit 符号なし（run#A.3）。`from_run` でも写さず、新しく引く
  const seed = Math.floor(deps.random() * 0x1_0000_0000) >>> 0;
  const now = deps.now();
  const id = ulid(now.getTime());
  const row = {
    id,
    mode: input.mode,
    actorId,
    deck: built.deck,
    newIndexes: built.newIndexes,
    gameHashes: plan.gameHashes,
    missBelow: plan.turns.map((t) => t.miss_below),
    targets: plan.targets,
    seed,
    startedAt: now,
  };
  const created = { run_id: id, seed, deck: plan.turns };
  if (theme === null) {
    const fromRun = input.mode === "endless" ? (input.fromRun ?? null) : null;
    await deps.db.insert(runs).values({ ...row, fromRun, lives: ENDLESS_LIVES });
    return { ok: true, value: created };
  }
  const date = dailyDate(now.getTime());
  const recorded = await insertDaily(deps.db, { ...row, themeId: theme.id, date, lives: 0 });
  const { slug, title } = theme;
  return { ok: true, value: { ...created, recorded, theme: { slug, title }, date } };
}

/**
 * デイリーのランを入れ、記録になるか（`recorded`）を返す（run#A.2「デイリーの初回」、I16）。
 * 記録になっているランに手番が 1 つも無ければ、記録を新しいランに移す。Host は表紙を出す時点でランを作るので、
 * 開いただけで初回を使わせないため（#381）。
 */
async function insertDaily(
  db: Db,
  run: typeof runs.$inferInsert & { themeId: string; date: string },
): Promise<boolean> {
  return db.transaction(async (tx) => {
    // 同じ主体の作成を直列にする（同時に作られたランも、互いの記録を見て移せるように）
    await tx
      .select({ id: actors.id })
      .from(actors)
      .where(eq(actors.id, run.actorId))
      .for("no key update");
    // 手番の受理は runs の行ロックを取る（`turns.ts`）。途中なら待ち、`settled` が進んでいれば当たらない
    await tx
      .update(runs)
      .set({ recorded: false })
      .where(
        and(
          eq(runs.themeId, run.themeId),
          eq(runs.date, run.date),
          eq(runs.actorId, run.actorId),
          eq(runs.recorded, true),
          eq(runs.settled, 0),
        ),
      );
    // 初回の判定は部分一意索引で行う（dm#A.3）
    const first = await tx
      .insert(runs)
      .values({ ...run, recorded: true })
      .onConflictDoNothing({
        target: [runs.themeId, runs.date, runs.actorId],
        where: sql`${runs.recorded}`,
      })
      .returning({ id: runs.id });
    if (first.length > 0) return true;
    await tx.insert(runs).values({ ...run, recorded: false });
    return false;
  });
}
