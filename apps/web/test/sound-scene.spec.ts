// 場面ごとの音（hd#A.13 の表。#389）。進行（`RunView`）から、鳴らす音と BGM を決める。
import type { BgmName, RunHostState } from "@gamefeed/domain";
import { describe, expect, it } from "vitest";
import type { FlashView, RunView } from "../src/run/controller.ts";
import { coverScene, reportScene, SILENT, singleScene, soundScene } from "../src/sound/scene.ts";

const slot = (turn: number, speed = 1) => ({
  iframe: turn,
  turn: { turn, index: turn, lap: 0, speed },
  frame: "RUNNING",
});
function view(over: {
  phase: string;
  outcomes?: string[];
  current?: number | null;
  pending?: number[];
  speed?: number;
  nextSpeed?: number;
  ended?: string | null;
  flash?: Partial<FlashView> | null;
  report?: boolean;
  finale?: boolean;
  avg?: number | null;
  bgm?: BgmName | null;
}): RunView {
  const pending = (over.pending ?? []).map((t) => slot(t, over.nextSpeed));
  return {
    run: {
      phase: over.phase,
      outcomes: over.outcomes ?? [],
      current: over.current == null ? null : slot(over.current, over.speed),
      pending,
      lives: 3,
      ended: over.ended ?? null,
    } as unknown as RunHostState,
    next: pending[0] ? { meta: null, lap: 0, turn: pending[0].turn.turn } : null,
    flash: over.flash
      ? { via: "guest", score: 5, miss: false, replied: false, deviation: null, ...over.flash }
      : null,
    report: over.report
      ? { kind: "ready", report: { avg_deviation: over.avg ?? null } }
      : { kind: "none" },
    finale: over.finale ?? false,
    deviations: [],
    bgm: over.bgm ?? null,
  } as unknown as RunView;
}
const names = (v: RunView) => soundScene(v, "gold").cues.map((c) => c.sound);

