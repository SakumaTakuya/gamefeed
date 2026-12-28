// チャンネルの絵の計算（host-design#A.2 の色の組、A.3 の帯、A.5 の熱、A.6 のひとこと・山・声、A.8 の結果発表と折れ線）。
// DOM に触らない。Host は偏差値を推測しない: ここの関数は、手元にある値を絵に直すだけ。

import { SWAP_EVERY, type TurnOutcome } from "@gamefeed/domain";
import type { RunReport } from "./api.ts";
import type { FlashView, RunView } from "./controller.ts";
import type { DailyHead } from "./daily.ts";
import { lostLife, reportView } from "./display.ts";

/** 結果のひとこと（hd#A.6）。放送事故・神回！・好評！・まずまず・OK！ */
export type Word = "jiko" | "kamikai" | "kouhyou" | "mazumazu" | "ok";

export const WORD_TEXT: Record<Word, string> = {
  jiko: "放送事故",
  kamikai: "神回！",
  kouhyou: "好評！",
  mazumazu: "まずまず",
  ok: "OK！",
};

/**
 * ひとことを決める（hd#A.6、H1）。
 * - ミスは、応答が届く前でも、応答の偏差値が何であっても「放送事故」（凍結した `miss_below` が正。run#A.7）
 * - ミスでなければ、応答が届いてから。偏差値があれば 神回！（60 以上）・好評！（50 以上）・まずまず（それ未満）
 * - 応答に偏差値が無い（未校正のゲームの遊んだ結果）は「OK！」。「校正中」とは知らせない（run#A.10、#254）
 * - 応答がまだ、はひとことなし（null）。skip は呼ぶ側がひとことなしにする
 */
export function wordOf(r: {
  miss: boolean;
  /** サーバの応答（または `finish` の凍結値）が手元にあるか */
  replied: boolean;
  deviation: number | null;
}): Word | null {
  if (r.miss) return "jiko";
  if (!r.replied) return null;
  if (r.deviation === null) return "ok";
  if (r.deviation >= 60) return "kamikai";
  if (r.deviation >= 50) return "kouhyou";
  return "mazumazu";
}

/** 山と折れ線の軸（hd#A.6、A.8）。偏差値 20 から 80 */
export const AXIS_MIN = 20;
export const AXIS_MAX = 80;
/** ミスの境の目安として引く点線の偏差値（hd#A.6。run#A.7 の閾値と同じ値。暫定） */
export const CUT_DEVIATION = 40;

/** 偏差値を軸の上の位置（0 が左端、1 が右端）に直す。軸の外は端に丸める（H2） */
export function peakAt(deviation: number): number {
  const clamped = Math.max(AXIS_MIN, Math.min(AXIS_MAX, deviation));
  return (clamped - AXIS_MIN) / (AXIS_MAX - AXIS_MIN);
}

/** 山の高さ（0〜1）。どのゲームでも同じ形で、偏差値 50 がいちばん高い（hd#A.6、B.8） */
export function bellHeight(deviation: number): number {
  return Math.exp(-(((deviation - 50) / 10) ** 2) / 2);
}

/** 山の線が走る長さ（ms。暫定） */
export const PEAK_MS = 380;
/** 点数を数え上げる長さ（ms。暫定） */
export const COUNT_MS = 260;

/** 連続: 直前まで続けてミスでなかった手番の数。skip と読み込みの skip は数えず、切らない（hd#A.5） */
export function streakOf(outcomes: readonly TurnOutcome[]): number {
  let n = 0;
  for (let i = outcomes.length - 1; i >= 0; i--) {
    const o = outcomes[i];
    if (o === "miss") break;
    if (o === "ok") n += 1;
  }
  return n;
}

/** 幕間の光の熱（hd#A.5）。速さと色を決める */
export type Heat = 0 | 1 | 2 | 3;
export function heatOf(streak: number): Heat {
  return Math.max(0, Math.min(3, Math.floor(streak / 2))) as Heat;
}
/** 熱ごとの、光の筋が 1 回りする時間（秒） */
export const SPIN_SECONDS: Record<Heat, number> = { 0: 16, 1: 8, 2: 4, 3: 2 };

