// ゲームが選ぶ種類の曲（gc#B.17、hd#A.13、#409）。見本「GameFeed ゲームの曲の見本」でオーナーが聴いた値を、そのまま持つ。
// 高さは主音からの半音の数で持ち、番組の曲の調に合わせて動かす。
import { BGM_NAMES, type BgmName } from "@gamefeed/domain";
import type { Slot } from "../run/channel.ts";
import { hz, type Layer } from "./layer.ts";
import { SONGS } from "./songs.ts";

/** 1 曲 = 4 小節。1 小節を 16 に刻み、終わったら頭に戻る */
export const TUNE_STEPS = 64;

/** 1 刻みぶんの材料 */
interface Beat {
  /** 曲の中の刻み（0〜63）、小節（0〜3）、小節の中の刻み（0〜15） */
  step: number;
  bar: number;
  i: number;
  /** 1 刻みの長さ（秒） */
  len: number;
  /** 低音の高さ。いまの和音の根音から `up` 半音 */
  bass(up: number): number;
  /** いまの和音の `k` 番目の音から `up` 半音 */
  tone(k: number, up: number): number;
  /** いまの和音を一度に鳴らす */
  chord(layer: Omit<Layer, "freq">, up?: number): Layer[];
}

interface Lead {
  wave: OscillatorType;
  vol: number;
  /** 音符の長さに掛ける倍率 */
  long: number;
  cut?: number;
  attack?: number;
  hold?: boolean;
  vibrato?: number;
  /** 前の音からすべって入る */
  slide?: boolean;
  echo?: boolean;
  /** 二つめの音。`double` は少しずらした同じ音、`bell` は鐘のような高い響き */
  second?: "double" | "bell";
}

interface Tune {
  /** 等速のときのテンポ */
  bpm: number;
  minor: boolean;
  /** 聞こえる大きさをそろえる倍率 */
  gain: number;
  /** 小節ごとの和音。[根音, 根音からの半音の数] */
  chords: readonly (readonly [number, readonly number[]])[];
  /** 旋律。[刻み, 主音からの半音の数, 長さ（刻みの数）] */
  melody: readonly (readonly [number, number, number])[];
  lead: Lead;
  /** 太鼓・低音・和音 */
  backing(beat: Beat): Layer[];
}

const MAJOR = [0, 4, 7];
const MINOR = [0, 3, 7];
const DIM = [0, 3, 6];
const MAJOR7 = [0, 4, 7, 11];

const kick = (vol: number): Layer[] => [
  { wave: "sine", freq: 210, to: 52, dur: 0.15, vol },
  { noise: "lowpass", freq: 3000, to: 600, dur: 0.02, vol: vol * 0.5 },
];
const snare = (vol: number): Layer[] => [
  { noise: "bandpass", freq: 1900, q: 0.6, dur: 0.12, vol },
  { wave: "triangle", freq: 210, to: 140, dur: 0.07, vol: vol * 0.6 },
];
const hat = (vol: number, dur: number): Layer => ({ noise: "highpass", freq: 7500, dur, vol });
const on = (i: number, ...steps: number[]) => steps.includes(i);

/** `cool` の刻み。[小節の中の刻み, 根音からの半音の数, 長さ] */
const RIFF: readonly (readonly [number, number, number])[] = [
  [0, 0, 3],
  [3, 0, 2],
  [6, -2, 2],
  [8, 0, 3],
  [11, 3, 3],
  [14, -2, 2],
];

