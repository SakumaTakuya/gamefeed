/**
 * デイリーのラン（`POST /api/runs` の `mode: daily`）と今日のお題（`GET /api/themes/today`）の integration テスト。
 * run#A.2 / A.3 / A.6、sc#A.6 / A.9、dm#A.5 I16。R-run.A2-1〜4、R-run.A3-6（#223、#377、#379、#381、#385）。
 * Postgres は本物。時計はテストが進める。日次ジョブのテストは daily.spec.ts。
 */
import { deviation } from "@gamefeed/domain";
import { eq, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import * as s from "../../src/db/schema.ts";
import {
  DIST,
  device,
  expectError,
  guest,
  headers,
  type Plan,
  type Req,
  useRunHarness,
} from "../helpers/run-harness.ts";

const url = process.env.DATABASE_URL;
if (!url) console.warn("DATABASE_URL が未設定なのでデイリーの integration テストを skip します");
const dbSuite = url ? describe : describe.skip;

const DAY = 24 * 60 * 60 * 1000;
type Daily = { theme: { slug: string; title: string }; date: string; recorded: boolean };
type DailyPlan = Plan & Daily;

dbSuite("デイリー（run#A.2、A.3）", () => {
  const h = useRunHarness(url as string);

  /** お題を 1 つ置く。posts は position の順 */
  async function seedTheme(
    slug: string,
    posts: string[],
    o: { status?: "draft" | "open" | "closed"; createdAt?: number; id?: string } = {},
  ): Promise<void> {
    const id = o.id ?? `theme-${slug}`;
    await h.db.insert(s.themes).values({
      id,
      slug,
      title: `お題 ${slug}`,
      status: o.status ?? "open",
      createdAt: new Date(o.createdAt ?? h.nowMs),
    });
    if (posts.length === 0) return;
    await h.db
      .insert(s.themePosts)
      .values(posts.map((postId, position) => ({ themeId: id, position, postId })));
  }
  /** 校正済みの 10 本。position の順が id の順とも公開の順とも違うように並べる */
  const ORDER = ["c3", "c7", "c0", "c9", "c1", "c5", "c8", "c2", "c6", "c4"];
  async function seedDaily(): Promise<void> {
    await h.seedCalibrated(10);
    await seedTheme("x", ORDER);
  }
  const restrict = (id: string) =>
    h.db.update(s.posts).set({ indivRestricted: true }).where(eq(s.posts.id, id));
  const post = (o: Req = {}, theme: unknown = "x") => h.postRun(o, { mode: "daily", theme });
  async function create(o: Req = {}, theme = "x"): Promise<DailyPlan> {
    const res = await post(o, theme);
    const body = (await res.json()) as DailyPlan;
    expect(res.status, JSON.stringify(body)).toBe(201);
    return body;
  }
  const recordedIds = async () =>
    (await h.db.select({ id: s.runs.id }).from(s.runs).where(eq(s.runs.recorded, true))).map(
      (r) => r.id,
    );
  const runCount = async () =>
    (await h.db.execute<{ n: number }>(sql`select count(*)::int as n from runs`))[0]?.n;

  describe("ランの作成", () => {
    it("R-run.A2-2 お題の 10 本が position の順に並ぶ。miss_below はどれも null。runs の行と一致する", async () => {
      await seedDaily();
      const run = await create();
      expect(run.deck.map((d) => d.post_id)).toEqual(ORDER);
      expect(run.deck.every((d) => d.miss_below === null && !d.is_new)).toBe(true);
      expect(run.recorded).toBe(true);
      expect(await h.runRow(run.run_id)).toMatchObject({
        mode: "daily",
        themeId: "theme-x",
        date: "2026-11-19",
        deck: ORDER,
        newIndexes: [],
        seed: run.seed,
        lives: 0,
        fromRun: null,
        recorded: true,
      });
    });

    it("R-run.A2-2 日付が違っても、ほかの主体でも、同じ順", async () => {
      await seedDaily();
      const first = await create();
      h.nowMs += 3 * DAY;
      const later = await create({ device: device(1) });
      expect(later.deck).toEqual(first.deck);
      expect(later.seed).not.toBe(first.seed);
    });

    it("R-run.A2-2 出せなくなった投稿は落とし、残りの順を保つ。1 本を制限すると 9 本", async () => {
      await seedDaily();
      await restrict("c9");
      expect((await create()).deck.map((d) => d.post_id)).toEqual(ORDER.filter((x) => x !== "c9"));
    });

    it("R-run.A2-2 未校正の位置はすべて is_new（2 本でも）。miss_below は null のまま", async () => {
      await h.seedCalibrated(3);
      await h.seedPost({ id: "u0", calibration: "uncalibrated" });
      await h.seedPost({ id: "u1", calibration: "uncalibrated" });
      await seedTheme("x", ["c1", "u0", "c0", "u1", "c2"]);
      const run = await create();
      expect(run.deck.map((d) => d.is_new)).toEqual([false, true, false, true, false]);
      expect(run.deck.every((d) => d.miss_below === null)).toBe(true);
      expect((await h.runRow(run.run_id))?.newIndexes).toEqual([1, 3]);
    });

    it("R-run.A2-2 直近に引いたゲームも除かない。お題どおりに並ぶ", async () => {
      await seedDaily();
      await h.createRun();
      expect((await create()).deck.map((d) => d.post_id)).toEqual(ORDER);
    });
  });

  describe("日付と記録（I16）", () => {
    it("R-run.A2-2 同じ日の 2 回目は recorded: false。JST の 0 時をまたぐと日付が変わり true に戻る", async () => {
      await seedDaily();
      h.nowMs = Date.parse("2026-11-19T23:59:40+09:00");
      const first = await create();
      await h.settle(first.run_id, 0, guest());
      h.nowMs = Date.parse("2026-11-19T23:59:59+09:00");
      const second = await create();
      h.nowMs += 1000;
      const next = await create();
      expect([first, second, next].map((r) => r.recorded)).toEqual([true, false, true]);
      const dates = await Promise.all(
        [first, second, next].map(async (r) => (await h.runRow(r.run_id))?.date),
      );
      expect(dates).toEqual(["2026-11-19", "2026-11-19", "2026-11-20"]);
    });

    it("R-run.A2-2 記録は主体ごと・お題ごと", async () => {
      await seedDaily();
      await seedTheme("y", ["c0", "c1"]);
      expect((await create()).recorded).toBe(true);
      expect((await create({ device: device(1) })).recorded).toBe(true);
      expect((await create({}, "y")).recorded).toBe(true);
    });

    it("R-run.A2-2 同時に 3 本作っても、記録になるのは 1 本だけ", async () => {
      await seedDaily();
      // 主体の行は先に作っておく（競わせたいのは初回の判定）
      await h.createRun();
      await Promise.all([create(), create(), create()]);
      expect(await recordedIds()).toHaveLength(1);
    });

    describe("手番が 1 つも無いラン（デイリーの初回。#381）", () => {
      it("R-run.A2-4 開いただけのランは初回に数えない。次に作るランが記録になり、前のランは練習になる", async () => {
        await seedDaily();
        const opened: string[] = [];
        for (let i = 0; i < 3; i++) {
          const run = await create();
          expect(run.recorded).toBe(true);
          opened.push(run.run_id);
          expect(await recordedIds()).toEqual([run.run_id]);
        }
        // 3 本目を遊ぶと初回が決まり、以後は練習
        const last = opened[2] as string;
        await h.settle(last, 0, guest());
        expect((await create()).recorded).toBe(false);
        expect(await recordedIds()).toEqual([last]);
      });

      it("R-run.A2-4 1 手番も遊ばずに閉じたランでも同じ", async () => {
        await seedDaily();
        const closed = await create();
        await h.finish(closed.run_id);
        expect(await h.runRow(closed.run_id)).toMatchObject({ settled: 0, recorded: true });
        const next = await create();
        expect(next.recorded).toBe(true);
        expect(await recordedIds()).toEqual([next.run_id]);
      });

      it("R-run.A2-4 読み込みの skip も 1 手番に数える", async () => {
        await seedDaily();
        const first = await create();
        await h.settle(first.run_id, 0, { via: "noload" });
        expect((await create()).recorded).toBe(false);
        expect(await recordedIds()).toEqual([first.run_id]);
      });

      it("R-run.A2-4 前のランを後から遊んでも、記録は新しいランのまま（2 つのタブ）", async () => {
        await seedDaily();
        const tabA = await create();
        const tabB = await create();
        await h.settle(tabA.run_id, 0, guest());
        await h.finish(tabA.run_id);
        expect(await recordedIds()).toEqual([tabB.run_id]);
      });

      it("R-run.A2-4 別の主体・お題・日付のランには触らない", async () => {
        await seedDaily();
        await seedTheme("y", ["c0", "c1"]);
        const others = [await create({ device: device(1) }), await create({}, "y"), await create()];
        h.nowMs += DAY;
        const today = await create();
        expect((await recordedIds()).sort()).toEqual(
          [...others, today].map((r) => r.run_id).sort(),
        );
      });
    });

    it("R-run.A2-1 同じ日に 2 回遊んで閉じると、どちらも成績表が出て、記録は初回の 1 つ", async () => {
      await seedDaily();
      const ids: string[] = [];
      for (const score of [55, 95]) {
        const run = await create();
        await h.settle(run.run_id, 0, guest({ score }));
        const report = await h.finish(run.run_id);
        expect(report).toMatchObject({ mode: "daily", reached: 1 });
        expect(report.avg_deviation).toBe(deviation(score, DIST));
        ids.push(run.run_id);
        // 2 回目の偏差値が 1 回目の結果に動かされないよう、分布を戻す
        for (const id of ORDER) await h.setDist(DIST, id);
      }
      const recorded = await h.db.select().from(s.runs).where(eq(s.runs.recorded, true));
      expect(recorded.map((r) => r.id)).toEqual([ids[0]]);
      expect(recorded[0]?.avgDeviation).toBe(deviation(55, DIST).toFixed(1));
    });

    it("R-run.A2-1 通信エラーで終わったランは初回にしない（run#A.6）。同じ日の次のランが記録になる", async () => {
      await seedDaily();
      const lost = await create();
      expect(lost.recorded).toBe(true);
      for (const t of [0, 1, 2]) await h.settle(lost.run_id, t, { via: "noload" });
      expect(await h.runRow(lost.run_id)).toMatchObject({ ended: "error", recorded: false });
      const next = await create();
      expect(next.recorded).toBe(true);
      await h.settle(next.run_id, 0, guest());
      expect((await create()).recorded).toBe(false);
    });
  });

  it("R-run.A2-2 10 本を遊び切ると limit で閉じ、等速・残機なしで、記号列が出る", async () => {
    await seedDaily();
    const run = await create();
    // 0 点でもミスにならず、3 回続いても終わらない
    const scores = [0, 0, 0, 0, 55, 999, 55, 55, 55];
    for (const [t, score] of scores.entries()) {
      expect((await h.settle(run.run_id, t, guest({ score }))).miss).toBe(false);
    }
    await h.settle(run.run_id, 9, { via: "timeout" });
    const report = await h.finish(run.run_id);
    expect(report).toMatchObject({ mode: "daily", ended: "limit", reached: 10 });
    expect(report.turns.every((t) => t.speed === 1)).toBe(true);
    expect([...(report.symbols ?? "")]).toHaveLength(10);
    expect(report.symbols?.endsWith("—")).toBe(true);
  });

  describe("応答のお題・日付・記録（run#A.3。#385）", () => {
    const x = { theme: { slug: "x", title: "お題 x" }, date: "2026-11-19" };

    it("R-run.A3-6 作成・finish・本人の GET は、お題と日付と recorded を返す", async () => {
      await seedDaily();
      const run = await create();
      expect(run).toMatchObject({ ...x, recorded: true });
      await h.settle(run.run_id, 0, guest());
      const report = await h.finish(run.run_id);
      expect(report).toMatchObject({ ...x, recorded: true, mode: "daily", reached: 1 });
      expect(await (await h.getRun(run.run_id)).json()).toEqual(report);

      const again = await create();
      expect(again).toMatchObject({ ...x, recorded: false });
      expect(await h.finish(again.run_id)).toMatchObject({ ...x, recorded: false });
    });

    it("R-run.A3-6 記録が後のランに移ったら、閉じた後でも finish と GET の recorded は今の値（false）", async () => {
      await seedDaily();
      const tabA = await create();
      expect(await h.finish(tabA.run_id)).toMatchObject({ recorded: true, reached: 0 });
      await create();
      expect(await h.finish(tabA.run_id)).toMatchObject({ recorded: false });
      expect(await (await h.getRun(tabA.run_id)).json()).toMatchObject({ recorded: false });
    });

    it("R-run.A3-6 ほかの主体の GET は要約とお題・日付だけ。記録かどうかも手番も返さない", async () => {
      await seedDaily();
      const run = await create();
      await h.settle(run.run_id, 0, guest());
      const { avg_deviation } = await h.finish(run.run_id);
      const other = await h.getRun(run.run_id, { device: device(1) });
      expect(await other.json()).toEqual({
        run_id: run.run_id,
        mode: "daily",
        reached: 1,
        avg_deviation,
        ...x,
      });
    });

    it("R-run.A3-6 日付はランを作った日。翌日に閉じて読んでも変わらない", async () => {
      await seedDaily();
      h.nowMs = Date.parse("2026-11-19T23:59:50+09:00");
      const run = await create();
      h.nowMs += 60_000;
      expect(await h.finish(run.run_id)).toMatchObject({ date: "2026-11-19" });
    });

    it("R-run.A3-6 エンドレスの応答には足さない", async () => {
      await h.seedCalibrated(4);
      const run = await h.createRun();
      await h.settle(run.run_id, 0, guest());
      const report = await h.finish(run.run_id);
      const brief = await (await h.getRun(run.run_id, { device: device(1) })).json();
      for (const body of [run, report, brief]) {
        for (const key of ["theme", "date", "recorded"]) expect(body).not.toHaveProperty(key);
      }
    });
  });

  describe("エラー", () => {
    it("R-run.A2-2 無いお題は 404 theme_not_found", async () => {
      await expectError(await post({}, "nope"), 404, { error: "theme_not_found" });
      expect(await runCount()).toBe(0);
    });

    it("R-run.A2-2 open でないお題（draft / closed）は 409 theme_closed", async () => {
      await h.seedCalibrated(2);
      await seedTheme("d", ["c0"], { status: "draft" });
      await seedTheme("c", ["c1"], { status: "closed" });
      for (const slug of ["d", "c"]) {
        await expectError(await post({}, slug), 409, { error: "theme_closed" });
      }
      expect(await runCount()).toBe(0);
    });

    it("R-run.A2-2 お題の投稿が全部出せなければ 409 no_games", async () => {
      await h.seedCalibrated(2);
      await seedTheme("x", ["c0", "c1"]);
      await restrict("c0");
      await restrict("c1");
      await expectError(await post(), 409, { error: "no_games" });
      expect(await runCount()).toBe(0);
    });

    it("R-run.A2-2 theme が無い・文字列でない・空・長すぎる、from_run と併用は 400 invalid_request", async () => {
      await seedDaily();
      const run = await h.createRun();
      for (const body of [
        { mode: "daily" },
        { mode: "daily", theme: null },
        { mode: "daily", theme: 5 },
        { mode: "daily", theme: "" },
        { mode: "daily", theme: "a".repeat(65) },
        { mode: "daily", theme: "x", from_run: run.run_id },
      ]) {
        await expectError(await h.postRun({}, body), 400, { error: "invalid_request" });
      }
      // null は「指定なし」（run#A.3）
      expect((await h.postRun({}, { mode: "daily", theme: "x", from_run: null })).status).toBe(201);
    });
  });

  describe("GET /api/themes/today（今日のお題）", () => {
    const today = (o: Req = { device: null }) =>
      h.app.request("/api/themes/today", { headers: headers(o) });
    async function read(): Promise<{ date: string; slug: string | null; games: number | null }> {
      const res = await today();
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        date: string;
        theme: { slug: string; title: string; games: number } | null;
      };
      return {
        date: body.date,
        slug: body.theme?.slug ?? null,
        games: body.theme?.games ?? null,
      };
    }

    it("R-run.A2-3 匿名で X-Device-Id なしに読め、日付・slug・題・本数だけを返す。60 秒キャッシュできる", async () => {
      await seedDaily();
      const res = await today();
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        date: "2026-11-19",
        theme: { slug: "x", title: "お題 x", games: 10 },
      });
      expect(res.headers.get("cache-control")).toBe("public, max-age=60");
      expect(await h.db.select().from(s.actors)).toEqual([]);
    });

    it("R-run.A2-3 open のお題を作成の古い順に日替わりで回し、3 つなら 4 日目に戻る。draft / closed は回さない", async () => {
      await h.seedCalibrated(3);
      const old = h.nowMs - 30 * DAY;
      // 入れる順と作成の順を変える。b と c は同時刻で、id の順
      await seedTheme("c", ["c2"], { createdAt: old + DAY, id: "t-3" });
      await seedTheme("draft", ["c0"], { status: "draft", createdAt: old - DAY });
      await seedTheme("a", ["c0"], { createdAt: old, id: "t-9" });
      await seedTheme("closed", ["c1"], { status: "closed", createdAt: old + 1 });
      await seedTheme("b", ["c1"], { createdAt: old + DAY, id: "t-2" });
      h.nowMs = Date.parse("2026-12-22T23:59:59.999+09:00");
      const seen = [await read()];
      h.nowMs += 1;
      seen.push(await read());
      for (let i = 0; i < 2; i++) {
        h.nowMs += DAY;
        seen.push(await read());
      }
      // 2026-12-22 は 20809 日目で、3 つなら 1 番目（0 始まり）
      expect(seen.map((x) => [x.date, x.slug])).toEqual([
        ["2026-12-22", "b"],
        ["2026-12-23", "c"],
        ["2026-12-24", "a"],
        ["2026-12-25", "b"],
      ]);
    });

    it("R-run.A2-3 games は今ランに出せる本数。1 本を制限すると 9、全部出せなければ theme は null", async () => {
      await seedDaily();
      await restrict("c9");
      expect(await read()).toMatchObject({ slug: "x", games: 9 });
      for (const id of ORDER) await restrict(id);
      expect(await read()).toEqual({ date: "2026-11-19", slug: null, games: null });
    });

    it("R-run.A2-3 open のお題が無ければ theme は null（200）", async () => {
      expect(await read()).toEqual({ date: "2026-11-19", slug: null, games: null });
    });

    it("R-run.A2-3 今日でないお題も open なら遊べ、初回は記録になる", async () => {
      await h.seedCalibrated(2);
      await seedTheme("a", ["c0"], { createdAt: h.nowMs - 2 });
      await seedTheme("b", ["c1"], { createdAt: h.nowMs - 1 });
      const { slug } = await read();
      expect((await create({}, slug === "a" ? "b" : "a")).recorded).toBe(true);
    });
  });
});
