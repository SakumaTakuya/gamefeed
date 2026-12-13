/**
 * 「作る」ページの操作（mcp.md A.13、#300）の integration テスト。R-mc.A13-1、R-mc.A13-2。
 * Postgres と Better Auth は本物（ログインは testUtils）、R2 / KV は fake。
 */
import { testUtils } from "better-auth/plugins";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.ts";
import { createAuth } from "../../src/auth.ts";
import { recordAuthorPlay } from "../../src/author-play.ts";
import { createDb, type Db, migrateDb, resetDb } from "../../src/db/client.ts";
import * as s from "../../src/db/schema.ts";
import { listMyGames } from "../../src/my-games.ts";
import type { PublishDeps, ServeValue } from "../../src/publish.ts";
import { gameHtml } from "../helpers/game-html.ts";
import { publishFlow } from "../helpers/publish-flow.ts";

const url = process.env.DATABASE_URL;
if (!url) console.warn("DATABASE_URL が未設定なので me-api の integration テストを skip します");
const dbSuite = url ? describe : describe.skip;

const BASE = "https://app.example.test";
const NOW = new Date("2026-12-13T03:00:00Z");
const PLAY = { speed: 1, seed: 1, score: 3, frames: 300, inputs: [[30, "tap", 0.5, 0.5]] };

