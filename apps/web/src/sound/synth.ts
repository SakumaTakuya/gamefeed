// 音の合成（hd#A.13、#389）。音声ファイルを持たず、Web Audio でその場で作る。値は見本「GameFeed 音の見本」のもの。
import type { SfxName } from "@gamefeed/domain";
import type { Slot } from "../run/channel.ts";
import { hz, type Layer } from "./layer.ts";
import type { BgmMode, Synth } from "./player.ts";
import type { Bgm, HostSoundName } from "./scene.ts";
import { SONGS } from "./songs.ts";
import { isTune, tuneLayers } from "./tunes.ts";

/** 音量。オーナーがランの中で聴いて決めた（2026-12-29、#402）。BGM は効果音より小さくする */
const VOLUME = { master: 0.8, bgm: 0.47, sound: 0.75 };

/** 9 つの効果音。`gain` は、聞こえる大きさをそろえる倍率 */
const SOUNDS: Record<HostSoundName, { gain: number; layers: readonly Layer[] }> = {
  zap: {
    gain: 0.84,
    layers: [
      { noise: "bandpass", freq: 2600, q: 0.5, dur: 0.16, vol: 0.5, hold: true },
      { wave: "square", freq: 90, dur: 0.04, vol: 0.4, cut: 900 },
    ],
  },
  telop: {
    gain: 1.2,
    layers: [
      { wave: "sine", freq: 300, to: 75, dur: 0.24, vol: 0.9 },
      { noise: "lowpass", freq: 3200, to: 500, dur: 0.09, vol: 0.6 },
      { wave: "sawtooth", freq: 220, dur: 0.2, vol: 0.13, cut: 1800 },
      { wave: "sawtooth", freq: 330, dur: 0.2, vol: 0.13, cut: 1800 },
    ],
  },
  count: {
    gain: 1.57,
    layers: Array.from({ length: 8 }, (_, i) => ({
      at: i * 0.034,
      wave: "square" as const,
      freq: 700 * 2 ** (i / 8),
      dur: 0.03,
      vol: 0.22,
    })),
  },
  kami: {
    gain: 0.83,
    layers: [
      ...[523, 659, 784, 1047, 1319].map((freq, i) => ({
        at: i * 0.06,
        wave: "square" as const,
        freq,
        dur: i > 3 ? 0.6 : 0.1,
        vol: 0.18,
        cut: 5000,
      })),
      ...[784, 1047, 1568].map((freq) => ({
        at: 0.24,
        wave: "triangle" as const,
        freq,
        dur: 0.65,
        vol: 0.2,
      })),
      { at: 0.24, noise: "highpass", freq: 6000, dur: 0.6, vol: 0.14 },
    ],
  },
  kouhyo: {
    gain: 0.9,
    layers: [
      { wave: "triangle", freq: 784, dur: 0.12, vol: 0.4 },
      { wave: "triangle", freq: 988, dur: 0.12, vol: 0.3 },
      { at: 0.1, wave: "triangle", freq: 1047, dur: 0.4, vol: 0.4 },
      { at: 0.1, wave: "triangle", freq: 1319, dur: 0.4, vol: 0.3 },
    ],
  },
  jiko: {
    gain: 0.72,
    layers: [
      { wave: "sine", freq: 1000, dur: 0.42, vol: 0.3, hold: true },
      { at: 0.42, wave: "sawtooth", freq: 300, to: 60, dur: 0.45, vol: 0.35, cut: 1400 },
      { at: 0.42, noise: "lowpass", freq: 1500, to: 200, dur: 0.3, vol: 0.4 },
    ],
  },
  program: {
    gain: 0.75,
    layers: [
      { noise: "bandpass", freq: 300, to: 6000, q: 1, attack: 0.3, dur: 0.45, vol: 0.5 },
      ...[392, 494, 587, 784].map((freq) => ({
        at: 0.42,
        wave: "sawtooth" as const,
        freq,
        dur: 0.6,
        vol: 0.12,
        cut: 3200,
        cutTo: 700,
      })),
      { at: 0.42, wave: "sine", freq: 260, to: 70, dur: 0.3, vol: 0.6 },
    ],
  },
  owari: {
    gain: 0.86,
    layers: [
      ...[1318, 1046, 1174, 784, 1046].map((freq, i) => ({
        at: i * 0.24,
        wave: "sine" as const,
        freq,
        dur: i > 3 ? 1.1 : 0.5,
        vol: 0.32,
      })),
      { at: 0.96, wave: "triangle", freq: 262, dur: 1.1, vol: 0.25 },
    ],
  },
  jan: {
    gain: 0.9,
    layers: [
      { noise: "highpass", freq: 5000, dur: 0.7, vol: 0.28 },
      { wave: "sine", freq: 260, to: 70, dur: 0.22, vol: 0.6 },
      ...[523, 659, 784].map((freq) => ({
        wave: "square" as const,
        freq,
        dur: 0.45,
        vol: 0.12,
        cut: 3600,
      })),
      { wave: "triangle", freq: 262, dur: 0.5, vol: 0.28 },
    ],
  },
};

