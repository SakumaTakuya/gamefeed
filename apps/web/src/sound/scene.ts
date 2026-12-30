// 場面ごとの音（hd#A.13 の表。#389）。進行（`RunView`）を読むだけで、変えない（H9）。DOM にも音にも触らない。
import type { BgmName, Speed } from "@gamefeed/domain";
import { chromeOf, finaleBurst, type Slot, type Word, wordOf } from "../run/channel.ts";
import type { RunView } from "../run/controller.ts";

/** Host の効果音 9 つ。順に、砂嵐・テロップ・点の数え上げ・神回・好評・放送事故・番組替わり・放送終了・ジャン */
export type HostSoundName =
  | "zap"
  | "telop"
  | "count"
  | "kami"
  | "kouhyo"
  | "jiko"
  | "program"
  | "owari"
  | "jan";

export interface Cue {
  sound: HostSoundName;
  /** 場面が変わってから鳴らすまで（秒） */
  at: number;
}

/**
 * 何を流すか。番組の曲は、同じ曲で鳴らす楽器を替える。
 * "full" はランの間、"cover" は太鼓と旋律を抜いた形、"roll" はドラムロールだけ、"report" は太鼓を抜いた静かな形。
 * 種類の名前（`BgmName`）は、ゲームが選んだ曲（gc#B.17）。番組の曲の調に合わせるので、`slot` も要る
 */
export type BgmPart = "full" | "cover" | "roll" | "report" | BgmName;

export interface Bgm {
  slot: Slot;
  part: BgmPart;
  /** テンポの倍率。null なら前のまま */
  speed: number | null;
  muffled: boolean;
}

export interface SoundScene {
  /** 場面の名前。変わったときに `cues` を 1 回だけ鳴らす */
  key: string;
  cues: readonly Cue[];
  /** 結果のひとこと。応答が届いて画面に出た瞬間に、1 回だけ鳴らす */
  word: { key: string; sound: HostSoundName } | null;
  /**
   * BGM。"pause" は止めて、次に流すとき続きから（放送事故）。null は止めて、次は曲の頭から
   */
  bgm: Bgm | "pause" | null;
}

/** 何も鳴らさない（ランの外） */
export const SILENT: SoundScene = { key: "", cues: [], word: null, bgm: null };

/** 成績表のテンポ（暫定） */
const REPORT_SPEED = 0.8;

/** 表紙。ランを作っている間（読み込み中）も同じ場面なので、途切れない */
export const coverScene = (slot: Slot): SoundScene => ({
  ...SILENT,
  key: "cover",
  bgm: { slot, part: "cover", speed: 1, muffled: false },
});

/** 成績表 */
export const reportScene = (slot: Slot): SoundScene => ({
  ...SILENT,
  key: "report",
  bgm: { slot, part: "report", speed: REPORT_SPEED, muffled: false },
});

/** ゲームページと試遊。遊んでいる間だけ、ゲームが選んだ曲。効果音はゲームが頼んだ分だけ */
export function singleScene(input: {
  playing: boolean;
  bgm: BgmName | null;
  slot: Slot;
  speed: Speed;
}): SoundScene {
  const { playing, bgm, slot, speed } = input;
  if (!playing || !bgm) return SILENT;
  return { ...SILENT, key: "single", bgm: { slot, part: bgm, speed, muffled: false } };
}

/** 動詞が弾んで出る時点（秒）。`channel.css` の `ch-pop` の遅れと同じ */
const TELOP_AT = 0.12;

const WORD_SOUND: Partial<Record<Word, HostSoundName>> = { kamikai: "kami", kouhyou: "kouhyo" };

/** `settled` は、結果発表の数字が止まったか */
export function soundScene(view: RunView, startSlot: Slot, settled = false): SoundScene {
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
      bgm: { slot, part: "full", speed: resuming ? now : next, muffled: false },
    };
  }
  if (screen === "swap") {
    return {
      key: `swap:${done}`,
      cues: [{ sound: "program", at: 0 }],
      word: null,
      bgm: { slot, part: "full", speed: next, muffled: false },
    };
  }
  if (screen === "game") {
    return {
      key: `game:${done}`,
      cues: [],
      word: null,
      // ゲームが種類を選んでいれば、その曲（#409）
      bgm: { slot, part: view.bgm ?? "full", speed: now, muffled: false },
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
      bgm: { slot, part: "full", speed: null, muffled: true },
    };
  }
  if (screen === "offair") {
    // 中断（隠れたまま時間が過ぎた）は、見ている人がいないので鳴らさない
    const cues: Cue[] = run.ended === "abandoned" ? [] : [{ sound: "owari", at: 0 }];
    return { ...SILENT, key: "offair", cues };
  }
  if (screen === "cover") return coverScene(slot);
  if (screen === "report") return reportScene(slot);
  if (screen === "finale") {
    if (!settled) {
      const bgm: Bgm = { slot, part: "roll", speed: 1, muffled: false };
      return { ...SILENT, key: "finale", bgm };
    }
    // 段は、出ているひとことと同じ境（`finaleBurst`）
    const avg = view.report.kind === "ready" ? view.report.report.avg_deviation : null;
    const word = avg === null ? null : finaleBurst(avg).word;
    const sound = (word && WORD_SOUND[word]) || "jan";
    return { ...SILENT, key: "finale:stop", cues: [{ sound, at: 0 }] };
  }
  return { ...SILENT, key: screen };
}
