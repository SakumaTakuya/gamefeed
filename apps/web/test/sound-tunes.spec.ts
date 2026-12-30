// ゲームが選ぶ 8 種類の曲（gc#B.17、hd#A.13、#409）
import { BGM_NAMES } from "@gamefeed/domain";
import { describe, expect, it } from "vitest";
import { SONGS } from "../src/sound/songs.ts";
import { isTune, TUNE_STEPS, TUNES, tuneKey, tuneLayers } from "../src/sound/tunes.ts";

const SLOTS = ["asa", "gold", "yoru"] as const;
/** 番組の曲が短調なのは深夜だけ */
const minorSlot = (slot: string) => slot === "yoru";

describe("R-hd.A13-5 種類の曲", () => {
  it("高さは番組の曲の調にそろう。長調と短調が違えば平行調", () => {
    for (const slot of SLOTS) {
      for (const name of BGM_NAMES) {
        const up = (tuneKey(name, slot) - SONGS[slot].key + 120) % 12;
        const { minor } = TUNES[name];
        const want = minor === minorSlot(slot) ? 0 : minor ? 9 : 3;
        expect(up, `${slot} ${name}`).toBe(want);
        expect(tuneKey(name, slot)).toBeGreaterThanOrEqual(55);
        expect(tuneKey(name, slot)).toBeLessThanOrEqual(66);
      }
    }
  });

  it("4 小節に収まり、頭の 1 拍から鳴る。どの刻みの値も、合成に渡せる", () => {
    for (const slot of SLOTS) {
      for (const name of BGM_NAMES) {
        const { melody } = TUNES[name];
        for (const [at, , long] of melody) expect(at + long).toBeLessThanOrEqual(TUNE_STEPS);
        expect(tuneLayers(name, slot, 0, 0.1).length, name).toBeGreaterThan(0);
        for (let step = 0; step < TUNE_STEPS; step++) {
          for (const l of tuneLayers(name, slot, step, 0.05)) {
            for (const v of [l.freq, l.dur, l.vol, l.to ?? 1, l.from ?? 1, l.cut ?? 1]) {
              expect(Number.isFinite(v) && v > 0, `${name} ${step}`).toBe(true);
            }
            expect(l.freq).toBeLessThan(20000);
          }
        }
      }
    }
  });

  it("番組の曲の組み方の名前とぶつからない", () => {
    for (const part of ["full", "cover", "roll", "report"]) expect(isTune(part)).toBe(false);
    for (const name of BGM_NAMES) expect(isTune(name)).toBe(true);
  });
});
