/**
 * 運営の操作の integration テスト（moderation.md A.7）。`unban_user`（Phase 2）以外の全部:
 * - `POST /api/moderation/posts/{id}/{kind}`: `restore`・`restrict`・`remove`・`restrict_tree`・`restore_tree`・
 *   `calibration_confirm`・`calibration_invalidate`
 * - `POST /api/moderation/users/{id}/{kind}`: `restrict`・`restore`・`ban_user`
 * （R-se.A5-3、R-se.A8-1、R-mo.A2-4、R-mo.A5-1〜3、R-mo.A6-1、R-mo.A7-1、R-mo.A7-2、R-12.2-3、R-12.2-6）。
 * Postgres と Better Auth は本物（ログインは testUtils）、R2 / KV は fake。
 */
import {
  TRUST_DELTA_REMOVED,
  TRUST_DELTA_REPORT_DISMISSED,
  TRUST_DELTA_REPORT_UPHELD,
  TRUST_DELTA_RESTRICTED,
} from "@gamefeed/domain";
import { testUtils } from "better-auth/plugins";
import { eq, isNotNull, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../src/app.ts";
import { type Auth, createAuth } from "../../src/auth.ts";
import { recordAuthorPlay } from "../../src/author-play.ts";
import { oauthAccessToken, oauthClient, session } from "../../src/db/auth-schema.ts";
import { createDb, type Db, migrateDb, resetDb } from "../../src/db/client.ts";
import * as s from "../../src/db/schema.ts";
import { listMyGames, republishGame, unpublishGame } from "../../src/my-games.ts";
import { type PostStatus, type PublishDeps, publishGame } from "../../src/publish.ts";
import { gameHtml } from "../helpers/game-html.ts";
import { publishFlow } from "../helpers/publish-flow.ts";

const url = process.env.DATABASE_URL;
if (!url)
  console.warn("DATABASE_URL が未設定なので moderation の integration テストを skip します");
const dbSuite = url ? describe : describe.skip;

const BASE = "https://app.example.test";
const NOW = new Date("2026-11-21T03:00:00Z");
const device = (i: number) => `dev${String(i).padStart(19, "0")}`;

type Account = { id: string; cookie: string };

dbSuite("POST /api/moderation/{posts|users}/{id}/{kind}（mo#A.7）", () => {
  let db: Db;
  let close: () => Promise<void>;
  let auth: Auth;
  let deps: PublishDeps;
  let app: ReturnType<typeof createApp>;
  /** 運営（MODERATOR_IDS に入っている） */
  let owner: Account;
  /** 作者。trust_score 30（公開は public から） */
  let author: Account;
  /** 一般のログイン利用者（運営ではない） */
  let other: Account;
  let salt = 0;
  let kvPuts: { postId: string; status: string }[];
  let kvFails: boolean;
  /** この投稿の分だけ KV に書けない */
  let kvFailsFor: Set<string>;
  /** R2 から消した入力ログのキー */
  let logsDeleted: string[];
  let r2Fails: boolean;
  let login: (name: string, trustScore: number | null) => Promise<Account>;

  beforeAll(async () => {
    const h = createDb(url as string, { max: 1 });
    db = h.db;
    close = h.close;
    await resetDb(db);
    await migrateDb(db);
  }, 60_000);

  afterAll(async () => {
    await close?.();
  });

  interface TestHelpers {
    createUser(u: { email: string; name: string }): { id: string };
    saveUser(u: { id: string }): Promise<unknown>;
    login(o: { userId: string }): Promise<{ cookies: { name: string; value: string }[] }>;
  }

  beforeEach(async () => {
    await db.execute(
      sql`truncate table tree_locks, moderation_actions, reports, likes, post_stats, actors, posts, games, users, auth_user cascade`,
    );
    auth = createAuth({
      baseURL: BASE,
      secret: "test-secret-".repeat(4),
      db,
      extraPlugins: [testUtils()],
    });
    deps = {
      db,
      storage: { put: async () => {} },
      kv: {
        put: async (postId, value) => {
          if (kvFails || kvFailsFor.has(postId)) throw new Error("KV down");
          kvPuts.push({ postId, status: value.status });
        },
      },
      appOrigin: BASE,
      now: () => NOW,
    };
    const test = ((await auth.$context) as unknown as { test: TestHelpers }).test;
    login = async (name: string, trustScore: number | null) => {
      const user = test.createUser({ email: `${name}@example.test`, name });
      await test.saveUser(user);
      const { cookies } = await test.login({ userId: user.id });
      if (trustScore !== null)
        await db.insert(s.users).values({ id: user.id, handle: name, trustScore });
      return { id: user.id, cookie: cookies.map((c) => `${c.name}=${c.value}`).join("; ") };
    };
    owner = await login("owner", 10);
    author = await login("author", 30);
    other = await login("other", 10);
    app = createApp({
      auth,
      baseURL: BASE,
      publish: deps,
      moderatorIds: [owner.id],
      replayCleaner: {
        deleteReplay: async (key) => {
          if (r2Fails) throw new Error("R2 down");
          logsDeleted.push(key);
        },
      },
    });
    kvPuts = [];
    kvFails = false;
    kvFailsFor = new Set();
    logsDeleted = [];
    r2Fails = false;
  });

  async function post(publish = true, userId = author.id): Promise<string> {
    const r = await publishFlow(deps, userId, {
      html: gameHtml({ salt: String(++salt) }),
      publish,
    });
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    return r.value.post_id;
  }
  /** `parent` の子（fork）にする。fork の投稿はまだ作れないので、系譜だけを直接書く */
  async function childOf(parent: string, userId = author.id, publish = true): Promise<string> {
    const id = await post(publish, userId);
    const p = await postOf(parent);
    await db.transaction(async (tx) => {
      // parent_id は変えられない（dm#A.5 I1）ので、このトランザクションだけトリガーを止める
      await tx.execute(sql`set local session_replication_role = replica`);
      await tx
        .update(s.posts)
        .set({ parentId: parent, treeId: p?.treeId as string, depth: (p?.depth as number) + 1 })
        .where(eq(s.posts.id, id));
    });
    return id;
  }
  const report = (id: string, category: string, i: number, cookie?: string) =>
    app.request(`/api/posts/${id}/reports`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-device-id": device(i),
        ...(cookie ? { cookie } : {}),
      },
      body: JSON.stringify({ category }),
    });
  /** 新規 2 人（trust_score 10）の sexual で自動制限する（3 + 3 ≥ 5）。通報者を返す */
  async function autoRestricted(id: string, from = 0): Promise<[Account, Account]> {
    const a = await login(`r${from}`, 10);
    const b = await login(`r${from + 1}`, 10);
    await report(id, "sexual", from, a.cookie);
    await report(id, "sexual", from + 1, b.cookie);
    expect(await statusOf(id)).toBe("restricted");
    kvPuts = [];
    return [a, b];
  }
  type Call = { cookie?: string; body?: unknown; app?: typeof app; on?: "posts" | "users" };
  const operate = async (kind: string, id: string, o: Call = {}) =>
    (o.app ?? app).request(`/api/moderation/${o.on ?? "posts"}/${id}/${kind}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(o.cookie ? { cookie: o.cookie } : {}) },
      body: typeof o.body === "string" ? o.body : JSON.stringify(o.body ?? { reason: "理由" }),
    });
  const restore = (id: string, o: Call = {}) => operate("restore", id, o);
  /**
   * 別の接続のトランザクションで `hold` を行い、`start` を始めて、`n` 本がロック待ちになってから `then` を行って確定する。
   * 「ロックを待っている間に状態が変わる」を、時間に頼らずに作る
   */
  async function whileHolding<T>(
    n: number,
    o: {
      hold: (tx: Pick<Db, "execute">) => Promise<unknown>;
      start: (app2: typeof app) => Promise<T>;
      then?: (tx: Pick<Db, "execute">) => Promise<unknown>;
    },
  ): Promise<T> {
    const h = createDb(url as string, { max: n + 2 });
    try {
      const app2 = createApp({
        auth,
        baseURL: BASE,
        publish: { ...deps, db: h.db },
        moderatorIds: [owner.id],
      });
      let started: Promise<T> | undefined;
      await h.db.transaction(async (tx) => {
        await tx.execute(sql`set local lock_timeout = '500ms'`);
        await o.hold(tx);
        started = o.start(app2);
        await vi.waitFor(async () => {
          const waiting = await h.db.execute(sql`
            select 1 from pg_stat_activity
            where datname = current_database() and wait_event_type = 'Lock'`);
          expect(waiting).toHaveLength(n);
        }, 5_000);
        await o.then?.(tx);
      });
      return await (started as Promise<T>);
    } finally {
      await h.close();
    }
  }
  /** 運営として呼び、200 の本文を返す */
  async function asOwner(kind: string, id: string, on?: "posts" | "users"): Promise<unknown> {
    const res = await operate(kind, id, { cookie: owner.cookie, ...(on ? { on } : {}) });
    const body = await res.json();
    expect([res.status, body]).toEqual([200, expect.anything()]);
    expect(res.headers.get("cache-control")).toBe("no-store");
    return body;
  }
  const setCalibration = (id: string, calibration: "calibrated" | "review" | "uncalibrated") =>
    db.update(s.posts).set({ calibration }).where(eq(s.posts.id, id));
  async function statusOf(id: string): Promise<PostStatus> {
    const rows = (await db.execute(
      sql`select status from post_status where id = ${id}`,
    )) as unknown as { status: PostStatus }[];
    return rows[0]?.status as PostStatus;
  }
  const postOf = async (id: string) =>
    (await db.select().from(s.posts).where(eq(s.posts.id, id)))[0];
  const userOf = async (id: string) =>
    (await db.select().from(s.users).where(eq(s.users.id, id)))[0];
  const resolutions = async (id: string) =>
    (await db.select().from(s.reports).where(eq(s.reports.postId, id)).orderBy(s.reports.id)).map(
      (r) => r.resolution,
    );
  const actions = () => db.select().from(s.moderationActions).orderBy(s.moderationActions.id);
  const locks = async () => (await db.select().from(s.treeLocks)).map((l) => l.rootPostId).sort();
  /** 最後に KV に書いた値 */
  const serving = () => Object.fromEntries(kvPuts.map((p) => [p.postId, p.status]));
  async function expectError(res: Response, status: number, error: string): Promise<void> {
    expect(await res.json()).toMatchObject({ error });
    expect(res.status).toBe(status);
    expect(res.headers.get("cache-control")).toBe("no-store");
  }

  it("mo#A.9 信頼スコアの変化は、制限 −20、削除 −50、通報者は認められて +1・退けられて −2", () => {
    expect(TRUST_DELTA_RESTRICTED).toBe(-20);
    expect(TRUST_DELTA_REMOVED).toBe(-50);
    expect(TRUST_DELTA_REPORT_UPHELD).toBe(1);
    expect(TRUST_DELTA_REPORT_DISMISSED).toBe(-2);
  });

  it("R-mo.A7-1 自動制限された投稿を運営が restore すると、制限が解け、open の通報が dismissed になり、監査行が 1 行残り、KV が ok に戻る", async () => {
    const id = await post();
    await autoRestricted(id);

    const res = await restore(id, { cookie: owner.cookie, body: { reason: "  誤制限だった  " } });
    expect(await res.json()).toEqual({ post_id: id, status: "public", dismissed: 2, served: true });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");

    expect((await postOf(id))?.indivRestricted).toBe(false);
    expect(await statusOf(id)).toBe("public");
    expect(await resolutions(id)).toEqual(["dismissed", "dismissed"]);
    // I6: 自動制限の行（moderator_id = NULL）の後に、運営の restore の行
    expect(
      (await actions()).map((a) => [a.moderatorId, a.kind, a.postId, a.userId, a.reason]),
    ).toEqual([
      [null, "restrict", id, null, expect.any(String)],
      [owner.id, "restore", id, null, "誤制限だった"],
    ]);
    expect((await actions())[1]?.createdAt).toEqual(NOW);
    expect(kvPuts).toEqual([{ postId: id, status: "ok" }]);
    // 読めるようになる
    expect((await app.request(`/api/posts/${id}`)).status).toBe(200);
  });

  it("R-mo.A7-1 退けた通報は数え直さない: restore の後の sexual 1 件ではまた制限されない", async () => {
    const id = await post();
    await autoRestricted(id);
    await restore(id, { cookie: owner.cookie });
    const c = await login("late", 10);
    await report(id, "sexual", 9, c.cookie);
    expect(await statusOf(id)).toBe("public");
    expect(await resolutions(id)).toEqual(["dismissed", "dismissed", "open"]);
  });

  it("R-se.A8-1 未ログインは unauthorized、運営でないログインは forbidden、MODERATOR_IDS が空なら誰でも forbidden。どれも何も変えない", async () => {
    const id = await post();
    await autoRestricted(id);

    await expectError(await restore(id), 401, "unauthorized");
    await expectError(await restore(id, { cookie: other.cookie }), 403, "forbidden");
    // 作者でも解けない
    await expectError(await restore(id, { cookie: author.cookie }), 403, "forbidden");
    const noMods = createApp({ auth, baseURL: BASE, publish: deps });
    await expectError(await restore(id, { cookie: owner.cookie, app: noMods }), 403, "forbidden");
    // 権限が無い人には、投稿があるかどうかも本文の形も答えない
    await expectError(
      await restore("01ARZ3NDEKTSV4RRFFQ69G5FAV", { cookie: other.cookie, body: {} }),
      403,
      "forbidden",
    );

    expect(await statusOf(id)).toBe("restricted");
    expect(await resolutions(id)).toEqual(["open", "open"]);
    expect(await actions()).toHaveLength(1);
    expect(kvPuts).toEqual([]);
  });

  it("R-se.A8-1 MODERATOR_IDS に入っていても users 行の無いログインは forbidden（監査行の moderator_id は users を指す）", async () => {
    const id = await post();
    await autoRestricted(id);
    const ghost = await login("ghost", null);
    const withGhost = createApp({ auth, baseURL: BASE, publish: deps, moderatorIds: [ghost.id] });
    await expectError(
      await restore(id, { cookie: ghost.cookie, app: withGhost }),
      403,
      "forbidden",
    );
    expect(await statusOf(id)).toBe("restricted");
  });

  it("R-mo.A5-1 通報者の trust_score は −2 ずつ（投稿ごとに 1 回）。匿名と users 行の無い通報者は対象外。作者と運営は変わらない", async () => {
    const id = await post();
    const [a, b] = await autoRestricted(id);
    // 制限済みの投稿にも通報は付く: 匿名、users 行の無いログイン、a の別の端末（同じ人の 2 件目）
    const player = await login("player", null);
    await report(id, "spam", 10);
    await report(id, "spam", 11, player.cookie);
    await report(id, "spam", 12, a.cookie);

    const res = await restore(id, { cookie: owner.cookie });
    expect(await res.json()).toMatchObject({ dismissed: 5 });
    expect((await userOf(a.id))?.trustScore).toBe(8);
    expect((await userOf(b.id))?.trustScore).toBe(8);
    expect((await userOf(author.id))?.trustScore).toBe(30);
    expect((await userOf(owner.id))?.trustScore).toBe(10);
    expect((await userOf(a.id))?.status).toBe("active");

    // 同じ投稿をもう一度制限して解いても、前に −2 された通報者は減らない（別の端末からの通報でも）
    await db.update(s.posts).set({ indivRestricted: true }).where(eq(s.posts.id, id));
    await report(id, "spam", 13, a.cookie);
    await restore(id, { cookie: owner.cookie });
    expect((await userOf(a.id))?.trustScore).toBe(8);
    expect(await resolutions(id)).toEqual(Array(6).fill("dismissed"));
  });

  it("R-mo.A5-1 R-mo.A5-2 通報者の trust_score は 0 で止まり、0 になったら post_restricted になる", async () => {
    const id = await post();
    const one = await login("one", 1);
    const two = await login("two", 2);
    const three = await login("three", 3);
    await report(id, "spam", 0, one.cookie);
    await report(id, "spam", 1, two.cookie);
    await report(id, "spam", 2, three.cookie);

    // 制限されていない投稿への restore は、通報を退けるだけ（mo#B.5）
    const res = await restore(id, { cookie: owner.cookie });
    expect(await res.json()).toEqual({ post_id: id, status: "public", dismissed: 3, served: true });
    expect(await userOf(one.id)).toMatchObject({ trustScore: 0, status: "post_restricted" });
    expect(await userOf(two.id)).toMatchObject({ trustScore: 0, status: "post_restricted" });
    expect(await userOf(three.id)).toMatchObject({ trustScore: 1, status: "active" });
  });

  it("R-mo.A7-1 upheld / dismissed 済みの通報は触らず、その通報者も変えない。ほかの投稿の通報も触らない", async () => {
    const id = await post();
    const elsewhere = await post();
    const [a, b] = await autoRestricted(id);
    await report(elsewhere, "spam", 0, a.cookie);
    const [first] = await db
      .select()
      .from(s.reports)
      .where(eq(s.reports.postId, id))
      .orderBy(s.reports.id)
      .limit(1);
    await db
      .update(s.reports)
      .set({ resolution: "upheld" })
      .where(eq(s.reports.id, first?.id as number));

    const res = await restore(id, { cookie: owner.cookie });
    expect(await res.json()).toMatchObject({ dismissed: 1 });
    expect(await resolutions(id)).toEqual(["upheld", "dismissed"]);
    expect((await userOf(a.id))?.trustScore).toBe(10);
    expect((await userOf(b.id))?.trustScore).toBe(8);
    expect(await resolutions(elsewhere)).toEqual(["open"]);
  });

  it("R-mo.A7-2 制限中に calibrated になった limited は、restore と同時に public に昇格する。upheld が残る投稿は limited のまま", async () => {
    const newbie = await login("newbie", 10);
    const id = await post(true, newbie.id);
    const stays = await post(true, newbie.id);
    expect((await postOf(id))?.baseStatus).toBe("limited");
    await autoRestricted(id, 0);
    await autoRestricted(stays, 2);
    await db.update(s.posts).set({ calibration: "calibrated" });
    const [kept] = await db
      .select()
      .from(s.reports)
      .where(eq(s.reports.postId, stays))
      .orderBy(s.reports.id)
      .limit(1);
    await db
      .update(s.reports)
      .set({ resolution: "upheld" })
      .where(eq(s.reports.id, kept?.id as number));

    expect(await (await restore(id, { cookie: owner.cookie })).json()).toMatchObject({
      status: "public",
    });
    expect((await postOf(id))?.baseStatus).toBe("public");
    expect(await (await restore(stays, { cookie: owner.cookie })).json()).toMatchObject({
      status: "limited",
    });
    expect((await postOf(stays))?.baseStatus).toBe("limited");
  });

  it("R-mo.A7-2 未校正の limited は restore しても limited のまま（昇格は校正済みだけ）", async () => {
    const newbie = await login("newbie", 10);
    const id = await post(true, newbie.id);
    await autoRestricted(id);
    expect(await (await restore(id, { cookie: owner.cookie })).json()).toMatchObject({
      status: "limited",
    });
    expect(kvPuts).toEqual([{ postId: id, status: "ok" }]);
  });

  it("対象は limited / public / unpublished。draft と removed は invalid_state、無い ID・形の違う ID は not_found で、何も書かない", async () => {
    const draft = await post(false);
    const removed = await post();
    await db.update(s.posts).set({ baseStatus: "removed" }).where(eq(s.posts.id, removed));
    kvPuts = [];

    await expectError(await restore(draft, { cookie: owner.cookie }), 409, "invalid_state");
    await expectError(await restore(removed, { cookie: owner.cookie }), 409, "invalid_state");
    await expectError(
      await restore("01ARZ3NDEKTSV4RRFFQ69G5FAV", { cookie: owner.cookie }),
      404,
      "not_found",
    );
    await expectError(await restore("nope", { cookie: owner.cookie }), 404, "not_found");
    expect(await actions()).toHaveLength(0);
    expect(kvPuts).toEqual([]);
  });

  it("unpublished の制限も解ける。投稿状態は unpublished のままで、配信は止まったまま", async () => {
    const id = await post();
    await autoRestricted(id);
    const r = await unpublishGame(deps, author.id, { post_id: id });
    expect(r.ok).toBe(true);
    kvPuts = [];

    const res = await restore(id, { cookie: owner.cookie });
    expect(await res.json()).toEqual({
      post_id: id,
      status: "unpublished",
      dismissed: 2,
      served: true,
    });
    expect((await postOf(id))?.indivRestricted).toBe(false);
    expect(kvPuts).toEqual([{ postId: id, status: "no" }]);
  });

  it("M4 の裏: ツリー制限は restore では解けない。個別制限だけが下り、投稿状態は restricted のまま", async () => {
    const id = await post();
    await autoRestricted(id);
    const [lock] = await db
      .insert(s.moderationActions)
      .values({ moderatorId: owner.id, kind: "restrict_tree", postId: id, reason: "t" })
      .returning();
    await db.insert(s.treeLocks).values({ rootPostId: id, actionId: lock?.id as number });

    const res = await restore(id, { cookie: owner.cookie });
    expect(await res.json()).toMatchObject({ status: "restricted", served: true });
    expect((await postOf(id))?.indivRestricted).toBe(false);
    expect(await db.select().from(s.treeLocks)).toHaveLength(1);
    expect(kvPuts).toEqual([{ postId: id, status: "no" }]);
  });

  it("reason は必須。無い・空白だけ・文字列でない・JSON でない本文は invalid_request で、何も変えない", async () => {
    const id = await post();
    await autoRestricted(id);
    for (const body of [{}, { reason: "" }, { reason: "   " }, { reason: 1 }, "not json", []]) {
      await expectError(await restore(id, { cookie: owner.cookie, body }), 400, "invalid_request");
    }
    expect(await statusOf(id)).toBe("restricted");
    expect(await actions()).toHaveLength(1);
  });

  it("R-se.A5-3 KV に書けなくても DB の復帰は確定し、served: false を返す。もう一度呼ぶと KV が書き直される", async () => {
    const id = await post();
    await autoRestricted(id);
    kvFails = true;
    const res = await restore(id, { cookie: owner.cookie });
    expect(await res.json()).toEqual({
      post_id: id,
      status: "public",
      dismissed: 2,
      served: false,
    });
    expect(res.status).toBe(200);
    expect(await statusOf(id)).toBe("public");

    kvFails = false;
    const again = await restore(id, { cookie: owner.cookie });
    expect(await again.json()).toEqual({
      post_id: id,
      status: "public",
      dismissed: 0,
      served: true,
    });
    expect(kvPuts).toEqual([{ postId: id, status: "ok" }]);
  }, 30_000);

  it("KV の変数が無い構成では not_configured で受け付けない（DB だけ戻って配信が止まったままになるのを防ぐ）", async () => {
    const id = await post();
    await autoRestricted(id);
    const { kv: _kv, ...withoutKv } = deps;
    const noKv = createApp({ auth, baseURL: BASE, publish: withoutKv, moderatorIds: [owner.id] });
    await expectError(
      await restore(id, { cookie: owner.cookie, app: noKv }),
      503,
      "not_configured",
    );
    expect(await statusOf(id)).toBe("restricted");
  });

  describe("全操作に共通の決まり", () => {
    const KINDS = [
      "restrict",
      "remove",
      "restrict_tree",
      "restore_tree",
      "calibration_confirm",
      "calibration_invalidate",
    ] as const;
    const USER_KINDS = ["restrict", "restore", "ban_user"] as const;

    it.each(KINDS)(
      "R-se.A8-1 %s: 運営だけが呼べ、reason は必須。断ったときは何も変えない",
      async (kind) => {
        const id = await post();
        await setCalibration(id, "review");
        await report(id, "spam", 0);
        kvPuts = [];

        await expectError(await operate(kind, id), 401, "unauthorized");
        await expectError(await operate(kind, id, { cookie: other.cookie }), 403, "forbidden");
        await expectError(await operate(kind, id, { cookie: author.cookie }), 403, "forbidden");
        const ghost = await login("ghost", null);
        const withGhost = createApp({
          auth,
          baseURL: BASE,
          publish: deps,
          moderatorIds: [ghost.id],
        });
        await expectError(
          await operate(kind, id, { cookie: ghost.cookie, app: withGhost }),
          403,
          "forbidden",
        );
        await expectError(
          await operate(kind, id, { cookie: owner.cookie, body: { reason: " " } }),
          400,
          "invalid_request",
        );

        expect(await postOf(id)).toMatchObject({
          baseStatus: "public",
          indivRestricted: false,
          calibration: "review",
        });
        expect(await resolutions(id)).toEqual(["open"]);
        expect((await userOf(author.id))?.trustScore).toBe(30);
        expect(await actions()).toEqual([]);
        expect(kvPuts).toEqual([]);
      },
    );

    it.each(KINDS)("%s: 無い ID・形の違う ID は not_found", async (kind) => {
      const cookie = owner.cookie;
      await expectError(
        await operate(kind, "01ARZ3NDEKTSV4RRFFQ69G5FAV", { cookie }),
        404,
        "not_found",
      );
      await expectError(await operate(kind, "nope", { cookie }), 404, "not_found");
      expect(await actions()).toEqual([]);
    });

    it.each(USER_KINDS)(
      "R-se.A8-1 users の %s: 運営だけが呼べ、reason は必須。断ったときは何も変えない",
      async (kind) => {
        const id = await post();
        await report(id, "spam", 0);
        kvPuts = [];
        const on = "users" as const;
        const target = author.id;

        await expectError(await operate(kind, target, { on }), 401, "unauthorized");
        await expectError(
          await operate(kind, target, { on, cookie: other.cookie }),
          403,
          "forbidden",
        );
        const ghost = await login("ghost", null);
        const withGhost = createApp({
          auth,
          baseURL: BASE,
          publish: deps,
          moderatorIds: [ghost.id],
        });
        await expectError(
          await operate(kind, target, { on, cookie: ghost.cookie, app: withGhost }),
          403,
          "forbidden",
        );
        await expectError(
          await operate(kind, target, { on, cookie: owner.cookie, body: { reason: " " } }),
          400,
          "invalid_request",
        );

        expect(await userOf(target)).toMatchObject({ trustScore: 30, status: "active" });
        expect(await statusOf(id)).toBe("public");
        expect(await resolutions(id)).toEqual(["open"]);
        expect(await actions()).toEqual([]);
        expect(kvPuts).toEqual([]);
      },
    );

    it.each(USER_KINDS)(
      "users の %s: 無いユーザー・作る側になっていないログイン（users 行が無い）は not_found",
      async (kind) => {
        const ghost = await login("ghost", null);
        for (const id of ["nobody", ghost.id, "%00"]) {
          await expectError(
            await operate(kind, id, { on: "users", cookie: owner.cookie }),
            404,
            "not_found",
          );
        }
        expect(await actions()).toEqual([]);
      },
    );

    it("一覧に無い操作の名前は受け付けない（unban_user は Phase 2）", async () => {
      const id = await post();
      const cookie = owner.cookie;
      for (const kind of ["ban_user", "toString"]) {
        expect((await operate(kind, id, { cookie })).status).toBe(404);
      }
      for (const kind of ["unban_user", "remove", "restrict_tree", "toString"]) {
        expect((await operate(kind, author.id, { cookie, on: "users" })).status).toBe(404);
      }
      expect(await actions()).toEqual([]);
    });
  });

  describe("restrict", () => {
    it("R-mo.A7-1 R-mo.A5-1 制限し、open の通報を upheld にし、作者 −20・通報者 +1。監査行が 1 行残り、KV が no になる", async () => {
      const id = await post();
      const reporter = await login("reporter", 10);
      await report(id, "spam", 0, reporter.cookie);
      await report(id, "spam", 1);
      kvPuts = [];

      const res = await operate("restrict", id, {
        cookie: owner.cookie,
        body: { reason: "  宣伝だけの投稿  " },
      });
      expect(await res.json()).toEqual({
        post_id: id,
        status: "restricted",
        upheld: 2,
        served: true,
      });
      expect(res.status).toBe(200);
      expect(await postOf(id)).toMatchObject({ baseStatus: "public", indivRestricted: true });
      expect(await resolutions(id)).toEqual(["upheld", "upheld"]);
      expect(await userOf(author.id)).toMatchObject({ trustScore: 10, status: "active" });
      expect((await userOf(reporter.id))?.trustScore).toBe(11);
      expect((await userOf(owner.id))?.trustScore).toBe(10);
      expect(
        (await actions()).map((a) => [a.moderatorId, a.kind, a.postId, a.userId, a.reason]),
      ).toEqual([[owner.id, "restrict", id, null, "宣伝だけの投稿"]]);
      expect(kvPuts).toEqual([{ postId: id, status: "no" }]);
      expect((await app.request(`/api/posts/${id}`)).status).toBe(404);
    });

    it("R-mo.A5-1 自動制限では変わらず、運営が restrict し直した時点で −20。2 回目の restrict と、復帰のあとの restrict では減らない", async () => {
      const id = await post();
      const [a, b] = await autoRestricted(id);
      expect((await userOf(author.id))?.trustScore).toBe(30);

      expect(await asOwner("restrict", id)).toMatchObject({ status: "restricted", upheld: 2 });
      expect((await userOf(author.id))?.trustScore).toBe(10);
      expect((await userOf(a.id))?.trustScore).toBe(11);
      expect((await userOf(b.id))?.trustScore).toBe(11);

      expect(await asOwner("restrict", id)).toMatchObject({ upheld: 0 });
      await asOwner("restore", id);
      // 同じ通報者の別の端末からの通報は、もう一度認めても +1 しない
      await report(id, "spam", 20, a.cookie);
      expect(await asOwner("restrict", id)).toMatchObject({ upheld: 1 });
      expect((await userOf(author.id))?.trustScore).toBe(10);
      expect((await userOf(a.id))?.trustScore).toBe(11);
    });

    it("R-mo.A5-1 別の投稿の制限では、そのつど −20", async () => {
      await db.update(s.users).set({ trustScore: 90 }).where(eq(s.users.id, author.id));
      await asOwner("restrict", await post());
      await asOwner("restrict", await post());
      expect((await userOf(author.id))?.trustScore).toBe(50);
    });

    it("R-mo.A5-1 R-mo.A5-2 作者は 0 で止まり post_restricted になる。通報者は 100 で止まる", async () => {
      const newbie = await login("newbie", 20);
      const id = await post(true, newbie.id);
      const top = await login("top", 100);
      await report(id, "broken", 0, top.cookie);
      await asOwner("restrict", id);
      expect(await userOf(newbie.id)).toMatchObject({ trustScore: 0, status: "post_restricted" });
      expect((await userOf(top.id))?.trustScore).toBe(100);
    });

    it("unpublished も制限できる（状態は unpublished のまま）。draft と removed は invalid_state で何も書かない", async () => {
      const id = await post();
      await unpublishGame(deps, author.id, { post_id: id });
      const draft = await post(false);
      const removed = await post();
      await db.update(s.posts).set({ baseStatus: "removed" }).where(eq(s.posts.id, removed));

      expect(await asOwner("restrict", id)).toMatchObject({ status: "unpublished" });
      expect((await postOf(id))?.indivRestricted).toBe(true);
      const before = (await actions()).length;
      const cookie = owner.cookie;
      await expectError(await operate("restrict", draft, { cookie }), 409, "invalid_state");
      await expectError(await operate("restrict", removed, { cookie }), 409, "invalid_state");
      expect(await actions()).toHaveLength(before);
    });

    it("R-se.A5-3 KV に書けなくても制限は確定し、served: false。呼び直すと no を書く", async () => {
      const id = await post();
      kvPuts = [];
      kvFails = true;
      expect(await asOwner("restrict", id)).toMatchObject({ status: "restricted", served: false });
      kvFails = false;
      expect(await asOwner("restrict", id)).toMatchObject({ status: "restricted", served: true });
      expect(kvPuts).toEqual([{ postId: id, status: "no" }]);
      expect((await userOf(author.id))?.trustScore).toBe(10);
    }, 30_000);

    it.each(["restrict", "remove"])(
      "%s は作者の行を投稿より先にロックする。作者の非公開（users → posts の順）と重なってもデッドロックしない",
      async (kind) => {
        const id = await post();
        const res = await whileHolding(1, {
          // 非公開の途中: 作者の行を持ったところで、運営の操作が来る
          hold: (tx) => tx.execute(sql`select 1 from users where id = ${author.id} for share`),
          start: (app2) => operate(kind, id, { cookie: owner.cookie, app: app2 }),
          // 操作は作者の行で待っている。投稿はまだ空いているので、非公開はそのまま終われる
          then: async (tx) => {
            await tx.execute(sql`select 1 from posts where id = ${id} for update`);
            await tx.execute(sql`update posts set base_status = 'unpublished' where id = ${id}`);
          },
        });
        expect(res.status).toBe(200);
        expect((await postOf(id))?.baseStatus).toBe(kind === "remove" ? "removed" : "unpublished");
      },
      15_000,
    );

    it("互いに通報し合った 2 人の投稿を同時に制限しても、どちらも終わる", async () => {
      const b = await login("b", 30);
      const byAuthor = await post();
      const byB = await post(true, b.id);
      await report(byAuthor, "spam", 0, b.cookie);
      await report(byB, "spam", 1, author.cookie);
      const res = await whileHolding(2, {
        hold: (tx) =>
          tx.execute(sql`select 1 from posts where id in (${byAuthor}, ${byB}) for update`),
        start: (app2) =>
          Promise.all(
            [byAuthor, byB].map((id) =>
              operate("restrict", id, { cookie: owner.cookie, app: app2 }),
            ),
          ),
      });
      expect(res.map((r) => r.status)).toEqual([200, 200]);
      expect((await userOf(author.id))?.trustScore).toBe(11);
      expect((await userOf(b.id))?.trustScore).toBe(11);
    }, 15_000);
  });

  describe("remove", () => {
    it("R-mo.A7-1 R-mo.A5-1 未制限の投稿を消すと、removed になり、作者は −50 と −20。通報は upheld、KV は no", async () => {
      await db.update(s.users).set({ trustScore: 100 }).where(eq(s.users.id, author.id));
      const id = await post();
      const reporter = await login("reporter", 10);
      await report(id, "copyright", 0, reporter.cookie);
      kvPuts = [];

      expect(await asOwner("remove", id)).toEqual({
        post_id: id,
        status: "removed",
        upheld: 1,
        served: true,
      });
      expect(await postOf(id)).toMatchObject({ baseStatus: "removed", indivRestricted: false });
      expect(await resolutions(id)).toEqual(["upheld"]);
      expect((await userOf(author.id))?.trustScore).toBe(30);
      expect((await userOf(reporter.id))?.trustScore).toBe(11);
      expect((await actions()).map((a) => [a.moderatorId, a.kind, a.postId])).toEqual([
        [owner.id, "remove", id],
      ]);
      expect(kvPuts).toEqual([{ postId: id, status: "no" }]);
    });

    it("R-mo.A5-1 R-mo.A2-4 運営が制限済みの投稿を消すと −50 だけ。indiv_restricted は残る", async () => {
      await db.update(s.users).set({ trustScore: 100 }).where(eq(s.users.id, author.id));
      const id = await post();
      await asOwner("restrict", id);
      await asOwner("remove", id);
      expect((await userOf(author.id))?.trustScore).toBe(30);
      expect(await postOf(id)).toMatchObject({ baseStatus: "removed", indivRestricted: true });
    });

    it("unpublished も消せる。draft は invalid_state（removed にしない）", async () => {
      const id = await post();
      await unpublishGame(deps, author.id, { post_id: id });
      const draft = await post(false);
      expect(await asOwner("remove", id)).toMatchObject({ status: "removed" });
      await expectError(
        await operate("remove", draft, { cookie: owner.cookie }),
        409,
        "invalid_state",
      );
      expect((await postOf(draft))?.baseStatus).toBe("draft");
    });

    it("R-se.A5-3 KV に書けなければ served: false。removed への呼び直しは KV だけを書き直し、監査行も信頼スコアも重ねない", async () => {
      await db.update(s.users).set({ trustScore: 100 }).where(eq(s.users.id, author.id));
      const id = await post();
      kvPuts = [];
      kvFails = true;
      expect(await asOwner("remove", id)).toMatchObject({ status: "removed", served: false });
      kvFails = false;
      expect(await asOwner("remove", id)).toEqual({
        post_id: id,
        status: "removed",
        upheld: 0,
        served: true,
      });
      expect(kvPuts).toEqual([{ postId: id, status: "no" }]);
      expect(await actions()).toHaveLength(1);
      expect((await userOf(author.id))?.trustScore).toBe(30);
    }, 30_000);

    it("R-mo.A4-1 remove と重なった通報は not_found になり、解決できない open の通報を残さない", async () => {
      const id = await post();
      const res = await whileHolding(1, {
        hold: (tx) => tx.execute(sql`select 1 from posts where id = ${id} for update`),
        start: async (app2) =>
          app2.request(`/api/posts/${id}/reports`, {
            method: "POST",
            headers: { "content-type": "application/json", "x-device-id": device(0) },
            body: JSON.stringify({ category: "spam" }),
          }),
        then: (tx) => tx.execute(sql`update posts set base_status = 'removed' where id = ${id}`),
      });
      await expectError(res, 404, "not_found");
      expect(await resolutions(id)).toEqual([]);
    }, 15_000);

    it("消した投稿の子は残り、見えるまま（M6）", async () => {
      const parent = await post();
      const child = await childOf(parent);
      await asOwner("remove", parent);
      expect(await statusOf(child)).toBe("public");
      expect((await postOf(child))?.parentId).toBe(parent);
    });
  });

  describe("restrict_tree / restore_tree", () => {
    /** 根 → a → b → c と、根 → sibling。作者は根が author、ほかは maker */
    async function tree() {
      const maker = await login("maker", 30);
      const root = await post();
      const a = await childOf(root, maker.id);
      const b = await childOf(a, maker.id);
      const c = await childOf(b, maker.id);
      const sibling = await childOf(root, maker.id);
      kvPuts = [];
      return { maker, root, a, b, c, sibling };
    }
    const statuses = (...ids: string[]) => Promise.all(ids.map(statusOf));

    it("R-mo.A6-1 R-se.A5-3 根と子孫だけを制限し、親と兄弟は巻き込まない。監査行と tree_locks が 1 行ずつ、KV は子孫全員の分が no", async () => {
      const { root, a, b, c, sibling } = await tree();

      expect(await asOwner("restrict_tree", a)).toEqual({
        post_id: a,
        status: "restricted",
        upheld: 0,
        served: true,
      });
      expect(await statuses(a, b, c)).toEqual(["restricted", "restricted", "restricted"]);
      expect(await statuses(root, sibling)).toEqual(["public", "public"]);
      // 個別制限は立てない
      expect((await postOf(b))?.indivRestricted).toBe(false);
      const rows = await actions();
      expect(rows.map((r) => [r.moderatorId, r.kind, r.postId, r.userId, r.reason])).toEqual([
        [owner.id, "restrict_tree", a, null, "理由"],
      ]);
      expect(await db.select().from(s.treeLocks)).toMatchObject([
        { rootPostId: a, actionId: rows[0]?.id },
      ]);
      expect(kvPuts).toHaveLength(3);
      expect(serving()).toEqual({ [a]: "no", [b]: "no", [c]: "no" });
      expect((await app.request(`/api/posts/${c}`)).status).toBe(404);
    });

    it("R-mo.A6-1 制限中に足した子孫も restricted になる（M5）。restore_tree で一緒に解ける", async () => {
      const { a, c } = await tree();
      await asOwner("restrict_tree", a);
      const late = await childOf(c);
      expect(await statusOf(late)).toBe("restricted");

      kvPuts = [];
      await asOwner("restore_tree", a);
      expect(await statusOf(late)).toBe("public");
      expect(serving()[late]).toBe("ok");
    });

    it("R-se.A5-3 操作の途中で足された子孫の KV も書く（子孫は確定後に読み直す）", async () => {
      const { a, b, c } = await tree();
      const late = await post();
      kvPuts = [];
      await whileHolding(1, {
        hold: (tx) => tx.execute(sql`select 1 from posts where id = ${b} for update`),
        start: (app2) => operate("restrict_tree", a, { cookie: owner.cookie, app: app2 }),
        then: async (tx) => {
          await tx.execute(sql`set local session_replication_role = replica`);
          await tx.execute(sql`
            update posts set parent_id = ${c}, depth = 4,
              tree_id = (select tree_id from posts where id = ${c})
            where id = ${late}`);
        },
      });
      expect(await statusOf(late)).toBe("restricted");
      expect(serving()[late]).toBe("no");
    }, 15_000);

    it("R-mo.A7-1 子孫の open の通報は upheld、通報者 +1（投稿ごと）。根の作者だけ −20 で、子孫の作者は変わらない", async () => {
      const { maker, root, a, b, sibling } = await tree();
      // a の作者を、b・c の作者と分ける
      const chief = await login("chief", 50);
      await db.update(s.posts).set({ userId: chief.id }).where(eq(s.posts.id, a));
      const reporter = await login("reporter", 10);
      await report(a, "spam", 0, reporter.cookie);
      await report(b, "spam", 0, reporter.cookie);
      await report(b, "spam", 1);
      await report(root, "spam", 0, reporter.cookie);
      await report(sibling, "spam", 0, reporter.cookie);

      expect(await asOwner("restrict_tree", a)).toMatchObject({ upheld: 3 });
      expect(await resolutions(a)).toEqual(["upheld"]);
      expect(await resolutions(b)).toEqual(["upheld", "upheld"]);
      expect(await resolutions(root)).toEqual(["open"]);
      expect(await resolutions(sibling)).toEqual(["open"]);
      expect((await userOf(reporter.id))?.trustScore).toBe(12);
      expect((await userOf(chief.id))?.trustScore).toBe(30);
      expect((await userOf(maker.id))?.trustScore).toBe(30);
      expect((await userOf(author.id))?.trustScore).toBe(30);

      // 根の −20 は投稿ごとに 1 回。あとから根を restrict しても重ねない
      await asOwner("restrict", a);
      expect((await userOf(chief.id))?.trustScore).toBe(30);
      // 子孫は、個別に restrict したときに初めて −20 になる
      await asOwner("restrict", b);
      expect((await userOf(maker.id))?.trustScore).toBe(10);
    });

    it("R-mo.A5-1 先に restrict で −20 になっている根では、もう減らない", async () => {
      const { root } = await tree();
      await asOwner("restrict", root);
      expect((await userOf(author.id))?.trustScore).toBe(10);
      await asOwner("restrict_tree", root);
      expect((await userOf(author.id))?.trustScore).toBe(10);
    });

    it("R-mo.A6-1 R-12.2-6 restore_tree は tree_locks を消すだけで、個別制限は残す（M4）。通報も信頼スコアも変えない", async () => {
      const { a, b, c } = await tree();
      await asOwner("restrict_tree", a);
      await asOwner("restrict", b);
      await report(c, "spam", 0, other.cookie);
      const trust = async () =>
        (await db.select().from(s.users).orderBy(s.users.id)).map((u) => u.trustScore);
      const before = await trust();
      kvPuts = [];

      expect(await asOwner("restore_tree", a)).toEqual({
        post_id: a,
        status: "public",
        served: true,
      });
      expect(await locks()).toEqual([]);
      expect(await statuses(a, b, c)).toEqual(["public", "restricted", "public"]);
      expect((await postOf(b))?.indivRestricted).toBe(true);
      expect(await resolutions(c)).toEqual(["open"]);
      expect(await trust()).toEqual(before);
      expect((await actions()).map((r) => [r.kind, r.postId])).toEqual([
        ["restrict_tree", a],
        ["restrict", b],
        ["restore_tree", a],
      ]);
      expect(serving()).toEqual({ [a]: "ok", [b]: "no", [c]: "ok" });
    });

    it("R-mo.A6-1 入れ子: 外側の restore_tree では、内側の根とその子孫は解けない", async () => {
      const { root, a, b, c, sibling } = await tree();
      await asOwner("restrict_tree", root);
      await asOwner("restrict_tree", b);
      await asOwner("restore_tree", root);
      expect(await locks()).toEqual([b]);
      expect(await statuses(root, a, sibling)).toEqual(["public", "public", "public"]);
      expect(await statuses(b, c)).toEqual(["restricted", "restricted"]);
      expect(serving()).toMatchObject({ [a]: "ok", [b]: "no", [c]: "no" });

      await asOwner("restore_tree", b);
      expect(await statuses(b, c)).toEqual(["public", "public"]);
    });

    it("R-mo.A7-2 restore_tree は、根と子孫のうち calibrated の limited を public にする。個別制限・upheld・未校正は limited のまま", async () => {
      const newbie = await login("newbie", 10);
      const root = await post(true, newbie.id);
      const plain = await childOf(root, newbie.id);
      const indiv = await childOf(plain, newbie.id);
      const upheld = await childOf(plain, newbie.id);
      const raw = await childOf(plain, newbie.id);
      await report(upheld, "spam", 0);
      await asOwner("restrict_tree", root);
      for (const id of [root, plain, indiv, upheld]) await setCalibration(id, "calibrated");
      await db.update(s.posts).set({ indivRestricted: true }).where(eq(s.posts.id, indiv));

      expect(await asOwner("restore_tree", root)).toMatchObject({ status: "public" });
      const base = async (id: string) => (await postOf(id))?.baseStatus;
      expect(await base(root)).toBe("public");
      expect(await base(plain)).toBe("public");
      expect(await base(indiv)).toBe("limited");
      expect(await base(upheld)).toBe("limited");
      expect(await base(raw)).toBe("limited");
    });

    it("制限中にもう一度 restrict_tree すると、制限はそのままで、新しい通報だけを upheld にする", async () => {
      const { a, b } = await tree();
      await asOwner("restrict_tree", a);
      const [lock] = await db.select().from(s.treeLocks);
      await report(b, "spam", 0);
      expect(await asOwner("restrict_tree", a)).toMatchObject({ status: "restricted", upheld: 1 });
      expect(await db.select().from(s.treeLocks)).toEqual([lock]);
      expect((await userOf((await postOf(a))?.userId as string))?.trustScore).toBe(10);
    });

    it("制限していない根への restore_tree は、DB を変えず監査行も残さない。KV だけ書き直す", async () => {
      const { root, a, b, c } = await tree();
      await asOwner("restrict_tree", root);
      const before = await actions();
      kvPuts = [];
      // a は root の制限の中にあるが、a を根にした制限は無い
      expect(await asOwner("restore_tree", a)).toEqual({
        post_id: a,
        status: "restricted",
        served: true,
      });
      expect(await locks()).toEqual([root]);
      expect(await actions()).toEqual(before);
      expect(serving()).toEqual({ [a]: "no", [b]: "no", [c]: "no" });
    });

    it("根が draft なら invalid_state。removed・unpublished の根は状態を変えずに、見えている子孫だけを止める", async () => {
      const draft = await post(false);
      await expectError(
        await operate("restrict_tree", draft, { cookie: owner.cookie }),
        409,
        "invalid_state",
      );
      const { root, a, b, c } = await tree();
      await asOwner("remove", root);
      await unpublishGame(deps, (await postOf(a))?.userId as string, { post_id: a });
      expect(await asOwner("restrict_tree", root)).toMatchObject({ status: "removed" });
      expect(await statuses(root, a, b, c)).toEqual([
        "removed",
        "unpublished",
        "restricted",
        "restricted",
      ]);
    });

    it("R-se.A5-3 1 件でも KV に書けなければ served: false（ほかの子孫は書く）。呼び直すと書き直す", async () => {
      const { a, b, c } = await tree();
      kvFailsFor.add(b);
      expect(await asOwner("restrict_tree", a)).toMatchObject({ served: false });
      expect(serving()).toEqual({ [a]: "no", [c]: "no" });
      kvFailsFor.clear();
      expect(await asOwner("restrict_tree", a)).toMatchObject({ served: true });
      expect(serving()[b]).toBe("no");
    }, 30_000);

    it("R-mo.A2-4 tree_locks は restore_tree 以外では減らない（restore・非公開 → 再公開・校正の確認・remove・BAN）", async () => {
      const { maker, a, b } = await tree();
      await asOwner("restrict_tree", a);
      await asOwner("restrict", b);
      await db
        .update(s.users)
        .set({ trustScore: 100, status: "active" })
        .where(eq(s.users.id, maker.id));
      await asOwner("restore", a);
      await unpublishGame(deps, maker.id, { post_id: a });
      expect((await republishGame(deps, maker.id, { post_id: a })).ok).toBe(true);
      await setCalibration(a, "review");
      await asOwner("calibration_confirm", a);
      expect(await statusOf(a)).toBe("restricted");
      await asOwner("remove", a);
      await asOwner("ban_user", maker.id, "users");
      expect(await locks()).toEqual([a]);
      // BAN のあとも個別制限は残る（M9）
      expect(await postOf(b)).toMatchObject({ baseStatus: "removed", indivRestricted: true });
    });

    it("子孫の作者の非公開（users → posts の順）と重なってもデッドロックしない", async () => {
      const { maker, a, c } = await tree();
      // maker は a の通報者でもある: 制限すると maker の信頼スコアも変わる
      await db.update(s.posts).set({ userId: author.id }).where(eq(s.posts.id, a));
      await report(a, "spam", 0, maker.cookie);
      const res = await whileHolding(1, {
        hold: (tx) => tx.execute(sql`select 1 from users where id = ${maker.id} for share`),
        start: (app2) => operate("restrict_tree", a, { cookie: owner.cookie, app: app2 }),
        then: async (tx) => {
          await tx.execute(sql`select 1 from posts where id = ${c} for update`);
          await tx.execute(sql`update posts set base_status = 'unpublished' where id = ${c}`);
        },
      });
      expect(res.status).toBe(200);
      expect(await statusOf(c)).toBe("unpublished");
      expect((await userOf(maker.id))?.trustScore).toBe(31);
    }, 15_000);
  });

  describe("restrict / restore（user_id）", () => {
    it("R-mo.A5-2 R-mo.A7-1 restrict で投稿できなくなり、restore で戻る。既存の投稿・通報・信頼スコア・KV は変えない。監査行は user_id で残る", async () => {
      const id = await post();
      await report(id, "spam", 0);
      kvPuts = [];

      expect(await asOwner("restrict", author.id, "users")).toEqual({
        user_id: author.id,
        status: "post_restricted",
      });
      expect(await userOf(author.id)).toMatchObject({ status: "post_restricted", trustScore: 30 });
      const publish = () =>
        publishGame(deps, author.id, { html: gameHtml({ salt: String(++salt) }) });
      expect(await publish()).toMatchObject({ ok: false, error: { code: "post_restricted" } });
      expect(await statusOf(id)).toBe("public");
      expect(await resolutions(id)).toEqual(["open"]);
      expect(kvPuts).toEqual([]);
      // 自分のゲームの一覧と非公開は使える
      expect((await listMyGames(deps, author.id)).ok).toBe(true);
      expect((await unpublishGame(deps, author.id, { post_id: id })).ok).toBe(true);

      expect(await asOwner("restore", author.id, "users")).toEqual({
        user_id: author.id,
        status: "active",
      });
      expect(await userOf(author.id)).toMatchObject({ status: "active", trustScore: 30 });
      expect((await publish()).ok).toBe(true);
      expect(
        (await actions()).map((a) => [a.moderatorId, a.kind, a.postId, a.userId, a.reason]),
      ).toEqual([
        [owner.id, "restrict", null, author.id, "理由"],
        [owner.id, "restore", null, author.id, "理由"],
      ]);
    });

    it("R-mo.A5-2 信頼スコアが 0 になって止まった人も restore で戻る。点は 0 のまま", async () => {
      await db
        .update(s.users)
        .set({ trustScore: 0, status: "post_restricted" })
        .where(eq(s.users.id, author.id));
      await asOwner("restore", author.id, "users");
      expect(await userOf(author.id)).toMatchObject({ status: "active", trustScore: 0 });
    });

    it("同じ操作の呼び直しは成功する。banned のユーザーは invalid_state で、BAN は解けない", async () => {
      await asOwner("restrict", author.id, "users");
      expect(await asOwner("restrict", author.id, "users")).toMatchObject({
        status: "post_restricted",
      });
      await db.update(s.users).set({ status: "banned" }).where(eq(s.users.id, author.id));
      const before = await actions();
      for (const kind of ["restrict", "restore"]) {
        await expectError(
          await operate(kind, author.id, { on: "users", cookie: owner.cookie }),
          409,
          "invalid_state",
        );
      }
      expect((await userOf(author.id))?.status).toBe("banned");
      expect(await actions()).toEqual(before);
    });
  });

  describe("ban_user", () => {
    /** 試遊の記録と入力ログを 1 つ付ける */
    async function play(postId: string): Promise<void> {
      await db
        .insert(s.actors)
        .values({ id: "A1", deviceId: device(50), userId: author.id })
        .onConflictDoNothing();
      const res = await recordAuthorPlay(
        { db, now: () => NOW, replays: { putReplay: async () => {} } },
        {
          userId: author.id,
          postId,
          actor: { id: "A1", userId: author.id },
          deviceKind: "other",
          body: {
            speed: 1,
            seed: 1,
            score: 3,
            frames: 300,
            inputs: [[30, "tap", 0.5, 0.5]],
            game_hash: (await postOf(postId))?.gameHash,
          },
        },
      );
      expect(res).toMatchObject({ ok: true });
    }
    const postsOf = async (userId: string) =>
      (await db.select().from(s.posts).where(eq(s.posts.userId, userId))).map((p) => p.baseStatus);

    it("R-mo.A5-3 R-12.2-3 R-mo.A7-1 R-se.A5-3 投稿はすべて removed、下書きは行ごと消える。通報は upheld、本人の信頼スコアは変えない。KV は全部 no", async () => {
      const shown = await post();
      const hidden = await post();
      await unpublishGame(deps, author.id, { post_id: hidden });
      const gone = await post();
      await db.update(s.posts).set({ baseStatus: "removed" }).where(eq(s.posts.id, gone));
      const draft = await post(false);
      await play(draft);
      const [log] = await db
        .select({ key: s.sessions.logKey })
        .from(s.sessions)
        .where(isNotNull(s.sessions.logKey));
      const elsewhere = await post(true, other.id);
      const reporter = await login("reporter", 10);
      await report(shown, "spam", 0, reporter.cookie);
      await report(shown, "spam", 1);
      await report(elsewhere, "spam", 0, reporter.cookie);
      kvPuts = [];

      const res = await operate("ban_user", author.id, {
        on: "users",
        cookie: owner.cookie,
        body: { reason: "  同じ宣伝を繰り返した  " },
      });
      expect(await res.json()).toEqual({
        user_id: author.id,
        status: "banned",
        removed: 2,
        drafts_deleted: 1,
        upheld: 2,
        served: true,
      });
      expect(res.status).toBe(200);

      expect(await userOf(author.id)).toMatchObject({ status: "banned", trustScore: 30 });
      expect(await postsOf(author.id)).toEqual(["removed", "removed", "removed"]);
      // 下書きは removed にせず消す。試遊の記録も入力ログも残さない
      expect(await postOf(draft)).toBeUndefined();
      expect(await db.select().from(s.sessions)).toEqual([]);
      expect(log?.key).toEqual(expect.any(String));
      expect(logsDeleted).toEqual([log?.key]);
      expect(await resolutions(shown)).toEqual(["upheld", "upheld"]);
      expect((await userOf(reporter.id))?.trustScore).toBe(11);
      // ほかの人の投稿と通報は触らない
      expect(await statusOf(elsewhere)).toBe("limited");
      expect(await resolutions(elsewhere)).toEqual(["open"]);
      // 遊ぶ側としての actor は残る
      expect(await db.select().from(s.actors).where(eq(s.actors.id, "A1"))).toHaveLength(1);
      expect(
        (await actions()).map((a) => [a.moderatorId, a.kind, a.postId, a.userId, a.reason]),
      ).toEqual([[owner.id, "ban_user", null, author.id, "同じ宣伝を繰り返した"]]);
      expect(serving()).toEqual({ [shown]: "no", [hidden]: "no", [gone]: "no", [draft]: "no" });
    });

    it("R-mo.A5-3 ログインが無効になる: 今のセッションが切れ、新しいログインも断る。ほかの人は変わらない", async () => {
      const mine = (cookie: string) => app.request("/api/me/games", { headers: { cookie } });
      expect((await mine(author.cookie)).status).toBe(200);
      // JWT でない形で出したアクセストークンは、行があるあいだ有効
      await db.insert(oauthClient).values({ id: "c", clientId: "c", redirectUris: [] });
      await db.insert(oauthAccessToken).values(
        [author, other].map((u) => ({
          id: u.id,
          token: u.id,
          clientId: "c",
          userId: u.id,
          scopes: [],
        })),
      );
      await asOwner("ban_user", author.id, "users");

      await expectError(await mine(author.cookie), 401, "unauthorized");
      expect((await mine(other.cookie)).status).toBe(200);
      expect(await db.select({ id: oauthAccessToken.id }).from(oauthAccessToken)).toEqual([
        { id: other.id },
      ]);
      const test = ((await auth.$context) as unknown as { test: TestHelpers }).test;
      await expect(test.login({ userId: author.id })).rejects.toMatchObject({
        body: { code: "banned" },
      });
      // 投稿制限だけの人はログインできる
      await asOwner("restrict", other.id, "users");
      expect((await test.login({ userId: other.id })).cookies).not.toEqual([]);
    });

    it("R-mo.A5-3 ログインの途中で BAN が確定しても、セッションは残らない", async () => {
      // BAN の確認（before）とセッションの挿入のあいだに BAN が確定した形を、挿入の直前に status を変えて作る
      await db.execute(sql`
        create function ban_during_login() returns trigger language plpgsql as $$
        begin
          update users set status = 'banned' where id = new.user_id;
          return new;
        end $$`);
      await db.execute(sql`
        create trigger ban_during_login before insert on auth_session
        for each row execute function ban_during_login()`);
      try {
        const test = ((await auth.$context) as unknown as { test: TestHelpers }).test;
        await db.delete(session).where(eq(session.userId, author.id));
        await test.login({ userId: author.id }).catch(() => {});
        expect((await userOf(author.id))?.status).toBe("banned");
        expect(await db.select().from(session).where(eq(session.userId, author.id))).toEqual([]);
      } finally {
        await db.execute(sql`drop trigger ban_during_login on auth_session`);
        await db.execute(sql`drop function ban_during_login`);
      }
    });

    it("R-mo.A5-3 M2 進行中の publish_game を待ってから BAN するので、その投稿も残らない", async () => {
      const res = await whileHolding(1, {
        hold: (tx) => tx.execute(sql`select 1 from users where id = ${author.id} for share`),
        start: (app2) =>
          operate("ban_user", author.id, { on: "users", cookie: owner.cookie, app: app2 }),
        then: async (tx) => {
          const r = await publishGame({ ...deps, db: tx as Db }, author.id, {
            html: gameHtml({ salt: String(++salt) }),
          });
          expect(r.ok).toBe(true);
        },
      });
      expect(await res.json()).toMatchObject({ drafts_deleted: 1 });
      expect(await postsOf(author.id)).toEqual([]);
    }, 15_000);

    it("R-mo.A5-3 M2 publish_game と同時に走らせても、終わったあとに removed でない投稿は無い", async () => {
      const h = createDb(url as string, { max: 5 });
      try {
        const shared = { ...deps, db: h.db };
        const app2 = createApp({
          auth,
          baseURL: BASE,
          publish: shared,
          moderatorIds: [owner.id],
        });
        for (let round = 0; round < 5; round++) {
          const target = await login(`target${round}`, 30);
          await post(true, target.id);
          const publish = async () =>
            publishGame(shared, target.id, { html: gameHtml({ salt: String(++salt) }) });
          const [ban, ...published] = await Promise.all([
            operate("ban_user", target.id, { on: "users", cookie: owner.cookie, app: app2 }),
            publish(),
            publish(),
            publish(),
          ]);
          expect(ban.status).toBe(200);
          for (const p of published) {
            if (!p.ok) expect(p.error.code).toBe("banned");
          }
          expect(await postsOf(target.id)).toEqual(["removed"]);
        }
      } finally {
        await h.close();
      }
    }, 30_000);

    it("R-se.A5-3 KV に書けなくても BAN は確定し、served: false。呼び直しは KV だけを書き直し、監査行も信頼スコアも重ねない", async () => {
      const a = await post();
      const b = await post();
      const reporter = await login("reporter", 10);
      await report(a, "spam", 0, reporter.cookie);
      kvPuts = [];
      kvFailsFor.add(b);
      expect(await asOwner("ban_user", author.id, "users")).toMatchObject({
        status: "banned",
        removed: 2,
        served: false,
      });
      expect(serving()).toEqual({ [a]: "no" });
      kvFailsFor.clear();
      expect(await asOwner("ban_user", author.id, "users")).toEqual({
        user_id: author.id,
        status: "banned",
        removed: 0,
        drafts_deleted: 0,
        upheld: 0,
        served: true,
      });
      expect(serving()).toEqual({ [a]: "no", [b]: "no" });
      expect(await actions()).toHaveLength(1);
      expect((await userOf(reporter.id))?.trustScore).toBe(11);
    }, 30_000);

    it("消した下書きの KV を no にできなければ served: false（出ている試遊トークンで、期限まで配られうる）", async () => {
      const draft = await post(false);
      kvFailsFor.add(draft);
      expect(await asOwner("ban_user", author.id, "users")).toMatchObject({
        drafts_deleted: 1,
        served: false,
      });
      expect(await postOf(draft)).toBeUndefined();
    }, 30_000);

    it("R-se.A5-3 確定のあと、配信を合わせる途中で DB が失敗しても 500 にせず、残りを続けて served: false", async () => {
      const shown = [await post(), await post(), await post()];
      const draft = await post(false);
      await play(draft);
      kvPuts = [];
      // 1 回目（操作そのもの）は通し、2 回目（1 件目の投稿の配信）だけ失敗させる
      let calls = 0;
      const flaky = new Proxy(db, {
        get(target, key) {
          const value = Reflect.get(target, key, target);
          if (key !== "transaction")
            return typeof value === "function" ? value.bind(target) : value;
          return (...args: Parameters<Db["transaction"]>) =>
            ++calls === 2 ? Promise.reject(new Error("DB down")) : target.transaction(...args);
        },
      });
      const res = await operate("ban_user", author.id, {
        on: "users",
        cookie: owner.cookie,
        app: createApp({
          auth,
          baseURL: BASE,
          publish: { ...deps, db: flaky },
          moderatorIds: [owner.id],
          replayCleaner: { deleteReplay: async (key) => void logsDeleted.push(key) },
        }),
      });
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ status: "banned", removed: 3, served: false });
      expect(Object.keys(serving()).filter((id) => shown.includes(id))).toHaveLength(2);
      // 呼び直しでは探せない下書きの後始末は、投稿の配信より先に済ませる
      expect(kvPuts[0]).toEqual({ postId: draft, status: "no" });
      expect(logsDeleted).toHaveLength(1);
    });

    it("下書きの入力ログを R2 から消せなくても、BAN は確定する", async () => {
      const draft = await post(false);
      await play(draft);
      r2Fails = true;
      expect(await asOwner("ban_user", author.id, "users")).toMatchObject({
        drafts_deleted: 1,
        served: true,
      });
      expect(await postOf(draft)).toBeUndefined();
      expect((await userOf(author.id))?.status).toBe("banned");
    });

    it("投稿の無い人・post_restricted の人も BAN できる", async () => {
      await asOwner("restrict", other.id, "users");
      expect(await asOwner("ban_user", other.id, "users")).toMatchObject({
        status: "banned",
        removed: 0,
        served: true,
      });
    });
  });

  describe("R-mo.A2-4 制限は restore 以外では解けない（M9）", () => {
    it("非公開 → 再公開、校正の確認、remove のあとも indiv_restricted は立ったまま", async () => {
      const id = await post();
      await asOwner("restrict", id);
      await db
        .update(s.users)
        .set({ trustScore: 100, status: "active" })
        .where(eq(s.users.id, author.id));
      const restricted = async () => (await postOf(id))?.indivRestricted;

      await unpublishGame(deps, author.id, { post_id: id });
      expect(await restricted()).toBe(true);
      expect((await republishGame(deps, author.id, { post_id: id })).ok).toBe(true);
      expect(await restricted()).toBe(true);
      expect(await statusOf(id)).toBe("restricted");
      await setCalibration(id, "review");
      await asOwner("calibration_confirm", id);
      expect(await restricted()).toBe(true);
      expect(await statusOf(id)).toBe("restricted");
      await asOwner("remove", id);
      expect(await restricted()).toBe(true);
    });
  });

  describe("calibration_confirm / calibration_invalidate", () => {
    it("R-mo.A7-1 review を calibrated / invalid にする。監査行は 1 行ずつ。通報と信頼スコアは変えず、KV も書かない", async () => {
      const ok = await post();
      const ng = await post();
      await setCalibration(ok, "review");
      await setCalibration(ng, "review");
      const reporter = await login("reporter", 10);
      await report(ok, "broken", 0, reporter.cookie);
      await report(ng, "broken", 0, reporter.cookie);
      kvPuts = [];

      expect(await asOwner("calibration_confirm", ok)).toEqual({
        post_id: ok,
        status: "public",
        calibration: "calibrated",
      });
      expect(await asOwner("calibration_invalidate", ng)).toEqual({
        post_id: ng,
        status: "public",
        calibration: "invalid",
      });
      expect((await postOf(ok))?.calibration).toBe("calibrated");
      expect((await postOf(ng))?.calibration).toBe("invalid");
      expect((await actions()).map((a) => [a.moderatorId, a.kind, a.postId, a.reason])).toEqual([
        [owner.id, "calibration_confirm", ok, "理由"],
        [owner.id, "calibration_invalidate", ng, "理由"],
      ]);
      expect(await resolutions(ok)).toEqual(["open"]);
      expect(await resolutions(ng)).toEqual(["open"]);
      expect((await userOf(author.id))?.trustScore).toBe(30);
      expect((await userOf(reporter.id))?.trustScore).toBe(10);
      expect(kvPuts).toEqual([]);
    });

    it("R-mo.A2-3 confirm で limited は public に昇格する。制限中・upheld の通報がある投稿は昇格しない", async () => {
      const newbie = await login("newbie", 10);
      const plain = await post(true, newbie.id);
      const hidden = await post(true, newbie.id);
      const upheld = await post(true, newbie.id);
      await db.update(s.posts).set({ indivRestricted: true }).where(eq(s.posts.id, hidden));
      await report(upheld, "spam", 0);
      await db.update(s.reports).set({ resolution: "upheld" });
      for (const id of [plain, hidden, upheld]) await setCalibration(id, "review");

      expect(await asOwner("calibration_confirm", plain)).toMatchObject({ status: "public" });
      expect(await asOwner("calibration_confirm", hidden)).toMatchObject({ status: "restricted" });
      expect(await asOwner("calibration_confirm", upheld)).toMatchObject({ status: "limited" });
      expect((await postOf(hidden))?.baseStatus).toBe("limited");
    });

    it("review でない投稿は invalid_state で、何も書かない", async () => {
      const id = await post();
      const cookie = owner.cookie;
      for (const kind of ["calibration_confirm", "calibration_invalidate"]) {
        await setCalibration(id, "uncalibrated");
        await expectError(await operate(kind, id, { cookie }), 409, "invalid_state");
        await setCalibration(id, "calibrated");
        await expectError(await operate(kind, id, { cookie }), 409, "invalid_state");
      }
      expect((await postOf(id))?.calibration).toBe("calibrated");
      expect(await actions()).toEqual([]);
    });
  });
});
