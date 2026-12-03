/**
 * `GET /api/posts/{id}/play-token`（security.md A.5）の integration テスト。R-se.A5-2 の API 側。
 * Postgres と Better Auth は本物（ログインは testUtils）、R2 / KV は fake。
 */
import { createHmac } from "node:crypto";
import { testUtils } from "better-auth/plugins";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.ts";
import { createAuth } from "../../src/auth.ts";
import { createDb, type Db, migrateDb, resetDb } from "../../src/db/client.ts";
import * as s from "../../src/db/schema.ts";
import { unpublishGame } from "../../src/my-games.ts";
import { PLAY_TOKEN_TTL_SEC, signPlayToken } from "../../src/play-token.ts";
import { type PublishDeps, publishGame } from "../../src/publish.ts";
import { gameHtml } from "../helpers/game-html.ts";
import { publishFlow } from "../helpers/publish-flow.ts";

const url = process.env.DATABASE_URL;
if (!url)
  console.warn("DATABASE_URL が未設定なので play-token の integration テストを skip します");
const dbSuite = url ? describe : describe.skip;

const BASE = "https://app.example.test";
const SECRET = "games-signing-secret-for-tests-0123456789";
const NOW = new Date("2026-11-13T03:00:00Z");
const NOW_SEC = Math.floor(NOW.getTime() / 1000);
/** post_id 01M782MV00TMYMTHTGG5C6KS3T、exp 4102444800（2100-01-01）、game_hash "a" × 64、秘密 "test-signing-secret"。apps/games/test/integration/serve.spec.ts と同じ値 */
const FIXED_TOKEN =
  "MDFNNzgyTVYwMFRNWU1USFRHRzVDNktTM1QuNDEwMjQ0NDgwMC5hYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFh.LdbUUeLY5qkmz4_l04JqM8QFA1d36Haeg9SQ_s-n-Ps";

describe("試遊トークンの形（se#A.5）", () => {
  it("base64url(post_id.exp.game_hash) + . + base64url(HMAC-SHA256(secret, 同じ文字列))。Worker のテストと同じ固定値", () => {
    const hash = "a".repeat(64);
    const token = signPlayToken(
      "test-signing-secret",
      "01M782MV00TMYMTHTGG5C6KS3T",
      4102444800,
      hash,
    );
    const payload = `01M782MV00TMYMTHTGG5C6KS3T.4102444800.${hash}`;
    const expected = `${Buffer.from(payload).toString("base64url")}.${createHmac("sha256", "test-signing-secret").update(payload).digest("base64url")}`;
    expect(token).toBe(expected);
    expect(token).toBe(FIXED_TOKEN);
    expect(PLAY_TOKEN_TTL_SEC).toBe(600);
  });
});