dbSuite("「作る」ページの操作（mc#A.13）", () => {
  let db: Db;
  let close: () => Promise<void>;
  let deps: PublishDeps;
  let app: ReturnType<typeof createApp>;
  let me: { id: string; cookie: string };
  let other: { id: string; cookie: string };
  let kv: Map<string, ServeValue>;
  let kvFails: boolean;
  let replayPuts: string[];
  let replayDeletes: string[];
  let replayDeleteFails: boolean;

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
      sql`truncate table reports, likes, post_stats, actors, posts, games, users, auth_user cascade`,
    );
    const auth = createAuth({
      baseURL: BASE,
      secret: "test-secret-".repeat(4),
      db,
      extraPlugins: [testUtils()],
    });
    kv = new Map();
    kvFails = false;
    replayPuts = [];
    replayDeletes = [];
    replayDeleteFails = false;
    deps = {
      db,
      storage: { put: async () => {} },
      kv: {
        put: async (id, v) => {
          if (kvFails) throw new Error("kv down");
          kv.set(id, v);
        },
      },
      appOrigin: BASE,
      now: () => NOW,
    };
    app = createApp({
      auth,
      baseURL: BASE,
      publish: deps,
      replayCleaner: {
        deleteReplay: async (k) => {
          if (replayDeleteFails) throw new Error("r2 down");
          replayDeletes.push(k);
        },
      },
    });

    const test = ((await auth.$context) as unknown as { test: TestHelpers }).test;
    async function login(email: string, withUserRow = true) {
      const user = test.createUser({ email, name: "Taku Sakuma" });
      await test.saveUser(user);
      const { cookies } = await test.login({ userId: user.id });
      if (withUserRow) {
        await db
          .insert(s.users)
          .values({ id: user.id, handle: email.split("@")[0] ?? "h", trustScore: 30 });
      }
      return { id: user.id, cookie: cookies.map((c) => `${c.name}=${c.value}`).join("; ") };
    }
    me = await login("me@example.test");
    other = await login("other@example.test");
    loginNew = () => login("new@example.test", false);
  });
  let loginNew: () => Promise<{ id: string; cookie: string }>;

  async function post(publish: boolean, salt = "a", userId = me.id): Promise<string> {
    const r = await publishFlow(deps, userId, { html: gameHtml({ salt }), publish });
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    return r.value.post_id;
  }
  const call = (method: string, path: string, cookie?: string) =>
    app.request(path, { method, headers: cookie ? { cookie } : {} });
  const row = async (id: string) => (await db.select().from(s.posts).where(eq(s.posts.id, id)))[0];
  const setTrust = (n: number) =>
    db.update(s.users).set({ trustScore: n }).where(eq(s.users.id, me.id));
  async function expectError(res: Response, status: number, error: string) {
    expect(res.status).toBe(status);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ error });
  }
  /** 公開してから非公開にした投稿 */
  async function unpublished(salt = "a"): Promise<string> {
    const id = await post(true, salt);
    expect((await call("POST", `/api/posts/${id}/unpublish`, me.cookie)).status).toBe(200);
    return id;
  }

  // ---- GET /api/me/games ---------------------------------------------------------

  describe("R-mc.A13-1 GET /api/me/games", () => {
    it("未ログインは 401 unauthorized", async () => {
      await expectError(await call("GET", "/api/me/games"), 401, "unauthorized");
    });

    it("list_my_games と同じ項目に thumb を足して返す。no-store。他人の投稿は混ざらない", async () => {
      const draft = await post(false, "a");
      const pub = await post(true, "b");
      await post(true, "c", other.id);
      await db
        .update(s.posts)
        .set({ thumbKey: `thumbs/${pub}.webp` })
        .where(eq(s.posts.id, pub));

      const res = await call("GET", "/api/me/games", me.cookie);
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("no-store");
      const body = (await res.json()) as { games: Record<string, unknown>[] };

      const tool = await listMyGames(deps, me.id);
      if (!tool.ok) throw new Error("unreachable");
      const thumb: Record<string, boolean> = { [draft]: false, [pub]: true };
      expect(body.games).toEqual(tool.value.games.map((g) => ({ ...g, thumb: thumb[g.post_id] })));
      expect(body.games.map((g) => g.post_id).sort()).toEqual([draft, pub].sort());
      // ツールの戻り値には thumb を足さない（mc#A.3 のまま）
      expect(tool.value.games.every((g) => !("thumb" in g))).toBe(true);
    });

    it("thumb は本物のキーのときだけ true（NULL と、画像待ちの目印 manual は false）", async () => {
      const id = await post(true);
      await db.update(s.posts).set({ thumbKey: "manual" }).where(eq(s.posts.id, id));
      const body = (await (await call("GET", "/api/me/games", me.cookie)).json()) as {
        games: { thumb: boolean }[];
      };
      expect(body.games[0]?.thumb).toBe(false);
    });

    it("投稿が無ければ空。最初のリクエストで users 行ができる（mc#A.5）", async () => {
      const fresh = await loginNew();
      const res = await call("GET", "/api/me/games", fresh.cookie);
      expect(await res.json()).toEqual({ games: [] });
      expect(await db.select().from(s.users).where(eq(s.users.id, fresh.id))).toHaveLength(1);
    });

    it("banned の利用者は 403 banned", async () => {
      await db.update(s.users).set({ status: "banned" }).where(eq(s.users.id, me.id));
      await expectError(await call("GET", "/api/me/games", me.cookie), 403, "banned");
    });
  });

  // ---- POST /api/posts/{id}/unpublish --------------------------------------------

  describe("R-mc.A13-2 POST /api/posts/{id}/unpublish", () => {
    it("unpublish_game と同じ: public → unpublished。{post_id, status} を返し、KV は no", async () => {
      const id = await post(true);
      const res = await call("POST", `/api/posts/${id}/unpublish`, me.cookie);
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(await res.json()).toEqual({ post_id: id, status: "unpublished" });
      expect((await row(id))?.baseStatus).toBe("unpublished");
      expect(kv.get(id)?.status).toBe("no");
    });

    it("未ログインは 401、他人の投稿と無い ID は 404 not_found。何も変えない", async () => {
      const id = await post(true);
      await expectError(await call("POST", `/api/posts/${id}/unpublish`), 401, "unauthorized");
      await expectError(
        await call("POST", `/api/posts/${id}/unpublish`, other.cookie),
        404,
        "not_found",
      );
      await expectError(
        await call("POST", "/api/posts/01M782MV00TMYMTHTGG5C6KS3T/unpublish", me.cookie),
        404,
        "not_found",
      );
      expect((await row(id))?.baseStatus).toBe("public");
    });

    it("KV に書けなければ 503 storage_failed。呼び直すと通る", async () => {
      const id = await post(true);
      kvFails = true;
      await expectError(
        await call("POST", `/api/posts/${id}/unpublish`, me.cookie),
        503,
        "storage_failed",
      );
      kvFails = false;
      expect((await call("POST", `/api/posts/${id}/unpublish`, me.cookie)).status).toBe(200);
      expect(kv.get(id)?.status).toBe("no");
    });
  });

  // ---- POST /api/posts/{id}/republish --------------------------------------------

  describe("R-mc.A13-2 POST /api/posts/{id}/republish（mo#A.2 の再公開）", () => {
    it("trust_score ≥ 30 は public に戻る。{post_id, status}。KV は ok。公開時刻と内容は変わらない", async () => {
      const id = await unpublished();
      const before = await row(id);
      const res = await call("POST", `/api/posts/${id}/republish`, me.cookie);
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(await res.json()).toEqual({ post_id: id, status: "public" });
      const after = await row(id);
      expect(after?.baseStatus).toBe("public");
      expect(after?.publishedAt).toEqual(before?.publishedAt);
      expect(after?.updatedAt).toEqual(before?.updatedAt);
      expect(after?.gameHash).toBe(before?.gameHash);
      expect(kv.get(id)).toEqual({ hash: before?.gameHash, status: "ok" });
    });

    it("trust_score < 30 は limited（再公開時点の値で分ける）", async () => {
      const id = await unpublished();
      await setTrust(10);
      const res = await call("POST", `/api/posts/${id}/republish`, me.cookie);
      expect(await res.json()).toEqual({ post_id: id, status: "limited" });
    });

    it("校正済みで、制限も upheld の通報も無ければ、trust_score によらず public", async () => {
      const id = await unpublished();
      await db.update(s.posts).set({ calibration: "calibrated" }).where(eq(s.posts.id, id));
      await setTrust(10);
      const res = await call("POST", `/api/posts/${id}/republish`, me.cookie);
      expect(await res.json()).toEqual({ post_id: id, status: "public" });
    });

    it("校正済みでも upheld の通報があれば、trust_score で分ける", async () => {
      const id = await unpublished();
      await db.update(s.posts).set({ calibration: "calibrated" }).where(eq(s.posts.id, id));
      await db.insert(s.actors).values({ id: "A9", deviceId: "d9" });
      await db
        .insert(s.reports)
        .values({ postId: id, actorId: "A9", category: "broken", weight: 0, resolution: "upheld" });
      await setTrust(10);
      const res = await call("POST", `/api/posts/${id}/republish`, me.cookie);
      expect(await res.json()).toEqual({ post_id: id, status: "limited" });
    });

    it("制限中の投稿は、再公開しても restricted のまま（M4）。KV は no のまま", async () => {
      const id = await unpublished();
      await db.update(s.posts).set({ indivRestricted: true }).where(eq(s.posts.id, id));
      const res = await call("POST", `/api/posts/${id}/republish`, me.cookie);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ post_id: id, status: "restricted" });
      expect((await row(id))?.baseStatus).toBe("public");
      expect(kv.get(id)?.status).toBe("no");
    });

    it("unpublished 以外（draft、public）は 409 invalid_state。何も変えない", async () => {
      const draft = await post(false, "a");
      const pub = await post(true, "b");
      for (const id of [draft, pub]) {
        await expectError(
          await call("POST", `/api/posts/${id}/republish`, me.cookie),
          409,
          "invalid_state",
        );
      }
      expect((await row(draft))?.baseStatus).toBe("draft");
      expect((await row(pub))?.baseStatus).toBe("public");
    });

    it("未ログインは 401、他人の投稿と無い ID は 404 not_found", async () => {
      const id = await unpublished();
      await expectError(await call("POST", `/api/posts/${id}/republish`), 401, "unauthorized");
      await expectError(
        await call("POST", `/api/posts/${id}/republish`, other.cookie),
        404,
        "not_found",
      );
      await expectError(
        await call("POST", "/api/posts/01M782MV00TMYMTHTGG5C6KS3T/republish", me.cookie),
        404,
        "not_found",
      );
      expect((await row(id))?.baseStatus).toBe("unpublished");
    });

    it("KV に書けなければ 503 storage_failed で、unpublished に戻す。呼び直すと通る", async () => {
      const id = await unpublished();
      kvFails = true;
      await expectError(
        await call("POST", `/api/posts/${id}/republish`, me.cookie),
        503,
        "storage_failed",
      );
      expect((await row(id))?.baseStatus).toBe("unpublished");
      kvFails = false;
      const res = await call("POST", `/api/posts/${id}/republish`, me.cookie);
      expect(await res.json()).toEqual({ post_id: id, status: "public" });
      expect(kv.get(id)?.status).toBe("ok");
    });
  });

  // ---- DELETE /api/posts/{id} ------------------------------------------------------

  describe("R-mc.A13-2 DELETE /api/posts/{id}（mo#A.2 の draft の削除）", () => {
    it("draft を消す。204。KV は no。ゲームの行（内容）は残す", async () => {
      const id = await post(false);
      const hash = (await row(id))?.gameHash;
      const res = await call("DELETE", `/api/posts/${id}`, me.cookie);
      expect(res.status).toBe(204);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(await res.text()).toBe("");
      expect(await row(id)).toBeUndefined();
      expect(kv.get(id)).toEqual({ hash, status: "no" });
      expect(await db.select().from(s.games)).toHaveLength(1);
    });

    it("試遊の記録はカスケードで消え、入力ログを R2 から消す", async () => {
      const id = await post(false);
      await db.insert(s.actors).values({ id: "A1", deviceId: "d1", userId: me.id });
      const played = await recordAuthorPlay(
        { db, now: () => NOW, replays: { putReplay: async (k) => void replayPuts.push(k) } },
        {
          userId: me.id,
          postId: id,
          actor: { id: "A1", userId: me.id },
          deviceKind: "other",
          body: { ...PLAY, game_hash: (await row(id))?.gameHash },
        },
      );
      expect(played).toMatchObject({ ok: true });
      expect(replayPuts).toHaveLength(1);

      expect((await call("DELETE", `/api/posts/${id}`, me.cookie)).status).toBe(204);
      expect(replayDeletes).toEqual(replayPuts);
      expect(await db.select().from(s.sessions)).toHaveLength(0);
    });

    it("入力ログを消せなければ 503 storage_failed で、下書きは残る", async () => {
      const id = await post(false);
      await db.insert(s.actors).values({ id: "A1", deviceId: "d1", userId: me.id });
      await recordAuthorPlay(
        { db, now: () => NOW, replays: { putReplay: async () => {} } },
        {
          userId: me.id,
          postId: id,
          actor: { id: "A1", userId: me.id },
          deviceKind: "other",
          body: { ...PLAY, game_hash: (await row(id))?.gameHash },
        },
      );
      replayDeleteFails = true;
      await expectError(await call("DELETE", `/api/posts/${id}`, me.cookie), 503, "storage_failed");
      expect(await row(id)).toBeDefined();
    });

    it("KV に書けなければ 503 storage_failed で、下書きは残る（配信を止めてから消す）。呼び直すと通る", async () => {
      // 先に出ていた試遊トークンは 10 分使える。KV が draft のまま行だけ消すと、その間は配信が続く
      const id = await post(false);
      kvFails = true;
      await expectError(await call("DELETE", `/api/posts/${id}`, me.cookie), 503, "storage_failed");
      expect(await row(id)).toBeDefined();
      kvFails = false;
      expect((await call("DELETE", `/api/posts/${id}`, me.cookie)).status).toBe(204);
      expect(await row(id)).toBeUndefined();
      expect(kv.get(id)?.status).toBe("no");
    });

    it("draft 以外（public、unpublished）は 409 invalid_state。消さない", async () => {
      const pub = await post(true, "a");
      const unpub = await unpublished("b");
      for (const id of [pub, unpub]) {
        await expectError(
          await call("DELETE", `/api/posts/${id}`, me.cookie),
          409,
          "invalid_state",
        );
        expect(await row(id)).toBeDefined();
      }
    });

    it("未ログインは 401、他人の投稿と無い ID は 404 not_found。消さない", async () => {
      const id = await post(false);
      await expectError(await call("DELETE", `/api/posts/${id}`), 401, "unauthorized");
      await expectError(await call("DELETE", `/api/posts/${id}`, other.cookie), 404, "not_found");
      await expectError(
        await call("DELETE", "/api/posts/01M782MV00TMYMTHTGG5C6KS3T", me.cookie),
        404,
        "not_found",
      );
      expect(await row(id)).toBeDefined();
    });
  });
});
