// `/r/<run_id>` の開き方（run#A.14。#296、#299）。元のランの記録を読むこと、自分のランなら成績表を出し直すこと。
import { describe, expect, it } from "vitest";
import type { RunPlan, RunReport } from "../src/run/api.ts";
import { readRunLookup } from "../src/run/api.ts";
import { type OpenDeps, openRun, ownRuns, recordLine, recordTag } from "../src/run/open.ts";

const RUN = "01M782MV00TMYMTHTGG5C6KS3A";
const report: RunReport = {
  run_id: RUN,
  mode: "endless",
  ended: "lives",
  reached: 23,
  avg_deviation: 52.04,
  symbols: null,
  turns: [],
};
const plan = { runId: "01M782MV00TMYMTHTGG5C6KS3B" } as RunPlan;

function memory(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    data,
  };
}
/** 呼ばれた順を記録する偽の通信 */
function deps(over: Partial<OpenDeps> & { calls?: string[] } = {}) {
  const calls = over.calls ?? [];
  const d: OpenDeps = {
    fetchRun: async () => {
      calls.push("GET");
      return { kind: "brief", reached: 23, avg: 52.04 };
    },
    createRun: async () => {
      calls.push("POST");
      return { ok: true, plan };
    },
    isOwn: () => false,
    ...over,
  };
  return { d, calls };
}

describe("R-run.A14-9 元のランの記録を読む（run#A.14、hd#A.4）", () => {
  it("`/`（fromRun なし）は記録を読まない", async () => {
    const { d, calls } = deps();
    const opened = await openRun(null, d);
    expect(opened).toMatchObject({ kind: "play", created: { ok: true } });
    expect(calls).toEqual(["POST"]);
    if (opened.kind === "play") expect(await opened.record).toBeNull();
  });

  it("ほかの人のランは、ランを作るのと並べて記録を読む。記録の応答を待たずに表紙へ進む", async () => {
    let answer: (v: Awaited<ReturnType<OpenDeps["fetchRun"]>>) => void = () => {};
    const { d, calls } = deps({
      fetchRun: () => new Promise((resolve) => (answer = resolve)),
    });
    const opened = await openRun(RUN, d);
    // GET はまだ返っていないが、ランはもう作れている
    expect(opened).toMatchObject({ kind: "play", created: { ok: true, plan } });
    expect(calls).toEqual(["POST"]);
    if (opened.kind !== "play") throw new Error("unreachable");
    answer({ kind: "brief", reached: 23, avg: 52.04 });
    expect(await opened.record).toEqual({ reached: 23, avg: 52.04 });
  });

  it("記録が読めない（開いている・通信エラーで終わった・無い・通信の失敗）ときは null。遊ぶのは止めない", async () => {
    for (const fetchRun of [
      async () => ({ kind: "none" }) as const,
      async () => {
        throw new Error("offline");
      },
    ]) {
      const opened = await openRun(RUN, deps({ fetchRun }).d);
      expect(opened.kind).toBe("play");
      if (opened.kind === "play") expect(await opened.record).toBeNull();
    }
  });

  it("表紙の箱の 2 行目と、成績表の 1 行。成績表は元のランの本数と比べる（あと k 本・並んだ・更新！）", () => {
    expect(recordTag({ reached: 23, avg: 52.04 })).toBe("23 本に挑戦");
    const record = { reached: 18, avg: 52.04 };
    expect(recordLine(record, 17)).toBe("この山札の記録 18 本まで、あと 1 本");
    expect(recordLine(record, 3)).toBe("この山札の記録 18 本まで、あと 15 本");
    expect(recordLine(record, 18)).toBe("この山札の記録 18 本に並んだ");
    expect(recordLine(record, 19)).toBe("この山札の記録 18 本を更新！");
    // 比べるのは本数だけ。総合偏差値の有無は関係しない
    expect(recordLine({ reached: 4, avg: null }, 4)).toBe("この山札の記録 4 本に並んだ");
  });
});