/** 色の組（hd#A.2）。朝・ゴールデン・深夜 */
export type Slot = "asa" | "gold" | "yoru";
const SLOT_ORDER: readonly Slot[] = ["asa", "gold", "yoru"];
/** 番組替わりで出す組の名前（hd#A.7） */
export const SLOT_NAME: Record<Slot, string> = {
  asa: "朝の部",
  gold: "ゴールデン",
  yoru: "深夜の部",
};

/** ランの外の組。端末の時刻（0〜23 時）で決まる。境は暫定 */
export function slotAt(hour: number): Slot {
  if (hour >= 5 && hour < 16) return "asa";
  if (hour >= 16 && hour < 23) return "gold";
  return "yoru";
}

/** ランの中の組。始めの組と、番組替わりの回数だけで決まる（H8） */
export function slotAfter(start: Slot, swaps: number): Slot {
  const at = SLOT_ORDER.indexOf(start) + Math.max(0, Math.trunc(swaps));
  return SLOT_ORDER[at % SLOT_ORDER.length] as Slot;
}

/** 手番 `turn`（0 始まり）を始めるまでに挟んだ番組替わりの回数 */
export function swapsBefore(turn: number): number {
  return Math.max(0, Math.floor(turn / SWAP_EVERY));
}

/** 帯と幕間に出す手番（hd#A.1）。n は 1 始まり */
export const channelLabel = (n: number): string => `CH ${String(n).padStart(2, "0")}`;

export interface Rating {
  /** ここまでに届いた偏差値の平均。まだ無ければ null */
  avg: number | null;
  /** 直前の値から、出ている数字が上がったか下がったか */
  trend: "up" | "down" | null;
  text: string;
}

const mean = (xs: readonly number[]): number => xs.reduce((s, x) => s + x, 0) / xs.length;

/**
 * 帯の総合偏差値（hd#A.3）。このランでここまでに応答の届いた偏差値の平均。
 * 表示だけで、記録にも成績表にも使わない（成績表は `finish` の凍結値。H5）
 */
export function ratingOf(deviations: readonly number[]): Rating {
  if (deviations.length === 0) return { avg: null, trend: null, text: "偏差値 --.-" };
  const avg = mean(deviations);
  const shown = avg.toFixed(1);
  let trend: Rating["trend"] = null;
  if (deviations.length > 1) {
    const before = mean(deviations.slice(0, -1)).toFixed(1);
    if (Number(shown) > Number(before)) trend = "up";
    else if (Number(shown) < Number(before)) trend = "down";
  }
  const arrow = trend === "up" ? " ▲" : trend === "down" ? " ▼" : "";
  return { avg, trend, text: `偏差値 ${shown}${arrow}` };
}

/** 一度に流す声の上限（hd#A.6。暫定） */
export const VOICE_MAX = 26;
const VOICE_BASE: Record<Word, number> = { kamikai: 14, kouhyou: 8, mazumazu: 4, ok: 8, jiko: 7 };

/** 視聴者の声の数（hd#A.6）。放送事故には連続を足さない */
export function voiceCount(word: Word, streak: number): number {
  if (word === "jiko") return VOICE_BASE.jiko;
  return Math.min(VOICE_MAX, VOICE_BASE[word] + Math.max(0, streak) * 2);
}

/**
 * 視聴者の声の文言（hd#A.6、H7）。Host が持つ決まった一覧で、ここに無い文字は流さない。
 * 未校正の「OK！」は「好評！」と同じ一覧を使う（声で未校正だと気付かせない。run#A.10）
 */
const VOICES_GOOD = ["いいね", "ナイス", "888", "うまい", "おおー"] as const;
export const VOICES: Record<Word, readonly string[]> = {
  kamikai: [
    "神回！",
    "8888888",
    "うますぎ",
    "天才か",
    "すげえ",
    "きたああ",
    "拍手！",
    "もう一回見たい",
  ],
  kouhyou: VOICES_GOOD,
  ok: VOICES_GOOD,
  mazumazu: ["おしい", "うーん", "まあまあ", "がんばれ"],
  jiko: ["あー…", "えぇ…", "放送事故", "どんまい", "替えないで…"],
};

/** 神回のときに降らせる紙吹雪の数（暫定） */
export const CONFETTI_KAMIKAI = 18;

