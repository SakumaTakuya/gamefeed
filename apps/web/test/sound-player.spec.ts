// 音を鳴らす順番と時刻（hd#A.13、#389）。合成（Web Audio）は、呼ばれた順を覚えるものに置き換える。
import { describe, expect, it } from "vitest";
import { createSoundPlayer, type Synth } from "../src/sound/player.ts";
import { SILENT, type SoundScene } from "../src/sound/scene.ts";
import { SONG_STEPS, SONGS } from "../src/sound/songs.ts";
import { TUNE_STEPS, TUNES } from "../src/sound/tunes.ts";

function rig(opts: { ready?: boolean } = {}) {
  let now = 0;
  let ms = 0;
  const log: string[] = [];
  const steps: { slot: string; part: string; step: number; at: number }[] = [];
  const synth: Synth = {
    now: () => now,
    sound: (name, at, pitch) =>
      log.push(`${name}@${at.toFixed(2)}${pitch === 1 ? "" : `*${pitch}`}`),
    step: ({ slot, part }, step, at) => steps.push({ slot, part, step, at }),
    bgm: (mode) => log.push(mode),
    cut: () => log.push("cut"),
  };
  const state = { ready: opts.ready ?? true, synth: synth as Synth | null };
  const player = createSoundPlayer({
    synth: () => state.synth,
    running: () => state.ready,
    clock: () => ms,
  });
  return {
    player,
    log,
    steps,
    state,
    /** 時計を進めながら、0.05 秒ごとに tick を呼ぶ */
    pass(seconds: number) {
      for (let t = 0; t < seconds - 1e-9; t += 0.05) {
        ms += 50;
        if (state.ready) now += 0.05;
        player.tick();
      }
    },
  };
}
const scene = (over: Partial<SoundScene>): SoundScene => ({ ...SILENT, ...over });
const bgm = { slot: "gold", speed: 1, muffled: false, part: "full" } as const;

describe("R-hd.A13-1 効果音は、場面が変わったときに 1 回だけ", () => {
  it("同じ場面を何度渡しても、鳴らし直さない", () => {
    const { player, log } = rig();
    const s = scene({
      key: "interlude:0",
      cues: [
        { sound: "zap", at: 0 },
        { sound: "telop", at: 0.12 },
      ],
    });
    player.show(s);
    player.show({ ...s });
    expect(log).toEqual(["zap@0.00", "telop@0.12"]);
  });

  it("ひとことは、後から届いたときに 1 回だけ。次の手番では、また鳴る", () => {
    const { player, log } = rig();
    const s = scene({ key: "result:0", cues: [{ sound: "count", at: 0 }] });
    player.show(s);
    const word = { key: "result:0", sound: "kami" } as const;
    player.show({ ...s, word });
    player.show({ ...s, word: { ...word } });
    player.show(scene({ key: "result:1", word: { key: "result:1", sound: "kami" } }));
    expect(log.filter((l) => l.startsWith("kami"))).toHaveLength(2);
    expect(log.filter((l) => l.startsWith("count"))).toHaveLength(1);
  });

  it("鳴らせない間に過ぎた場面の音は、後からまとめて鳴らさない", () => {
    const { player, log, state, pass } = rig({ ready: false });
    player.show(scene({ key: "a", cues: [{ sound: "zap", at: 0 }] }));
    pass(1);
    player.show(scene({ key: "b", cues: [{ sound: "count", at: 0 }] }));
    pass(1);
    state.ready = true;
    pass(0.1);
    expect(log.filter((l) => l.includes("@"))).toEqual([]);
  });

  it("待っている間に場面が変わったら、前の場面の音は捨てる", () => {
    const { player, log, state, pass } = rig({ ready: false });
    player.show(scene({ key: "interlude:0", cues: [{ sound: "zap", at: 0 }] }));
    pass(0.1);
    player.show(scene({ key: "game:0" }));
    state.ready = true;
    pass(0.1);
    expect(log.filter((l) => l.includes("@"))).toEqual([]);
  });

  it("「スタート」を押した直後は、有効になるのを少しだけ待って鳴らす", () => {
    const { player, log, state, pass } = rig({ ready: false });
    player.show(scene({ key: "interlude:0", cues: [{ sound: "zap", at: 0 }] }));
    pass(0.15);
    state.ready = true;
    pass(0.05);
    expect(log).toContain("zap@0.05");
  });
});

