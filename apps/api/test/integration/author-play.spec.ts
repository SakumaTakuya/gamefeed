/**
 * `PUT /api/posts/{id}/author-play`（scoring.md A.12）の integration テスト。R-sc.A12-1。
 * 試遊ページの遊んだ結果を保存し、等速で 1 点以上なら投稿の「作者の点」を置き換える。
 * 土台はランの API と同じ（Postgres と Better Auth は本物、時計はテストが進める、R2 は Map）。
 */
import { gunzipSync } from "node:zlib";
import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import * as s from "../../src/db/schema.ts";
import {
  DURATION_FRAMES,
  device,
  expectError,
  headers,
  useRunHarness,
} from "../helpers/run-harness.ts";

const url = process.env.DATABASE_URL;
if (!url)
  console.warn("DATABASE_URL が未設定なので author-play の integration テストを skip します");
const dbSuite = url ? describe : describe.skip;

const POST = "post-1";
const HASH = "h-1";

dbSuite("PUT /api/posts/{id}/author-play（sc#A.12）", () => {
  const h = useRunHarness(url as string);
  let me: { id: string; cookie: string };
  let other: { id: string; cookie: string };

  beforeEach(async () => {
    me = await h.login("me@example.test");
    other = await h.login("other@example.test");
  });

  /** 通る本文。等速で 300 フレームを遊び切って 12 点 */
  const played = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
    game_hash: HASH,
    speed: 1,
    seed: 2891734521,
    score: 12,
    frames: DURATION_FRAMES,
    inputs: [
      [30, "tap", 0.5, 0.5],
      [120, "tap", 0.25, 0.75],
    ],
    ...over,
  });
  const put = (body: unknown, o: { cookie?: string; device?: string | null; id?: string } = {}) =>
    h.app.request(`/api/posts/${o.id ?? POST}/author-play`, {
      method: "PUT",
      headers: headers({
        ...(o.device === undefined ? {} : { device: o.device }),
        cookie: o.cookie ?? me.cookie,
      }),
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
  /** 1 秒後に送り、200 で受理されたことを確かめる（行の id が時刻の順に並ぶ） */
  async function ok(body: unknown, o: { id?: string } = {}): Promise<number | null> {
    h.nowMs += 1000;
    const res = await put(body, o);
    const json = (await res.json()) as { author_score: number | null };
    expect(res.status, JSON.stringify(json)).toBe(200);
    expect(Object.keys(json)).toEqual(["author_score"]);
    return json.author_score;
  }
  /** 作者が me の投稿を置く。既定は下書き */
  async function seed(
    status: "draft" | "limited" | "public" | "unpublished" = "draft",
    id = POST,
  ): Promise<void> {
    await h.db.insert(s.posts).values({
      id,
      userId: me.id,
      gameHash: HASH,
      title: id,
      prompt: "",
      treeId: id,
      depth: 0,
    });
    if (status === "draft") return;
    const first = status === "unpublished" ? "public" : status;
    await h.db.execute(
      sql`update posts set base_status = ${first}::base_status, published_at = now() where id = ${id}`,
    );
    if (status === "unpublished") {
      await h.db.execute(sql`update posts set base_status = 'unpublished' where id = ${id}`);
    }
  }
  const trials = (id = POST) =>
    h.db.select().from(s.sessions).where(eq(s.sessions.postId, id)).orderBy(s.sessions.id);
  const authorScore = async (id = POST) => (await h.postOf(id))?.authorScore ?? null;

  describe("誰の、どの投稿か", () => {
    it("未ログインは 401。X-Device-Id が無ければ 400", async () => {
      await seed();
      const res = await h.app.request(`/api/posts/${POST}/author-play`, {
        method: "PUT",
        headers: headers(),
        body: JSON.stringify(played()),
      });
      await expectError(res, 401, { error: "unauthorized" });
      await expectError(await put(played(), { device: null }), 400, { error: "invalid_device" });
      expect(await trials()).toHaveLength(0);
    });

    it("他人の投稿・非公開にした投稿・無い投稿は、理由を区別せず not_found。何も保存しない", async () => {
      await seed();
      await seed("unpublished", "post-u");
      await expectError(await put(played(), { cookie: other.cookie }), 404, { error: "not_found" });
      await expectError(await put(played(), { id: "post-u" }), 404, { error: "not_found" });
      await expectError(await put(played(), { id: "nope" }), 404, { error: "not_found" });
      expect(await trials()).toHaveLength(0);
      expect(await trials("post-u")).toHaveLength(0);
      expect(await authorScore()).toBeNull();
    });
  });

  describe("作者の点", () => {
    it("R-sc.A12-1 等速の 1 点以上が作者の点になる。何度も遊べば最後の 1 回が残る", async () => {
      await seed();
      expect(await ok(played({ score: 12 }))).toBe(12);
      const first = await h.postOf();
      expect(first).toMatchObject({ authorScore: 12 });
      expect(first?.authorPlayedAt?.getTime()).toBe(h.nowMs);

      h.nowMs += 60_000;
      expect(await ok(played({ score: 7 }))).toBe(7);
      const second = await h.postOf();
      expect(second).toMatchObject({ authorScore: 7 });
      expect(second?.authorPlayedAt?.getTime()).toBe(h.nowMs);
    });

    it("R-sc.A12-1 0 点と、等速でない結果は作者の点にしない。応答は今の作者の点", async () => {
      await seed();
      // 記録が無いうちは null
      expect(await ok(played({ score: 0 }))).toBeNull();
      expect(await ok(played({ score: 99, speed: 1.5 }))).toBeNull();
      expect(await ok(played({ score: 12 }))).toBe(12);
      const at = (await h.postOf())?.authorPlayedAt?.getTime();
      h.nowMs += 60_000;
      expect(await ok(played({ score: 0 }))).toBe(12);
      expect(await ok(played({ score: 99, speed: 1.125 }))).toBe(12);
      expect(await h.postOf()).toMatchObject({ authorScore: 12 });
      expect((await h.postOf())?.authorPlayedAt?.getTime()).toBe(at);
    });

    it("ゲームオーバーで早く終わった結果（frames が短い）も作者の点になる", async () => {
      await seed();
      expect(await ok(played({ score: 3, frames: 40, inputs: [[30, "tap", 0.5, 0.5]] }))).toBe(3);
    });

    it("R-sc.A12-1 公開後の自分の投稿でも置き換えられる。game_hash は省いてよい（#254 より前の投稿に点が入る）", async () => {
      await seed("public");
      await seed("limited", "post-l");
      expect(await authorScore()).toBeNull();
      const { game_hash: _hash, ...noHash } = played({ score: 9 });
      expect(await ok(noHash)).toBe(9);
      // 公開後は内容が変わらないので、違う値が付いていても見ない
      expect(await ok(played({ score: 5, game_hash: "something-else" }))).toBe(5);
      expect(await ok(noHash, { id: "post-l" })).toBe(9);
      expect(await authorScore()).toBe(5);
    });
  });

  describe("保存（sessions の 1 行）", () => {
    it("R-sc.A12-1 速度によらず保存する。run_id は NULL、author = true、miss_below は NULL。入力ログは R2", async () => {
      await seed();
      await ok(played({ score: 12 }));
      await ok(played({ score: 0 }));
      await ok(played({ score: 30, speed: 1.25, seed: 7 }));
      const rows = await trials();
      expect(rows).toHaveLength(3);
      for (const row of rows) {
        expect(row).toMatchObject({
          postId: POST,
          gameHash: HASH,
          runId: null,
          turn: null,
          mode: "play",
          author: true,
          isNew: false,
          missBelow: null,
          state: "submitted",
          via: "guest",
          frames: DURATION_FRAMES,
          timeLimit: DURATION_FRAMES,
          deviation: null,
        });
      }
      expect(rows.map((r) => [r.score, Number(r.speed), r.seed])).toEqual([
        [12, 1, 2891734521],
        [0, 1, 2891734521],
        [30, 1.25, 7],
      ]);
      const last = rows[2];
      expect(last?.logKey).toBe(`replays/${last?.id}.json.gz`);
      const log = JSON.parse(
        gunzipSync(h.replays.get(last?.logKey ?? "") as Uint8Array).toString("utf8"),
      );
      expect(log).toEqual({ seed: 7, speed: 1.25, inputs: played().inputs });
    });

    it("R-sc.A12-1 分布にも失敗の数にも入れない。校正状態も変わらない", async () => {
      await seed("public");
      await h.setDist([5, 6, 7]);
      for (let i = 0; i < 8; i++) await ok(played({ score: 20 + i }));
      expect(await h.stats()).toEqual({ scores: [5, 6, 7], failures: 0 });
      expect(await h.postOf()).toMatchObject({ calibration: "uncalibrated" });
    });

    it("入力ログを置けなくても、作者の点は入る（log_key は NULL のまま）", async () => {
      await seed();
      h.replayFails = true;
      expect(await ok(played())).toBe(12);
      expect((await trials())[0]).toMatchObject({ logKey: null, score: 12 });
    });
  });

  describe("stale（開いたままのページで、古い内容を遊んだ結果）", () => {
    it("R-sc.A12-1 下書きで game_hash が今の内容と違えば 409。何も保存しない", async () => {
      await seed();
      await ok(played({ score: 12 }));
      // 内容を置き換える。作者の点は消える（I18 のトリガー）
      await h.db.insert(s.games).values({
        hash: "h-2",
        size: 512,
        r2Key: "games/h-2.html",
        meta: {
          title: "x",
          verb: "x",
          input: "tap",
          duration_frames: DURATION_FRAMES,
          target: 12,
          deterministic: true,
          warnings: [],
        },
      });
      await h.db.execute(sql`update posts set game_hash = 'h-2' where id = ${POST}`);
      expect(await authorScore()).toBeNull();

      await expectError(await put(played({ score: 50 })), 409, { error: "stale" });
      const { game_hash: _hash, ...noHash } = played({ score: 50 });
      await expectError(await put(noHash), 409, { error: "stale" });
      expect(await trials()).toHaveLength(1);
      expect(await authorScore()).toBeNull();

      // 読み込み直して新しい内容を遊べば入る
      expect(await ok(played({ score: 8, game_hash: "h-2" }))).toBe(8);
      expect((await trials())[1]).toMatchObject({ gameHash: "h-2", score: 8 });
    });
  });

  describe("本文の検査", () => {
    it("形が違えば 400 invalid_request", async () => {
      await seed();
      const bad: unknown[] = [
        "{not json",
        [],
        null,
        played({ seed: -1 }),
        played({ seed: 2 ** 32 }),
        played({ seed: 1.5 }),
        played({ seed: "1" }),
        played({ speed: "1" }),
        played({ game_hash: 5 }),
      ];
      for (const body of bad) {
        await expectError(await put(body), 400, { error: "invalid_request" });
      }
      expect(await trials()).toHaveLength(0);
    });

    it("R-sc.A12-1 速度が 5 値のどれでもない・結果の述語を満たさないなら 422 invalid_result。何も保存しない", async () => {
      await seed();
      const cases: [Record<string, unknown>, string][] = [
        [played({ speed: 1.3 }), "speed"],
        [played({ speed: 2 }), "speed"],
        [played({ score: -1 }), "score"],
        [played({ score: 1.5 }), "score"],
        [played({ score: 2 ** 31 }), "score"],
        [played({ frames: DURATION_FRAMES + 1 }), "frames"],
        [played({ frames: -1 }), "frames"],
        [played({ inputs: "x" }), "inputs"],
        [
          played({
            inputs: [
              [120, "tap", 0.5, 0.5],
              [30, "tap", 0.5, 0.5],
            ],
          }),
          "inputs",
        ],
      ];
      for (const [body, reason] of cases) {
        await expectError(await put(body), 422, { error: "invalid_result", reason });
      }
      expect(await trials()).toHaveLength(0);
      expect(await authorScore()).toBeNull();
    });
  });

  describe("主体", () => {
    it("端末ごとの主体に、ログイン中の user_id を結ぶ", async () => {
      await seed();
      await ok(played());
      await put(played({ score: 3 }), { device: device(2) });
      const rows = await trials();
      expect(new Set(rows.map((r) => r.actorId)).size).toBe(2);
      const actors = await h.db.select().from(s.actors);
      expect(actors.map((a) => a.userId)).toEqual([me.id, me.id]);
    });
  });
});