/** 結果発表のひとこと（hd#A.8。境は暫定）。総合偏差値が無ければ出さない */
export function finaleWord(avg: number | null): string | null {
  if (avg === null) return null;
  if (avg >= 60) return "神回";
  if (avg >= 52) return "大好評";
  if (avg >= 45) return "まずまず";
  return "打ち切り";
}

export interface ChartPoint {
  /** 左端が 0、右端が 1 */
  x: number;
  /** 偏差値 20 が 0、80 が 1 */
  y: number;
  miss: boolean;
}

/** 成績表の折れ線（hd#A.8）。偏差値の出た手番だけを順に結ぶ。値は凍結値だけを渡す（H5） */
export function chartPoints(
  turns: readonly { deviation: number | null; miss: boolean }[],
): ChartPoint[] {
  const shown = turns.filter(
    (t): t is { deviation: number; miss: boolean } => t.deviation !== null,
  );
  return shown.map((t, i) => ({
    x: shown.length > 1 ? i / (shown.length - 1) : 0.5,
    y: peakAt(t.deviation),
    miss: t.miss,
  }));
}

/* ---------- 結果の演出を、いつ・どれだけ出すか（hd#A.6） ---------- */

/** 舞台全体の動き。弾み（ミスでない）か、揺れ（ミス） */
export type Punch = "bump" | "quake";

/** 遊んだ結果の舞台の動き。`end` の瞬間に決まり、応答を待たない。skip は動かさない */
export function punchOf(f: FlashView | null): Punch | null {
  if (!f || f.via !== "guest") return null;
  return f.miss ? "quake" : "bump";
}

export interface Burst {
  word: Word;
  /** 流す声の数 */
  count: number;
  /** 降らせる紙吹雪の数 */
  confetti: number;
}

/**
 * いまの結果で流す声（hd#A.6）。放送事故は `end` の瞬間、ほかは応答が届いてから。届かなければ流さない（null）。
 * 同じ手番で同じ答えを返し続けるので、呼ぶ側は「手番とひとこと」が変わったときに 1 回だけ流す
 */
export function burstOf(f: FlashView, streak: number): Burst | null {
  if (f.via !== "guest") return null;
  const word = wordOf(f);
  if (!word) return null;
  return {
    word,
    count: voiceCount(word, streak),
    confetti: word === "kamikai" ? CONFETTI_KAMIKAI : 0,
  };
}

export interface Voice {
  text: string;
  /** 縦の位置（舞台の高さに対する %） */
  top: number;
  /** 字の大きさ（舞台の幅に対する比。cqw） */
  size: number;
  /** 右から左へ流れ切るまで（ms） */
  ms: number;
  /** 流れ始めるまでの遅れ（ms） */
  delay: number;
  tone: "gold" | "boo" | null;
}

/**
 * 声を `count` 個、決まった一覧から選んで並べる（H7）。位置と速さは絵のための乱数で、進行にも記録にも関わらない
 */
export function voiceBurst(word: Word, count: number, rand: () => number = Math.random): Voice[] {
  const list = VOICES[word];
  return Array.from({ length: Math.max(0, count) }, (_, i) => ({
    text: list[Math.min(list.length - 1, Math.floor(rand() * list.length))] as string,
    top: 6 + rand() * 80,
    size: 4 + rand() * 3.4,
    ms: 900 + rand() * 800,
    delay: rand() * 450,
    tone: word === "jiko" ? "boo" : word === "kamikai" && i % 3 === 0 ? "gold" : null,
  }));
}

/* ---------- 結果発表と成績表（hd#A.8） ---------- */

/** 結果発表で、数字が回っている長さ（ms。暫定） */
export const FINALE_ROLL_MS = 1500;
/** 結果発表で、数字が止まってから成績表に替えるまで（ms。暫定。run#A.5 の 3） */
export const FINALE_HOLD_MS = 1900;
/** 結果発表で降らせる紙吹雪の数（暫定） */
export const CONFETTI_FINALE = 40;

/**
 * 結果発表で数字が止まった瞬間の声。段は、出ているひとこと（`finaleWord`）と同じ 60 / 52 / 45 の境で分ける
 * （神回 → 神回！の声、大好評 → 好評！の声、まずまず → まずまずの声、打ち切り → 放送事故の声）。数は段の数に 12 を足す。52 以上なら紙吹雪
 */