export const TUNES: Record<BgmName, Tune> = {
  // いそげ
  rush: {
    bpm: 170,
    minor: true,
    gain: 1.2,
    chords: [
      [0, MINOR],
      [0, MINOR],
      [8, MAJOR],
      [10, MAJOR],
    ],
    melody: [
      [0, 12, 1],
      [1, 12, 1],
      [2, 12, 2],
      [4, 15, 2],
      [6, 14, 2],
      [8, 12, 2],
      [10, 10, 2],
      [12, 7, 2],
      [14, 10, 2],
      [16, 12, 1],
      [17, 12, 1],
      [18, 12, 2],
      [20, 15, 2],
      [22, 17, 2],
      [24, 19, 4],
      [28, 18, 2],
      [30, 17, 2],
      [32, 20, 2],
      [34, 19, 2],
      [36, 15, 2],
      [38, 12, 2],
      [40, 15, 2],
      [42, 19, 2],
      [44, 20, 4],
      [48, 22, 2],
      [50, 20, 2],
      [52, 17, 2],
      [54, 14, 2],
      [56, 17, 2],
      [58, 20, 2],
      [60, 22, 2],
      [62, 23, 2],
    ],
    lead: { wave: "square", vol: 0.13, long: 0.8, cut: 3600, echo: true, second: "double" },
    backing({ i, bar, len, bass, chord }) {
      const out: Layer[] = [];
      if (i % 4 === 0) out.push(...kick(0.55));
      if (on(i, 4, 12) || (bar === 3 && i > 12)) out.push(...snare(0.36));
      out.push(hat(i % 4 === 2 ? 0.2 : 0.09, 0.03));
      if (i % 2 === 0) {
        const freq = bass(i % 4 === 2 ? 12 : 0);
        out.push({ wave: "sawtooth", freq, dur: len * 1.7, vol: 0.28, cut: 1000, cutTo: 320 });
      }
      if (on(i, 0, 6, 12)) {
        out.push(...chord({ wave: "sawtooth", dur: len * 1.6, vol: 0.05, cut: 2200 }));
      }
      return out;
    },
  },
  // わくわく
  happy: {
    bpm: 140,
    minor: false,
    gain: 0.8,
    chords: [
      [0, MAJOR],
      [9, MINOR],
      [5, MAJOR],
      [7, MAJOR],
    ],
    melody: [
      [0, 7, 2],
      [2, 9, 2],
      [4, 12, 3],
      [7, 9, 1],
      [8, 7, 2],
      [10, 4, 2],
      [12, 7, 4],
      [16, 9, 2],
      [18, 12, 2],
      [20, 16, 3],
      [23, 12, 1],
      [24, 9, 2],
      [26, 12, 2],
      [28, 9, 4],
      [32, 9, 2],
      [34, 12, 2],
      [36, 17, 3],
      [39, 16, 1],
      [40, 14, 2],
      [42, 12, 2],
      [44, 9, 4],
      [48, 11, 2],
      [50, 14, 2],
      [52, 17, 2],
      [54, 19, 2],
      [56, 17, 2],
      [58, 14, 2],
      [60, 11, 2],
      [62, 14, 2],
    ],
    lead: { wave: "triangle", vol: 0.34, long: 0.9, echo: true, second: "double" },
    backing({ i, len, bass, chord }) {
      const out: Layer[] = [];
      if (on(i, 0, 8)) {
        out.push(...kick(0.5));
        const freq = bass(i ? 7 : 0);
        out.push({ wave: "triangle", freq, dur: len * 3, vol: 0.42, cut: 900 });
      }
      if (on(i, 4, 12)) {
        out.push(...snare(0.26));
        out.push({ noise: "bandpass", freq: 1300, q: 1.2, dur: 0.09, vol: 0.3 });
      }
      if (i % 4 === 2) {
        out.push(hat(0.16, 0.05));
        out.push(...chord({ wave: "square", dur: len * 1.1, vol: 0.04, cut: 2600 }, 12));
      }
      return out;
    },
  },
  // のんびり
  calm: {
    bpm: 98,
    minor: false,
    gain: 0.7,
    chords: [
      [0, MAJOR7],
      [5, MAJOR7],
      [0, MAJOR7],
      [7, [0, 4, 7, 10]],
    ],
    melody: [
      [0, 16, 4],
      [4, 14, 2],
      [6, 12, 2],
      [8, 7, 6],
      [16, 9, 3],
      [19, 12, 3],
      [22, 14, 2],
      [24, 12, 6],
      [32, 16, 4],
      [36, 14, 2],
      [38, 16, 2],
      [40, 19, 6],
      [48, 17, 3],
      [51, 14, 3],
      [54, 11, 2],
      [56, 14, 6],
    ],
    lead: { wave: "sine", vol: 0.36, long: 1.15, attack: 0.03, echo: true },
    backing({ i, len, bass, tone }) {
      const out: Layer[] = [];
      if (on(i, 0, 10)) {
        out.push({ wave: "sine", freq: 150, to: 58, dur: 0.16, vol: 0.36 });
        const freq = bass(i ? 7 : 0);
        out.push({ wave: "triangle", freq, dur: len * 6, vol: 0.32, cut: 600 });
      }
      if (i % 4 === 2) out.push(hat(0.09, 0.05));
      if (i === 8) out.push({ wave: "sine", freq: 900, to: 820, dur: 0.05, vol: 0.16 });
      const k = [0, 3, 6, 8, 11, 14].indexOf(i);
      if (k >= 0) {
        const freq = tone([0, 2, 1, 3, 2, 1][k] ?? 0, 12);
        out.push({ wave: "triangle", freq, dur: len * 4, vol: 0.13, cut: 2600, echo: true });
      }
      return out;
    },
  },
  // どきどき
  tense: {
    bpm: 116,
    minor: true,
    gain: 1,
    chords: [
      [0, MINOR],
      [0, MINOR],
      [1, MAJOR],
      [0, DIM],
    ],
    melody: [
      [2, 12, 1],
      [6, 13, 1],
      [10, 12, 1],
      [18, 15, 1],
      [22, 14, 1],
      [26, 12, 1],
      [30, 11, 1],
      [34, 12, 1],
      [36, 13, 1],
      [38, 12, 1],
      [42, 18, 1],
      [48, 12, 1],
      [50, 13, 1],
      [52, 14, 1],
      [54, 15, 1],
      [56, 16, 1],
      [58, 17, 1],
      [60, 18, 1],
      [62, 19, 1],
    ],
    lead: { wave: "triangle", vol: 0.4, long: 1.1, echo: true, second: "double" },
    backing({ i, bar, len, bass, chord }) {
      const out: Layer[] = [];
      // 心臓の音
      if (on(i, 0, 8)) out.push({ wave: "sine", freq: 120, to: 46, dur: 0.2, vol: 0.8 });
      if (on(i, 3, 11)) out.push({ wave: "sine", freq: 100, to: 44, dur: 0.16, vol: 0.5 });
      if (on(i, 0, 3, 8, 11)) {
        out.push({ noise: "lowpass", freq: 900, to: 300, dur: 0.03, vol: 0.3 });
      }
      // 時計
      if (i % 4 === 0) {
        const tick = i % 8 ? { freq: 1500, to: 1200 } : { freq: 1900, to: 1600 };
        out.push({ wave: "square", ...tick, dur: 0.025, vol: 0.13 });
      }
      if (i === 0) {
        const swell: Omit<Layer, "freq"> = {
          wave: "sawtooth",
          dur: len * 15.5,
          vol: 0.035 + 0.012 * bar,
          attack: len * 10,
          cut: 700,
          cutTo: 1600,
          hold: true,
        };
        out.push(...chord(swell, 12));
      }
      if (i % 2 === 0) {
        const vol = 0.12 + 0.03 * bar;
        out.push({ wave: "sawtooth", freq: bass(0), dur: len * 1.1, vol, cut: 420 + 160 * bar });
      }
      return out;
    },
  },
  // こわい
  scary: {
    bpm: 92,
    minor: true,
    gain: 0.36,
    chords: [
      [0, DIM],
      [1, DIM],
      [0, DIM],
      [11, DIM],
    ],
    melody: [
      [0, 12, 5],
      [5, 18, 10],
      [16, 17, 4],
      [20, 13, 4],
      [24, 12, 7],
      [32, 12, 4],
      [36, 15, 4],
      [40, 18, 7],
      [48, 19, 4],
      [52, 18, 4],
      [56, 11, 7],
    ],
    lead: {
      wave: "sine",
      vol: 0.24,
      long: 1.1,
      attack: 0.06,
      hold: true,
      vibrato: 34,
      slide: true,
      echo: true,
    },
    backing({ i, bar, len, bass, tone, chord }) {
      const out: Layer[] = [];
      if (i === 0 || (bar % 2 === 1 && i > 13)) {
        out.push({ wave: "sine", freq: 95, to: 42, dur: 0.5, vol: 0.75 });
        out.push({ noise: "lowpass", freq: 500, to: 90, dur: 0.3, vol: 0.35 });
      }
      if (i === 0) {
        const organ: Omit<Layer, "freq"> = {
          wave: "sawtooth",
          dur: len * 14,
          vol: 0.07,
          attack: 0.02,
          cut: 1300,
          cutTo: 260,
        };
        out.push(...chord(organ));
        out.push({
          wave: "sawtooth",
          freq: bass(0),
          dur: len * 15.5,
          vol: 0.26,
          attack: 0.05,
          cut: 420,
          hold: true,
        });
      }
      if (i % 2 === 0) {
        const freq = tone([0, 1, 2, 1][(i / 2) % 4] ?? 0, 24);
        out.push({ wave: "triangle", freq, dur: len * 2.2, vol: 0.1, echo: true });
      }
      if (i === 8) {
        out.push({
          noise: "bandpass",
          freq: 700,
          to: 2600,
          q: 7,
          attack: 0.25,
          dur: 0.6,
          vol: 0.3,
        });
      }
      return out;
    },
  },
  // かっこいい
  cool: {
    bpm: 150,
    minor: true,
    gain: 1.35,
    chords: [
      [0, MINOR],
      [0, MINOR],
      [8, MAJOR],
      [10, MAJOR],
    ],
    melody: [
      [4, 12, 2],
      [6, 15, 2],
      [8, 17, 3],
      [11, 15, 1],
      [12, 12, 4],
      [20, 12, 2],
      [22, 15, 2],
      [24, 19, 3],
      [27, 17, 1],
      [28, 15, 4],
      [32, 20, 3],
      [35, 19, 3],
      [38, 15, 2],
      [40, 17, 8],
      [48, 17, 3],
      [51, 14, 3],
      [54, 17, 2],
      [56, 22, 4],
      [60, 19, 4],
    ],
    lead: { wave: "sawtooth", vol: 0.15, long: 1, cut: 3000, echo: true, second: "double" },
    backing({ i, bar, len, bass }) {
      const out: Layer[] = [];
      if (on(i, 0, 3, 8, 10)) out.push(...kick(0.6));
      if (on(i, 4, 12) || (bar === 3 && i > 13)) out.push(...snare(0.42));
      if (i % 2 === 0) out.push(hat(i % 4 ? 0.13 : 0.2, 0.04));
      const riff = RIFF.find((r) => r[0] === i);
      if (!riff) return out;
      const [, up, long] = riff;
      for (const [over, vol] of [
        [0, 0.13],
        [7, 0.09],
        [12, 0.07],
      ] as const) {
        const freq = bass(up + over + 12);
        out.push({ wave: "sawtooth", freq, dur: len * long * 0.85, vol, cut: 1900, cutTo: 700 });
      }
      out.push({ wave: "square", freq: bass(up), dur: len * long * 0.9, vol: 0.2, cut: 700 });
      return out;
    },
  },
  // おとぼけ
  silly: {
    bpm: 122,
    minor: false,
    gain: 1.12,
    chords: [
      [0, MAJOR],
      [5, MAJOR],
      [9, MAJOR],
      [7, MAJOR],
    ],
    melody: [
      [0, 12, 1],
      [2, 11, 1],
      [4, 12, 1],
      [6, 7, 1],
      [8, 9, 1],
      [10, 8, 1],
      [12, 7, 3],
      [16, 9, 1],
      [18, 8, 1],
      [20, 9, 1],
      [22, 5, 1],
      [24, 7, 1],
      [26, 6, 1],
      [28, 5, 3],
      [32, 13, 1],
      [34, 12, 1],
      [36, 13, 1],
      [38, 16, 1],
      [40, 14, 1],
      [42, 13, 1],
      [44, 9, 3],
      [48, 7, 1],
      [50, 8, 1],
      [52, 9, 1],
      [54, 11, 1],
      [56, 14, 3],
    ],
    lead: { wave: "square", vol: 0.17, long: 1.2, cut: 1500, second: "double" },
    backing({ i, step, len, bass, chord }) {
      const out: Layer[] = [];
      if (on(i, 0, 8)) {
        out.push({
          wave: "sawtooth",
          freq: bass(i ? -5 : 0),
          dur: len * 2.4,
          vol: 0.36,
          attack: 0.015,
          cut: 520,
          cutTo: 260,
        });
        out.push(...kick(0.3));
      }
      if (on(i, 4, 12)) {
        out.push(...chord({ wave: "square", dur: len * 1.2, vol: 0.05, cut: 1900 }));
        out.push({ noise: "highpass", freq: 5000, dur: 0.05, vol: 0.13 });
      }
      if (i % 4 === 2)
        out.push({ wave: "sine", freq: i % 8 === 2 ? 1150 : 860, dur: 0.05, vol: 0.24 });
      if (step === 28) out.push({ wave: "triangle", freq: 180, to: 520, dur: 0.26, vol: 0.3 });
      if (step === 60) {
        const dur = len * 3.6;
        out.push({ wave: "sine", freq: 620, to: 1900, dur, vol: 0.3, attack: 0.02, hold: true });
      }
      return out;
    },
  },
  // ふしぎ
  space: {
    bpm: 112,
    minor: false,
    gain: 0.95,
    chords: [
      [0, MAJOR7],
      [2, MAJOR7],
      [0, MAJOR7],
      [10, MAJOR7],
    ],
    melody: [
      [0, 19, 7],
      [10, 18, 5],
      [16, 21, 6],
      [24, 18, 7],
      [32, 23, 5],
      [38, 19, 2],
      [40, 16, 7],
      [48, 21, 6],
      [56, 17, 7],
    ],
    lead: { wave: "sine", vol: 0.3, long: 1.3, attack: 0.01, echo: true, second: "bell" },
    backing({ i, step, len, bass, tone, chord }) {
      const out: Layer[] = [];
      if (on(i, 0, 10)) out.push({ wave: "sine", freq: 140, to: 50, dur: 0.2, vol: 0.42 });
      if (i % 8 === 4) out.push({ noise: "highpass", freq: 8500, dur: 0.12, vol: 0.1 });
      out.push({
        wave: "triangle",
        freq: tone([0, 2, 3, 1, 2, 3, 1, 2][i % 8] ?? 0, i > 7 ? 12 : 0),
        dur: len * 1.8,
        vol: i % 4 ? 0.09 : 0.14,
        cut: 1600 + 900 * Math.sin((step / TUNE_STEPS) * Math.PI),
        echo: true,
      });
      if (i === 0) {
        out.push({
          wave: "triangle",
          freq: bass(0),
          dur: len * 14,
          vol: 0.34,
          attack: 0.03,
          cut: 500,
        });
        const pad = {
          wave: "sawtooth",
          dur: len * 15.5,
          vol: 0.026,
          attack: 0.35,
          cut: 1100,
          hold: true,
        } as const;
        out.push(...chord(pad));
      }
      return out;
    },
  },
};

