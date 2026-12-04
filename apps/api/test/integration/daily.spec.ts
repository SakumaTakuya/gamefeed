/**
 * 日次ジョブ（plan#19、#96）の integration テスト。Postgres は本物、KV と R2 と時計は fake。
 * - 30 日触られていない下書きを消す（dm#A.5 I11、mo#A.2）
 * - DB の投稿状態と KV `serve:<post_id>` を突き合わせ、ずれを書き直す（se#A.5）
 * - R2 に置けていないゲーム（`stored_at` NULL）を報告する（mc#A.6、C7）
 */
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { recordAuthorPlay } from "../../src/author-play.ts";
import { deleteStaleDrafts, reconcileServe, unstoredGames } from "../../src/daily.ts";
import { user as authUser } from "../../src/db/auth-schema.ts";
import { createDb, type Db, migrateDb, resetDb } from "../../src/db/client.ts";
import * as s from "../../src/db/schema.ts";
import { unpublishGame } from "../../src/my-games.ts";
import { type PublishDeps, publishGame, type ServeKv, type ServeValue } from "../../src/publish.ts";
import { gameHtml } from "../helpers/game-html.ts";
import { publishFlow } from "../helpers/publish-flow.ts";

const url = process.env.DATABASE_URL;
if (!url) console.warn("DATABASE_URL が未設定なので daily の integration テストを skip します");
const dbSuite = url ? describe : describe.skip;

const ME = "U00000000000000000000000ME";
const DAY = 86_400_000;
const PLAY = { speed: 1, seed: 1, score: 3, frames: 300, inputs: [[30, "tap", 0.5, 0.5]] };