export function finaleBurst(avg: number): Burst {
  const word: Word =
    avg >= 60 ? "kamikai" : avg >= 52 ? "kouhyou" : avg >= 45 ? "mazumazu" : "jiko";
  return {
    word,
    count: Math.min(VOICE_MAX, VOICE_BASE[word] + 12),
    confetti: avg >= 52 ? CONFETTI_FINALE : 0,
  };
}

/** 結果発表で数字が止まった瞬間の舞台の動き。45 以上は弾ませ、それ未満は揺らす */
export function finalePunch(avg: number): Punch {
  return avg >= 45 ? "bump" : "quake";
}

export interface ChannelReportRow {
  /** 「CH nn」 */
  label: string;
  /** ゲームの題名。この端末で `ready` を受けていなければ null */
  title: string | null;
  /** 偏差値。未校正の手番と skip は「—」 */
  value: string;
  miss: boolean;
  /** 等速より速い手番の倍率 */
  speed: string | null;
  /** そのゲームのゲームページ（`/g/<post_id>`。run#A.11）。skip の行にも付く */
  href: string;
}

export interface ChannelReportView {
  /** 見出しの上の 1 行。ランの種類と、終わり方（エンドレス）か日付（特番） */
  kicker: string;
  /** お題の題。特番だけ */
  title: string | null;
  /** 記号列（◎○△×—）。特番だけ */
  symbols: string | null;
  heading: string;
  status: string;
  overall: string;
  /** 総合偏差値に応じたひとことの札。総合偏差値が無ければ null */
  word: string | null;
  /** 記録に入らなかった手番の知らせ（run#A.7） */
  notice: string | null;
  /** 見出しの下の 1 行。`/r/<run_id>` から来たランの、元のランの記録（run#A.11）か、特番の練習の知らせ。無ければ null */
  record: string | null;
  /** 偏差値の折れ線の点。偏差値の出た手番だけ */
  chart: ChartPoint[];
  rows: ChannelReportRow[];
}

/**
 * 成績表（hd#A.8）。項目は run#A.11 のとおりで、`finish` が返した凍結値を絵に直すだけ（H5）。
 * 見出し・状態・総合偏差値・知らせ・行の値は `reportView` から取る（項目を足しも引きもしない）
 */
export function channelReportView(
  report: RunReport,
  opts: {
    unsettled: number;
    titles: Readonly<Record<string, { title: string }>>;
    /** 元のランの記録の 1 行（`recordLine`）。`/r/` から来たランだけ */
    record?: string | null;
    /** 特番の見出し（`dailyHead`）。特番だけ */
    daily?: DailyHead | null;
  },
): ChannelReportView {
  const base = reportView(report, opts);
  const daily = opts.daily ?? null;
  return {
    kicker: daily?.kicker ?? `エンドレス・${base.status}`,
    title: daily?.title ?? null,
    symbols: daily ? report.symbols || null : null,
    heading: daily?.heading ?? base.heading,
    status: base.status,
    overall: daily?.overall ?? base.overall,
    word: finaleWord(report.avg_deviation),
    notice: base.notice,
    record: daily?.note ?? opts.record ?? null,
    chart: chartPoints(
      report.turns.map((t) => ({
        deviation: t.kind === "skip" ? null : t.deviation,
        miss: t.kind === "miss",
      })),
    ),
    rows: base.rows.map((r) => ({
      label: channelLabel(r.no),
      title: r.title,
      value: r.value,
      miss: r.miss,
      speed: r.speed,
      href: `/g/${encodeURIComponent(r.postId)}`,
    })),
  };
}

/* ---------- ラン画面の組み立て（hd#A.1〜A.9）。進行は読むだけで、変えない（H3） ---------- */

/** 舞台に出す画面。`game` は Host の層が無い（ゲームが見えている） */
export type Screen =
  | "cover"
  | "swap"
  | "interlude"
  | "game"
  | "result"
  | "offair"
  | "finale"
  | "report"
  | "notice";