const NAMES: readonly string[] = BGM_NAMES;
export const isTune = (part: string): part is BgmName => NAMES.includes(part);

/** 番組の曲が短調か */
const MINOR_SLOT: Record<Slot, boolean> = { asa: false, gold: false, yoru: true };

/**
 * 主音（MIDI の番号）。番組の曲の調にそろえ、長調と短調が違うときは、同じ音を使う調（平行調）へ移す。
 * 種類ごとの聞こえ方が変わらないように、55〜66 に収める
 */
export function tuneKey(name: BgmName, slot: Slot): number {
  const { minor } = TUNES[name];
  let key = SONGS[slot].key;
  if (minor && !MINOR_SLOT[slot]) key -= 3;
  if (!minor && MINOR_SLOT[slot]) key += 3;
  while (key > 66) key -= 12;
  while (key < 55) key += 12;
  return key;
}

/** 1 刻みで鳴らす層。`len` は 1 刻みの長さ（秒） */
export function tuneLayers(name: BgmName, slot: Slot, step: number, len: number): Layer[] {
  const tune = TUNES[name];
  const key = tuneKey(name, slot);
  const bar = step >> 4;
  const [root, tones] = tune.chords[bar] ?? [0, MAJOR];
  let low = key + root;
  while (low > 50) low -= 12;
  while (low < 36) low += 12;
  const beat: Beat = {
    step,
    bar,
    i: step % 16,
    len,
    bass: (up) => hz(low + up),
    tone: (k, up) => hz(key + ((root + (tones[k % tones.length] ?? 0)) % 12) + up),
    chord: (layer, up = 0) =>
      tones.map((t) => ({ ...layer, freq: hz(key - 12 + ((root + t) % 12) + up) })),
  };
  const layers = [...tune.backing(beat), ...leadLayers(tune, key, step, len)];
  return layers.map((l) => ({ ...l, vol: l.vol * tune.gain }));
}

function leadLayers({ melody, lead }: Tune, key: number, step: number, len: number): Layer[] {
  const at = melody.findIndex((n) => n[0] === step);
  const note = melody[at];
  if (!note) return [];
  const { wave, vol, long, slide, second, ...shape } = lead;
  const freq = hz(key + note[1]);
  const dur = Math.max(0.09, len * note[2] * long);
  const before = slide ? melody[at - 1] : undefined;
  const from = before ? { from: hz(key + before[1]) } : {};
  const out: Layer[] = [{ wave, freq, dur, vol, ...shape, ...from }];
  if (second === "bell")
    out.push({ wave: "sine", freq: freq * 2.76, dur: dur * 0.35, vol: vol * 0.25 });
  if (second === "double") {
    const cut = lead.cut ? { cut: lead.cut } : {};
    out.push({ wave, freq, dur, vol: vol * 0.4, detune: 9, ...cut });
  }
  return out;
}