dbSuite("GET /api/posts/{id}/play-token（se#A.5）", () => {
  let db: Db;
  let close: () => Promise<void>;
  let deps: PublishDeps;
  let app: ReturnType<typeof createApp>;
  let me: { id: string; cookie: string };
  let other: { id: string; cookie: string };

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
    deps = {
      db,
      storage: { put: async () => {} },
      kv: { put: async () => {} },
      appOrigin: BASE,
      now: () => NOW,
    };
    app = createApp({ auth, baseURL: BASE, publish: deps, gamesSigningSecret: SECRET });

    const test = ((await auth.$context) as unknown as { test: TestHelpers }).test;
    async function login(email: string) {
      const user = test.createUser({ email, name: "Taku Sakuma" });
      await test.saveUser(user);
      const { cookies } = await test.login({ userId: user.id });
      await db
        .insert(s.users)
        .values({ id: user.id, handle: email.split("@")[0] ?? "h", trustScore: 30 });
      return { id: user.id, cookie: cookies.map((c) => `${c.name}=${c.value}`).join("; ") };
    }
    me = await login("me@example.test");
    other = await login("other@example.test");
  });

  interface TestHelpers {
    createUser(u: { email: string; name: string }): { id: string };
    saveUser(u: { id: string }): Promise<unknown>;
    login(o: { userId: string }): Promise<{ cookies: { name: string; value: string }[] }>;
  }

  async function post(publish: boolean, userId = me.id, salt = "a"): Promise<string> {
    const r = await publishFlow(deps, userId, { html: gameHtml({ salt }), publish });
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    return r.value.post_id;
  }
  const get = (id: string, cookie?: string) =>
    app.request(`/api/posts/${id}/play-token`, { headers: cookie ? { cookie } : {} });

  async function expectNotFound(res: Response): Promise<void> {
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not_found" });
  }

  it("R-se.A5-2: draft の作者には、10 分後に切れるトークンを返す", async () => {
    const id = await post(false);
    const res = await get(id, me.cookie);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const exp = NOW_SEC + 600;
    const [row] = await db.select().from(s.posts).where(eq(s.posts.id, id));
    const hash = row?.gameHash ?? "";
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(await res.json()).toEqual({
      status: "draft",
      token: signPlayToken(SECRET, id, exp, hash),
      exp,
      game_hash: hash,
    });
  });

  it("R-se.A5-2: 内容を置き換えたら、トークンは新しい内容を名指しする（#254）", async () => {
    const id = await post(false);
    const before = (await (await get(id, me.cookie)).json()) as {
      token: string;
      game_hash: string;
    };
    const r = await publishGame(deps, me.id, { html: gameHtml({ salt: "b" }), post_id: id });
    expect(r.ok).toBe(true);
    const after = (await (await get(id, me.cookie)).json()) as { token: string; game_hash: string };
    expect(after.game_hash).not.toBe(before.game_hash);
    expect(after.token).toBe(signPlayToken(SECRET, id, NOW_SEC + 600, after.game_hash));
    expect(after.token).not.toBe(before.token);
  });

  it("R-se.A5-2: 他人の draft は not_found", async () => {
    const id = await post(false);
    await expectNotFound(await get(id, other.cookie));
  });

  it("R-se.A5-2: 公開済みの自分の投稿には、状態と game_hash だけを答える。トークンは出さない（#276）", async () => {
    const pub = await post(true);
    const res = await get(pub, me.cookie);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const [row] = await db.select().from(s.posts).where(eq(s.posts.id, pub));
    expect(await res.json()).toEqual({
      status: "public",
      token: null,
      exp: null,
      game_hash: row?.gameHash,
    });

    // trust_score が低い作者の公開は limited になる（mo#A.2）
    await db.update(s.users).set({ trustScore: 10 }).where(eq(s.users.id, me.id));
    const limited = await post(true, me.id, "l");
    expect(await (await get(limited, me.cookie)).json()).toMatchObject({
      status: "limited",
      token: null,
      exp: null,
    });
  });

  it("R-se.A5-2: 他人の公開済みの投稿は not_found（公開されていても、作者でなければ答えない。#276）", async () => {
    const pub = await post(true);
    await expectNotFound(await get(pub, other.cookie));
  });

  it("R-se.A5-2: 非公開・制限中・削除済みの投稿は、作者でも not_found", async () => {
    const pub = await post(true);
    const r = await unpublishGame(deps, me.id, { post_id: pub });
    expect(r.ok).toBe(true);
    await expectNotFound(await get(pub, me.cookie));

    const restricted = await post(true, me.id, "r");
    await db.update(s.posts).set({ indivRestricted: true }).where(eq(s.posts.id, restricted));
    await expectNotFound(await get(restricted, me.cookie));

    const removed = await post(true, me.id, "x");
    await db.update(s.posts).set({ baseStatus: "removed" }).where(eq(s.posts.id, removed));
    await expectNotFound(await get(removed, me.cookie));
  });

  it("存在しない ID・形式外の ID も同じ not_found", async () => {
    await post(false);
    for (const id of ["01M782MV00TMYMTHTGG5C6KS3T", "nope", "a%20b", "x".repeat(300)]) {
      await expectNotFound(await get(id, me.cookie));
    }
  });

  it("users 行がまだないログイン済みユーザーは not_found（行を作らない）", async () => {
    const id = await post(false);
    await db.execute(sql`delete from users where id = ${other.id}`);
    await expectNotFound(await get(id, other.cookie));
    expect(await db.select().from(s.users).where(eq(s.users.id, other.id))).toHaveLength(0);
  });

  it("未ログインは 401（投稿の有無にかかわらず同じ応答）", async () => {
    const id = await post(false);
    for (const target of [id, "01M782MV00TMYMTHTGG5C6KS3T"]) {
      const res = await get(target);
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: "unauthorized" });
    }
    const bad = await get(id, "better-auth.session_token=garbage");
    expect(bad.status).toBe(401);
  });

  it("GAMES_SIGNING_SECRET が無ければ 503 not_configured（変数名だけを返す）", async () => {
    const auth = createAuth({ baseURL: BASE, secret: "test-secret-".repeat(4), db });
    const bare = createApp({ auth, baseURL: BASE, publish: deps });
    const res = await bare.request(`/api/posts/${await post(false)}/play-token`, {
      headers: { cookie: me.cookie },
    });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({
      error: "not_configured",
      missing: ["GAMES_SIGNING_SECRET"],
    });
    // 公開後はトークンを出さないので、署名鍵が無くても答える（#267）。作者でなければ not_found のまま
    const pub = await post(true, me.id, "p");
    const published = await bare.request(`/api/posts/${pub}/play-token`, {
      headers: { cookie: me.cookie },
    });
    expect(published.status).toBe(200);
    expect(await published.json()).toMatchObject({ status: "public", token: null, exp: null });
    await expectNotFound(
      await bare.request(`/api/posts/${pub}/play-token`, { headers: { cookie: other.cookie } }),
    );
  });

  it("GET 以外は受けない", async () => {
    const id = await post(false);
    const res = await app.request(`/api/posts/${id}/play-token`, {
      method: "POST",
      headers: { cookie: me.cookie },
    });
    expect([404, 405]).toContain(res.status);
  });
});