/** ゲームが名前で頼む 12 の効果音（gc#B.16） */
const SFX: Record<SfxName, { gain: number; layers: readonly Layer[] }> = {
  get: {
    gain: 1.05,
    layers: [
      { wave: "triangle", freq: 784, dur: 0.07, vol: 0.5 },
      { at: 0.06, wave: "triangle", freq: 1175, dur: 0.26, vol: 0.5 },
      { at: 0.06, wave: "square", freq: 1175, dur: 0.12, vol: 0.08 },
    ],
  },
  good: {
    gain: 0.83,
    layers: [
      { wave: "sine", freq: 1319, dur: 0.3, vol: 0.4 },
      { wave: "sine", freq: 2638, dur: 0.16, vol: 0.12 },
      { at: 0.15, wave: "sine", freq: 1047, dur: 0.5, vol: 0.4 },
      { at: 0.15, wave: "sine", freq: 2094, dur: 0.24, vol: 0.12 },
    ],
  },
  bad: {
    gain: 0.76,
    layers: [
      { wave: "sawtooth", freq: 156, dur: 0.12, vol: 0.4, cut: 1100, hold: true },
      { at: 0.16, wave: "sawtooth", freq: 147, dur: 0.3, vol: 0.4, cut: 1100, hold: true },
    ],
  },
  tap: { gain: 2.73, layers: [{ wave: "sine", freq: 640, to: 430, dur: 0.09, vol: 0.6 }] },
  hit: {
    gain: 1.71,
    layers: [
      { wave: "sine", freq: 330, to: 85, dur: 0.18, vol: 0.9 },
      { wave: "triangle", freq: 660, to: 170, dur: 0.08, vol: 0.4 },
      { noise: "lowpass", freq: 2600, to: 400, dur: 0.07, vol: 0.6 },
    ],
  },
  jump: {
    gain: 3.78,
    layers: [{ wave: "square", freq: 250, to: 760, dur: 0.19, vol: 0.3, cut: 2600 }],
  },
  swish: {
    gain: 4.5,
    layers: [{ noise: "bandpass", freq: 800, to: 4200, q: 1.2, attack: 0.04, dur: 0.18, vol: 0.8 }],
  },
  charge: {
    gain: 0.71,
    layers: [
      {
        wave: "sawtooth",
        freq: 110,
        to: 700,
        attack: 0.12,
        dur: 0.8,
        vol: 0.3,
        cut: 500,
        cutTo: 3600,
        hold: true,
      },
      {
        wave: "square",
        freq: 55,
        to: 350,
        attack: 0.12,
        dur: 0.8,
        vol: 0.12,
        cut: 1200,
        hold: true,
      },
    ],
  },
  crack: {
    gain: 3.18,
    layers: [
      { noise: "highpass", freq: 3200, dur: 0.18, vol: 0.4 },
      { wave: "sine", freq: 2350, dur: 0.22, vol: 0.18 },
      { at: 0.03, wave: "sine", freq: 3130, dur: 0.2, vol: 0.14 },
      { at: 0.07, wave: "sine", freq: 2790, dur: 0.28, vol: 0.12 },
    ],
  },
  boom: {
    gain: 1.79,
    layers: [
      { noise: "lowpass", freq: 2200, to: 90, dur: 0.75, vol: 0.9 },
      { wave: "sawtooth", freq: 190, to: 40, dur: 0.5, vol: 0.45, cut: 1500, cutTo: 200 },
    ],
  },
  tick: { gain: 4.5, layers: [{ wave: "square", freq: 1900, to: 1500, dur: 0.03, vol: 0.3 }] },
  win: {
    gain: 0.93,
    layers: [
      ...[523, 659, 784, 1047].map((freq, i) => ({
        at: i * 0.07,
        wave: "square" as const,
        freq,
        dur: i > 2 ? 0.5 : 0.12,
        vol: 0.2,
        cut: 4200,
      })),
      { at: 0.21, wave: "triangle", freq: 523, dur: 0.5, vol: 0.3 },
      { at: 0.21, wave: "triangle", freq: 784, dur: 0.5, vol: 0.25 },
    ],
  },
};

