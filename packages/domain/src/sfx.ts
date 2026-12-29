/**
 * ゲームが名前で頼む効果音（gc#B.16、#389）。
 * 鳴らすのは Host（`apps/web`）。ここは名前と範囲だけを持ち、SDK・Host・投稿時の検査が同じ値を使う。
 */

export const SFX_NAMES = [
  "get",
  "good",
  "bad",
  "tap",
  "hit",
  "jump",
  "swish",
  "charge",
  "crack",
  "boom",
  "tick",
  "win",
] as const;
export type SfxName = (typeof SFX_NAMES)[number];

/** 高さの倍率の範囲 */
export const SFX_PITCH_MIN = 0.5;
export const SFX_PITCH_MAX = 2;

/** 1 秒に鳴らす数の上限（暫定）。超えた分は捨てる */
export const SFX_PER_SECOND = 20;