describe("R-hd.A13-1 ゲームが頼んだ音", () => {
  it("すぐに、頼まれた高さで鳴らす。続けて頼まれれば、その数だけ鳴らす", () => {
    const { player, log } = rig();
    player.game("get", 1);
    player.game("get", 1.5);
    expect(log).toEqual(["get@0.00", "get@0.00*1.5"]);
  });
  it("鳴らせない間に頼まれた音は、後から鳴らさない", () => {
    const { player, log, state, pass } = rig({ ready: false });
    player.game("hit", 1);
    state.ready = true;
    pass(0.1);
    expect(log).toEqual([]);
  });
});

describe("R-hd.A13-1 BGM", () => {
  it("少し先まで途切れなく予約し、間隔はテンポと手番の速さで決まる", () => {
    const { player, steps, pass } = rig();
    player.show(scene({ key: "a", bgm }));
    pass(2);
    expect(steps[0]).toMatchObject({ slot: "gold", step: 0 });
    const gaps = steps.slice(1).map((s, i) => s.at - (steps[i]?.at ?? 0));
    const first = gaps[0] ?? 0;
    for (const g of gaps) expect(g).toBeCloseTo(first, 6);
    expect(steps.map((s) => s.step)).toEqual(steps.map((_, i) => i));

    player.show(scene({ key: "b", bgm: { ...bgm, speed: 1.5 } }));
    pass(2);
    const n = steps.length;
    expect((steps[n - 1]?.at ?? 0) - (steps[n - 2]?.at ?? 0)).toBeCloseTo(first / 1.5, 6);
  });

  it("速さの分からない場面では、前の速さのまま", () => {
    const { player, steps, pass } = rig();
    player.show(scene({ key: "a", bgm: { ...bgm, speed: 1.5 } }));
    pass(1);
    const gap = () => (steps.at(-1)?.at ?? 0) - (steps.at(-2)?.at ?? 0);
    const before = gap();
    player.show(scene({ key: "b", bgm: { ...bgm, speed: null, muffled: true } }));
    pass(1);
    expect(gap()).toBeCloseTo(before, 6);
  });

  it("結果でこもり、ミスで止まり、次の幕間で小節の頭から戻る", () => {
    const { player, log, steps, pass } = rig();
    player.show(scene({ key: "a", bgm }));
    pass(3);
    player.show(scene({ key: "b", bgm: { ...bgm, muffled: true } }));
    player.show(scene({ key: "c", bgm: "pause" }));
    const n = steps.length;
    pass(1);
    expect(steps).toHaveLength(n);
    player.show(scene({ key: "d", bgm }));
    pass(0.1);
    expect(log).toEqual(["play", "muffle", "stop", "play"]);
    const back = steps[n]?.step ?? -1;
    expect(back % 16).toBe(0);
    expect(back).toBeGreaterThan(0);
  });

  it("ランが終わって次のランを始めたら、曲の頭から", () => {
    const { player, steps, pass } = rig();
    player.show(scene({ key: "a", bgm }));
    pass(3);
    player.show(SILENT);
    pass(1);
    const n = steps.length;
    player.show(scene({ key: "a", bgm }));
    pass(0.1);
    expect(steps[n]?.step).toBe(0);
  });

  it("表紙からランに入ったら、鳴り残りを切って、曲の頭から全部の楽器で", () => {
    const { player, log, steps, pass } = rig();
    player.show(scene({ key: "cover", bgm: { ...bgm, part: "cover" } }));
    pass(3);
    // 読み込み中の表紙と、準備ができた表紙は同じ場面。途切れない
    player.show(scene({ key: "cover", bgm: { ...bgm, part: "cover" } }));
    pass(0.5);
    expect(log).toEqual(["play"]);
    const n = steps.length;
    player.show(scene({ key: "interlude:0", bgm }));
    pass(0.1);
    expect(log).toEqual(["play", "cut"]);
    expect(steps[n]).toMatchObject({ part: "full", step: 0 });
  });

  it("最後のミスで止めた後も、予約ずみの分を切ってから次の場面へ", () => {
    for (const next of [
      scene({ key: "offair" }),
      scene({ key: "finale", bgm: { ...bgm, part: "roll" } }),
      scene({ key: "swap", bgm: { ...bgm, slot: "yoru" } }),
    ]) {
      const { player, log, steps, pass } = rig();
      player.show(scene({ key: "a", bgm }));
      pass(3);
      player.show(scene({ key: "result:0", bgm: "pause" }));
      expect(log, next.key).not.toContain("cut");
      player.show(next);
      expect(log, next.key).toContain("cut");
      const n = steps.length;
      pass(0.1);
      if (next.bgm) expect(steps[n]?.step, next.key).toBe(0);
    }
  });

  it("ドラムロールは、数字が止まった瞬間に、予約ずみの分も切る", () => {
    const { player, log, steps, pass } = rig();
    player.show(scene({ key: "finale", bgm: { ...bgm, part: "roll" } }));
    pass(1);
    const n = steps.length;
    player.show(scene({ key: "finale:stop", cues: [{ sound: "jan", at: 0 }] }));
    pass(0.5);
    expect(steps).toHaveLength(n);
    expect(log.slice(0, 1)).toEqual(["play"]);
    expect(log).toContain("cut");
    expect(log.filter((l) => l.startsWith("jan"))).toHaveLength(1);
  });

  it("組が替わったら、鳴り残りを切って、次の曲の頭から", () => {
    const { player, log, steps, pass } = rig();
    player.show(scene({ key: "a", bgm }));
    pass(1);
    const n = steps.length;
    player.show(scene({ key: "b", bgm: { ...bgm, slot: "yoru" } }));
    pass(0.1);
    expect(log).toContain("cut");
    expect(steps[n]).toMatchObject({ slot: "yoru", step: 0 });
  });

  it("曲の終わりで頭に戻る", () => {
    const { player, steps, pass } = rig();
    player.show(scene({ key: "a", bgm: { ...bgm, speed: 1.5 } }));
    pass(14);
    expect(steps[SONG_STEPS]?.step).toBe(0);
  });

  it("画面が詰まって遅れたら、過ぎた分は飛ばして続ける", () => {
    const { player, steps, state, pass } = rig();
    player.show(scene({ key: "a", bgm }));
    pass(0.5);
    const synth = state.synth as Synth;
    const n = steps.length;
    // 3 秒、tick が来なかった
    const late = synth.now() + 3;
    state.synth = { ...synth, now: () => late };
    player.tick();
    expect(steps[n]?.at).toBeGreaterThanOrEqual(late);
    expect(steps.length - n).toBeLessThan(10);
  });

  it("合成が例外を出しても、呼ぶ側に出さず、あとは黙る（H9）", () => {
    let calls = 0;
    const bad = () => {
      calls++;
      throw new Error("合成の失敗");
    };
    const player = createSoundPlayer({
      synth: () => ({ now: () => 0, sound: bad, step: bad, bgm: bad, cut: bad }),
      running: () => true,
      clock: () => 0,
    });
    const s = scene({ key: "a", cues: [{ sound: "zap", at: 0 }], bgm });
    expect(() => player.show(s)).not.toThrow();
    expect(() => player.tick()).not.toThrow();
    expect(calls).toBe(1);
  });
});