const ALL = { ...SOUNDS, ...SFX };

/** ドラムロールが盛り上がりきるまでの刻みの数。およそ `FINALE_ROLL_MS` */
const ROLL_STEPS = 13;

/** 組ごとの編成。刻みの位置は 1 小節（16）の中の番号 */
const ARRANGE: Record<
  Slot,
  {
    kick: readonly number[];
    snare: readonly number[];
    hat: readonly number[];
    bass: readonly number[];
    stab: readonly number[];
  }
> = {
  asa: {
    kick: [0, 8, 10],
    snare: [4, 12],
    hat: [2, 6, 10, 14],
    bass: [0, 6, 8, 14],
    stab: [0],
  },
  gold: {
    kick: [0, 3, 8, 10],
    snare: [4, 12],
    hat: [0, 2, 3, 4, 6, 8, 10, 11, 12, 14],
    bass: [0, 3, 6, 8, 11, 14],
    stab: [0, 6, 10],
  },
  yoru: {
    kick: [0, 4, 8, 12],
    snare: [4, 12],
    hat: [2, 6, 10, 14],
    bass: [0, 2, 4, 6, 8, 10, 12, 14],
    stab: [0],
  },
};

/** BGM の 1 刻みで鳴らす層。`len` は 1 刻みの長さ（秒） */
function bgmLayers({ slot, part }: Pick<Bgm, "slot" | "part">, step: number, len: number): Layer[] {
  if (part === "roll") return rollLayers(step, len);
  if (part === "full") return songLayers(slot, step, len);
  if (isTune(part)) return tuneLayers(part, slot, step, len);
  return quietLayers(slot, part, step, len);
}

/** ドラムロール（結果発表）。1 刻みに 2 回たたき、だんだん大きく */
function rollLayers(step: number, len: number): Layer[] {
  const vol = 0.14 + 0.3 * Math.min(1, step / ROLL_STEPS);
  return [0, len / 2].flatMap((at): Layer[] => [
    { at, noise: "bandpass", freq: 1900, q: 0.6, dur: 0.07, vol },
    { at, wave: "triangle", freq: 200, to: 150, dur: 0.05, vol: vol * 0.7 },
  ]);
}