/** ランの状態から、出す画面を決める */
export function screenOf(v: {
  phase: string;
  ended: string | null;
  /** 成績表を受け取った */
  report: boolean;
  /** 結果発表を出している（`RunView.finale`） */
  finale: boolean;
}): Screen {
  if (v.phase === "idle") return "cover";
  if (v.phase === "swap") return "swap";
  if (v.phase === "interlude" || v.phase === "resuming") return "interlude";
  if (v.phase === "running") return "game";
  if (v.phase === "flash") return "result";
  // ここからはランが終わった後（closing / finished）。通信エラーは成績表を出さない（run#A.6）
  if (v.ended === "error") return "notice";
  if (!v.report) return "offair";
  return v.finale ? "finale" : "report";
}

const IN_RUN = new Set(["swap", "interlude", "running", "flash", "resuming"]);

export interface Chrome {
  screen: Screen;
  /** 帯に出す手番（1 始まり）。ランの外は null */
  turn: number | null;
  /** 帯に出す残機。ランの外とデイリーは null */
  lives: number | null;
  /** 幕間に出す周回（0 始まり） */
  lap: number;
  slot: Slot;
  heat: Heat;
  /** この手番までの連続 */
  streak: number;
  punch: Punch | null;
  /** 直前の手番で残機を失ったところ（帯のハートを点滅させる） */
  lost: boolean;
}

/**
 * 帯・色の組・熱・舞台の動き（hd#A.2、A.3、A.5、A.6）を、進行から求める。
 * `startSlot` はランを始めたときの色の組。そこから番組替わりの回数だけ進める（H8）
 */
export function chromeOf(view: RunView, startSlot: Slot): Chrome {
  const { run } = view;
  const { phase, outcomes } = run;
  const inRun = IN_RUN.has(phase);
  // いま関わっている手番の番号（0 始まり）。結果の間は終わった手番、番組替わりと幕間は次の手番
  const index =
    phase === "idle"
      ? 0
      : phase === "swap" || phase === "interlude"
        ? (view.next?.turn ?? outcomes.length)
        : phase === "running" || phase === "resuming"
          ? (run.current?.turn.turn ?? outcomes.length)
          : Math.max(0, outcomes.length - 1);
  const streak = streakOf(outcomes);
  return {
    screen: screenOf({
      phase,
      ended: run.ended,
      report: view.report.kind === "ready",
      finale: view.finale,
    }),
    turn: inRun ? outcomes.length + (phase === "flash" ? 0 : 1) : null,
    lives: inRun ? run.lives : null,
    lap:
      phase === "swap" || phase === "interlude"
        ? (view.next?.lap ?? 0)
        : (run.current?.turn.lap ?? 0),
    slot: slotAfter(startSlot, swapsBefore(index)),
    heat: inRun ? heatOf(streak) : 0,
    streak,
    punch: phase === "flash" ? punchOf(view.flash) : null,
    lost: lostLife(phase, outcomes),
  };
}

export interface VoicesFeed {
  /** いまの結果で流す声。流さないなら null */
  burst: Burst | null;
  /** 「手番:ひとこと」。これが変わったときに 1 回だけ流す */
  key: string;
  /** 結果より手前を通す（幕間と番組替わりの間）。結果の間は、幕と結果の間を通す */
  front: boolean;
  /** ゲームが動いている。声を流さず、流れ残りも消す（hd#A.6、A.9） */
  playing: boolean;
}

/** 視聴者の声の層（`Voices`）に渡す値を、進行から求める。結果発表の声は別（`finaleBurst`） */
export function voicesFeed(view: RunView): VoicesFeed {
  const { phase, outcomes } = view.run;
  const playing = phase === "running" || phase === "resuming";
  const shown = phase === "flash" || phase === "swap" || phase === "interlude";
  const burst = shown && view.flash ? burstOf(view.flash, streakOf(outcomes)) : null;
  return {
    burst,
    key: burst ? `${outcomes.length - 1}:${burst.word}` : "",
    front: phase !== "flash",
    playing,
  };
}

export type VoicesAction<T> =
  /** 流し始める */
  | { type: "burst"; pieces: readonly T[] }
  /** 1 つ流れ終わった */
  | { type: "done"; id: number }
  /** ゲームが始まった。残りを消す */
  | { type: "clear" };

/** 声の層に出ているものの移り変わり */
export function voicesStep<T extends { id: number }>(
  pieces: readonly T[],
  action: VoicesAction<T>,
): T[] {
  if (action.type === "clear") return [];
  if (action.type === "done") return pieces.filter((p) => p.id !== action.id);
  return [...pieces, ...action.pieces];
}