describe("R-hd.A13-5 種類の曲と番組の曲の行き来（#409）", () => {
  const program = scene({ key: "interlude:0", bgm });
  const rush = scene({ key: "game:0", bgm: { ...bgm, part: "rush" } });
  const result = scene({ key: "result:0", bgm: { ...bgm, speed: null, muffled: true } });
  /** 番組の曲の 1 刻み（秒） */
  const LEN = 60 / SONGS.gold.bpm / 4;

  it("始まった瞬間に、鳴り残りを切って、その曲の頭から。間隔はその曲のテンポと手番の速さ", () => {
    const { player, steps, log, pass } = rig();
    player.show(program);
    pass(1);
    const n = steps.length;
    player.show(scene({ key: "game:0", bgm: { ...bgm, part: "rush", speed: 1.5 } }));
    expect(log.at(-1)).toBe("cut");
    pass(1);
    expect(steps[n]).toMatchObject({ part: "rush", step: 0, slot: "gold" });
    expect((steps[n + 1]?.at ?? 0) - (steps[n]?.at ?? 0)).toBeCloseTo(
      60 / TUNES.rush.bpm / 4 / 1.5,
    );
  });

  it("4 小節で頭に戻る", () => {
    const { player, steps, pass } = rig();
    player.show(rush);
    pass(8);
    expect(steps[TUNE_STEPS - 1]?.step).toBe(TUNE_STEPS - 1);
    expect(steps[TUNE_STEPS]?.step).toBe(0);
  });

  it("終わったら、番組の曲が、聞こえていた所の次の小節の頭から戻る。鳴っている間は進まない", () => {
    // 1 小節めの途中（9 刻みめ）で始まり、長く遊んでも、2 小節めから
    for (const [heard, back] of [
      [9, 16],
      [15.5, 16],
      [20, 32],
      [126, 0],
    ] as const) {
      const { player, steps, pass } = rig();
      player.show(program);
      pass(heard * LEN);
      player.show(rush);
      pass(6);
      const n = steps.length;
      player.show(result);
      pass(0.5);
      expect(steps[n], `${heard}`).toMatchObject({ part: "full", step: back });
    }
  });

  it("ミスなら両方止まり、次の幕間で番組の曲が次の小節から戻る", () => {
    const { player, steps, log, pass } = rig();
    player.show(program);
    pass(9 * LEN);
    player.show(rush);
    pass(3);
    player.show(scene({ key: "result:0", bgm: "pause" }));
    expect(log.at(-1)).toBe("stop");
    const n = steps.length;
    pass(1);
    expect(steps).toHaveLength(n);
    player.show(scene({ key: "interlude:1", bgm }));
    pass(0.5);
    expect(steps[n]).toMatchObject({ part: "full", step: 16 });
  });

  it("ミスの後に番組が替わったら、次の組の曲の頭から", () => {
    const { player, steps, pass } = rig();
    player.show(program);
    pass(1);
    player.show(rush);
    pass(1);
    player.show(scene({ key: "result:0", bgm: "pause" }));
    const n = steps.length;
    player.show(scene({ key: "swap:1", bgm: { ...bgm, slot: "yoru" } }));
    pass(0.5);
    expect(steps[n]).toMatchObject({ slot: "yoru", part: "full", step: 0 });
  });

  it("次のゲームも同じ種類なら、また頭から。選んでいないゲームでは、番組の曲が途切れない", () => {
    const { player, steps, log, pass } = rig();
    player.show(rush);
    pass(1);
    player.show(result);
    pass(1);
    let n = steps.length;
    player.show(scene({ key: "game:1", bgm: { ...bgm, part: "rush" } }));
    pass(0.5);
    expect(steps[n]).toMatchObject({ part: "rush", step: 0 });
    player.show(scene({ key: "interlude:2", bgm }));
    pass(0.5);
    n = steps.length;
    log.length = 0;
    player.show(scene({ key: "game:2", bgm }));
    pass(0.5);
    expect(log).not.toContain("cut");
    expect(steps[n]?.step).toBe(((steps[n - 1]?.step ?? 0) + 1) % SONG_STEPS);
  });

  it("ランが終わったら、覚えていた所も忘れる", () => {
    const { player, steps, pass } = rig();
    player.show(program);
    pass(1);
    player.show(rush);
    pass(1);
    player.show(SILENT);
    const n = steps.length;
    player.show(program);
    pass(0.5);
    expect(steps[n]).toMatchObject({ part: "full", step: 0 });
  });
});