/** 太鼓を抜いた形。表紙は旋律も抜いて刻みを残し、成績表は旋律を 1 オクターブ下げて静かに歌わせる */
function quietLayers(slot: Slot, part: "cover" | "report", step: number, len: number): Layer[] {
  const song = SONGS[slot];
  const i = step % 16;
  const chord = song.chords[(step >> 4) % song.chords.length] ?? [0, 4, 7];
  const cover = part === "cover";
  const out: Layer[] = [];
  if (i % 8 === 0) {
    let midi = song.key - 24 + (chord[0] % 12);
    while (midi < 40) midi += 12;
    out.push({ wave: "triangle", freq: hz(midi), dur: len * 7, vol: 0.26, cut: 700 });
  }
  if (i === 0) {
    for (const tone of chord) {
      out.push({
        wave: "triangle",
        freq: hz(song.key - 12 + (tone % 12)),
        dur: len * 15,
        vol: 0.09,
        attack: 0.08,
      });
    }
  }
  if (i % 2 === 0) {
    const tone = chord[song.arp[(i / 2) % 4] ?? 0] ?? 0;
    out.push({
      wave: "sine",
      freq: hz(song.key + (tone % 12) + (i % 8 >= 4 ? 12 : 0)),
      dur: len * 2.4,
      vol: cover ? 0.15 : 0.1,
      echo: true,
    });
  }
  if (cover) {
    if (i % 4 === 2) out.push({ noise: "highpass", freq: 7500, dur: 0.03, vol: 0.12 });
    return out;
  }
  const note = song.melody.find((n) => n[0] === step);
  if (note) {
    out.push({
      wave: "triangle",
      freq: hz(note[1] - 12),
      dur: Math.max(0.2, len * note[2] * 1.3),
      vol: 0.22,
      attack: 0.02,
      echo: true,
    });
  }
  return out;
}

/** ランの間の形。全部の楽器 */
function songLayers(slot: Slot, step: number, len: number): Layer[] {
  const song = SONGS[slot];
  const a = ARRANGE[slot];
  const i = step % 16;
  const bar = step >> 4;
  const chord = song.chords[bar % song.chords.length] ?? [0, 4, 7];
  // 8 小節めの終わりは、太鼓を詰めて頭に戻る
  const fill = bar === 7 && i >= 12;
  const out: Layer[] = [];

  if (a.kick.includes(i) && !fill) {
    out.push({ wave: "sine", freq: 210, to: 52, dur: 0.15, vol: 0.55 });
    out.push({ noise: "lowpass", freq: 3000, to: 600, dur: 0.02, vol: 0.3 });
  }
  if (a.snare.includes(i) || fill) {
    const vol = fill ? 0.26 + 0.05 * (i - 12) : 0.38;
    out.push({ noise: "bandpass", freq: 1900, q: 0.6, dur: slot === "asa" ? 0.09 : 0.13, vol });
    out.push({ wave: "triangle", freq: 210, to: 140, dur: 0.07, vol: 0.22 });
  }
  if (a.hat.includes(i)) {
    const dur = i === 14 ? 0.12 : 0.035;
    out.push({ noise: "highpass", freq: 7500, dur, vol: i % 4 === 2 ? 0.2 : 0.11 });
  }

  const b = a.bass.indexOf(i);
  if (b >= 0) {
    let midi = song.key - 24 + (chord[0] % 12);
    while (midi > 52) midi -= 12;
    while (midi < 36) midi += 12;
    if (slot !== "asa" && b % 3 === 2) midi += 12;
    out.push({
      wave: "sawtooth",
      freq: hz(midi),
      dur: len * (slot === "yoru" ? 1.9 : 2.2),
      vol: { asa: 0.2, gold: 0.26, yoru: 0.3 }[slot],
      cut: { asa: 600, gold: 850, yoru: 900 }[slot],
      cutTo: slot === "yoru" ? 260 : 300,
    });
  }

  if (i % 2 === 0) {
    const tone = chord[song.arp[(i / 2) % 4] ?? 0] ?? 0;
    out.push({
      wave: slot === "asa" ? "sine" : "square",
      freq: hz(song.key + (tone % 12) + (i % 8 >= 4 ? 12 : 0)),
      dur: len * 1.6,
      vol: { asa: 0.11, gold: 0.035, yoru: 0.045 }[slot],
      cut: 2600,
      echo: slot === "yoru",
    });
  }
  if (a.stab.includes(i)) {
    for (const tone of chord) {
      out.push({
        wave: slot === "asa" ? "triangle" : "sawtooth",
        freq: hz(song.key - 12 + (tone % 12)),
        dur: len * (i > 0 ? 1.5 : slot === "gold" ? 3 : 13),
        vol: slot === "asa" ? 0.06 : 0.045,
        cut: slot === "yoru" ? 900 : 1700,
        attack: i > 0 ? 0.004 : 0.02,
      });
    }
  }

  const note = song.melody.find((n) => n[0] === step);
  if (note) {
    const lead = LEAD[slot];
    const base = {
      wave: lead.wave,
      freq: hz(note[1]),
      dur: Math.max(0.1, len * note[2] * lead.long),
      ...(lead.cut ? { cut: lead.cut } : {}),
    };
    out.push({ ...base, vol: lead.vol, echo: true });
    out.push({ ...base, vol: lead.vol * 0.45, detune: 9 });
  }
  return out;
}

