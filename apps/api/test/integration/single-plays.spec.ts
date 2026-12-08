/**
 * ゲームページの結果（`POST /api/posts/{id}/plays`）の integration テスト。
 * sc#A.13、sc#A.4、dm I15。R-sc.A13-1〜3。Postgres は本物。ランの結果は API で本当に足す。
 */
import { DISTRIBUTION_WINDOW, SINGLE_DISTRIBUTION_FIRST } from "@gamefeed/domain";
import { eq, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import * as s from "../../src/db/schema.ts";
import {
  DURATION_FRAMES,
  device,
  expectError,
  guest,
  headers,
  type Req,
  useRunHarness,
} from "../helpers/run-harness.ts";

const url = process.env.DATABASE_URL;
if (!url)
  console.warn("DATABASE_URL が未設定なので single-plays の integration テストを skip します");
const dbSuite = url ? describe : describe.skip;

const POST = "01JAAAAAAAAAAAAAAAAAAAAAAA";
const ULID_NONE = "01JZZZZZZZZZZZZZZZZZZZZZZZ";
/** 既定の端末（DEVICE_A）とは別の主体 */
const DEVICE_B = device(2);

/** 通るゲームページの結果。300 フレームを遊び切った */
const play = (over: Record<string, unknown> = {}): Record<string, unknown> => {
  const { via: _via, ...rest } = guest();
  return { seed: 2891734521, ...rest, ...over };
};

dbSuite("ゲームページの結果（sc#A.13）", () => {
  const h = useRunHarness(url as string);
  const post = (body: unknown, o: Req = {}, id = POST) =>
    h.app.request(`/api/posts/${id}/plays`, {
      method: "POST",
      headers: headers(o),
      body: JSON.stringify(body),
    });
  /** 受理された結果を 1 件送り、分布に入ったかを返す */
  async function send(score: number, o: Req = {}, over: Record<string, unknown> = {}) {
    // 結果ごとに時刻を進める（窓は受理の順で数える。同じ時刻だと順が決まらない）
    h.nowMs += 1000;
    const res = await post(play({ score, ...over }), o);
    const body = (await res.json()) as { counted: boolean };
    expect(res.status, JSON.stringify(body)).toBe(200);
    return body.counted;
  }
  async function plays(id = POST): Promise<number | undefined> {
    const [row] = await h.db.select().from(s.postStats).where(eq(s.postStats.postId, id));
    return row?.plays;
  }
  const scores = async () => (await h.stats(POST))?.scores;
  const singles = () =>
    h.db.select().from(s.sessions).where(eq(s.sessions.origin, "single")).orderBy(s.sessions.id);

  describe("R-sc.A13-1 受理と保存", () => {
    it("遊んだ結果を受けて、sessions に origin = single の 1 行を入れる。応答は {counted}", async () => {
      await h.seedPost({ id: POST, calibration: "uncalibrated" });
      const res = await post(play({ score: 7 }));
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(await res.json()).toEqual({ counted: true });

      const rows = await singles();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        postId: POST,
        runId: null,
        turn: null,
        origin: "single",
        mode: "play",
        seed: 2891734521,
        speed: "1.000",
        timeLimit: DURATION_FRAMES,
        missBelow: null,
        isNew: false,
        author: false,
        state: "submitted",
        via: "guest",
        verdict: "provisional",
        score: 7,
        frames: DURATION_FRAMES,
        deviation: null,
      });
      // 入力ログは R2 に置く（再実行の対象。sc#A.3）
      expect(rows[0]?.logKey).toBe(`replays/${rows[0]?.id}.json.gz`);
      expect(await scores()).toEqual([7]);
      expect(await plays()).toBe(1);
    });

    it("見えない投稿・無い投稿・形の違う ID は、理由を区別せず not_found。何も保存しない", async () => {
      await h.seedPost({ id: POST, calibration: "uncalibrated" });
      await h.db.execute(sql`update posts set base_status = 'unpublished' where id = ${POST}`);
      for (const id of [POST, ULID_NONE, "post-1"]) {
        await expectError(await post(play(), {}, id), 404, { error: "not_found" });
      }
      expect(await singles()).toHaveLength(0);
      expect(await plays()).toBeUndefined();
    });

    it("結果の述語（sc#A.2 の 3〜5 行目）に外れたら 422 invalid_result。何も保存しない", async () => {
      await h.seedPost({ id: POST, calibration: "uncalibrated" });
      for (const [over, reason] of [
        [{ score: -1 }, "score"],
        [{ score: 1.5 }, "score"],
        [{ frames: DURATION_FRAMES + 1 }, "frames"],
        [{ inputs: "x" }, "inputs"],
      ] as const) {
        const res = await post(play(over));
        expect(res.status, JSON.stringify(over)).toBe(422);
        expect(await res.json()).toEqual({ error: "invalid_result", reason });
      }
      expect(await singles()).toHaveLength(0);
      expect(await plays()).toBeUndefined();
    });

    it("主体（X-Device-Id）が無ければ invalid_device、本文の形が違えば invalid_request", async () => {
      await h.seedPost({ id: POST, calibration: "uncalibrated" });
      await expectError(await post(play(), { device: null }), 400, { error: "invalid_device" });
      for (const body of [
        null,
        [],
        {},
        play({ seed: -1 }),
        play({ seed: 1.5 }),
        play({ seed: "1" }),
      ]) {
        await expectError(await post(body), 400, { error: "invalid_request" });
      }
      expect(await singles()).toHaveLength(0);
    });
  });

  describe("R-sc.A13-2 数え方（プレイ数には全部、分布には主体ごとに最初の 3 件）", () => {
    it("同じ主体の 1〜3 件目は分布に入り、4 件目からは入らない。プレイ数は全部数える", async () => {
      await h.seedPost({ id: POST, calibration: "uncalibrated" });
      const counted: boolean[] = [];
      for (const score of [1, 2, 3, 4, 5]) counted.push(await send(score));
      expect(SINGLE_DISTRIBUTION_FIRST).toBe(3);
      expect(counted).toEqual([true, true, true, false, false]);
      expect(await scores()).toEqual([1, 2, 3]);
      expect(await plays()).toBe(5);
      expect(await singles()).toHaveLength(5);
    });

    it("別の主体は、それぞれ最初の 3 件が入る", async () => {
      await h.seedPost({ id: POST, calibration: "uncalibrated" });
      for (const score of [1, 2, 3, 4]) await send(score);
      expect(await send(9, { device: DEVICE_B })).toBe(true);
      expect(await scores()).toEqual([1, 2, 3, 9]);
      expect(await plays()).toBe(5);
    });

    it("短縮されたセッション（frames が 9 割未満）は分布に入らないが、3 件のうちに数える", async () => {
      await h.seedPost({ id: POST, calibration: "uncalibrated" });
      const short = { frames: Math.floor(DURATION_FRAMES * 0.9) - 1 };
      expect(await send(50, {}, short)).toBe(false);
      expect(await send(2)).toBe(true);
      expect(await send(3)).toBe(true);
      // 4 件目。分布に入ったのは 2 件だけでも、古い順の 3 件目までしか入らない
      expect(await send(4)).toBe(false);
      expect(await scores()).toEqual([2, 3]);
      expect(await plays()).toBe(4);
    });

    it("同じ主体からの同時の結果でも、分布に入るのはちょうど 3 件。プレイ数は取りこぼさない", async () => {
      await h.seedPost({ id: POST, calibration: "uncalibrated" });
      const results = await Promise.all([1, 2, 3, 4, 5, 6].map((score) => send(score)));
      expect(results.filter(Boolean)).toHaveLength(3);
      expect(await scores()).toHaveLength(3);
      expect(await plays()).toBe(6);
    });

    it("ランの手番と同じ 5 件の窓で数える。後から入ったランの結果が、ゲームページの分を押し出す", async () => {
      await h.seedPost({ id: POST, calibration: "uncalibrated" });
      for (const score of [1, 2, 3]) await send(score);
      // 同じ主体がランで 5 回当たる
      const expected = [
        [1, 2, 3, 11],
        [1, 2, 3, 11, 12],
        [2, 3, 11, 12, 13],
        [3, 11, 12, 13, 14],
        [11, 12, 13, 14, 15],
      ];
      expect(DISTRIBUTION_WINDOW).toBe(5);
      for (const [i, want] of expected.entries()) {
        await h.playOnce(guest({ score: 11 + i }));
        expect(await scores(), `ラン ${i + 1} 回目`).toEqual(want);
      }
      // プレイ数は押し出されても減らない
      expect(await plays()).toBe(8);
    });

    it("ゲームページの 4 件目以降は窓を進めない（入っている結果を押し出さない）", async () => {
      await h.seedPost({ id: POST, calibration: "uncalibrated" });
      for (const score of [1, 2, 3]) await send(score);
      await h.playOnce(guest({ score: 11 }));
      await h.playOnce(guest({ score: 12 }));
      expect(await scores()).toEqual([1, 2, 3, 11, 12]);
      expect(await send(99)).toBe(false);
      expect(await scores()).toEqual([1, 2, 3, 11, 12]);
      // その後のランの結果は、今までどおり最古（ゲームページの 1 件目）を押し出す
      await h.playOnce(guest({ score: 13 }));
      expect(await scores()).toEqual([2, 3, 11, 12, 13]);
    });

    it("ゲームページの結果だけで校正に届く（5 件）。limited の投稿は public に上がる", async () => {
      await h.seedPost({ id: POST, calibration: "uncalibrated", status: "limited" });
      // 2 人: 3 件 + 2 件
      for (const score of [10, 20, 30]) await send(score);
      expect((await h.postOf(POST))?.calibration).toBe("uncalibrated");
      for (const score of [40, 50]) await send(score, { device: DEVICE_B });
      const row = await h.postOf(POST);
      expect(row?.calibration).toBe("calibrated");
      expect(row?.baseStatus).toBe("public");
      expect(await scores()).toEqual([10, 20, 30, 40, 50]);
    });
  });

  describe("R-sc.A13-3 プレイ数は分布の件数と別に持つ", () => {
    it("ランの速い周回の結果は、分布に入らずプレイ数だけ増える", async () => {
      await h.seedPost({ id: POST, calibration: "uncalibrated" });
      const run = await h.createRun();
      // 山札は 1 本。手番 0 は等速、手番 1 は 2 周目（速い）
      await h.settle(run.run_id, 0, guest({ score: 20 }));
      await h.settle(run.run_id, 1, guest({ score: 21 }));
      const rows = await h.turnRows(run.run_id);
      expect(rows.map((r) => r.origin)).toEqual(["run", "run"]);
      expect(Number(rows[1]?.speed)).toBeGreaterThan(1);
      expect(await scores()).toEqual([20]);
      expect(await plays()).toBe(2);
    });

    it("ランの満了・skip はプレイ数に数えない（遊んだ結果だけ）", async () => {
      await h.seedPost({ id: POST, calibration: "uncalibrated" });
      await h.playOnce({ via: "timeout" });
      await h.playOnce({ via: "noload" }, { device: DEVICE_B });
      expect((await plays()) ?? 0).toBe(0);
      expect((await h.stats(POST))?.failures).toBe(1);
    });
  });
});
