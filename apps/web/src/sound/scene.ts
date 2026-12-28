// 場面ごとの音（hd#A.13 の表。#389）。進行（`RunView`）を読むだけで、変えない（H9）。DOM にも音にも触らない。
import { chromeOf, finaleBurst, type Slot, type Word, wordOf } from "../run/channel.ts";
import type { RunView } from "../run/controller.ts";

/** Host の効果音 8 つ。順に、砂嵐・テロップ・点の数え上げ・神回・好評・放送事故・番組替わり・放送終了 */
export type HostSoundName =
  | "zap"
  | "telop"
  | "count"
  | "kami"
  | "kouhyo"
  | "jiko"
  | "program"
  | "owari";

export interface Cue {
  sound: HostSoundName;
  /** 場面が変わってから鳴らすまで（秒） */
  at: number;
}

export interface SoundScene {
  /** 場面の名前。変わったときに `cues` を 1 回だけ鳴らす */
  key: string;
  cues: readonly Cue[];
  /** 結果のひとこと。応答が届いて画面に出た瞬間に、1 回だけ鳴らす */
  word: { key: string; sound: HostSoundName } | null;
  /**
   * BGM。"pause" は止めて、次に流すとき続きから（放送事故）。null は止めて、次は曲の頭から。
   * `speed` が null なら前の速さのまま
   */
  bgm: { slot: Slot; speed: number | null; muffled: boolean } | "pause" | null;
}

/** 何も鳴らさない（ランの外） */
export const SILENT: SoundScene = { key: "", cues: [], word: null, bgm: null };

/** 動詞が弾んで出る時点（秒）。`channel.css` の `ch-pop` の遅れと同じ */
const TELOP_AT = 0.12;

const WORD_SOUND: Partial<Record<Word, HostSoundName>> = { kamikai: "kami", kouhyou: "kouhyo" };

export function soundScene(view: RunView, startSlot: Slot): SoundScene {
  const { run, flash } = view;
  const { screen, slot } = chromeOf(view, startSlot);
  const done = run.outcomes.length;
  const next = run.pending[0]?.turn.speed ?? null;
  const now = run.current?.turn.speed ?? null;

  if (screen === "interlude") {
    const resuming = run.phase === "resuming";
    return {
      key: `${run.phase}:${done}`,
      cues: [
        { sound: "zap", at: 0 },
        { sound: "telop", at: TELOP_AT },
      ],
      word: null,
      bgm: { slot, speed: resuming ? now : next, muffled: false },
    };
  }
  if (screen === "swap") {
    return {
      key: `swap:${done}`,
      cues: [{ sound: "program", at: 0 }],
      word: null,
      bgm: { slot, speed: next, muffled: false },
    };
  }
  if (screen === "game") {
    return {
      key: `game:${done}`,
      cues: [],
      word: null,
      bgm: { slot, speed: now, muffled: false },
    };
  }
  if (screen === "result") {
    const key = `result:${done}`;
    const played = flash?.via === "guest";
    if (played && flash.miss) {
      return { key, cues: [{ sound: "jiko", at: 0 }], word: null, bgm: "pause" };
    }
    const word = played ? wordOf(flash) : null;
    const sound = word ? WORD_SOUND[word] : undefined;
    return {
      key,
      cues: played ? [{ sound: "count", at: 0 }] : [],
      word: sound ? { key, sound } : null,
      bgm: { slot, speed: null, muffled: true },
    };
  }
  if (screen === "offair") {
    // 中断（隠れたまま時間が過ぎた）は、見ている人がいないので鳴らさない
    const cues: Cue[] = run.ended === "abandoned" ? [] : [{ sound: "owari", at: 0 }];
    return { ...SILENT, key: "offair", cues };
  }
  return { ...SILENT, key: screen };
}

/** 結果発表で数字が止まった瞬間の音。段は、出ているひとことと同じ境（`finaleBurst`） */
export const finaleSound = (avg: number): HostSoundName | null =>
  WORD_SOUND[finaleBurst(avg).word] ?? null;