const LEAD: Record<Slot, { wave: OscillatorType; vol: number; long: number; cut?: number }> = {
  asa: { wave: "triangle", vol: 0.3, long: 1 },
  gold: { wave: "square", vol: 0.13, long: 0.9, cut: 3400 },
  yoru: { wave: "sawtooth", vol: 0.12, long: 1.3, cut: 2200 },
};

/** 入力 ±2 までを受けて、0.7 まではそのまま、その上はなだらかに 0.98 へ近づける曲線 */
function roundCurve(): Float32Array<ArrayBuffer> {
  const size = 4097;
  const curve = new Float32Array(size);
  for (let i = 0; i < size; i++) {
    const v = ((i / (size - 1)) * 2 - 1) * 2;
    const a = Math.abs(v);
    curve[i] = a <= 0.7 ? v : Math.sign(v) * (0.7 + 0.28 * Math.tanh((a - 0.7) / 0.28));
  }
  return curve;
}

export function createSynth(ctx: BaseAudioContext): Synth {
  const gain = (v: number): GainNode => {
    const n = ctx.createGain();
    n.gain.value = v;
    return n;
  };
  // 重なっても割れないように、最後に大きさを抑える
  const limit = ctx.createDynamicsCompressor();
  limit.threshold.value = -12;
  limit.ratio.value = 8;
  limit.attack.value = 0.003;
  limit.release.value = 0.12;
  // 立ち上がりの鋭い音は `limit` をすり抜けるので、山だけを丸めて 1 を超えないようにする。
  // `WaveShaper` は ±1 の外を切るので、半分にして渡し、曲線の側で戻す
  const round = ctx.createWaveShaper();
  round.curve = roundCurve();
  limit
    .connect(gain(VOLUME.master / 2))
    .connect(round)
    .connect(ctx.destination);
  const sounds = gain(VOLUME.sound);
  sounds.connect(limit);
  // BGM: 曲ごとの口 → こもらせる → 大きさ
  const muffler = ctx.createBiquadFilter();
  muffler.type = "lowpass";
  muffler.frequency.value = 18000;
  const duck = gain(0);
  muffler.connect(duck).connect(gain(VOLUME.bgm)).connect(limit);
  const delay = ctx.createDelay(1);
  const back = gain(0.32);
  delay.connect(back).connect(delay);
  delay.connect(muffler);
  let deck = gain(1);
  let send = gain(0.3);
  const plug = () => {
    deck.connect(muffler);
    send.connect(delay);
  };
  plug();

  const noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const data = noise.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

  const voice = (l: Layer, from: number, bus: AudioNode, scale: number, pitch = 1) => {
    const at = from + (l.at ?? 0);
    const end = at + l.dur;
    let source: AudioScheduledSourceNode;
    let last: AudioNode;
    if (l.noise) {
      const s = ctx.createBufferSource();
      s.buffer = noise;
      s.loop = true;
      const f = ctx.createBiquadFilter();
      f.type = l.noise;
      f.Q.value = l.q ?? 0.7;
      f.frequency.setValueAtTime(l.freq * pitch, at);
      if (l.to) f.frequency.exponentialRampToValueAtTime(l.to * pitch, end);
      s.connect(f);
      source = s;
      last = f;
    } else {
      const o = ctx.createOscillator();
      o.type = l.wave ?? "sine";
      o.frequency.setValueAtTime(l.freq * pitch, at);
      if (l.to) o.frequency.exponentialRampToValueAtTime(l.to * pitch, end);
      if (l.from) {
        o.frequency.setValueAtTime(l.from * pitch, at);
        o.frequency.exponentialRampToValueAtTime(l.freq * pitch, at + Math.min(0.16, l.dur * 0.4));
      }
      if (l.detune) o.detune.value = l.detune;
      if (l.vibrato) {
        const lfo = ctx.createOscillator();
        lfo.frequency.value = 5.6;
        lfo.connect(gain(l.vibrato)).connect(o.detune);
        lfo.start(at);
        lfo.stop(end + 0.02);
      }
      source = o;
      last = o;
    }
    if (l.cut) {
      const f = ctx.createBiquadFilter();
      f.type = "lowpass";
      f.frequency.setValueAtTime(l.cut, at);
      if (l.cutTo) f.frequency.exponentialRampToValueAtTime(l.cutTo, end);
      last.connect(f);
      last = f;
    }
    const g = ctx.createGain();
    const attack = l.attack ?? 0.003;
    const vol = l.vol * scale;
    g.gain.setValueAtTime(0.0001, at);
    g.gain.linearRampToValueAtTime(vol, at + attack);
    if (l.hold) {
      g.gain.setValueAtTime(vol, Math.max(at + attack, end - 0.03));
      g.gain.linearRampToValueAtTime(0.0001, end);
    } else {
      g.gain.exponentialRampToValueAtTime(0.0001, end);
    }
    last.connect(g);
    g.connect(bus);
    if (l.echo) g.connect(send);
    source.start(at);
    source.stop(end + 0.02);
  };

  const MODE: Record<BgmMode, { cut: number; vol: number; ease: number }> = {
    play: { cut: 18000, vol: 1, ease: 0.05 },
    muffle: { cut: 700, vol: 0.75, ease: 0.05 },
    stop: { cut: 700, vol: 0, ease: 0.015 },
  };

  return {
    now: () => ctx.currentTime,
    sound(name, at, pitch) {
      const { gain: scale, layers } = ALL[name];
      for (const l of layers) voice(l, at, sounds, scale, pitch);
    },
    step(bgm, step, at, length) {
      delay.delayTime.value = Math.min(0.9, length * 3);
      for (const l of bgmLayers(bgm, step, length)) voice(l, at, deck, 1);
    },
    bgm(mode) {
      const m = MODE[mode];
      muffler.frequency.setTargetAtTime(m.cut, ctx.currentTime, m.ease);
      duck.gain.setTargetAtTime(m.vol, ctx.currentTime, m.ease);
    },
    cut() {
      // 予約ずみの音は古い口に付いている。プツッと言わないように、すぐ絞ってから外す
      const old = [deck, send];
      for (const g of old) g.gain.setTargetAtTime(0, ctx.currentTime, 0.008);
      setTimeout(() => {
        for (const g of old) g.disconnect();
      }, 200);
      deck = gain(1);
      send = gain(0.3);
      plug();
    },
  };
}