describe("R-run.A14-10 自分のランを開く（run#A.14）", () => {
  it("この端末が覚えている自分のランは、先に成績表を読む。届いたら、新しいランを作らずに成績表を出す", async () => {
    const { d, calls } = deps({
      isOwn: (id) => id === RUN,
      fetchRun: async () => {
        calls.push("GET");
        return { kind: "report", report };
      },
    });
    expect(await openRun(RUN, d)).toEqual({ kind: "report", report });
    expect(calls).toEqual(["GET"]);
  });

  it("覚えているのに成績表が読めなければ（期限切れなど）、ふつうに新しいランを作る", async () => {
    const { d, calls } = deps({ isOwn: () => true, fetchRun: async () => ({ kind: "none" }) });
    const opened = await openRun(RUN, d);
    expect(opened.kind).toBe("play");
    expect(calls).toEqual(["POST"]);
  });

  it("覚えていなかった自分のラン（11 本より前など）は、後から届いた成績表を `own` で渡す。記録としては出さない", async () => {
    const { d } = deps({ fetchRun: async () => ({ kind: "report", report }) });
    const opened = await openRun(RUN, d);
    expect(opened.kind).toBe("play");
    if (opened.kind !== "play") throw new Error("unreachable");
    expect(await opened.own).toEqual(report);
    expect(await opened.record).toBeNull();
  });

  it("覚えていなかった自分のランで、新しいランを作れなかったら（no_games など）、届いた成績表を出す", async () => {
    const { d } = deps({
      fetchRun: async () => ({ kind: "report", report }),
      createRun: async () => ({ ok: false, error: "no_games" }),
    });
    expect(await openRun(RUN, d)).toEqual({ kind: "report", report });
    // ほかの人のランなら、作れなかったことをそのまま返す
    const other = await openRun(
      RUN,
      deps({ createRun: async () => ({ ok: false, error: "no_games" }) }).d,
    );
    expect(other).toMatchObject({ kind: "play", created: { ok: false, error: "no_games" } });
  });

  it("R-run.A14-13 ほかの人のデイリーのランは、その特番のリンクへ移す（from_run で写せず、作れないので）", async () => {
    const link = { theme: "reflex", date: "2026-12-27" };
    const { d } = deps({
      fetchRun: async () => ({ kind: "brief", reached: 10, avg: 52.2, link }),
      createRun: async () => ({ ok: false, error: "run_not_found" }),
    });
    expect(await openRun(RUN, d)).toEqual({ kind: "moved", link });
  });

  it("ほかの人のラン・`/` では `own` は null", async () => {
    for (const from of [RUN, null]) {
      const opened = await openRun(from, deps().d);
      if (opened.kind !== "play") throw new Error("unreachable");
      expect(await opened.own).toBeNull();
    }
  });

  it("ownRuns: 閉じた自分のランと、そのゲームの題名を覚える。新しい順に 10 本まで", () => {
    const store = memory();
    const mine = ownRuns(store);
    expect(mine.has(RUN)).toBe(false);
    mine.remember(RUN, { P1: { title: "ほしキャッチ" } });
    expect(mine.has(RUN)).toBe(true);
    expect(mine.titles(RUN)).toEqual({ P1: { title: "ほしキャッチ" } });
    expect(mine.titles("unknown")).toEqual({});
    for (let i = 0; i < 12; i++) mine.remember(`RUN${i}`, {});
    expect(mine.has(RUN)).toBe(false);
    expect(mine.has("RUN11")).toBe(true);
    expect(mine.has("RUN1")).toBe(false);
    // 同じランをもう一度覚えても増えない
    mine.remember("RUN11", {});
    expect((JSON.parse(store.data.get("gf:own-runs") as string) as unknown[]).length).toBe(10);
  });

  it("ownRuns: 保存が使えない・壊れているときは、覚えていないものとして動く（投げない）", () => {
    const broken = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    };
    const mine = ownRuns(broken);
    expect(() => mine.remember(RUN, {})).not.toThrow();
    expect(mine.has(RUN)).toBe(false);
    expect(ownRuns(memory({ "gf:own-runs": "{not json" })).has(RUN)).toBe(false);
    expect(ownRuns(memory({ "gf:own-runs": '[{"id":1},"x",null]' })).has(RUN)).toBe(false);
  });
});

describe("R-run.A3-5 GET /runs/{id} の応答を読む", () => {
  it("作った主体への成績表、ほかの主体への本数と総合偏差値、404 と壊れた応答", () => {
    expect(readRunLookup(200, report)).toEqual({ kind: "report", report });
    expect(
      readRunLookup(200, { run_id: RUN, mode: "endless", reached: 23, avg_deviation: null }),
    ).toEqual({
      kind: "brief",
      reached: 23,
      avg: null,
    });
    expect(readRunLookup(404, { error: "run_not_found" })).toEqual({ kind: "none" });
    expect(readRunLookup(200, { reached: "23" })).toEqual({ kind: "none" });
    expect(readRunLookup(200, null)).toEqual({ kind: "none" });
    expect(readRunLookup(500, report)).toEqual({ kind: "none" });
  });
});