describe("R-hd.A13-1 場面ごとの音", () => {
  it("幕間: 砂嵐、動詞が出る瞬間（0.12 秒）にテロップ。BGM は次の手番の速さで流れる", () => {
    const s = soundScene(view({ phase: "interlude", pending: [0], nextSpeed: 1.125 }), "gold");
    expect(s.cues).toEqual([
      { sound: "zap", at: 0 },
      { sound: "telop", at: 0.12 },
    ]);
    expect(s.bgm).toEqual({ slot: "gold", speed: 1.125, muffled: false, part: "full" });
    expect(s.word).toBeNull();
  });

  it("「続きから」の幕間も同じ。速さは、いまの手番", () => {
    const v = view({ phase: "resuming", current: 2, outcomes: ["ok", "ok"], speed: 1.25 });
    expect(names(v)).toEqual(["zap", "telop"]);
    expect(soundScene(v, "gold").bgm).toMatchObject({ speed: 1.25 });
  });

  it("ゲーム中: Host は鳴らさず、BGM が流れる", () => {
    const s = soundScene(view({ phase: "running", current: 0 }), "gold");
    expect(s.cues).toEqual([]);
    expect(s.bgm).toEqual({ slot: "gold", speed: 1, muffled: false, part: "full" });
  });

  it("結果、ミスでない: 点の数え上げ。BGM はこもる。ひとことは応答が届いてから", () => {
    const base = { phase: "flash", outcomes: ["ok"] };
    const s = soundScene(view({ ...base, flash: {} }), "gold");
    expect(s.cues).toEqual([{ sound: "count", at: 0 }]);
    expect(s.bgm).toEqual({ slot: "gold", speed: null, muffled: true, part: "full" });
    expect(s.word).toBeNull();
    const word = (deviation: number | null) =>
      soundScene(view({ ...base, flash: { replied: true, deviation } }), "gold").word?.sound ??
      null;
    expect(word(60)).toBe("kami");
    expect(word(59.9)).toBe("kouhyo");
    expect(word(50)).toBe("kouhyo");
    // まずまず・OK！（未校正）は無し
    expect(word(49.9)).toBeNull();
    expect(word(null)).toBeNull();
  });

  it("応答が届いても、場面の音（数え上げ）は鳴らし直さない", () => {
    const base = { phase: "flash", outcomes: ["ok"] };
    const a = soundScene(view({ ...base, flash: {} }), "gold");
    const b = soundScene(view({ ...base, flash: { replied: true, deviation: 70 } }), "gold");
    expect(b.key).toBe(a.key);
    // 次の手番の結果は、別の場面
    const c = soundScene(view({ phase: "flash", outcomes: ["ok", "ok"], flash: {} }), "gold");
    expect(c.key).not.toBe(a.key);
  });

  it("結果、ミス: 放送事故だけ。BGM は止まる。応答の偏差値が高くても、ひとことは鳴らさない", () => {
    const s = soundScene(
      view({
        phase: "flash",
        outcomes: ["miss"],
        flash: { miss: true, replied: true, deviation: 70 },
      }),
      "gold",
    );
    expect(s.cues).toEqual([{ sound: "jiko", at: 0 }]);
    expect(s.word).toBeNull();
    expect(s.bgm).toBe("pause");
  });

  it("結果、skip（時間切れ・エラー）: 効果音は無し。BGM はこもる", () => {
    for (const via of ["timeout", "error"] as const) {
      const s = soundScene(view({ phase: "flash", outcomes: ["skip"], flash: { via } }), "gold");
      expect(s.cues, via).toEqual([]);
      expect(s.bgm, via).toMatchObject({ muffled: true });
    }
  });

  it("応答が幕間に入ってから届いたら、ひとことは画面に出ないので鳴らさない", () => {
    const v = view({
      phase: "interlude",
      outcomes: ["ok"],
      pending: [1],
      flash: { replied: true, deviation: 70 },
    });
    expect(soundScene(v, "gold").word).toBeNull();
  });

  it("番組替わり: その音を鳴らし、BGM は次の組の曲", () => {
    const v = view({ phase: "swap", outcomes: Array(10).fill("ok"), pending: [10] });
    expect(names(v)).toEqual(["program"]);
    expect(soundScene(v, "gold").bgm).toMatchObject({ slot: "yoru" });
  });

  it("放送終了: その音を鳴らし、BGM は止まる。中断では鳴らさない", () => {
    const s = soundScene(view({ phase: "closing", outcomes: ["miss"], ended: "lives" }), "gold");
    expect(s.cues).toEqual([{ sound: "owari", at: 0 }]);
    expect(s.bgm).toBeNull();
    // 送信中から受け取り中に変わっても、鳴らし直さない
    const later = view({ phase: "finished", outcomes: ["miss"], ended: "lives" });
    expect(soundScene(later, "gold").key).toBe(s.key);
    expect(names(view({ phase: "closing", ended: "abandoned" }))).toEqual([]);
  });

  it("表紙: 太鼓と旋律を抜いた形で、いまの組の曲。読み込み中も同じ場面", () => {
    const s = soundScene(view({ phase: "idle", pending: [0] }), "asa");
    expect(s.cues).toEqual([]);
    expect(s.bgm).toEqual({ slot: "asa", speed: 1, muffled: false, part: "cover" });
    expect(coverScene("asa")).toEqual(s);
  });

  const finale = (avg: number, settled: boolean) =>
    soundScene(
      view({
        phase: "finished",
        ended: "lives",
        outcomes: ["miss"],
        report: true,
        finale: true,
        avg,
      }),
      "gold",
      settled,
    );

  it("結果発表、数字が回っている間: ドラムロールだけ", () => {
    const s = finale(61, false);
    expect(s.cues).toEqual([]);
    expect(s.bgm).toEqual({ slot: "gold", speed: 1, muffled: false, part: "roll" });
  });

  it("結果発表、止まった瞬間: 神回なら神回、大好評なら好評、ほかはジャン。ロールは止まる", () => {
    const sounds = [60, 59.9, 52, 51.9, 44].map((avg) => {
      const s = finale(avg, true);
      expect(s.key).not.toBe(finale(avg, false).key);
      expect(s.bgm).toBeNull();
      return s.cues.map((c) => c.sound);
    });
    expect(sounds).toEqual([["kami"], ["kouhyo"], ["kouhyo"], ["jan"], ["jan"]]);
  });

  it("成績表: 終わったときの組の曲を、ゆっくり静かに。効果音は無し", () => {
    const v = view({
      phase: "finished",
      ended: "lives",
      outcomes: Array(11).fill("ok"),
      report: true,
      avg: 55,
    });
    const s = soundScene(v, "gold", true);
    expect(s.cues).toEqual([]);
    expect(s.bgm).toEqual({ slot: "yoru", speed: 0.8, muffled: false, part: "report" });
    expect(reportScene("yoru")).toEqual(s);
  });

  it("通信エラー: 何も鳴らさない", () => {
    const s = soundScene(view({ phase: "finished", ended: "error" }), "gold");
    expect([s.cues, s.word, s.bgm]).toEqual([[], null, null]);
    expect(SILENT.bgm).toBeNull();
  });
});

describe("R-hd.A13-5 ゲームが選んだ種類の曲（#409）", () => {
  const bgmOf = (v: RunView) => soundScene(v, "gold").bgm;

  it("ゲーム中だけ、その曲。幕間・結果・番組替わりは番組の曲", () => {
    const run = { phase: "running", current: 0, speed: 1.25, bgm: "rush" } as const;
    expect(bgmOf(view(run))).toEqual({ slot: "gold", part: "rush", speed: 1.25, muffled: false });
    const rest = [
      { phase: "interlude", pending: [1], bgm: "rush" },
      { phase: "resuming", current: 0, bgm: "rush" },
      { phase: "flash", outcomes: ["ok"], flash: {}, bgm: "rush" },
    ] as const;
    for (const r of rest) {
      expect(bgmOf(view(r as never)), r.phase).toMatchObject({ slot: "gold", part: "full" });
    }
  });

  it("選んでいなければ、ゲーム中も番組の曲", () => {
    expect(bgmOf(view({ phase: "running", current: 0 }))).toMatchObject({ part: "full" });
  });

  it("ゲームページと試遊: 遊んでいる間だけ、選んだ曲。選んでいなければ無音", () => {
    const at = { slot: "yoru", speed: 1.5 } as const;
    expect(singleScene({ ...at, playing: true, bgm: "calm" }).bgm).toEqual({
      slot: "yoru",
      part: "calm",
      speed: 1.5,
      muffled: false,
    });
    expect(singleScene({ ...at, playing: false, bgm: "calm" })).toEqual(SILENT);
    expect(singleScene({ ...at, playing: true, bgm: null })).toEqual(SILENT);
  });
});