dbSuite("日次ジョブ（#96）", () => {
  let db: Db;
  let close: () => Promise<void>;
  let now: Date;
  let kv: Map<string, ServeValue>;
  let kvPuts: string[];
  let kvFail: Set<string>;
  let deps: PublishDeps;
  let kvClient: ServeKv;
  let storageFails: boolean;

  beforeAll(async () => {
    const h = createDb(url as string, { max: 1 });
    db = h.db;
    close = h.close;
    await resetDb(db);
    await migrateDb(db);
  }, 60_000);

  afterAll(async () => {
    await close();
  });

  beforeEach(async () => {
    await db.execute(
      sql`truncate table reports, likes, post_stats, actors, posts, games, users, auth_user cascade`,
    );
    now = new Date("2026-11-11T03:00:00Z");
    kv = new Map();
    kvPuts = [];
    kvFail = new Set();
    storageFails = false;
    kvClient = {
      put: async (id, v) => {
        if (kvFail.has(id)) throw new Error("KV down");
        kvPuts.push(id);
        kv.set(id, v);
      },
    };
    deps = {
      db,
      storage: {
        put: async () => {
          if (storageFails) throw new Error("R2 down");
        },
      },
      kv: kvClient,
      appOrigin: "https://app.example.test",
      now: () => now,
    };
    await db.insert(authUser).values({ id: ME, name: "Taku", email: "me@example.test" });
    await db.insert(s.users).values({ id: ME, handle: "me", trustScore: 30 });
  });

  const reader = { get: async (id: string) => kv.get(id) ?? null };
  const tick = (ms = 1000) => {
    now = new Date(now.getTime() + ms);
  };
  async function post(publish: boolean, salt: string): Promise<string> {
    tick();
    const r = await (publish ? publishFlow : publishGame)(deps, ME, {
      html: gameHtml({ salt }),
      publish,
    });
    if (!r.ok) throw new Error(`投稿に失敗: ${JSON.stringify(r)}`);
    return r.value.post_id;
  }
  const touch = (id: string, at: Date) =>
    db.execute(sql`update posts set updated_at = ${at.toISOString()} where id = ${id}`);
  const exists = async (id: string) =>
    (await db.select({ id: s.posts.id }).from(s.posts).where(eq(s.posts.id, id))).length === 1;
  const hashOf = async (id: string) =>
    (await db.select({ h: s.posts.gameHash }).from(s.posts).where(eq(s.posts.id, id)))[0]?.h;

  describe("R-dm.A5-11 30 日触られていない下書きを消す（I11）", () => {
    it("31 日前の下書きは消え、ちょうど 30 日前と公開済みは残る。KV は no になる", async () => {
      const old = await post(false, "old");
      const edge = await post(false, "edge");
      const fresh = await post(false, "fresh");
      const pub = await post(true, "pub");
      const oldHash = await hashOf(old);
      await touch(old, new Date(now.getTime() - 31 * DAY));
      await touch(edge, new Date(now.getTime() - 30 * DAY));
      await touch(pub, new Date(now.getTime() - 400 * DAY));
      kvPuts.length = 0;

      const r = await deleteStaleDrafts({ db, kv: kvClient, now: () => now });
      expect(r).toEqual({
        deleted: [old],
        kvFailed: [],
        failed: [],
        replaysDeleted: 0,
        replaysFailed: 0,
      });
      expect(await exists(old)).toBe(false);
      expect(await exists(edge)).toBe(true);
      expect(await exists(fresh)).toBe(true);
      expect(await exists(pub)).toBe(true);
      // キーは残し、値を no にする（se#A.5）
      expect(kv.get(old)).toEqual({ hash: oldHash, status: "no" });
      expect(kvPuts).toEqual([old]);
      // ゲームの行（内容）は消さない（ほかの投稿が同じ内容を指しうる）
      expect(await db.select().from(s.games)).toHaveLength(4);
    });

    it("消えた下書きの試遊の記録も消え、入力ログを R2 から消す", async () => {
      const old = await post(false, "old");
      const keep = await post(false, "keep");
      await db.insert(s.actors).values({ id: "A1", deviceId: "d1", userId: ME });
      const puts: string[] = [];
      for (const id of [old, keep]) {
        const res = await recordAuthorPlay(
          { db, now: () => now, replays: { putReplay: async (k) => void puts.push(k) } },
          {
            userId: ME,
            postId: id,
            actor: { id: "A1", userId: ME },
            deviceKind: "other",
            body: { ...PLAY, game_hash: await hashOf(id) },
          },
        );
        expect(res).toMatchObject({ ok: true });
      }
      expect(puts).toHaveLength(2);
      const [oldLog] = await db
        .select({ k: s.sessions.logKey })
        .from(s.sessions)
        .where(eq(s.sessions.postId, old));
      await touch(old, new Date(now.getTime() - 40 * DAY));

      const removed: string[] = [];
      const r = await deleteStaleDrafts({
        db,
        kv: kvClient,
        now: () => now,
        replays: { deleteReplay: async (k) => void removed.push(k) },
      });
      expect(r.deleted).toEqual([old]);
      expect(r.replaysDeleted).toBe(1);
      expect(removed).toEqual([oldLog?.k]);
      const left = await db.select({ p: s.sessions.postId }).from(s.sessions);
      expect(left.map((x) => x.p)).toEqual([keep]);
    });

    it("KV に書けなくても行は消える（配信は試遊トークンが出ないので止まっている）。書けなかった投稿を返す", async () => {
      const old = await post(false, "old");
      await touch(old, new Date(now.getTime() - 31 * DAY));
      kvFail.add(old);
      const r = await deleteStaleDrafts({ db, kv: kvClient, now: () => now });
      expect(r.deleted).toEqual([old]);
      expect(r.kvFailed).toEqual([old]);
      expect(await exists(old)).toBe(false);
    });

    it("入力ログを R2 から消せなかった下書きは残し、次の回にやり直す（消し損ねたキーを失わない）", async () => {
      const old = await post(false, "old");
      const other = await post(false, "other");
      await db.insert(s.actors).values({ id: "A1", deviceId: "d1", userId: ME });
      await recordAuthorPlay(
        { db, now: () => now, replays: { putReplay: async () => {} } },
        {
          userId: ME,
          postId: old,
          actor: { id: "A1", userId: ME },
          deviceKind: "other",
          body: { ...PLAY, game_hash: await hashOf(old) },
        },
      );
      await touch(old, new Date(now.getTime() - 31 * DAY));
      await touch(other, new Date(now.getTime() - 31 * DAY));
      kvPuts.length = 0;
      const r = await deleteStaleDrafts({
        db,
        kv: kvClient,
        now: () => now,
        replays: {
          deleteReplay: async () => {
            throw new Error("R2 down");
          },
        },
      });
      // 入力ログの無いほうは消える。消せなかったほうは行も試遊の記録も残り、KV も書かない
      expect(r).toEqual({
        deleted: [other],
        kvFailed: [],
        failed: [old],
        replaysDeleted: 0,
        replaysFailed: 1,
      });
      expect(await exists(old)).toBe(true);
      expect(await db.select().from(s.sessions)).toHaveLength(1);
      expect(kvPuts).toEqual([other]);

      const removed: string[] = [];
      const again = await deleteStaleDrafts({
        db,
        kv: kvClient,
        now: () => now,
        replays: { deleteReplay: async (k) => void removed.push(k) },
      });
      expect(again).toMatchObject({ deleted: [old], failed: [], replaysDeleted: 1 });
      expect(removed).toHaveLength(1);
    });

    it("KV も R2 も無い構成でも行は消す（入力ログは残る）", async () => {
      const old = await post(false, "old");
      await touch(old, new Date(now.getTime() - 31 * DAY));
      const r = await deleteStaleDrafts({ db, now: () => now });
      expect(r).toMatchObject({ deleted: [old], kvFailed: [], failed: [] });
    });
  });

  describe("R-se.A5-3 DB と KV の突き合わせ（se#A.5）", () => {
    it("合っていれば何も書かない", async () => {
      await post(false, "d");
      await post(true, "p");
      kvPuts.length = 0;
      const r = await reconcileServe({ db, kv: kvClient, reader });
      expect(r).toEqual({ checked: 2, fixed: [], failed: [], skipped: [] });
      expect(kvPuts).toEqual([]);
    });

    it("欠けたキー・違う状態・違う内容を、DB の状態で書き直す", async () => {
      const missing = await post(true, "missing");
      const wrongStatus = await post(true, "wrong");
      const stopped = await post(true, "stopped");
      const draft = await post(false, "draft");
      const u = await unpublishGame(deps, ME, { post_id: stopped });
      expect(u.ok).toBe(true);
      // KV をずらす: キーが無い / 公開中なのに no / 非公開なのに ok / 下書きが別の内容を指す
      kv.delete(missing);
      kv.set(wrongStatus, { hash: (await hashOf(wrongStatus)) as string, status: "no" });
      kv.set(stopped, { hash: (await hashOf(stopped)) as string, status: "ok" });
      kv.set(draft, { hash: "0".repeat(64), status: "draft" });
      kvPuts.length = 0;

      const r = await reconcileServe({ db, kv: kvClient, reader });
      expect(r.checked).toBe(4);
      expect([...r.fixed].sort()).toEqual([missing, wrongStatus, stopped, draft].sort());
      expect(r.failed).toEqual([]);
      expect(kv.get(missing)).toEqual({ hash: await hashOf(missing), status: "ok" });
      expect(kv.get(wrongStatus)).toEqual({ hash: await hashOf(wrongStatus), status: "ok" });
      expect(kv.get(stopped)).toEqual({ hash: await hashOf(stopped), status: "no" });
      expect(kv.get(draft)).toEqual({ hash: await hashOf(draft), status: "draft" });

      // 2 回目は何も書かない
      kvPuts.length = 0;
      expect((await reconcileServe({ db, kv: kvClient, reader })).fixed).toEqual([]);
      expect(kvPuts).toEqual([]);
    });

    it("R2 に無い内容（stored_at NULL）は KV に書かない（C7）。止める方向の no は書く", async () => {
      storageFails = true;
      tick();
      const r0 = await publishGame(deps, ME, {
        html: gameHtml({ salt: "nostore" }),
        publish: false,
      });
      expect(r0).toMatchObject({ ok: false, error: { code: "storage_failed" } });
      const [row] = await db.select({ id: s.posts.id }).from(s.posts);
      const id = row?.id as string;
      expect(kv.has(id)).toBe(false);

      const r = await reconcileServe({ db, kv: kvClient, reader });
      expect(r).toEqual({ checked: 1, fixed: [], failed: [], skipped: [id] });
      expect(kv.has(id)).toBe(false);
    });

    it("読めない・書けない投稿は failed に入れて、残りを続ける", async () => {
      const a = await post(true, "a");
      const b = await post(true, "b");
      const c = await post(true, "c");
      kv.delete(a);
      kv.delete(c);
      kvFail.add(a);
      const flaky = {
        get: async (id: string) => {
          if (id === b) throw new Error("KV read down");
          return kv.get(id) ?? null;
        },
      };
      const r = await reconcileServe({ db, kv: kvClient, reader: flaky });
      expect(r.checked).toBe(3);
      expect([...r.failed].sort()).toEqual([a, b].sort());
      expect(r.fixed).toEqual([c]);
    });
  });

  describe("R-mc.A6-3 R2 に置けていないゲームの報告（mc#A.6、C7）", () => {
    it("stored_at が NULL のまま 1 時間を超えたゲームと、それを指す投稿を返す。直しはしない", async () => {
      await post(false, "ok");
      storageFails = true;
      tick();
      await publishGame(deps, ME, { html: gameHtml({ salt: "x" }), publish: false });
      const [bad] = await db
        .select({ hash: s.games.hash })
        .from(s.games)
        .where(sql`${s.games.storedAt} is null`);
      const [p] = await db
        .select({ id: s.posts.id })
        .from(s.posts)
        .where(eq(s.posts.gameHash, bad?.hash as string));

      now = new Date(now.getTime() + 59 * 60_000);
      expect(await unstoredGames({ db, now: () => now })).toEqual([]);
      now = new Date(now.getTime() + 2 * 60_000);
      expect(await unstoredGames({ db, now: () => now })).toEqual([
        { hash: bad?.hash, post_ids: [p?.id] },
      ]);
      const [still] = await db
        .select({ at: s.games.storedAt })
        .from(s.games)
        .where(eq(s.games.hash, bad?.hash as string));
      expect(still?.at).toBeNull();
    });
  });
});
