/**
 * `GET /api/runs/{id}`（閉じたランの成績表を読む）の integration テスト。
 * run#A.3、A.11（この山札の記録）、A.14（元のランの記録、自分のラン）。R-run.A3-5。
 * Postgres と Better Auth は本物。記録は `PUT /runs/{id}/turns/{t}` で本当に作る。
 */
import { describe, expect, it } from "vitest";
import * as s from "../../src/db/schema.ts";
import { device, expectError, guest, useRunHarness } from "../helpers/run-harness.ts";

const url = process.env.DATABASE_URL;
if (!url)
  console.warn("DATABASE_URL が未設定なので GET /runs/{id} の integration テストを skip します");
const dbSuite = url ? describe : describe.skip;

const OTHER = { device: device(7) };

dbSuite("GET /api/runs/{id}（run#A.3）", () => {
  const h = useRunHarness(url as string);

  /** 3 手番遊んで閉じたラン */
  async function closedRun() {
    await h.seedCalibrated(4);
    const run = await h.createRun();
    await h.settle(run.run_id, 0, guest({ score: 55 }));
    await h.settle(run.run_id, 1, guest({ score: 20 }));
    await h.settle(run.run_id, 2, { via: "timeout" });
    const report = await h.finish(run.run_id);
    return { run, report };
  }

  it("R-run.A3-5 ランを作った主体には、finish と同じ成績表を返す。何度読んでも同じ", async () => {
    const { run, report } = await closedRun();
    const res = await h.getRun(run.run_id);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual(report);
    h.nowMs += 60_000;
    expect(await (await h.getRun(run.run_id)).json()).toEqual(report);
  });

  it("R-run.A3-5 ほかの主体には、本数と総合偏差値だけを返す（手番ごとの値は返さない）", async () => {
    const { run, report } = await closedRun();
    const res = await h.getRun(run.run_id, OTHER);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.json();
    expect(body).toEqual({
      run_id: run.run_id,
      mode: "endless",
      reached: 3,
      avg_deviation: report.avg_deviation,
    });
    expect(Object.keys(body).sort()).toEqual(["avg_deviation", "mode", "reached", "run_id"]);
  });

  it("R-run.A3-5 総合偏差値が出ないランは avg_deviation: null", async () => {
    await h.seedCalibrated(4);
    const run = await h.createRun();
    await h.settle(run.run_id, 0, { via: "timeout" });
    await h.finish(run.run_id);
    expect(await (await h.getRun(run.run_id, OTHER)).json()).toEqual({
      run_id: run.run_id,
      mode: "endless",
      reached: 1,
      avg_deviation: null,
    });
  });

  it("R-run.A3-5 開いているランは、作った主体にもほかの主体にも 404 run_not_found。読んでもランは閉じない", async () => {
    await h.seedCalibrated(4);
    const run = await h.createRun();
    await h.settle(run.run_id, 0, guest({ score: 55 }));
    await expectError(await h.getRun(run.run_id), 404, { error: "run_not_found" });
    await expectError(await h.getRun(run.run_id, OTHER), 404, { error: "run_not_found" });
    expect((await h.runRow(run.run_id))?.endedAt).toBeNull();
    // 続きを遊べる
    await h.settle(run.run_id, 1, guest({ score: 55 }));
  });

  it("R-run.A3-5 通信エラーで終わったラン（成績表を出さない）は 404 run_not_found", async () => {
    await h.seedCalibrated(4);
    const run = await h.createRun();
    for (const t of [0, 1, 2]) await h.settle(run.run_id, t, { via: "noload" });
    expect((await h.finish(run.run_id)).ended).toBe("error");
    await expectError(await h.getRun(run.run_id), 404, { error: "run_not_found" });
    await expectError(await h.getRun(run.run_id, OTHER), 404, { error: "run_not_found" });
  });

  it("R-run.A3-5 無いラン、形の違う ID は 404 run_not_found（区別しない）", async () => {
    await expectError(await h.getRun("01M782MV00TMYMTHTGG5C6KS3A"), 404, {
      error: "run_not_found",
    });
    await expectError(await h.getRun("not-a-run"), 404, { error: "run_not_found" });
  });

  it("R-run.A3-5 端末の ID が無い・形が違うと 400 invalid_device", async () => {
    const { run } = await closedRun();
    await expectError(await h.getRun(run.run_id, { device: null }), 400, {
      error: "invalid_device",
    });
  });

  it("R-run.A3-5 はじめて来た主体が読んでも、ランも記録も増えない", async () => {
    const { run } = await closedRun();
    const before = (await h.db.select().from(s.runs)).length;
    await h.getRun(run.run_id, { device: device(42) });
    expect((await h.db.select().from(s.runs)).length).toBe(before);
  });
});
